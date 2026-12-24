import type { SupabaseClient } from '@supabase/supabase-js'
import { fudoFetch } from '@/lib/fudoClient'
import { fudoLa24, type CuentaFudo } from '@/lib/fudo/cuenta'
import { fechaOperativa } from '@/lib/attendance/jornada'
import { leerComprobantes, leerPeriodo } from '@/lib/iva/servidor'
import { NOMBRE_LOCAL, type LocalFudo } from './cruce'
import { canalDeVenta, cruzarLocal, otrosPuntosDeVenta, type VentaFudo, type VentasRespuesta } from './ventas'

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

// Un mes cerrado casi no cambia: se guarda unas horas. El mes en curso, minutos.
const cache = new Map<string, { at: number; ventas: VentaFudo[] }>()

/** Las ventas cerradas de un Fudo en el mes, cada una con su día operativo y sus pagos */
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
      `/sales?filter[createdAt]=${filtro}&include=payments.paymentMethod,items.product.productCategory&sort=createdAt&page[size]=${TAM_PAGINA}&page[number]=${n}`,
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
        dia: fechaOperativa(new Date(creada)),
        canal: canalDeVenta({ saleType: String(a.saleType ?? ''), medios: pagos.map((p) => p.medio), categorias }),
        total: Number(a.total ?? 0),
        pagos,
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

export async function armarVentas(admin: SupabaseClient, periodo: string): Promise<VentasRespuesta> {
  const enCurso = periodo >= mesDeHoy()
  const cuentas: { local: LocalFudo; cuenta: CuentaFudo | null }[] = [{ local: 'santa_fe', cuenta: null }]
  const la24 = fudoLa24.configurada()
  if (la24) cuentas.push({ local: 'la_24', cuenta: fudoLa24 })

  const [fila, comprobantes, leidos] = await Promise.all([
    leerPeriodo(admin, periodo),
    leerComprobantes(admin, periodo, 'ventas'),
    Promise.all(cuentas.map(({ local, cuenta }) =>
      ventasFudoDelMes(local, cuenta, periodo, enCurso).then(
        (ventas) => ({ local, ventas, error: null as string | null }),
        (err: unknown) => {
          console.error(`[contable/ventas] Fudo de ${NOMBRE_LOCAL[local]}:`, err instanceof Error ? err.message : err)
          return { local, ventas: [] as VentaFudo[], error: err instanceof Error ? err.message : 'No se pudo leer Fudo' }
        },
      ),
    )),
  ])

  const validos = comprobantes.filter((c) => c.excluido == null)
  const locales = leidos.map((x) => cruzarLocal({ local: x.local, periodo, ventas: x.ventas, comprobantes: validos, error: x.error }))
  if (!la24) {
    // Sin las credenciales de La 24 se muestra igual lo que facturó su punto de venta
    locales.push(cruzarLocal({ local: 'la_24', periodo, ventas: [], comprobantes: validos, error: 'El Fudo de La 24 no está conectado en este servidor' }))
  }
  return {
    disponible: true,
    periodo,
    arcaCargado: !!fila?.archivo_emitidos,
    locales,
    otrosPV: otrosPuntosDeVenta(validos),
    enCurso,
  }
}
