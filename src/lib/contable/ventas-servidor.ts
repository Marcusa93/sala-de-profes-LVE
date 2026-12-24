import * as XLSX from 'xlsx'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fudoFetch } from '@/lib/fudoClient'
import { fudoLa24, type CuentaFudo } from '@/lib/fudo/cuenta'
import { fechaOperativa } from '@/lib/attendance/jornada'
import { infoTipo, nombrePeriodo, r2, signo } from '@/lib/iva/reglas'
import { leerComprobantes, leerPeriodo } from '@/lib/iva/servidor'
import { NOMBRE_LOCAL, type LocalFudo } from './cruce'
import { descargar, fechaAR, hoja, type Celda } from './excel'
import { NOMBRE_CANAL, canalDeVenta, cruzarLocal, facturacionDe, otrosPuntosDeVenta, type ComprobanteVenta, type VentaFudo, type VentasDelDia, type VentasRespuesta } from './ventas'

// ---------------------------------------------------------------------------
// Contable · Ventas — lado servidor
// ---------------------------------------------------------------------------
// Ventas cerradas de cada Fudo en el mes, con sus pagos (Santa Fe siempre; La
// 24 si sus credenciales están en el servidor), y los comprobantes emitidos de
// ARCA que ya se subieron en Impositivo. El cruce está en lib/contable/ventas.
// ---------------------------------------------------------------------------

type Fila = { type: string; id: string; attributes?: Record<string, unknown>; relationships?: Record<string, { data?: unknown }> }
type Pagina = { data?: Fila[]; included?: Fila[] }

const TAM_PAGINA = 200
/** 200 ventas por página: alcanza para unas 12.000 ventas en el mes */
const MAX_PAGINAS = 60
const HORA = 3_600_000

/** 'AAAA-MM' → primer instante del primer día operativo y último del último (06:00 AR = 09:00 UTC) */
function rangoDelMes(periodo: string): { desde: string; hasta: string } {
  const y = Number(periodo.slice(0, 4)), m = Number(periodo.slice(5, 7))
  const desde = `${periodo}-01T09:00:00Z`
  const finMes = Date.UTC(y, m, 1, 9, 0, 0) - 1000
  return { desde, hasta: new Date(finMes).toISOString().slice(0, 19) + 'Z' }
}

const ids = (rel: { data?: unknown } | undefined): string[] => {
  const d = rel?.data
  if (Array.isArray(d)) return d.map((x) => String((x as { id?: unknown }).id))
  if (d && typeof d === 'object') return [String((d as { id?: unknown }).id)]
  return []
}

/** Un comprobante de Fudo, si ARCA lo aceptó: los rechazados o sin CAE no valen */
function comprobanteDe(doc: Fila | undefined): ComprobanteVenta | null {
  const a = doc?.attributes ?? {}
  const p = (a.printData ?? {}) as Record<string, unknown>
  if (a.status !== 'ACCEPTED' || !p.cae) return null
  const tipo = Number(p.typeCode ?? 0)
  return {
    tipo,
    desc: infoTipo(tipo, String(p.type ?? '').replace(/_/g, ' ')).desc,
    pv: Number(p.pointOfSale ?? 0),
    numero: Number(p.number ?? a.number ?? 0),
    fecha: String(p.date ?? '').slice(0, 10),
    total: Number(a.grandTotal ?? p.total ?? 0),
    iva: Number(a.taxAmount ?? p.ivaAmount ?? 0),
    cae: String(p.cae),
  }
}

// Un mes cerrado casi no cambia: se guarda unas horas. El mes en curso, minutos.
const cache = new Map<string, { at: number; ventas: VentaFudo[] }>()

