import type { SupabaseClient } from '@supabase/supabase-js'
import { fudoFetch } from '@/lib/fudoClient'
import { fudoLa24, type CuentaFudo } from '@/lib/fudo/cuenta'
import { diaDeCompra, fetchFudoExpenseCategories, fetchFudoExpensesConMeta } from '@/lib/fudo/expenses'
import { faltaTablaIva, fechaPeriodo } from '@/lib/iva/servidor'
import { periodoAnterior, periodoSiguiente } from '@/lib/iva/reglas'
import { MOTIVO_ES_DE_LA_24, NOMBRE_LOCAL, cruzarCompras, type CompraArca, type CruceMes, type Decision, type GastoFudo, type LocalFudo } from './cruce'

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

/** Gastos de un Fudo (cuenta null = Santa Fe) con la fecha de compra entre desde y hasta */
async function gastosDe(local: LocalFudo, cuenta: CuentaFudo | null, desde: string, hasta: string): Promise<GastoFudo[]> {
  const [{ expenses }, tipos, categorias] = await Promise.all([
    fetchFudoExpensesConMeta(sumarDias(desde, -1), cuenta ? { cuenta } : {}),
    tiposComprobanteFudo(local, cuenta),
    fetchFudoExpenseCategories(cuenta ?? undefined).catch(() => []),
  ])
  const nombreCategoria = new Map(categorias.map((c) => [c.id, c.name]))
  return expenses
    .map((e): GastoFudo => ({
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
    }))
    .filter((g) => g.fecha >= desde && g.fecha <= hasta)
}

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

/** Compras de ARCA (y las cargadas a mano) de esos meses */
async function leerCompras(admin: SupabaseClient, periodos: string[]): Promise<(CompraArca & { periodo: string })[]> {
  const filas: (CompraArca & { periodo: string })[] = []
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await admin
      .from('iva_comprobantes')
      .select('id, periodo, origen, fecha, tipo, tipo_desc, punto_venta, numero, doc_nro, denominacion, total, iva, excluido')
      .eq('libro', 'compras')
      .in('periodo', periodos.map(fechaPeriodo))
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

  // Santa Fe siempre; La 24 si sus credenciales están en el servidor
  const cuentas: { local: LocalFudo; cuenta: CuentaFudo | null }[] = [{ local: 'santa_fe', cuenta: null }]
  if (fudoLa24.configurada()) cuentas.push({ local: 'la_24', cuenta: fudoLa24 })
  const leer = ({ local, cuenta }: (typeof cuentas)[number]) =>
    gastosDe(local, cuenta, desde, hasta).then(
      (gastos) => ({ local, gastos, error: null as string | null }),
      (err: unknown) => ({ local, gastos: [] as GastoFudo[], error: err instanceof Error ? err.message : 'No se pudo leer Fudo' }),
    )

  const [compras, { decisiones, sinTabla }, ...leidos] = await Promise.all([
    leerCompras(admin, periodos),
    leerDecisiones(admin),
    ...cuentas.map(leer),
  ])
  for (const x of leidos) if (x.error) console.error(`[contable/cruce] Fudo de ${NOMBRE_LOCAL[x.local]}:`, x.error)
  const fudo = {
    gastos: leidos.flatMap((x) => x.gastos),
    error: leidos.filter((x) => x.error).map((x) => `${NOMBRE_LOCAL[x.local]}: ${x.error}`).join(' · ') || null,
  }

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
