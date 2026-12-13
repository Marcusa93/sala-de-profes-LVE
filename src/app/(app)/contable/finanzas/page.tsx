'use client'

import { Banknote, Building2, CreditCard, Wallet } from 'lucide-react'
import { Sector } from '../_components/Sector'

// ---------------------------------------------------------------------------
// Contable · Finanzas (Marco, 13/12)
// ---------------------------------------------------------------------------
// Bancos y su conciliación con el extracto, cheques emitidos y recibidos, y
// tarjetas: los cobros con tarjeta de las ventas y la tarjeta de la empresa.
// ---------------------------------------------------------------------------

export default function FinanzasContablePage() {
  return (
    <Sector
      titulo="Finanzas"
      subtitulo="Bancos, cheques y tarjetas"
      icon={Wallet}
      partes={[
        { titulo: 'Bancos y conciliación', descripcion: 'Se sube el extracto de ICBC, BBVA o Macro y la app lo concilia con los pagos, los cheques y las acreditaciones', icon: Building2 },
        { titulo: 'Cheques emitidos', descripcion: 'Cheques y e-cheq entregados a proveedores: cuánto sale del banco y cuándo', icon: Banknote, href: '/contable/cheques' },
        { titulo: 'Cheques recibidos', descripcion: 'Cheques de terceros en cartera: depositados, endosados a un proveedor o rechazados', icon: Banknote },
        { titulo: 'Cobros con tarjeta', descripcion: 'Lo vendido con tarjeta en Fudo contra lo que liquidan las tarjetas y llega al banco (comisiones, retenciones, demora)', icon: CreditCard },
        { titulo: 'Tarjeta de la empresa', descripcion: 'Gastos pagados con la tarjeta corporativa y el resumen de cada mes', icon: CreditCard },
      ]}
    />
  )
}
