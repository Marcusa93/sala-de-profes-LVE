import { NextResponse } from 'next/server'
import { fechaValida } from '@/lib/contable/mayor'
import { excelSumas, leerSumas } from '@/lib/contable/mayor-servidor'
import { MENSAJE_FALTA_PLAN, faltaTablaPlan, sesionContable } from '@/lib/contable/plan-servidor'

// ---------------------------------------------------------------------------
// GET /api/contable/sumas?desde=AAAA-MM-DD&hasta=AAAA-MM-DD — sumas y saldos
// ---------------------------------------------------------------------------
// Devuelve las sumas por cuenta y centro de antes y del período: la pantalla
// arma el balance y filtra por centro sin volver a pedir.
// Con &formato=excel (y &centro=, si se eligió uno), el mismo balance en Excel.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 60

export async function GET(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, config } = auth.sesion
    const q = new URL(request.url).searchParams
    const desde = q.get('desde')
    const hasta = q.get('hasta')
    if (!fechaValida(desde) || !fechaValida(hasta) || desde > hasta) return NextResponse.json({ error: 'Revisá las fechas: «desde» tiene que ser igual o anterior a «hasta»' }, { status: 400 })
    const r = await leerSumas(admin, config, desde, hasta)
    if (q.get('formato') !== 'excel') return NextResponse.json(r)
    const centro = q.get('centro') || null
    if (centro && !r.centros.some((c) => c.id === centro)) return NextResponse.json({ error: 'Ese centro de costo no existe' }, { status: 400 })
    return excelSumas(r, centro)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: `${MENSAJE_FALTA_PLAN} Y también 20261226_contable_automatico.sql.` })
    console.error('[contable/sumas]', err)
    return NextResponse.json({ error: 'No se pudo armar el balance' }, { status: 500 })
  }
}
