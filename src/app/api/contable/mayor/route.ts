import { NextResponse } from 'next/server'
import { fechaValida } from '@/lib/contable/mayor'
import { excelMayor, leerMayor } from '@/lib/contable/mayor-servidor'
import { MENSAJE_FALTA_PLAN, faltaTablaPlan, leerCentros, sesionContable } from '@/lib/contable/plan-servidor'

// ---------------------------------------------------------------------------
// GET /api/contable/mayor — libro mayor de una cuenta
// ---------------------------------------------------------------------------
// ?cuenta=<id>&desde=AAAA-MM-DD&hasta=AAAA-MM-DD [&centro=] [&sub=]
// Con &formato=excel baja lo mismo en Excel; ahí la cuenta es opcional: sin
// ella van todas las que tienen movimientos (el libro mayor completo).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i

export async function GET(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, config } = auth.sesion
    const q = new URL(request.url).searchParams
    const desde = q.get('desde')
    const hasta = q.get('hasta')
    const cuenta = q.get('cuenta') || null
    const centro = q.get('centro') || null
    const sub = (q.get('sub') || '').slice(0, 200) || null
    const excel = q.get('formato') === 'excel'
    if (!fechaValida(desde) || !fechaValida(hasta) || desde > hasta) return NextResponse.json({ error: 'Revisá las fechas: «desde» tiene que ser igual o anterior a «hasta»' }, { status: 400 })
    if (cuenta ? !UUID.test(cuenta) : !excel) return NextResponse.json({ error: 'Elegí la cuenta' }, { status: 400 })
    if (centro && !(await leerCentros(admin)).some((c) => c.id === centro)) return NextResponse.json({ error: 'Ese centro de costo no existe' }, { status: 400 })
    if (excel) return await excelMayor(admin, { desde, hasta, cuenta: cuenta ?? undefined, centro, sub: cuenta ? sub : null })
    const r = await leerMayor(admin, config, { cuenta: cuenta!, desde, hasta, centro, sub })
    if (!r) return NextResponse.json({ error: 'Esa cuenta no existe' }, { status: 404 })
    return NextResponse.json(r)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: `${MENSAJE_FALTA_PLAN} Y también 20261226_contable_automatico.sql.` })
    console.error('[contable/mayor]', err)
    return NextResponse.json({ error: 'No se pudo leer el mayor' }, { status: 500 })
  }
}
