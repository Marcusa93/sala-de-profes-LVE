import { NextResponse } from 'next/server'
import { armarFactura, type FacturasMes } from '@/lib/contable/facturas'
import { leerCoberturas } from '@/lib/contable/cuentas-servidor'
import { erroresFudo, leerFudo } from '@/lib/contable/servidor'
import { fudoLa24 } from '@/lib/fudo/cuenta'
import { sesionIva } from '@/lib/iva/servidor'

// ---------------------------------------------------------------------------
// GET /api/contable/compras?periodo=AAAA-MM — las compras del mes cargadas en
// el Fudo de Santa Fe y en el de La 24, en una sola lista (solo lectura)
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const PERIODO = /^20\d{2}-(0[1-9]|1[0-2])$/
const mesDeHoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7)

export async function GET(request: Request) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const periodo = new URL(request.url).searchParams.get('periodo') ?? mesDeHoy()
    if (!PERIODO.test(periodo) || periodo > mesDeHoy()) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })

    // Unos días antes: Fudo filtra por el día en que se cargó, no por el de la compra
    const desde = new Date(Date.parse(`${periodo}-01T12:00:00Z`) - 15 * 86_400_000).toISOString().slice(0, 10)
    const [leidos, coberturas] = await Promise.all([leerFudo(desde), leerCoberturas(auth.sesion.admin)])
    const respuesta: FacturasMes = {
      disponible: true,
      periodo,
      facturas: leidos
        .flatMap((x) => x.gastos)
        .filter(({ gasto }) => gasto.fecha.startsWith(periodo))
        .map(({ gasto, conPagos }) => armarFactura(gasto, conPagos, coberturas[`${gasto.local}:${gasto.id}`]))
        .sort((a, b) => b.fecha.localeCompare(a.fecha) || Number(b.id) - Number(a.id)),
      locales: leidos.filter((x) => !x.error).map((x) => x.local),
      faltaLa24: !fudoLa24.configurada(),
      fudoError: erroresFudo(leidos),
    }
    return NextResponse.json(respuesta)
  } catch (err) {
    console.error('[contable/compras]', err)
    return NextResponse.json({ error: 'No se pudieron leer las compras' }, { status: 500 })
  }
}
