import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { SupabaseClient } from '@supabase/supabase-js'
import { generarMes, hoyAR } from '@/lib/contable/generador'
import { avisarContables, correrControl } from '@/lib/contable/control'
import { vencimientosParaAvisar } from '@/lib/contable/vencimientos-servidor'

// ---------------------------------------------------------------------------
// GET /api/cron/contable-diario — 04:00 ART, después del sync de Fudo
// ---------------------------------------------------------------------------
// 1. Genera los asientos del mes en curso (y del anterior los primeros 7 días,
//    para lo que se cargó tarde, si no está cerrado).
// 2. Corre el control y, si hay alertas, avisa a quienes ven lo contable.
// 3. Avisa los vencimientos que están por llegar.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 600

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (process.env.NODE_ENV === 'production' && (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const admin = createAdminClient() as unknown as SupabaseClient
  const hoy = hoyAR()
  const ayer = new Date(Date.parse(`${hoy}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)
  const salida: Record<string, unknown> = {}
  try {
    const meses = [ayer.slice(0, 7)]
    if (Number(hoy.slice(8, 10)) <= 7) {
      const anterior = new Date(Date.parse(`${ayer.slice(0, 7)}-01T12:00:00Z`) - 86_400_000).toISOString().slice(0, 7)
      if (!meses.includes(anterior)) meses.unshift(anterior)
    }
    for (const m of meses) salida[m] = await generarMes(admin, m)

    const hallazgos = await correrControl(admin)
    salida.hallazgos = hallazgos.length
    const alertas = hallazgos.filter((h) => h.nivel === 'alerta')
    if (alertas.length) {
      await avisarContables(admin, { title: `Contabilidad: ${alertas.length} cosa${alertas.length === 1 ? '' : 's'} para revisar`, body: alertas.map((a) => a.titulo).join(' · ').slice(0, 180), url: '/contable/contabilidad/automatico' })
    }

    const venc = await vencimientosParaAvisar(admin)
    salida.vencimientos = venc.length
    if (venc.length) {
      const txt = venc.map((v) => `${v.titulo} ${v.dias < 0 ? '(vencido)' : v.dias === 0 ? '(hoy)' : `(en ${v.dias} día${v.dias === 1 ? '' : 's'})`}`).join(' · ')
      await avisarContables(admin, { title: 'Vencimientos', body: txt.slice(0, 180), url: '/contable/contabilidad/vencimientos' })
    }
    return NextResponse.json({ ok: true, ...salida })
  } catch (err) {
    console.error('[cron/contable-diario]', err)
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : 'Error', ...salida }, { status: 500 })
  }
}
