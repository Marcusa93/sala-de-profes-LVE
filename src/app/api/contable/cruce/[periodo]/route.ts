import { NextResponse } from 'next/server'
import { armarCruce } from '@/lib/contable/servidor'
import { PERIODO_RE } from '@/lib/iva/reglas'
import { MENSAJE_FALTA_TABLA, faltaTablaIva, sesionIva } from '@/lib/iva/servidor'

// ---------------------------------------------------------------------------
// GET /api/contable/cruce/[periodo] — compras de ARCA del mes cruzadas con los
// gastos de Fudo (lib/contable/cruce). Lo ven los mismos que el IVA.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ periodo: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { periodo } = await params
    if (!PERIODO_RE.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
    return NextResponse.json(await armarCruce(auth.sesion.admin, periodo))
  } catch (err) {
    if (faltaTablaIva(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_TABLA })
    console.error('[contable/cruce]', err)
    return NextResponse.json({ error: 'No se pudo armar el cruce con Fudo' }, { status: 500 })
  }
}
