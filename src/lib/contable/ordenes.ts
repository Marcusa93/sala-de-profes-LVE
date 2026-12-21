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
//
// Anticipos (Joaquín, 21/12): lo que se paga antes de que llegue la factura va
// a «Anticipos a proveedores». Cuando la factura llega, otra orden lo aplica:
// las facturas se pagan con ese anticipo (Proveedores a Anticipos) y con
// plata solo lo que falte. Una factura ya emitida se puede pagar en partes, y
// cada parte baja Proveedores.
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
  /** Lo que suman sus renglones (facturas y anticipo dado) */
  total: number
  /** Lo que se paga con el anticipo a favor del proveedor (sin plata) */
  anticipoAplicado: number
  /** Fecha del asiento que aplica el anticipo (cuando se pagó) */
  anticipoAplicadoEl: string | null
  estado: EstadoOrden
  nota: string | null
  armo: { id: string | null; nombre: string | null; at: string }
  autorizo: { nombre: string | null; at: string } | null
  pago: { nombre: string | null; at: string } | null
  anulo: { nombre: string | null; at: string; motivo: string | null } | null
  lineas: LineaOrden[]
  pagos: PagoOrden[]
}

/** Lo que sale con plata: el total menos el anticipo aplicado */
export const aPagar = (o: Pick<Orden, 'total' | 'anticipoAplicado'>) => Math.round((o.total - o.anticipoAplicado) * 100) / 100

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
 * De los pagos que Fudo tiene de una factura que se pagó (toda o en parte) con
 * órdenes de pago, los que cuentan. Del más viejo al más nuevo: los primeros
 * `pagadoAntes` son los que ya estaban al armar la primera orden y cuentan;
 * los `conOrden` que siguen son el mismo pago de las órdenes, cargado después
 * en Fudo (cambiar la «Cta. Cte.» por el pago real): si se contaran, se pagaría
 * dos veces; lo que pase de ahí se pagó por otro lado y cuenta. Un pago que
 * queda partido vuelve con el importe que cuenta.
 */
export function pagosQueCuentan<T extends { fecha: string; importe: number }>(pagos: T[], pagadoAntes: number, conOrden = Number.POSITIVE_INFINITY): T[] {
  let antes = Math.max(0, pagadoAntes)
  let saltar = Math.max(0, conOrden)
  const quedan: T[] = []
  for (const p of [...pagos].sort((a, b) => a.fecha.localeCompare(b.fecha))) {
    let resto = p.importe
    const ya = Math.min(resto, antes)
    antes -= ya
    resto -= ya
    const repetido = Math.min(resto, saltar)
    saltar -= repetido
    resto -= repetido
    // Un centavo de diferencia con lo de la orden es el mismo pago
    if (repetido > 0 && resto < 0.015) resto = 0
    const cuenta = Math.round((ya + resto) * 100) / 100
    if (cuenta > 0.005) quedan.push(Math.abs(cuenta - p.importe) < 0.005 ? p : { ...p, importe: cuenta })
  }
  return quedan
}

/**
 * Qué parte de cada pago de una orden es anticipo (va a «Anticipos a
 * proveedores», no a «Proveedores»). Los pagos cubren primero las facturas y
 * lo último, el anticipo; del más viejo al más nuevo (y por id si son del
 * mismo día) para que siempre dé lo mismo. Devuelve id → importe de anticipo.
 */
export function repartirAnticipo(pagos: { id: string; fecha: string; importe: number }[], anticipo: number): Record<string, number> {
  const orden = [...pagos].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.id.localeCompare(b.id))
  const total = orden.reduce((s, p) => s + p.importe, 0)
  let facturas = Math.max(0, Math.round((total - anticipo) * 100) / 100)
  const r: Record<string, number> = {}
  for (const p of orden) {
    const aFacturas = Math.min(p.importe, facturas)
    facturas = Math.round((facturas - aFacturas) * 100) / 100
    const ant = Math.round((p.importe - aFacturas) * 100) / 100
    if (ant > 0.005) r[p.id] = ant
  }
  return r
}

/** Una factura de Fudo en órdenes que no están anuladas */
export type Cobertura = {
  /** Sus órdenes, de la más vieja a la más nueva, con lo que paga cada una */
  ordenes: { numero: number; estado: Exclude<EstadoOrden, 'anulada'>; importe: number }[]
  /** Lo que Fudo ya tenía pagado al armar la primera */
  pagadoAntes: number
}

/** Lo que ya pagaron las órdenes pagadas */
export const pagadoConOrden = (c: Cobertura) => Math.round(c.ordenes.reduce((s, o) => s + (o.estado === 'pagada' ? o.importe : 0), 0) * 100) / 100
/** Lo que tienen todas las órdenes (pagadas y por pagar) */
export const enOrdenes = (c: Cobertura) => Math.round(c.ordenes.reduce((s, o) => s + o.importe, 0) * 100) / 100

/**
 * Cuánto está pagado y cuánto se puede poner en una orden nueva de una factura
 * de Fudo. Lo que Fudo sumó después de la primera orden y lo de las órdenes
 * son el mismo pago (se toma el mayor), no dos.
 */
export function estadoFactura(total: number, pagadoFudo: number, c: Cobertura | undefined): { pagado: number; pendiente: number; despues: number } {
  const r2 = (n: number) => Math.round(n * 100) / 100
  if (!c) return { pagado: r2(pagadoFudo), pendiente: r2(Math.max(0, total - pagadoFudo)), despues: 0 }
  const antes = Math.min(c.pagadoAntes, pagadoFudo)
  const despues = r2(pagadoFudo - antes)
  const pagado = r2(antes + Math.max(pagadoConOrden(c), despues))
  return { pagado, pendiente: r2(Math.max(0, total - antes - Math.max(enOrdenes(c), despues))), despues }
}

/** Una factura que se puede poner en una orden */
export type FacturaParaPagar = {
  tipo: 'fudo' | 'arca'
  ref: string
  fecha: string
  detalle: string
  total: number
  /** Lo que ya tiene pagado (Fudo y órdenes pagadas) */
  pagado: number
  /** Lo que se puede poner en una orden nueva (lo que falta, menos lo que ya está en otras) */
  pendiente: number
  /** Lo que Fudo tiene pagado hoy (se guarda en la orden para no contar dos veces) */
  pagadoFudo: number
  /** Está en una orden sin pagar (si es por todo lo que falta, no se puede poner en otra) */
  enOrden: { numero: number; estado: EstadoOrden; importe: number } | null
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
export type FacturasRespuesta = {
  disponible: true
  proveedor: ProveedorParaPagar
  facturas: FacturaParaPagar[]
  /** Anticipo a favor que se puede aplicar (lo dado en órdenes pagadas menos lo ya aplicado o reservado) */
  anticipo: number
  fudoError: string | null
  hoy: string
}
