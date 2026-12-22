'use client'

import { ArrowRightLeft, Banknote, Building2, CreditCard, Wallet } from 'lucide-react'
import { Sector } from '../_components/Sector'

// ---------------------------------------------------------------------------
// Contable · Finanzas (Marco, 13/12)
// ---------------------------------------------------------------------------
// Cajas y movimientos entre cuentas, bancos y su conciliación con el extracto,
// cheques emitidos y recibidos, y tarjetas: los cobros con tarjeta de las
// ventas y la tarjeta de la empresa.
// ---------------------------------------------------------------------------

export default function FinanzasContablePage() {
  return (
    <Sector
      titulo="Finanzas"
      subtitulo="Cajas, bancos, cheques y tarjetas"
      icon={Wallet}
      partes={[
        { titulo: 'Movimientos entre cuentas', descripcion: 'Cuánto hay en cada caja y banco, y lo que pasa de una a otra: retiros de los locales, depósitos y transferencias', icon: ArrowRightLeft, href: '/contable/traspasos' },
        { titulo: 'Bancos y conciliación', descripcion: 'Se sube el extracto de ICBC, BBVA, Macro o Supervielle y la app lo concilia con los pagos, los cheques y las acreditaciones', icon: Building2, href: '/contable/contabilidad/bancos' },
        { titulo: 'Cheques emitidos', descripcion: 'Cheques y e-cheq entregados a proveedores: cuánto sale del banco y cuándo', icon: Banknote, href: '/contable/cheques' },
        { titulo: 'Cheques recibidos', descripcion: 'Cheques de terceros en cartera: depositados, endosados a un proveedor o rechazados', icon: Banknote },
        { titulo: 'Cobros con tarjeta', descripcion: 'Lo vendido con tarjeta en Fudo contra lo que liquidan las tarjetas y llega al banco (comisiones, retenciones, demora)', icon: CreditCard },
        { titulo: 'Tarjeta de la empresa', descripcion: 'Gastos pagados con la tarjeta corporativa y el resumen de cada mes', icon: CreditCard },
      ]}
    />
  )
}
