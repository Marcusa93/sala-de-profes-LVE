// ---------------------------------------------------------------------------
// Libros de IVA — tipos de comprobante y reglas (pedido de Marco, 09/12/2026)
// ---------------------------------------------------------------------------
// Una sola razón social para Santa Fe y la 24: LA VIEJA ESCUELA S.A.S. Los
// comprobantes salen de ARCA (Mis Comprobantes) por CUIT, así que traen los
// dos locales juntos. Lo que separa los locales es el punto de venta.
//
// Reglas que salen de conciliar octubre 2026 contra la DDJJ presentada por el
// estudio (cerró al centavo, ver LEEME de Joaquín del 09/12):
//   - Débito = IVA de lo emitido (facturas y ND − NC) + IVA de las NC de
//     compras ("crédito a restituir": va al débito, no resta del crédito).
//   - Las facturas de compra anuladas con una NC del mismo proveedor (pares)
//     no entran al libro.
//   - Las facturas B y C recibidas no dan crédito fiscal.
//   - A mano: las notas de débito de los bancos (no están en Mis
//     Comprobantes) y las contribuciones de seguridad social del F.931.
// Este archivo no importa nada del servidor: lo usan la API y la pantalla.
// ---------------------------------------------------------------------------

export const CUIT_EMPRESA = '30718913663'
export const RAZON_SOCIAL = 'LA VIEJA ESCUELA S.A.S.'

/** Punto de venta → local (sale del domicilio de cada PV en ARCA, 09/12/2026) */
export const LOCALES_PV: Record<number, string> = {
  1: 'Factura en línea (manual)',
  2: 'Santa Fe',
  3: 'La 24',
}
export const localDePV = (pv: number) => LOCALES_PV[pv] ?? `Punto de venta ${pv}`

export type Libro = 'ventas' | 'compras'
export type Letra = 'A' | 'B' | 'C' | 'M' | 'E' | 'T' | '?'
export type Clase = 'factura' | 'nd' | 'nc' | 'recibo' | 'otro'

type InfoTipo = { desc: string; letra: Letra; clase: Clase }

// Códigos de comprobante de ARCA (tabla de tipos de comprobante).
const TIPOS: Record<number, InfoTipo> = {
  1: { desc: 'Factura A', letra: 'A', clase: 'factura' },
  2: { desc: 'Nota de Débito A', letra: 'A', clase: 'nd' },
  3: { desc: 'Nota de Crédito A', letra: 'A', clase: 'nc' },
  4: { desc: 'Recibo A', letra: 'A', clase: 'recibo' },
  5: { desc: 'Nota de Venta al contado A', letra: 'A', clase: 'factura' },
  6: { desc: 'Factura B', letra: 'B', clase: 'factura' },
  7: { desc: 'Nota de Débito B', letra: 'B', clase: 'nd' },
  8: { desc: 'Nota de Crédito B', letra: 'B', clase: 'nc' },
  9: { desc: 'Recibo B', letra: 'B', clase: 'recibo' },
  10: { desc: 'Nota de Venta al contado B', letra: 'B', clase: 'factura' },
  11: { desc: 'Factura C', letra: 'C', clase: 'factura' },
  12: { desc: 'Nota de Débito C', letra: 'C', clase: 'nd' },
  13: { desc: 'Nota de Crédito C', letra: 'C', clase: 'nc' },
  15: { desc: 'Recibo C', letra: 'C', clase: 'recibo' },
  19: { desc: 'Factura E', letra: 'E', clase: 'factura' },
  20: { desc: 'Nota de Débito E', letra: 'E', clase: 'nd' },
  21: { desc: 'Nota de Crédito E', letra: 'E', clase: 'nc' },
  51: { desc: 'Factura M', letra: 'M', clase: 'factura' },
  52: { desc: 'Nota de Débito M', letra: 'M', clase: 'nd' },
  53: { desc: 'Nota de Crédito M', letra: 'M', clase: 'nc' },
  54: { desc: 'Recibo M', letra: 'M', clase: 'recibo' },
  60: { desc: 'Cta. de Vta. y Líquido Prod. A', letra: 'A', clase: 'factura' },
  61: { desc: 'Cta. de Vta. y Líquido Prod. B', letra: 'B', clase: 'factura' },
  63: { desc: 'Liquidación A', letra: 'A', clase: 'factura' },
  64: { desc: 'Liquidación B', letra: 'B', clase: 'factura' },
  81: { desc: 'Tique Factura A', letra: 'A', clase: 'factura' },
  82: { desc: 'Tique Factura B', letra: 'B', clase: 'factura' },
  83: { desc: 'Tique', letra: 'T', clase: 'factura' },
  110: { desc: 'Tique Nota de Crédito', letra: 'T', clase: 'nc' },
  111: { desc: 'Tique Factura C', letra: 'C', clase: 'factura' },
  112: { desc: 'Tique Nota de Crédito A', letra: 'A', clase: 'nc' },
  113: { desc: 'Tique Nota de Crédito B', letra: 'B', clase: 'nc' },
  114: { desc: 'Tique Nota de Crédito C', letra: 'C', clase: 'nc' },
  115: { desc: 'Tique Nota de Débito A', letra: 'A', clase: 'nd' },
  116: { desc: 'Tique Nota de Débito B', letra: 'B', clase: 'nd' },
  117: { desc: 'Tique Nota de Débito C', letra: 'C', clase: 'nd' },
  118: { desc: 'Tique Factura M', letra: 'M', clase: 'factura' },
  119: { desc: 'Tique Nota de Crédito M', letra: 'M', clase: 'nc' },
  120: { desc: 'Tique Nota de Débito M', letra: 'M', clase: 'nd' },
  201: { desc: 'Factura de Crédito MiPyME A', letra: 'A', clase: 'factura' },
  202: { desc: 'Nota de Débito MiPyME A', letra: 'A', clase: 'nd' },
  203: { desc: 'Nota de Crédito MiPyME A', letra: 'A', clase: 'nc' },
  206: { desc: 'Factura de Crédito MiPyME B', letra: 'B', clase: 'factura' },
  207: { desc: 'Nota de Débito MiPyME B', letra: 'B', clase: 'nd' },
  208: { desc: 'Nota de Crédito MiPyME B', letra: 'B', clase: 'nc' },
  211: { desc: 'Factura de Crédito MiPyME C', letra: 'C', clase: 'factura' },
  212: { desc: 'Nota de Débito MiPyME C', letra: 'C', clase: 'nd' },
  213: { desc: 'Nota de Crédito MiPyME C', letra: 'C', clase: 'nc' },
}

