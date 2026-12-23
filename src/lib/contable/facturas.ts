import type { GastoFudo, LocalFudo } from './cruce'
import type { GastoConPagos } from './cuentas'
import { estadoFactura, type Cobertura } from './ordenes'

// ---------------------------------------------------------------------------
// Facturas de proveedores cargadas en Fudo, de los dos locales (Joaquín, 22/12)
// ---------------------------------------------------------------------------
// Una sola lista del mes con las compras de Santa Fe y de La 24: qué se compró,
// a quién y si está pagado. No espera el archivo de ARCA (ese cruce está en
// Impositivo). Este archivo no importa nada del servidor.
// ---------------------------------------------------------------------------

/** pagada · debe (falta todo o una parte) · sin_dato (Fudo no dice con qué se pagó) */
export type EstadoFacturaFudo = 'pagada' | 'debe' | 'sin_dato'

export type FacturaFudo = {
  local: LocalFudo
  id: string
  fecha: string
  proveedor: string | null
  /** «Factura A», «Remito»… o null si se cargó sin comprobante */
  tipo: string | null
  numero: string | null
  categoria: string | null
  descripcion: string | null
  total: number
  pagado: number
  estado: EstadoFacturaFudo
}

export type FacturasMes = {
  disponible: true
  periodo: string
  facturas: FacturaFudo[]
  /** Los locales cuyo Fudo se pudo leer */
  locales: LocalFudo[]
  /** La 24 no está conectada en este servidor */
  faltaLa24: boolean
  fudoError: string | null
}

export function armarFactura(gasto: GastoFudo, conPagos: GastoConPagos, cobertura: Cobertura | undefined): FacturaFudo {
  const enFudo = conPagos.pagos.reduce((s, p) => s + p.importe, 0)
  const { pagado } = estadoFactura(gasto.total, enFudo, cobertura)
  const completa = pagado >= gasto.total - 0.01
  return {
    local: gasto.local,
    id: gasto.id,
    fecha: gasto.fecha,
    proveedor: gasto.proveedor,
    tipo: gasto.tipo,
    numero: gasto.numero,
    categoria: gasto.categoria,
    descripcion: gasto.descripcion,
    total: gasto.total,
    pagado,
    estado: completa ? 'pagada' : conPagos.sinPagar || pagado > 0.01 ? 'debe' : 'sin_dato',
  }
}

export const loQueFalta = (f: FacturaFudo) => (f.estado === 'debe' ? Math.round((f.total - f.pagado) * 100) / 100 : 0)

/** ¿Es una factura (A, B, C…)? Los remitos, recibos y lo cargado sin comprobante, no */
export const esFactura = (f: Pick<FacturaFudo, 'tipo'>) => !!f.tipo && /^factura/i.test(f.tipo.trim())

export type FiltroFacturas = { que: 'todas' | 'facturas' | 'debe'; texto: string }

const llano = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase()

export function filtrarFacturas(facturas: FacturaFudo[], f: FiltroFacturas): FacturaFudo[] {
  const q = llano(f.texto.trim())
  return facturas.filter((x) =>
    (f.que === 'todas' || (f.que === 'facturas' ? esFactura(x) : x.estado === 'debe'))
    && (!q || llano([x.proveedor, x.numero, x.categoria, x.descripcion, x.id].filter(Boolean).join(' ')).includes(q)))
}

export const sumarFacturas = (xs: FacturaFudo[]) => ({
  cantidad: xs.length,
  total: Math.round(xs.reduce((s, x) => s + x.total, 0) * 100) / 100,
  debe: Math.round(xs.reduce((s, x) => s + loQueFalta(x), 0) * 100) / 100,
})

export type ProveedorFacturas = {
  /** Local y nombre sin acentos ni mayúsculas: cada Fudo tiene su propia lista de proveedores */
  clave: string
  nombre: string
  facturas: FacturaFudo[]
  cantidad: number
  total: number
  debe: number
}

/** Las compras juntas por proveedor: primero al que más se le debe y después por lo comprado */
export function agruparPorProveedor(facturas: FacturaFudo[]): ProveedorFacturas[] {
  const grupos = new Map<string, FacturaFudo[]>()
  for (const f of facturas) {
    const clave = `${f.local}:${llano(f.proveedor ?? '').replace(/\s+/g, ' ').trim()}`
    const grupo = grupos.get(clave)
    if (grupo) grupo.push(f)
    else grupos.set(clave, [f])
  }
  return [...grupos]
    .map(([clave, fs]) => ({ clave, nombre: fs[0].proveedor?.trim() || 'Sin proveedor', facturas: fs, ...sumarFacturas(fs) }))
    .sort((a, b) => b.debe - a.debe || b.total - a.total || a.nombre.localeCompare(b.nombre, 'es'))
}