/** Las ventas cerradas de un Fudo en el mes, cada una con su día operativo, su canal, sus pagos y sus comprobantes */
export async function ventasFudoDelMes(local: LocalFudo, cuenta: CuentaFudo | null, periodo: string, enCurso: boolean): Promise<VentaFudo[]> {
  const clave = `${local}:${periodo}`
  const guardado = cache.get(clave)
  if (guardado && Date.now() - guardado.at < (enCurso ? 0.1 : 6) * HORA) return guardado.ventas

  const { desde, hasta } = rangoDelMes(periodo)
  const filtro = encodeURIComponent(`and(gte.${desde},lte.${hasta})`)
  const pedir = <T,>(url: string) => (cuenta ? cuenta.fetch<T>(url) : fudoFetch<T>(url))
  const ventas: VentaFudo[] = []
  let completo = false
  for (let n = 1; n <= MAX_PAGINAS; n++) {
    const r = await pedir<Pagina>(
      `/sales?filter[createdAt]=${filtro}&include=payments.paymentMethod,items.product.productCategory,commercialDocuments&sort=createdAt&page[size]=${TAM_PAGINA}&page[number]=${n}`,
    )
    const incluidos = new Map((r.included ?? []).map((x) => [`${x.type}|${x.id}`, x]))
    for (const s of r.data ?? []) {
      const a = s.attributes ?? {}
      if (a.saleState !== 'CLOSED') continue
      const creada = typeof a.createdAt === 'string' ? Date.parse(a.createdAt) : NaN
      if (Number.isNaN(creada)) continue
      const pagos: VentaFudo['pagos'] = []
      for (const id of ids(s.relationships?.payments)) {
        const p = incluidos.get(`Payment|${id}`)
        if (!p || p.attributes?.canceled) continue
        const medioId = ids(p.relationships?.paymentMethod)[0]
        const medio = medioId ? incluidos.get(`PaymentMethod|${medioId}`) : undefined
        pagos.push({ medio: String(medio?.attributes?.name ?? 'Sin medio'), importe: Number(p.attributes?.amount ?? 0) })
      }
      const categorias: string[] = []
      for (const id of ids(s.relationships?.items)) {
        const item = incluidos.get(`Item|${id}`)
        if (!item || item.attributes?.canceled) continue
        const producto = incluidos.get(`Product|${ids(item.relationships?.product)[0]}`)
        const categoria = incluidos.get(`ProductCategory|${ids(producto?.relationships?.productCategory)[0]}`)
        if (categoria) categorias.push(String(categoria.attributes?.name ?? ''))
      }
      ventas.push({
        id: s.id,
        abierta: new Date(creada - 3 * HORA).toISOString().slice(0, 16).replace('T', ' '),
        dia: fechaOperativa(new Date(creada)),
        canal: canalDeVenta({ saleType: String(a.saleType ?? ''), medios: pagos.map((p) => p.medio), categorias }),
        total: Number(a.total ?? 0),
        pagos,
        comprobantes: ids(s.relationships?.commercialDocuments).flatMap((id) => comprobanteDe(incluidos.get(`CommercialDocument|${id}`)) ?? []),
      })
    }
    if ((r.data ?? []).length < TAM_PAGINA) {
      completo = true
      break
    }
  }
  if (!completo) throw new Error(`Hay más de ${TAM_PAGINA * MAX_PAGINAS} ventas en el mes: no se leyeron todas`)
  cache.set(clave, { at: Date.now(), ventas })
  return ventas
}

/** El mes de hoy, hora de Argentina */
const mesDeHoy = () => new Date(Date.now() - 3 * HORA).toISOString().slice(0, 7)

type VentasLeidas = { local: LocalFudo; ventas: VentaFudo[]; error: string | null }

/** Las ventas del mes de los dos locales. Si un Fudo no responde, lo dice y sigue con el otro */
async function leerVentas(periodo: string): Promise<VentasLeidas[]> {
  const enCurso = periodo >= mesDeHoy()
  const leer = (local: LocalFudo, cuenta: CuentaFudo | null): Promise<VentasLeidas> =>
    ventasFudoDelMes(local, cuenta, periodo, enCurso).then(
      (ventas) => ({ local, ventas, error: null }),
      (err: unknown) => {
        console.error(`[contable/ventas] Fudo de ${NOMBRE_LOCAL[local]}:`, err instanceof Error ? err.message : err)
        return { local, ventas: [], error: err instanceof Error ? err.message : 'No se pudo leer Fudo' }
      },
    )
  return Promise.all([
    leer('santa_fe', null),
    fudoLa24.configurada()
      ? leer('la_24', fudoLa24)
      : { local: 'la_24' as const, ventas: [], error: 'El Fudo de La 24 no está conectado en este servidor' },
  ])
}

