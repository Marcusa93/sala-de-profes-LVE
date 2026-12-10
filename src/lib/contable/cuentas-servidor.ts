import type { SupabaseClient } from '@supabase/supabase-js'
import { faltaTablaIva } from '@/lib/iva/servidor'
import { cruzarCompras } from './cruce'
import { SALDO_AL_INICIAL, armarCuentas, type CuentasRespuesta, type DetalleRespuesta, type MovimientoManual, type ProveedorGuardado } from './cuentas'
import { erroresFudo, leerCompras, leerDecisiones, leerFudo } from './servidor'

// ---------------------------------------------------------------------------
// Cuentas corrientes de proveedores — lado servidor (lib/contable/cuentas)
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const num = (v: unknown) => (v == null ? null : Number(v))

export const MENSAJE_FALTA_TABLA_CUENTAS = 'Falta correr la migración 20261221_contable_cuentas_corrientes.sql en la base de Santa Fe.'

async function leerGuardados(admin: SupabaseClient): Promise<{ guardados: ProveedorGuardado[]; manuales: MovimientoManual[]; sinTabla: boolean }> {
  const [prov, movs] = await Promise.all([
    admin.from('contable_proveedores').select('cuit, nombre, en_cuenta_corriente, saldo_inicial, saldo_al, fudo_vinculados, fudo_excluidos, nota'),
    admin.from('contable_movimientos').select('id, cuit, tipo, fecha, importe, medio, cuenta, numero, fecha_cobro, nota').order('fecha').limit(10000),
  ])
  if (prov.error || movs.error) {
    const err = prov.error ?? movs.error
    if (faltaTablaIva(err)) return { guardados: [], manuales: [], sinTabla: true }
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
    manuales: ((movs.data ?? []) as Record<string, unknown>[]).map((d) => ({
      id: String(d.id),
      cuit: String(d.cuit),
      tipo: d.tipo === 'ajuste' ? 'ajuste' : 'pago',
      fecha: String(d.fecha).slice(0, 10),
      importe: Number(d.importe),
      medio: (d.medio as MovimientoManual['medio']) ?? null,
      cuenta: (d.cuenta as string | null) ?? null,
      numero: (d.numero as string | null) ?? null,
      fecha_cobro: d.fecha_cobro ? String(d.fecha_cobro).slice(0, 10) : null,
      nota: (d.nota as string | null) ?? null,
    })),
    sinTabla: false,
  }
}

/**
 * Todas las cuentas. Para saber qué proveedor de Fudo es qué CUIT se cruzan
 * las compras de ARCA de los últimos meses con los gastos de Fudo (lo mismo
 * que la pestaña «Cruce con Fudo», con lo que unió una persona).
 */
async function calcular(admin: SupabaseClient) {
  const { guardados, manuales, sinTabla } = await leerGuardados(admin)
  const inicio = guardados.reduce((min, g) => (g.saldo_al < min ? g.saldo_al : min), SALDO_AL_INICIAL)
  const [compras, { decisiones }, fudo] = await Promise.all([
    leerCompras(admin, { desdeFecha: sumarDias(inicio, -120) }),
    leerDecisiones(admin),
    // Pagos de ahora de gastos cargados hace meses: se leen gastos de bastante antes
    leerFudo(sumarDias(inicio, -150)),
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
  for (const x of cruce.cruzadas) for (const g of x.gastos) cuitPorGasto[`${g.local}:${g.id}`] = x.compra.doc_nro
  const aprendidos = Object.fromEntries(Object.entries(cruce.proveedores).map(([k, v]) => [k, v.cuit]))

  const resultado = armarCuentas({ guardados, manuales, compras, gastos: gastos.map((g) => g.conPagos), aprendidos, cuitPorGasto })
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
