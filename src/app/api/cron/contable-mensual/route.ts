import { NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import type { SupabaseClient } from '@supabase/supabase-js'
import { generarMes, hoyAR } from '@/lib/contable/generador'
import { avisarContables } from '@/lib/contable/control'
import { generarInforme } from '@/lib/contable/informe-servidor'
import { armarCruce } from '@/lib/contable/servidor'
import { armarVentas } from '@/lib/contable/ventas-servidor'

// ---------------------------------------------------------------------------
// GET /api/cron/contable-mensual — el día 5, 09:00 ART
// ---------------------------------------------------------------------------
// Sobre el mes anterior:
// 1. Lo regenera con el mes completo (si no está cerrado).
// 2. Cruce con ARCA: compras que faltan en Fudo, facturas de Fudo que no
//    están en ARCA, y ventas de Fudo contra lo facturado. Aviso con el resumen.
// 3. Arma el informe mensual y se lo manda a socios y contador.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 600

const plata = (n: number) => `$ ${(n / 1_000_000).toFixed(1).replace('.', ',')} M`

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (process.env.NODE_ENV === 'production' && (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  const admin = createAdminClient() as unknown as SupabaseClient
  const periodo = new Date(Date.parse(`${hoyAR().slice(0, 7)}-01T12:00:00Z`) - 86_400_000).toISOString().slice(0, 7)
  const salida: Record<string, unknown> = { periodo }
  try {
    salida.generacion = await generarMes(admin, periodo)

    // Cruce con ARCA
    try {
      const [cruce, ventas] = await Promise.all([armarCruce(admin, periodo), armarVentas(admin, periodo)])
      const faltan = cruce.faltanEnFudo.filter((c) => c.fecha.startsWith(periodo))
      const resumen = {
        comprasArcaSinFudo: faltan.length,
        importeArcaSinFudo: faltan.reduce((s, c) => s + c.total, 0),
        facturasFudoSinArca: cruce.facturasSinArca.length,
        posibles: cruce.posibles.length,
        ventas: ventas.locales.map((l) => ({ local: l.local, fudo: l.fudo.total, arca: l.arca.total, diferencia: l.diferencia, marcar: l.marcar })),
        arcaCargado: ventas.arcaCargado,
      }
      await admin.from('contable_corridas').insert({ tipo: 'cruce', periodo: `${periodo}-01`, resultado: resumen })
      salida.cruce = resumen
      const partes = [
        resumen.comprasArcaSinFudo ? `${resumen.comprasArcaSinFudo} facturas de ARCA no están en Fudo (${plata(resumen.importeArcaSinFudo)})` : null,
        resumen.facturasFudoSinArca ? `${resumen.facturasFudoSinArca} facturas de Fudo no están en ARCA` : null,
        resumen.posibles ? `${resumen.posibles} cruces para confirmar` : null,
        !resumen.arcaCargado ? 'falta subir los emitidos de ARCA' : null,
      ].filter(Boolean)
      if (partes.length) await avisarContables(admin, { title: `Cruce con ARCA de ${periodo.slice(5, 7)}/${periodo.slice(0, 4)}`, body: partes.join(' · ').slice(0, 180), url: '/contable/compras' })
    } catch (err) {
      salida.cruceError = err instanceof Error ? err.message : 'Error'
    }

    const inf = await generarInforme(admin, periodo, { avisar: true })
    salida.informe = inf.informe.length
    return NextResponse.json({ ok: true, ...salida })
  } catch (err) {
    console.error('[cron/contable-mensual]', err)
    return NextResponse.json({ ok: false, error: err instanceof Error ? err.message : 'Error', ...salida }, { status: 500 })
  }
}
