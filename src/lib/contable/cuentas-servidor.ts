import type { SupabaseClient } from '@supabase/supabase-js'
import { faltaTablaIva } from '@/lib/iva/servidor'
import { cruzarCompras } from './cruce'
import { SALDO_AL_INICIAL, armarCuentas, type CuentasRespuesta, type DetalleRespuesta, type MovimientoManual, type ProveedorGuardado } from './cuentas'
import type { Cobertura } from './ordenes'
import { erroresFudo, leerCompras, leerDecisiones, leerFudo } from './servidor'

// ---------------------------------------------------------------------------
// Cuentas corrientes de proveedores — lado servidor (lib/contable/cuentas)
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const num = (v: unknown) => (v == null ? null : Number(v))

export const MENSAJE_FALTA_TABLA_CUENTAS = 'Falta correr la migración 20261221_contable_cuentas_corrientes.sql en la base de Santa Fe.'

export const MENSAJE_FALTA_CHEQUES = 'Falta correr la migración 20261222_contable_cheques.sql en la base de Santa Fe.'

const COLUMNAS_BASE = 'id, cuit, tipo, fecha, importe, medio, cuenta, numero, fecha_cobro, nota'
const COLUMNAS_MOVIMIENTO = `${COLUMNAS_BASE}, cheque_estado, cheque_debitado_el, cheque_motivo`
/** Con la migración de órdenes de pago (20261229) */
const COLUMNAS_CON_ORDEN = `${COLUMNAS_MOVIMIENTO}, orden_id`
/** Falta una columna: la migración de cheques (20261222) no está corrida */
export const faltaColumna = (err: unknown) => (err as { code?: string } | null)?.code === '42703'

const dia = (v: unknown) => (v ? String(v).slice(0, 10) : null)
export const aMovimiento = (d: Record<string, unknown>): MovimientoManual => ({
  id: String(d.id),
  cuit: String(d.cuit),
  tipo: d.tipo === 'ajuste' ? 'ajuste' : 'pago',
  fecha: String(d.fecha).slice(0, 10),
  importe: Number(d.importe),
  medio: (d.medio as MovimientoManual['medio']) ?? null,
  cuenta: (d.cuenta as string | null) ?? null,
  numero: (d.numero as string | null) ?? null,
  fecha_cobro: dia(d.fecha_cobro),
  nota: (d.nota as string | null) ?? null,
  // Sin la migración de cheques, todos quedan por debitar
  cheque_estado: (d.cheque_estado as MovimientoManual['cheque_estado']) ?? (d.medio === 'cheque' || d.medio === 'echeq' ? 'pendiente' : null),
  cheque_debitado_el: dia(d.cheque_debitado_el),
  cheque_motivo: (d.cheque_motivo as string | null) ?? null,
  orden_id: (d.orden_id as string | null) ?? null,
})

type Guardados = { guardados: ProveedorGuardado[]; manuales: MovimientoManual[]; sinTabla: boolean; sinCheques: boolean }

export async function leerGuardados(admin: SupabaseClient): Promise<Guardados> {
  const movimientos = (columnas: string) => admin.from('contable_movimientos').select(columnas).order('fecha').limit(10000)
  const [prov, primero] = await Promise.all([
    admin.from('contable_proveedores').select('cuit, nombre, en_cuenta_corriente, saldo_inicial, saldo_al, fudo_vinculados, fudo_excluidos, nota'),
    movimientos(COLUMNAS_CON_ORDEN),
  ])
  let movs = primero
  // Sin la migración de órdenes de pago, o tampoco la de cheques
  if (faltaColumna(movs.error)) movs = await movimientos(COLUMNAS_MOVIMIENTO)
  const sinCheques = faltaColumna(movs.error)
  if (sinCheques) movs = await movimientos(COLUMNAS_BASE)
  if (prov.error || movs.error) {
    const err = prov.error ?? movs.error
    if (faltaTablaIva(err)) return { guardados: [], manuales: [], sinTabla: true, sinCheques: true }
    throw err
  }
  return {
    guardados: ((prov.data ?? []) as Record<string, unknown>[]).map((d) => ({
      cuit: String(d.cuit),
      nombre: String(d.nombre),
      en_cuenta_corriente: d.en_cuenta_corriente !== false,
      saldo_inicial: num(d.saldo_inicial),
      saldo_al: String(d.saldo_al ?? SALDO_AL_INICIAL).slice(0, 10),
      fudo_vinculados: (d.fudo_vinculados as string[] | null) ?? [],
      fudo_excluidos: (d.fudo_excluidos as string[] | null) ?? [],
      nota: (d.nota as string | null) ?? null,
    })),
    manuales: ((movs.data ?? []) as unknown as Record<string, unknown>[]).map(aMovimiento),
    sinTabla: false,
    sinCheques,
  }
}

