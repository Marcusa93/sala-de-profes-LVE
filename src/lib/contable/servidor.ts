import type { SupabaseClient } from '@supabase/supabase-js'
import { fudoFetch } from '@/lib/fudoClient'
import { fudoLa24, type CuentaFudo } from '@/lib/fudo/cuenta'
import { diaDeCompra, fetchFudoExpenseCategories, fetchFudoExpensesConMeta } from '@/lib/fudo/expenses'
import { faltaTablaIva, fechaPeriodo } from '@/lib/iva/servidor'
import { periodoAnterior, periodoSiguiente } from '@/lib/iva/reglas'
import { MOTIVO_ES_DE_LA_24, NOMBRE_LOCAL, cruzarCompras, type CompraArca, type CruceMes, type Decision, type GastoFudo, type LocalFudo } from './cruce'
import type { GastoConPagos } from './cuentas'

// ---------------------------------------------------------------------------
// Cruce de compras ARCA ↔ Fudo — lado servidor
// ---------------------------------------------------------------------------
// El Fudo de Santa Fe (lib/fudoClient) y, si sus credenciales están en el
// servidor, el de La 24 (lib/fudo/cuenta, solo lectura). Los gastos de los
// dos van a la misma lista, cada uno con su local.
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const ultimoDia = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10)

// Tipos de comprobante de cada Fudo (Factura A, Remito…): cambian muy poco
const tiposCache = new Map<LocalFudo, { at: number; tipos: Map<string, string> }>()
async function tiposComprobanteFudo(local: LocalFudo, cuenta: CuentaFudo | null): Promise<Map<string, string>> {
  const guardado = tiposCache.get(local)
  if (guardado && Date.now() - guardado.at < 6 * 3600_000) return guardado.tipos
  try {
    const url = '/receipt-types?page[size]=100'
    type Tipos = { data?: { id: string; attributes?: { name?: unknown } }[] }
    const r = cuenta ? await cuenta.fetch<Tipos>(url) : await fudoFetch<Tipos>(url)
    const tipos = new Map((r.data ?? []).filter((t) => typeof t.attributes?.name === 'string').map((t) => [t.id, String(t.attributes!.name)]))
    tiposCache.set(local, { at: Date.now(), tipos })
    return tipos
  } catch (err) {
    // Sin tipos el cruce igual anda: las facturas se reconocen por el número
    console.warn(`[contable/cruce] no se pudieron leer los tipos de comprobante del Fudo de ${NOMBRE_LOCAL[local]}:`, err instanceof Error ? err.message : err)
    return new Map()
  }
}

// Medios de pago de cada Fudo: nombre y cuáles son «Cta. Cte.» (deuda, no pago)
const mediosCache = new Map<LocalFudo, { at: number; nombre: Map<string, string>; ctaCte: Set<string> }>()
async function mediosFudo(local: LocalFudo, cuenta: CuentaFudo | null) {
  const guardado = mediosCache.get(local)
  if (guardado && Date.now() - guardado.at < 6 * 3600_000) return guardado
  type Medios = { data?: { id: string; attributes?: { name?: unknown; kind?: unknown } }[] }
  const url = '/payment-methods?page[size]=100&fields[paymentMethod]=name,kind'
  const r = cuenta ? await cuenta.fetch<Medios>(url) : await fudoFetch<Medios>(url)
  const nombre = new Map<string, string>()
  const ctaCte = new Set<string>()
  for (const m of r.data ?? []) {
    nombre.set(m.id, String(m.attributes?.name ?? m.id))
    if (m.attributes?.kind === 'HOUSE-ACCOUNT') ctaCte.add(m.id)
  }
  const x = { at: Date.now(), nombre, ctaCte }
  mediosCache.set(local, x)
  return x
}

/** Un gasto de Fudo para el cruce y para las cuentas corrientes */
export type GastoLeido = { gasto: GastoFudo; conPagos: GastoConPagos }
export type FudoLeido = { local: LocalFudo; gastos: GastoLeido[]; error: string | null }

const diaAR = (iso: string) => new Date(iso).toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })

