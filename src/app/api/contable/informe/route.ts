import { NextResponse } from 'next/server'
import { MENSAJE_FALTA_PLAN, cargarPlan, faltaTablaPlan, sesionContable } from '@/lib/contable/plan-servidor'
import { generarInforme } from '@/lib/contable/informe-servidor'
import { estadoResultados, mesAnterior, ultimoDiaMes } from '@/lib/contable/reportes'
import { hoyAR } from '@/lib/contable/generador'
import type { InformeRespuesta } from '@/lib/contable/automatico'

// ---------------------------------------------------------------------------
// /api/contable/informe — estado de resultados por sucursal e informe del mes
// ---------------------------------------------------------------------------
// GET ?periodo=AAAA-MM (por defecto, el mes anterior).
// POST { periodo } vuelve a armar el informe (sin mandar avisos).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/

export async function GET(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, esSocio } = auth.sesion
    const p = new URL(request.url).searchParams.get('periodo') ?? ''
    const periodo = PERIODO.test(p) ? p : mesAnterior(hoyAR().slice(0, 7))
    const plan = await cargarPlan(admin)
    const { data: centros } = await admin.from('contable_centros_costo').select('id, nombre').order('orden')
    const datos = { cuentas: plan.cuentas, centros: (centros ?? []) as { id: string; nombre: string }[] }
    const ant = mesAnterior(periodo)
    const [resultados, anterior, { data: inf }] = await Promise.all([
      estadoResultados(admin, `${periodo}-01`, ultimoDiaMes(periodo), datos),
      estadoResultados(admin, `${ant}-01`, ultimoDiaMes(ant), datos),
      admin.from('contable_informes').select('texto, created_at, modelo').eq('periodo', `${periodo}-01`).maybeSingle(),
    ])
    const r: InformeRespuesta = { disponible: true, periodo, informe: (inf as InformeRespuesta['informe']) ?? null, resultados, anterior, esSocio }
    return NextResponse.json(r)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: `${MENSAJE_FALTA_PLAN} Y también 20261226_contable_automatico.sql.` })
    console.error('[contable/informe] GET', err)
    return NextResponse.json({ error: 'No se pudo leer' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const b = (await request.json().catch(() => null)) as { periodo?: string } | null
    if (!b?.periodo || !PERIODO.test(b.periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
    await generarInforme(auth.sesion.admin, b.periodo)
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[contable/informe] POST', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo armar' }, { status: 500 })
  }
}