/**
 * Las facturas de Fudo que están en una orden de pago no anulada ('local:id').
 * Sin la migración de órdenes de pago, ninguna.
 */
export async function leerCoberturas(admin: SupabaseClient): Promise<Record<string, Cobertura>> {
  type Fila = { ref: string; pagado_antes: number; importe: number; contable_ordenes_pago: { numero: number; estado: string } }
  const { data, error } = await admin
    .from('contable_orden_lineas')
    .select('ref, pagado_antes, importe, contable_ordenes_pago!inner(numero, estado)')
    .eq('tipo', 'fudo')
    .neq('contable_ordenes_pago.estado', 'anulada')
    .limit(20000)
  if (error) {
    if (faltaTablaIva(error)) return {}
    throw error
  }
  const r: Record<string, Cobertura> = {}
  for (const f of (data ?? []) as unknown as Fila[]) {
    const c = (r[f.ref] ??= { ordenes: [], pagadoAntes: Number(f.pagado_antes) })
    c.ordenes.push({ numero: Number(f.contable_ordenes_pago.numero), estado: f.contable_ordenes_pago.estado as Cobertura['ordenes'][number]['estado'], importe: Number(f.importe) })
    c.pagadoAntes = Math.min(c.pagadoAntes, Number(f.pagado_antes))
  }
  for (const c of Object.values(r)) c.ordenes.sort((x, y) => x.numero - y.numero)
  return r
}

/**
 * Las órdenes pagadas que aplicaron un anticipo a facturas: el asiento
 * Proveedores a Anticipos a proveedores. Sin la migración, ninguna.
 */
export async function leerAnticiposAplicados(admin: SupabaseClient): Promise<{ id: string; numero: number; cuit: string; importe: number; fecha: string }[]> {
  const { data, error } = await admin
    .from('contable_ordenes_pago')
    .select('id, numero, cuit, anticipo_aplicado, anticipo_aplicado_el')
    .eq('estado', 'pagada')
    .gt('anticipo_aplicado', 0)
    .limit(20000)
  if (error) {
    if (faltaTablaIva(error) || error.code === '42703') return []
    throw error
  }
  return ((data ?? []) as { id: string; numero: number; cuit: string; anticipo_aplicado: number; anticipo_aplicado_el: string | null }[])
    .filter((o) => o.anticipo_aplicado_el)
    .map((o) => ({ id: o.id, numero: Number(o.numero), cuit: o.cuit, importe: Number(o.anticipo_aplicado), fecha: String(o.anticipo_aplicado_el).slice(0, 10) }))
}

/**
 * Lo que es anticipo (sin factura todavía) de cada orden de pago pagada:
 * orden_id → importe. Sin la migración de órdenes de pago, nada.
 */