/** Gastos de un Fudo (cuenta null = Santa Fe) cargados desde ese día */
async function gastosDe(local: LocalFudo, cuenta: CuentaFudo | null, desde: string): Promise<GastoLeido[]> {
  const [{ expenses }, tipos, categorias, medios] = await Promise.all([
    fetchFudoExpensesConMeta(sumarDias(desde, -1), cuenta ? { cuenta } : {}),
    tiposComprobanteFudo(local, cuenta),
    fetchFudoExpenseCategories(cuenta ?? undefined).catch(() => []),
    mediosFudo(local, cuenta).catch(() => null),
  ])
  const nombreCategoria = new Map(categorias.map((c) => [c.id, c.name]))
  return expenses.map((e): GastoLeido => {
    const gasto: GastoFudo = {
      local,
      id: e.id,
      proveedorId: e.providerId,
      proveedor: e.provider,
      fecha: diaDeCompra(e),
      numero: e.numero,
      tipo: e.tipoComprobanteId ? tipos.get(e.tipoComprobanteId) ?? null : null,
      total: e.montoGasto,
      categoria: e.categoriaId ? nombreCategoria.get(e.categoriaId) ?? null : null,
      descripcion: e.descripcion,
    }
    // Sin la lista de medios no se puede separar la «Cta. Cte.»: los pagos no se usan
    const ctaCte = (id: string | null) => !medios || (id != null && medios.ctaCte.has(id))
    return {
      gasto,
      conPagos: {
        local,
        id: e.id,
        proveedorId: e.providerId,
        proveedor: e.provider,
        fecha: gasto.fecha,
        numero: e.numero,
        total: e.montoGasto,
        pagos: e.pagos
          .filter((x) => !ctaCte(x.paymentMethodId) && x.createdAt)
          .map((x) => ({ fecha: diaAR(x.createdAt), importe: x.amount, medio: (x.paymentMethodId && medios?.nombre.get(x.paymentMethodId)) || 'Pago' })),
        // Como lo da Fudo: al pagar una parte puede borrar el movimiento de Cta. Cte. (La 24, #707)
        sinPagar: !!medios && e.status !== 'PAID',
      },
    }
  })
}

/**
 * Los gastos de cada Fudo: Santa Fe siempre y La 24 si sus credenciales están
 * en el servidor. Un Fudo que no responde vuelve con su error y sin gastos.
 */
export async function leerFudo(desde: string): Promise<FudoLeido[]> {
  const cuentas: { local: LocalFudo; cuenta: CuentaFudo | null }[] = [{ local: 'santa_fe', cuenta: null }]
  if (fudoLa24.configurada()) cuentas.push({ local: 'la_24', cuenta: fudoLa24 })
  const leidos = await Promise.all(cuentas.map(({ local, cuenta }) =>
    gastosDe(local, cuenta, desde).then(
      (gastos): FudoLeido => ({ local, gastos, error: null }),
      (err: unknown): FudoLeido => ({ local, gastos: [], error: err instanceof Error ? err.message : 'No se pudo leer Fudo' }),
    ),
  ))
  for (const x of leidos) if (x.error) console.error(`[contable] Fudo de ${NOMBRE_LOCAL[x.local]}:`, x.error)
  return leidos
}

export const erroresFudo = (leidos: FudoLeido[]) => leidos.filter((x) => x.error).map((x) => `${NOMBRE_LOCAL[x.local]}: ${x.error}`).join(' · ') || null

/** Lo que decidió una persona. Sin la tabla (falta la migración), nada. */
export async function leerDecisiones(admin: SupabaseClient): Promise<{ decisiones: Decision[]; sinTabla: boolean }> {
  const decisiones: Decision[] = []
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await admin
      .from('contable_cruce_fudo')
      .select('id, tipo, comprobante_id, fudo_local, fudo_expense_id, cuit, motivo')
      .order('created_at')
      .range(desde, desde + 999)
    if (error) {
      if (faltaTablaIva(error)) return { decisiones: [], sinTabla: true }
      throw error
    }
    decisiones.push(...((data ?? []) as Decision[]))
    if ((data ?? []).length < 1000) break
  }
  return { decisiones, sinTabla: false }
}

