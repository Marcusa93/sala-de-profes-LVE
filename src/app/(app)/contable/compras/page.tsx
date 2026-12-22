'use client'

import { FileCheck, FileText, HandCoins, Landmark, ReceiptText, Truck } from 'lucide-react'
import { Sector } from '../_components/Sector'

// ---------------------------------------------------------------------------
// Contable · Compras y proveedores (Marco, 13/12)
// ---------------------------------------------------------------------------
// Las facturas de los proveedores y lo que se les paga. Las facturas generan
// el libro IVA Compras, que está en Impositivo (/iva).
// ---------------------------------------------------------------------------

export default function ComprasContablePage() {
  return (
    <Sector
      titulo="Compras y proveedores"
      subtitulo="Facturas, órdenes de pago y lo que se le debe a cada proveedor"
      icon={Truck}
      partes={[
        { titulo: 'Facturas de proveedores', descripcion: 'Las del mes cargadas en Fudo, de Santa Fe y La 24: juntas o por local, y lo que falta pagar', icon: FileText, href: '/contable/compras/facturas' },
        { titulo: 'Órdenes de pago', descripcion: 'Qué facturas se pagan, con qué medio (transferencia, cheque, e-cheq, efectivo) y el comprobante para el proveedor', icon: ReceiptText, href: '/contable/ordenes' },
        { titulo: 'Cuentas corrientes', descripcion: 'Lo que se le debe a cada proveedor: compras cargadas en Fudo menos pagos, con el detalle de cada peso', icon: HandCoins, href: '/contable/cuentas' },
        { titulo: 'Comprobantes de ARCA', descripcion: 'Los de Mis Comprobantes Recibidos, cruzados con los gastos de Fudo. Hay que subir el archivo del mes', icon: FileCheck, href: '/iva?tab=compras' },
        { titulo: 'Libro IVA Compras', descripcion: 'Sale de las facturas recibidas. Está en Impositivo, con la declaración del mes', icon: Landmark, href: '/iva?tab=libro' },
      ]}
    />
  )
}
