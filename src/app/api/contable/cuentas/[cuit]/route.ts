import { NextResponse } from 'next/server'
import { armarDetalleCuenta } from '@/lib/contable/cuentas-servidor'
import { MENSAJE_FALTA_TABLA, faltaTablaIva, sesionIva } from '@/lib/iva/servidor'

// GET /api/contable/cuentas/[cuit] — la cuenta corriente de un proveedor con
// sus movimientos, lo que Fudo tiene sin pagar y los proveedores de Fudo para unir

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ cuit: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { cuit } = await params
    if (!/^\d{11}$/.test(cuit)) return NextResponse.json({ error: 'CUIT inválido' }, { status: 400 })
    const r = await armarDetalleCuenta(auth.sesion.admin, cuit)
    if (!r) return NextResponse.json({ error: 'No hay nada de ese CUIT' }, { status: 404 })
    return NextResponse.json(r)
  } catch (err) {
    if (faltaTablaIva(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_TABLA })
    console.error('[contable/cuentas/cuit]', err)
    return NextResponse.json({ error: 'No se pudo armar la cuenta corriente' }, { status: 500 })
  }
}