export async function armarVentas(admin: SupabaseClient, periodo: string): Promise<VentasRespuesta> {
  const [fila, comprobantes, leidos] = await Promise.all([
    leerPeriodo(admin, periodo),
    leerComprobantes(admin, periodo, 'ventas'),
    leerVentas(periodo),
  ])

  const validos = comprobantes.filter((c) => c.excluido == null)
  const locales = leidos.map((x) => cruzarLocal({ local: x.local, periodo, ventas: x.ventas, comprobantes: validos, error: x.error }))
  return {
    disponible: true,
    periodo,
    arcaCargado: !!fila?.archivo_emitidos,
    locales,
    otrosPV: otrosPuntosDeVenta(validos),
    enCurso: periodo >= mesDeHoy(),
  }
}

/** Las ventas de un día en un local, con el comprobante de cada una */
export async function ventasDelDia(local: LocalFudo, dia: string): Promise<VentasDelDia> {
  const leido = (await leerVentas(dia.slice(0, 7))).find((x) => x.local === local)
  if (!leido || leido.error) throw new Error(leido?.error ?? 'No se pudo leer Fudo')
  return { local, dia, ventas: leido.ventas.filter((v) => v.dia === dia).sort((a, b) => a.abierta.localeCompare(b.abierta)) }
}

/** Excel del mes: con y sin comprobante por día y sucursal, y cada venta con su comprobante */
export async function excelVentas(periodo: string) {
  const leidos = await leerVentas(periodo)
  const avisos = leidos.filter((x) => x.error).map((x): Celda[] => [`Ojo: falta ${NOMBRE_LOCAL[x.local]}. ${x.error}`])
  const fila = (ventas: VentaFudo[]): Celda[] => {
    const f = facturacionDe(ventas)
    return [ventas.length, f.conVentas, f.sinVentas, r2(ventas.reduce((n, v) => n + v.total, 0)), f.con, f.sin, r2(f.con - f.iva), f.iva]
  }
  const conVentas = leidos.filter((x) => x.ventas.length)

  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, hoja([
    [`Ventas con y sin comprobante · ${nombrePeriodo(periodo)}`],
    ['Sale de Fudo. El día va de 06:00 a 05:59.'],
    ...avisos,
    [],
    ['Fecha', 'Sucursal', 'Ventas', 'Con comprobante', 'Sin comprobante', 'Vendido', 'Facturado', 'Sin facturar', 'Neto facturado', 'IVA facturado'],
    ...conVentas.flatMap((x) => [...new Set(x.ventas.map((v) => v.dia))].sort().map((dia): Celda[] =>
      [fechaAR(dia), NOMBRE_LOCAL[x.local], ...fila(x.ventas.filter((v) => v.dia === dia))])),
    [],
    ...conVentas.map((x): Celda[] => ['TOTAL', NOMBRE_LOCAL[x.local], ...fila(x.ventas)]),
    ...(conVentas.length > 1 ? [['TOTAL', 'Las dos', ...fila(conVentas.flatMap((x) => x.ventas))]] : []),
  ], [12, 14, 9, 17, 17, 16, 16, 16, 16, 16], 5), 'Por día')

  XLSX.utils.book_append_sheet(wb, hoja([
    ['Fecha', 'Hora', 'Sucursal', 'Venta de Fudo', 'Canal', 'Medio de pago', 'Comprobante', 'Punto de venta', 'Número', 'CAE', 'Fecha del comprobante', 'Vendido', 'Facturado', 'Neto facturado', 'IVA facturado'],
    ...conVentas.flatMap((x) => [...x.ventas].sort((a, b) => a.abierta.localeCompare(b.abierta)).flatMap((v): Celda[][] => {
      const base = [fechaAR(v.dia), v.abierta.slice(11), NOMBRE_LOCAL[x.local], v.id, NOMBRE_CANAL[v.canal], [...new Set(v.pagos.map((p) => p.medio))].join(' + ')]
      if (!v.comprobantes.length) return [[...base, 'Sin comprobante', null, null, null, null, r2(v.total), 0, 0, 0]]
      // Con más de un comprobante (una nota de crédito), lo vendido va solo en el primer renglón: así la columna suma bien
      return v.comprobantes.map((c, i): Celda[] => {
        const s = signo(c.tipo, c.desc)
        return [...base, c.desc, c.pv, c.numero, c.cae, fechaAR(c.fecha), i ? null : r2(v.total), r2(s * c.total), r2(s * (c.total - c.iva)), r2(s * c.iva)]
      })
    })),
  ], [12, 7, 11, 13, 11, 20, 16, 14, 10, 17, 20, 14, 14, 14, 14], 11), 'Cada venta')
  return descargar(wb, `Ventas_y_comprobantes_${periodo}`)
}