export async function leerAnticipos(admin: SupabaseClient): Promise<Record<string, number>> {
  const { data, error } = await admin
    .from('contable_orden_lineas')
    .select('orden_id, importe, contable_ordenes_pago!inner(estado)')
    .eq('tipo', 'a_cuenta')
    .eq('contable_ordenes_pago.estado', 'pagada')
    .limit(20000)
  if (error) {
    if (faltaTablaIva(error)) return {}
    throw error
  }
  const r: Record<string, number> = {}
  for (const f of (data ?? []) as { orden_id: string; importe: number }[]) r[f.orden_id] = Math.round(((r[f.orden_id] ?? 0) + Number(f.importe)) * 100) / 100
  return r
}

/**
 * Todas las cuentas. Para saber qué proveedor de Fudo es qué CUIT se cruzan
 * las compras de ARCA de los últimos meses con los gastos de Fudo (lo mismo
 * que la pestaña «Cruce con Fudo», con lo que unió una persona).
 */
async function calcular(admin: SupabaseClient) {
  const { guardados, manuales, sinTabla } = await leerGuardados(admin)
  const inicio = guardados.reduce((min, g) => (g.saldo_al < min ? g.saldo_al : min), SALDO_AL_INICIAL)
  const [compras, { decisiones }, fudo, coberturas] = await Promise.all([
    leerCompras(admin, { desdeFecha: sumarDias(inicio, -120) }),
    leerDecisiones(admin),
    // Pagos de ahora de gastos cargados hace meses: se leen gastos de bastante antes
    leerFudo(sumarDias(inicio, -150)),
    leerCoberturas(admin),
  ])
  const gastos = fudo.flatMap((x) => x.gastos)
  const cruce = cruzarCompras({
    compras,
    gastos: gastos.map((g) => g.gasto),
    decisiones,
    compraDelMes: () => true,
    gastoDelMes: () => true,
  })
  const cuitPorGasto: Record<string, string> = {}
  const comprasCruzadas: string[] = []
  for (const x of cruce.cruzadas) {
    comprasCruzadas.push(String(x.compra.id))
    for (const g of x.gastos) cuitPorGasto[`${g.local}:${g.id}`] = x.compra.doc_nro
  }
  const aprendidos = Object.fromEntries(Object.entries(cruce.proveedores).map(([k, v]) => [k, v.cuit]))

  const resultado = armarCuentas({ guardados, manuales, compras, gastos: gastos.map((g) => g.conPagos), aprendidos, cuitPorGasto, comprasCruzadas, coberturas })
  const arcaHasta = compras.filter((c) => c.origen === 'arca').reduce<string | null>((max, c) => (!max || c.fecha > max ? c.fecha : max), null)
  const nombres = new Map<string, string>()
  for (const c of compras) if (!nombres.has(c.doc_nro)) nombres.set(c.doc_nro, c.denominacion ?? c.doc_nro)
  const conocidos = [...nombres].map(([cuit, nombre]) => ({ cuit, nombre })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
  return {
    ...resultado,
    conocidos,
    meta: { arcaHasta, locales: fudo.filter((x) => !x.error).map((x) => x.local), fudoError: erroresFudo(fudo), sinTabla },
  }
}

export async function armarCuentasCorrientes(admin: SupabaseClient): Promise<CuentasRespuesta> {
  const { cuentas, conocidos, meta } = await calcular(admin)
  const enCuenta = cuentas.filter((c) => c.guardado && c.enCuentaCorriente).sort((a, b) => b.saldo - a.saldo || a.nombre.localeCompare(b.nombre, 'es'))
  // El resto: primero los que Fudo tiene en cuenta corriente, después los de más diferencia
  const otros = cuentas
    .filter((c) => !(c.guardado && c.enCuentaCorriente))
    .sort((a, b) => b.sinPagarFudo.total - a.sinPagarFudo.total || Math.abs(b.saldo) - Math.abs(a.saldo))
  return { disponible: true, cuentas: enCuenta, otros, conocidos, ...meta }
}

export async function armarDetalleCuenta(admin: SupabaseClient, cuit: string): Promise<DetalleRespuesta | null> {
  const { detalle, meta } = await calcular(admin)
  const cuenta = detalle(cuit)
  return cuenta ? { disponible: true, cuenta, ...meta } : null
}
