// Solo tipos de cuentas.ts: cuentas.ts usa pagosQueCuentan (sin importarse en círculo)
import type { EstadoCheque, MedioPago } from './cuentas'

// ---------------------------------------------------------------------------
// Contable · órdenes de pago (Matías, 21/12; etapa 3 de Joaquín)
// ---------------------------------------------------------------------------
// «Qué facturas se pagan, con qué medio, quién arma y quién autoriza: el pago
// cancela la deuda y sale de caja, banco o cheque.»
//   armada → autorizada (un socio que no la armó) → pagada, o anulada.
// Al pagarla se cargan sus pagos en la cuenta corriente del proveedor; de ahí
// salen el control de cheques y los asientos. Este archivo no usa el servidor.
// ---------------------------------------------------------------------------

export type EstadoOrden = 'armada' | 'autorizada' | 'pagada' | 'anulada'

export const ESTADOS_ORDEN: Record<EstadoOrden, string> = {
  armada: 'Para autorizar',
  autorizada: 'Para pagar',
  pagada: 'Pagada',
  anulada: 'Anulada',
}

export type TipoLinea = 'fudo' | 'arca' | 'a_cuenta'

export type LineaOrden = {
  tipo: TipoLinea
  /** 'santa_fe:123' (gasto de Fudo), id de la factura de ARCA, o null (a cuenta) */
  ref: string | null
  fecha: string | null
  detalle: string
  /** Total de la factura */
  total: number | null
  /** Lo que Fudo ya tenía pagado de esa factura al armar la orden */
  pagadoAntes: number
  /** Lo que paga esta orden */
  importe: number
}

export type PagoOrden = {
  id: string
  fecha: string
  importe: number
  medio: MedioPago | null
  cuenta: string | null
  numero: string | null
  fechaCobro: string | null
  chequeEstado: EstadoCheque | null
}

export type Orden = {
  id: string
  numero: number
  cuit: string
  proveedor: string
  fecha: string
  total: number
  estado: EstadoOrden
  nota: string | null
  armo: { id: string | null; nombre: string | null; at: string }
  autorizo: { nombre: string | null; at: string } | null
  pago: { nombre: string | null; at: string } | null
  anulo: { nombre: string | null; at: string; motivo: string | null } | null
  lineas: LineaOrden[]
  pagos: PagoOrden[]
}

/** Lo que puede hacer quien mira la orden */
export type PermisosOrden = { autorizar: boolean; anular: boolean; pagar: boolean; deshacer: boolean }

export function permisosOrden(o: Pick<Orden, 'estado' | 'armo'>, quien: { userId: string; esSocio: boolean; esContador: boolean }): PermisosOrden {
  const suya = o.armo.id === quien.userId
  return {
    // Arma uno y autoriza otro: es el control
    autorizar: o.estado === 'armada' && quien.esSocio && !suya,
    anular: (o.estado === 'armada' || o.estado === 'autorizada') && (suya || quien.esSocio),
    pagar: o.estado === 'autorizada',
    deshacer: o.estado === 'pagada' && quien.esContador,
  }
}

/**
 * De los pagos que Fudo tiene de una factura pagada con orden de pago, los que
 * cuentan: los que ya estaban al armar la orden. Los que se cargaron después
 * en Fudo (cambiar la «Cta. Cte.» por el pago real) son el mismo pago de la
 * orden: si se contaran, se pagaría dos veces. Se toman del más viejo al más
 * nuevo hasta llegar a lo que ya estaba pagado.
 */
export function pagosQueCuentan<T extends { fecha: string; importe: number }>(pagos: T[], pagadoAntes: number): T[] {
  let acumulado = 0
  const quedan: T[] = []
  for (const p of [...pagos].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    if (acumulado + p.importe > pagadoAntes + 0.01) continue
    acumulado += p.importe
    quedan.push(p)
  }
  return quedan
}

/** Una factura de Fudo en una orden que no está anulada */
export type Cobertura = { numero: number; estado: Exclude<EstadoOrden, 'anulada'>; pagadoAntes: number }

/** Una factura que se puede poner en una orden */
export type FacturaParaPagar = {
  tipo: 'fudo' | 'arca'
  ref: string
  fecha: string
  detalle: string
  total: number
  /** Lo que ya tiene pagado (Fudo) */
  pagado: number
  /** Lo que falta pagar */
  pendiente: number
  /** Ya está en una orden: no se puede poner en otra */
  enOrden: { numero: number; estado: EstadoOrden } | null
}

export type ProveedorParaPagar = { cuit: string; nombre: string; saldo: number; sinPagar: number; enCuentaCorriente: boolean }

/** GET /api/contable/ordenes */
export type OrdenesRespuesta = {
  disponible: true
  ordenes: (Orden & { permisos: PermisosOrden })[]
  /** Hasta dónde se listan las pagadas y anuladas */
  desde: string
}

/** GET /api/contable/ordenes?id= */
export type OrdenRespuesta = {
  disponible: true
  orden: Orden & { permisos: PermisosOrden }
  /** Facturas de Fudo de una orden sin pagar que Fudo ya muestra pagadas después de armarla */
  fudoYaPagadas: string[]
  fudoError: string | null
}

/** GET /api/contable/ordenes?armar=1 */
export type ParaArmarRespuesta = { disponible: true; proveedores: ProveedorParaPagar[]; conocidos: { cuit: string; nombre: string }[]; fudoError: string | null }

/** GET /api/contable/ordenes?armar=1&cuit= */
export type FacturasRespuesta = { disponible: true; proveedor: ProveedorParaPagar; facturas: FacturaParaPagar[]; fudoError: string | null; hoy: string }
