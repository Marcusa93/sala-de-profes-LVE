import { NextResponse } from 'next/server'
import { PERIODO_RE } from '@/lib/iva/reglas'
import { MENSAJE_FALTA_TABLA, faltaTablaIva, sesionIva } from '@/lib/iva/servidor'
import { armarVentas } from '@/lib/contable/ventas-servidor'

// ---------------------------------------------------------------------------
// /api/contable/ventas/[periodo]   (periodo = YYYY-MM)
//   GET → lo vendido en cada Fudo en el mes (por día y por medio de pago)
//         cruzado con lo facturado en ARCA por el punto de venta de cada local.
// Lo ven los mismos que el IVA (socios y Jefe de Operaciones).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(_request: Request, { params }: { params: Promise<{ periodo: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { periodo } = await params
    if (!PERIODO_RE.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
    try {
      return NextResponse.json(await armarVentas(auth.sesion.admin, periodo))
    } catch (err) {
      if (faltaTablaIva(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_TABLA })
      throw err
    }
  } catch (err) {
    console.error('[contable/ventas]', err)
    return NextResponse.json({ error: 'No se pudieron leer las ventas del mes' }, { status: 500 })
  }
}