/** Datos del tipo; si el código no está en la tabla, se deduce de la descripción de ARCA. */
export function infoTipo(tipo: number, desc?: string | null): InfoTipo {
  const t = TIPOS[tipo]
  if (t) return t
  const d = (desc ?? '').trim()
  const letra = (/\b([ABCEM])$/i.exec(d)?.[1]?.toUpperCase() ?? '?') as Letra
  const n = d.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const clase: Clase = n.includes('credito') && n.includes('nota') ? 'nc' : n.includes('debito') && n.includes('nota') ? 'nd' : n.includes('recibo') ? 'recibo' : n ? 'factura' : 'otro'
  return { desc: d || `Comprobante ${tipo}`, letra, clase }
}

export const esNotaCredito = (tipo: number, desc?: string | null) => infoTipo(tipo, desc).clase === 'nc'

/** Las compras A y M (y los tiques A) dan crédito fiscal; las B, C y demás no. */
export const daCredito = (tipo: number, desc?: string | null) => {
  const l = infoTipo(tipo, desc).letra
  return l === 'A' || l === 'M'
}

/** Signo para sumar: las notas de crédito restan. */
export const signo = (tipo: number, desc?: string | null) => (esNotaCredito(tipo, desc) ? -1 : 1)

export const r2 = (n: number) => Math.round((n + Number.EPSILON) * 100) / 100

/** Alícuotas de IVA posibles, en el orden en que se muestran */
export const ALICUOTAS = [0, 2.5, 5, 10.5, 21, 27] as const

export const PERIODO_RE = /^\d{4}-(0[1-9]|1[0-2])$/
export const MESES_LARGOS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre']
/** '2026-11' → 'noviembre 2026' */
export const nombrePeriodo = (p: string) => `${MESES_LARGOS[Number(p.slice(5, 7)) - 1]} ${p.slice(0, 4)}`
/** '2026-11' → '2026-10' */
export function periodoAnterior(p: string): string {
  const y = Number(p.slice(0, 4)), m = Number(p.slice(5, 7))
  return m === 1 ? `${y - 1}-12` : `${y}-${String(m - 1).padStart(2, '0')}`
}
export function periodoSiguiente(p: string): string {
  const y = Number(p.slice(0, 4)), m = Number(p.slice(5, 7))
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, '0')}`
}
