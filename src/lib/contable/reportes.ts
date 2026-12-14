import type { SupabaseClient } from '@supabase/supabase-js'
import { leerCentros, leerCuentas } from './plan-servidor'
import { compararCodigos, r2, type Cuenta } from './plan'
import type { EstadoResultados, FilaResultado } from './automatico'

// ---------------------------------------------------------------------------
// Reportes: sumas por cuenta y centro, saldos y estado de resultados
// ---------------------------------------------------------------------------

type Suma = { cuenta_id: string; centro_costo: string; debe: number; haber: number }

export async function sumas(admin: SupabaseClient, desde: string, hasta: string): Promise<Suma[]> {
  const { data, error } = await admin.rpc('contable_sumas', { p_desde: desde, p_hasta: hasta })
  if (error) throw error
  return ((data ?? []) as Suma[]).map((s) => ({ ...s, debe: Number(s.debe), haber: Number(s.haber) }))
}

export const ultimoDiaMes = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10)
export const mesAnterior = (p: string) => new Date(Date.parse(`${p}-01T12:00:00Z`) - 86_400_000).toISOString().slice(0, 7)

export async function estadoResultados(admin: SupabaseClient, desde: string, hasta: string, datos?: { cuentas: Cuenta[]; centros: { id: string; nombre: string }[] }): Promise<EstadoResultados> {
  const [cuentas, centros, filas] = await Promise.all([
    datos?.cuentas ?? leerCuentas(admin),
    datos?.centros ?? leerCentros(admin),
    sumas(admin, desde, hasta),
  ])
  const porId = new Map(cuentas.map((c) => [c.id, c]))
  const grupos = { ingresos: new Map<string, FilaResultado>(), costos: new Map<string, FilaResultado>(), gastos: new Map<string, FilaResultado>() }
  for (const s of filas) {
    const c = porId.get(s.cuenta_id)
    if (!c) continue
    const rubro = c.codigo.split('.')[0]
    const g = rubro === '4' ? grupos.ingresos : rubro === '5' ? grupos.costos : rubro === '6' ? grupos.gastos : null
    if (!g) continue
    // Ingresos: haber − debe. Costos y gastos: debe − haber.
    const neto = rubro === '4' ? s.haber - s.debe : s.debe - s.haber
    const f = g.get(c.id) ?? { codigo: c.codigo, nombre: c.nombre, porCentro: {}, total: 0 }
    f.porCentro[s.centro_costo] = r2((f.porCentro[s.centro_costo] ?? 0) + neto)
    f.total = r2(f.total + neto)
    g.set(c.id, f)
  }
  const lista = (m: Map<string, FilaResultado>) => [...m.values()].filter((f) => Math.abs(f.total) >= 0.01).sort((a, b) => compararCodigos(a.codigo, b.codigo))
  const sumar = (fs: FilaResultado[]) => {
    const t: Record<string, number> = { total: 0 }
    for (const f of fs) {
      for (const [k, v] of Object.entries(f.porCentro)) t[k] = r2((t[k] ?? 0) + v)
      t.total = r2(t.total + f.total)
    }
    return t
  }
  const ingresos = lista(grupos.ingresos)
  const costos = lista(grupos.costos)
  const gastos = lista(grupos.gastos)
  const totalIngresos = sumar(ingresos)
  const totalCostos = sumar(costos)
  const totalGastos = sumar(gastos)
  const resultado: Record<string, number> = {}
  for (const k of new Set([...Object.keys(totalIngresos), ...Object.keys(totalCostos), ...Object.keys(totalGastos)])) {
    resultado[k] = r2((totalIngresos[k] ?? 0) - (totalCostos[k] ?? 0) - (totalGastos[k] ?? 0))
  }
  return {
    desde,
    hasta,
    centros: centros.map((c) => ({ id: c.id, nombre: c.nombre })),
    ingresos,
    costos,
    gastos,
    totalIngresos,
    totalCostos,
    totalGastos,
    resultado,
  }
}

/** Saldo de cada cuenta imputable a una fecha (desde el primer asiento) */
export async function saldosAl(admin: SupabaseClient, hasta: string): Promise<{ codigo: string; nombre: string; saldo: number }[]> {
  const [cuentas, filas] = await Promise.all([leerCuentas(admin), sumas(admin, '2000-01-01', hasta)])
  const porId = new Map(cuentas.map((c) => [c.id, c]))
  const saldo = new Map<string, number>()
  for (const s of filas) saldo.set(s.cuenta_id, (saldo.get(s.cuenta_id) ?? 0) + s.debe - s.haber)
  return [...saldo]
    .map(([id, v]) => {
      const c = porId.get(id)
      return c ? { codigo: c.codigo, nombre: c.nombre, saldo: r2(c.saldo_normal === 'H' ? -v : v) } : null
    })
    .filter((x): x is { codigo: string; nombre: string; saldo: number } => !!x && Math.abs(x.saldo) >= 0.01)
    .sort((a, b) => compararCodigos(a.codigo, b.codigo))
}

/** El estado de resultados en texto (para la IA): una línea por renglón */
export function resultadosEnTexto(e: EstadoResultados): string {
  const nombre = new Map(e.centros.map((c) => [c.id, c.nombre]))
  const linea = (f: FilaResultado) => `  ${f.codigo} ${f.nombre}: ${f.total.toFixed(0)} (${Object.entries(f.porCentro).map(([k, v]) => `${nombre.get(k) ?? k} ${v.toFixed(0)}`).join(', ')})`
  const total = (t: Record<string, number>) => `${(t.total ?? 0).toFixed(0)} (${Object.entries(t).filter(([k]) => k !== 'total').map(([k, v]) => `${nombre.get(k) ?? k} ${v.toFixed(0)}`).join(', ')})`
  return [
    `Del ${e.desde} al ${e.hasta}`,
    'INGRESOS',
    ...e.ingresos.map(linea),
    `  Total ingresos: ${total(e.totalIngresos)}`,
    'COSTO DE VENTAS',
    ...e.costos.map(linea),
    `  Total costos: ${total(e.totalCostos)}`,
    'GASTOS',
    ...e.gastos.map(linea),
    `  Total gastos: ${total(e.totalGastos)}`,
    `RESULTADO: ${total(e.resultado)}`,
  ].join('\n')
}
