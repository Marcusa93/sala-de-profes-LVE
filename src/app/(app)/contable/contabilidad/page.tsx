'use client'

import { BookOpen, CalendarCheck, FileSpreadsheet, ListTree, Lock, Scale, Workflow } from 'lucide-react'
import { Sector } from '../_components/Sector'

// ---------------------------------------------------------------------------
// Contable · Contabilidad (Marco, 13/12, con el Excel Plan_de_Cuentas_LVE)
// ---------------------------------------------------------------------------
// El plan de cuentas, los asientos y los reportes para el contador. Ningún
// asiento se carga a mano: cada carga de Ventas, Compras, Finanzas e
// Impositivo genera el suyo. Solo se cargan a mano los saldos iniciales y los
// ajustes del contador.
// ---------------------------------------------------------------------------

export default function ContabilidadPage() {
  return (
    <Sector
      titulo="Contabilidad"
      subtitulo="Plan de cuentas, asientos y reportes para el contador"
      icon={BookOpen}
      partes={[
        { titulo: 'Plan de cuentas', descripcion: 'Las cuentas, los centros de costo y a qué cuenta va cada asiento automático. Se edita o se sube el Excel', icon: ListTree, href: '/contable/contabilidad/plan' },
        { titulo: 'Saldos iniciales', descripcion: 'El saldo de cada cuenta el día antes del arranque: el asiento de apertura', icon: Scale, href: '/contable/contabilidad/apertura' },
        { titulo: 'Libro diario y ajustes', descripcion: 'Todos los asientos, con su origen y quién los cargó. Ajustes del contador y lo que quedó sin imputar', icon: FileSpreadsheet, href: '/contable/contabilidad/diario' },
        { titulo: 'Asientos automáticos', descripcion: 'Ventas del día, cajas, bancos, facturas de compra, órdenes de pago y liquidaciones generan su asiento solos', icon: Workflow },
        { titulo: 'Mayor y sumas y saldos', descripcion: 'Libro mayor por cuenta, balance de sumas y saldos y estado de resultados por sucursal', icon: Scale },
        { titulo: 'Cierre mensual', descripcion: 'Arqueo, conciliación de bancos, proveedores, tarjetas, conteo de stock y CMV. El mes cerrado no se puede tocar', icon: CalendarCheck },
        { titulo: 'Bloqueo de meses cerrados', descripcion: 'Lo entregado al contador no cambia', icon: Lock },
      ]}
    />
  )
}
