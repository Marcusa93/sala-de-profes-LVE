import type { SupabaseClient } from '@supabase/supabase-js'
import { fudoFetch } from '@/lib/fudoClient'
import { diaDeCompra, fetchFudoExpenseCategories, fetchFudoExpensesConMeta } from '@/lib/fudo/expenses'
import { faltaTablaIva, fechaPeriodo } from '@/lib/iva/servidor'
import { periodoAnterior, periodoSiguiente } from '@/lib/iva/reglas'
import { MOTIVO_ES_DE_LA_24, cruzarCompras, type CompraArca, type CruceMes, type Decision, type GastoFudo, type LocalFudo } from './cruce'

// ---------------------------------------------------------------------------
// Cruce de compras ARCA ↔ Fudo — lado servidor
// ---------------------------------------------------------------------------
// Por ahora solo el Fudo de Santa Fe. Cuando esté el acceso al Fudo de la 24,
// sus gastos se suman a la misma lista con local 'la_24'.
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const ultimoDia = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10)

// Tipos de comprobante de Fudo (Factura A, Remito…): cambian muy poco
let tiposCache: { at: number; tipos: Map<string, string> } | null = null
async function tiposComprobanteFudo(): Promise<Map<string, string>> {
  if (tiposCache && Date.now() - tiposCache.at < 6 * 3600_000) return tiposCache.tipos
  try {
    const r = await fudoFetch<{ data?: { id: string; attributes?: { name?: unknown } }[] }>('/receipt-types?page[size]=100')
    const tipos = new Map((r.data ?? []).filter((t) => typeof t.attributes?.name === 'string').map((t) => [t.id, String(t.attributes!.name)]))
    tiposCache = { at: Date.now(), tipos }
    return tipos
  } catch (err) {
    // Sin tipos el cruce igual anda: las facturas se reconocen por el número
    console.warn('[contable/cruce] no se pudieron leer los tipos de comprobante de Fudo:', err instanceof Error ? err.message : err)
    return new Map()
  }
}

/** Gastos del Fudo de Santa Fe con la fecha de compra entre desde y hasta */
async function gastosSantaFe(desde: string, hasta: string): Promise<GastoFudo[]> {
  // La fecha de compra puede ser hasta 45 días antes de cargarlo (diaDeCompra)
  const [{ expenses }, tipos, categorias] = await Promise.all([
    fetchFudoExpensesConMeta(sumarDias(desde, -1)),
    tiposComprobanteFudo(),
    fetchFudoExpenseCategories().catch(() => []),
  ])
  const nombreCategoria = new Map(categorias.map((c) => [c.id, c.name]))
  return expenses
    .map((e): GastoFudo => ({
      local: 'santa_fe',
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

  const [compras, { decisiones, sinTabla }, fudo] = await Promise.all([
    leerCompras(admin, periodos),
    leerDecisiones(admin),
    gastosSantaFe(desde, hasta).then(
      (gastos) => ({ gastos, error: null as string | null }),
      (err: unknown) => ({ gastos: [] as GastoFudo[], error: err instanceof Error ? err.message : 'No se pudo leer Fudo' }),
    ),
  ])

  const locales: LocalFudo[] = ['santa_fe']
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
    fudoError: fudo.error,
    sinTabla,
    ...resultado,
  }
}
