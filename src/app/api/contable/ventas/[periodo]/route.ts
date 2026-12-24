import { NextResponse } from 'next/server'
import { PERIODO_RE } from '@/lib/iva/reglas'
import { MENSAJE_FALTA_TABLA, faltaTablaIva, sesionIva } from '@/lib/iva/servidor'
import { armarVentas, excelVentas, ventasDelDia } from '@/lib/contable/ventas-servidor'

// ---------------------------------------------------------------------------
// /api/contable/ventas/[periodo]   (periodo = YYYY-MM)
//   GET → lo vendido en cada Fudo en el mes (por día y por medio de pago)
//         cruzado con lo facturado en ARCA por el punto de venta de cada local.
//   GET ?local=santa_fe&dia=YYYY-MM-DD → cada venta de ese día y su comprobante
//   GET ?formato=excel → el mes en Excel: por día y sucursal, y venta por venta
// Lo ven los mismos que el IVA (socios y Jefe de Operaciones).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function GET(request: Request, { params }: { params: Promise<{ periodo: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { periodo } = await params
    if (!PERIODO_RE.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
    const q = new URL(request.url).searchParams
    if (q.get('formato') === 'excel') return await excelVentas(periodo)
    const dia = q.get('dia')
    if (dia) {
      const local = q.get('local')
      if (!/^\d{4}-\d{2}-\d{2}$/.test(dia) || !dia.startsWith(periodo) || (local !== 'santa_fe' && local !== 'la_24')) return NextResponse.json({ error: 'Día o sucursal inválidos' }, { status: 400 })
      return NextResponse.json(await ventasDelDia(local, dia))
    }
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