/** Compras de ARCA (y las cargadas a mano en IVA) de esos meses, o con fecha desde ese día */
export async function leerCompras(admin: SupabaseClient, filtro: { periodos: string[] } | { desdeFecha: string }): Promise<(CompraArca & { periodo: string })[]> {
  const filas: (CompraArca & { periodo: string })[] = []
  for (let desde = 0; ; desde += 1000) {
    const consulta = admin
      .from('iva_comprobantes')
      .select('id, periodo, origen, fecha, tipo, tipo_desc, punto_venta, numero, doc_nro, denominacion, total, iva, excluido')
      .eq('libro', 'compras')
    const { data, error } = await ('periodos' in filtro ? consulta.in('periodo', filtro.periodos.map(fechaPeriodo)) : consulta.gte('fecha', filtro.desdeFecha))
      .order('fecha')
      .order('id')
      .range(desde, desde + 999)
    if (error) throw error
    for (const d of (data ?? []) as Record<string, unknown>[]) {
      filas.push({
        id: String(d.id),
        periodo: String(d.periodo).slice(0, 7),
        origen: d.origen === 'manual' ? 'manual' : 'arca',
        fecha: String(d.fecha),
        tipo: Number(d.tipo),
        tipo_desc: String(d.tipo_desc ?? ''),
        punto_venta: Number(d.punto_venta),
        numero: Number(d.numero),
        doc_nro: String(d.doc_nro ?? ''),
        denominacion: (d.denominacion as string | null) ?? null,
        total: Number(d.total),
        iva: Number(d.iva),
        excluido: (d.excluido as string | null) ?? null,
      })
    }
    if ((data ?? []).length < 1000) break
  }
  return filas
}

/**
 * El cruce del mes. Se cruzan también el mes de antes y el de después (lo que
 * esté cargado): una factura de fin de mes a veces se carga en Fudo el mes
 * siguiente. Las listas son solo del mes.
 */
export async function armarCruce(admin: SupabaseClient, periodo: string): Promise<CruceMes> {
  const periodos = [periodoAnterior(periodo), periodo, periodoSiguiente(periodo)]
  const desde = sumarDias(`${periodos[0]}-01`, -15)
  const hasta = sumarDias(ultimoDia(periodos[2]), 15)

  const [compras, { decisiones, sinTabla }, fudoLeido] = await Promise.all([
    leerCompras(admin, { periodos }),
    leerDecisiones(admin),
    leerFudo(desde),
  ])
  const enRango = (g: GastoFudo) => g.fecha >= desde && g.fecha <= hasta
  const leidos = fudoLeido.map((x) => ({ local: x.local, error: x.error, gastos: x.gastos.map((y) => y.gasto).filter(enRango) }))
  const fudo = { gastos: leidos.flatMap((x) => x.gastos), error: erroresFudo(fudoLeido) }

  // Un Fudo que no respondió no cuenta como leído (sus compras no se dan por faltantes de otro)
  const locales: LocalFudo[] = leidos.filter((x) => !x.error).map((x) => x.local)
  // Lo marcado «Es de la 24» era para esperar su Fudo: con él, se cruza
  const vigentes = locales.includes('la_24')
    ? decisiones.filter((d) => !(d.tipo === 'arca_sin_fudo' && d.motivo === MOTIVO_ES_DE_LA_24))
    : decisiones
  const resultado = cruzarCompras({
    compras,
    gastos: fudo.gastos,
    decisiones: vigentes,
    compraDelMes: (c) => (c as CompraArca & { periodo: string }).periodo === periodo,
    gastoDelMes: (g) => g.fecha.startsWith(periodo),
  })

  return {
    disponible: true,
    periodo,
    locales,
    comprasDelMes: compras.filter((c) => c.periodo === periodo).length,
    gastosDelMes: fudo.gastos.filter((g) => g.fecha.startsWith(periodo)).length,
    gastosPorLocal: Object.fromEntries(leidos.filter((x) => !x.error).map((x) => [x.local, x.gastos.filter((g) => g.fecha.startsWith(periodo)).length])),
    fudoError: fudo.error,
    sinTabla,
    ...resultado,
  }
}
