import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import { leerAcceso } from '@/lib/operaciones/acceso'
import { sesionIva } from '@/lib/iva/servidor'
import {
  CENTROS_BASE, CLAVES_CUENTA, compararCodigos,
  type Asiento, type CentroCosto, type ClaveCuenta, type ConfigContable, type Cuenta, type LineaCarga, type PersonaContable, type SinImputar,
} from './plan'

// ---------------------------------------------------------------------------
// Contabilidad — lado servidor: sesión, plan de cuentas y motor de asientos
// ---------------------------------------------------------------------------
// registrarAsiento es la única puerta para grabar asientos. Resuelve cada
// renglón contra el plan (por clave, código o id); si falta una cuenta, no
// inventa nada: deja el movimiento en contable_sin_imputar. El asiento se graba
// entero o nada (contable_registrar_asiento en la base, que además rechaza los
// que no balancean y las cuentas no imputables).
// ---------------------------------------------------------------------------

export const MIGRACION_PLAN = '20261224_contable_plan_de_cuentas.sql'
export const MENSAJE_FALTA_PLAN = `Falta correr la migración ${MIGRACION_PLAN} en la base de Santa Fe. Hasta entonces el plan de cuentas no se puede ver ni cargar.`

export function faltaTablaPlan(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST200' || code === 'PGRST202'
}

const CONFIG_POR_DEFECTO: ConfigContable = { fecha_arranque: '2026-06-01', contador_ids: [] }
const FECHA = /^\d{4}-\d{2}-\d{2}$/

export async function leerConfig(admin: SupabaseClient): Promise<ConfigContable> {
  const { data } = await admin.from('app_settings').select('value').eq('key', 'contable_config').maybeSingle()
  const v = ((data as { value: Record<string, unknown> } | null)?.value ?? {}) as Record<string, unknown>
  return {
    fecha_arranque: typeof v.fecha_arranque === 'string' && FECHA.test(v.fecha_arranque) ? v.fecha_arranque : CONFIG_POR_DEFECTO.fecha_arranque,
    contador_ids: Array.isArray(v.contador_ids) ? v.contador_ids.filter((x): x is string => typeof x === 'string') : [],
  }
}

export async function guardarAjuste(admin: SupabaseClient, key: string, value: unknown) {
  const { error } = await admin.from('app_settings').upsert({ key, value }, { onConflict: 'key' })
  if (error) throw error
}

export type SesionContable = {
  userId: string
  nombre: string
  admin: SupabaseClient
  esSocio: boolean
  /** Socio o elegido como contador: edita el plan, la apertura y carga ajustes */
  esContador: boolean
  config: ConfigContable
}

/** Los mismos que entran a IVA; los ajustes, solo socios y contador */
export async function sesionContable(): Promise<{ sesion: SesionContable; response?: undefined } | { sesion?: undefined; response: NextResponse }> {
  const auth = await sesionIva()
  if (auth.response) return auth
  const { admin, userId, nombre } = auth.sesion
  const [{ data: perfil }, config] = await Promise.all([
    admin.from('profiles').select('role').eq('id', userId).maybeSingle(),
    leerConfig(admin),
  ])
  const esSocio = (perfil as { role?: string } | null)?.role === 'socio'
  return { sesion: { userId, nombre, admin, esSocio, esContador: esSocio || config.contador_ids.includes(userId), config } }
}

export const soloContador = () => NextResponse.json({ error: 'Esto lo cargan solo los socios y el contador' }, { status: 403 })

// ---------------------------------------------------------------------------
// Plan
// ---------------------------------------------------------------------------

const COLUMNAS_CUENTA = 'id, codigo, nombre, nivel, tipo, saldo_normal, imputable, centros, origen, observaciones, confianza, activa'

export async function leerCuentas(admin: SupabaseClient): Promise<Cuenta[]> {
  const { data, error } = await admin.from('contable_cuentas').select(COLUMNAS_CUENTA).limit(5000)
  if (error) throw error
  return ((data ?? []) as Cuenta[]).sort((a, b) => compararCodigos(a.codigo, b.codigo))
}

export async function leerCentros(admin: SupabaseClient): Promise<CentroCosto[]> {
  const { data, error } = await admin.from('contable_centros_costo').select('id, nombre, orden, activo').order('orden')
  if (error) throw error
  return (data as CentroCosto[] | null)?.length ? (data as CentroCosto[]) : CENTROS_BASE
}

export async function leerClaves(admin: SupabaseClient): Promise<Partial<Record<ClaveCuenta, string>>> {
  const { data, error } = await admin.from('contable_mapeos').select('clave, cuenta_id').eq('tipo', 'cuenta')
  if (error) throw error
  const claves: Partial<Record<ClaveCuenta, string>> = {}
  for (const m of (data ?? []) as { clave: string; cuenta_id: string }[]) if (m.clave in CLAVES_CUENTA) claves[m.clave as ClaveCuenta] = m.cuenta_id
  return claves
}

/** Ids de las cuentas que ya tienen asientos */
export async function cuentasUsadas(admin: SupabaseClient): Promise<string[]> {
  const usadas = new Set<string>()
  for (let desde = 0; ; desde += 1000) {
    const { data, error } = await admin.from('contable_asiento_lineas').select('cuenta_id').order('id').range(desde, desde + 999)
    if (error) throw error
    for (const l of (data ?? []) as { cuenta_id: string }[]) usadas.add(l.cuenta_id)
    if ((data ?? []).length < 1000) break
  }
  return [...usadas]
}

/** Personas que entran a lo contable (para elegir quién es el contador) */
export async function personasContables(admin: SupabaseClient): Promise<PersonaContable[]> {
  const { ids } = await leerAcceso(admin)
  if (!ids.length) return []
  const { data } = await admin.from('profiles').select('id, first_name, last_name, role, is_active').in('id', ids)
  return ((data ?? []) as { id: string; first_name: string | null; last_name: string | null; role: string; is_active: boolean }[])
    .filter((p) => p.is_active)
    .map((p) => ({ id: p.id, nombre: [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Sin nombre', socio: p.role === 'socio' }))
    .sort((a, b) => a.nombre.localeCompare(b.nombre))
}

// ---------------------------------------------------------------------------
// Motor de asientos
// ---------------------------------------------------------------------------

/** A qué cuenta va un renglón: una clave de las reglas, un código del plan o el id */
export type CuentaRef = { clave: ClaveCuenta } | { codigo: string } | { id: string }

export type RenglonAsiento = {
  cuenta: CuentaRef
  centro_costo: string
  debe?: number
  haber?: number
  subcuenta?: string | null
  detalle?: string | null
}

export type NuevoAsiento = {
  fecha: string
  descripcion: string
  /** Módulo de origen: 'venta_dia', 'factura_compra', 'ajuste_contador'… */
  origen: string
  /** Lo que lo generó: con él, volver a generarlo reemplaza el anterior */
  origen_id?: string | null
  comprobante?: string | null
  usuario?: string | null
  /** Huella del contenido (asientos automáticos): si no cambió, no se regraba */
  huella?: string | null
  renglones: RenglonAsiento[]
}

/** El plan ya leído, para grabar muchos asientos sin leerlo cada vez */
export type PlanCargado = { cuentas: Cuenta[]; claves: Partial<Record<ClaveCuenta, string>> }

export async function cargarPlan(admin: SupabaseClient): Promise<PlanCargado> {
  const [cuentas, claves] = await Promise.all([leerCuentas(admin), leerClaves(admin)])
  return { cuentas, claves }
}

export type ResultadoAsiento = { ok: true; id: string } | { ok: false; motivo: string; sinImputar: boolean }

const textoRef = (r: CuentaRef) => ('clave' in r ? `«${CLAVES_CUENTA[r.clave] ?? r.clave}»` : 'codigo' in r ? `la cuenta ${r.codigo}` : 'una cuenta')

/**
 * Graba un asiento. Si una cuenta no se puede resolver (clave sin mapeo,
 * código que no existe) o la base lo rechaza, no graba nada y, si el
 * movimiento tiene origen_id, lo deja en «Sin imputar» para corregirlo.
 */
export async function registrarAsiento(admin: SupabaseClient, a: NuevoAsiento, plan?: PlanCargado): Promise<ResultadoAsiento> {
  const pendiente = async (motivo: string): Promise<ResultadoAsiento> => {
    if (a.origen_id) {
      await admin.from('contable_sin_imputar').upsert(
        { origen: a.origen, origen_id: a.origen_id, fecha: a.fecha, motivo, datos: a },
        { onConflict: 'origen,origen_id' },
      )
    }
    return { ok: false, motivo, sinImputar: !!a.origen_id }
  }

  const necesitaPlan = a.renglones.some((r) => !('id' in r.cuenta))
  const [cuentas, claves] = plan ? [plan.cuentas, plan.claves] : necesitaPlan ? await Promise.all([leerCuentas(admin), leerClaves(admin)]) : [[], {}]
  const porCodigo = new Map(cuentas.map((c) => [c.codigo, c.id]))

  const lineas: LineaCarga[] = []
  for (const r of a.renglones) {
    const id = 'id' in r.cuenta ? r.cuenta.id : 'clave' in r.cuenta ? (claves as Record<string, string>)[r.cuenta.clave] : porCodigo.get(r.cuenta.codigo)
    if (!id) return pendiente(`Falta definir a qué cuenta va ${textoRef(r.cuenta)}`)
    const debe = Math.round((r.debe ?? 0) * 100) / 100
    const haber = Math.round((r.haber ?? 0) * 100) / 100
    if (!debe && !haber) continue
    lineas.push({ cuenta_id: id, centro_costo: r.centro_costo, debe, haber, subcuenta: r.subcuenta ?? null, detalle: r.detalle ?? null })
  }

  const { data, error } = await admin.rpc('contable_registrar_asiento', {
    p: { fecha: a.fecha, descripcion: a.descripcion, origen: a.origen, origen_id: a.origen_id ?? null, comprobante: a.comprobante ?? null, usuario: a.usuario ?? null, huella: a.huella ?? null, lineas },
  })
  if (error) {
    if (faltaTablaPlan(error)) throw error
    return pendiente(error.message)
  }
  if (a.origen_id) await admin.from('contable_sin_imputar').delete().eq('origen', a.origen).eq('origen_id', a.origen_id)
  return { ok: true, id: String(data) }
}

// ---------------------------------------------------------------------------
// Libro diario
// ---------------------------------------------------------------------------

type FilaAsiento = {
  id: string; numero: number; fecha: string; descripcion: string; origen: string; origen_id: string | null
  comprobante: string | null; created_by: string | null; created_at: string
  contable_asiento_lineas: { cuenta_id: string; centro_costo: string; debe: number; haber: number; subcuenta: string | null; detalle: string | null; id: number }[]
}

export async function leerAsientos(admin: SupabaseClient, filtro: { desde: string; hasta: string } | { origen: string } | { id: string }): Promise<Asiento[]> {
  const filas: FilaAsiento[] = []
  for (let desde = 0; ; desde += 500) {
    let q = admin
      .from('contable_asientos')
      .select('id, numero, fecha, descripcion, origen, origen_id, comprobante, created_by, created_at, contable_asiento_lineas(id, cuenta_id, centro_costo, debe, haber, subcuenta, detalle)')
    q = 'id' in filtro ? q.eq('id', filtro.id) : 'origen' in filtro ? q.eq('origen', filtro.origen) : q.gte('fecha', filtro.desde).lte('fecha', filtro.hasta)
    const { data, error } = await q.order('fecha').order('numero').range(desde, desde + 499)
    if (error) throw error
    filas.push(...((data ?? []) as FilaAsiento[]))
    if ((data ?? []).length < 500) break
  }
  if (!filas.length) return []
  const cuentas = new Map((await leerCuentas(admin)).map((c) => [c.id, c]))
  const ids = [...new Set(filas.map((f) => f.created_by).filter((x): x is string => !!x))]
  const { data: perfiles } = ids.length ? await admin.from('profiles').select('id, first_name, last_name').in('id', ids) : { data: [] }
  const nombre = new Map(((perfiles ?? []) as { id: string; first_name: string | null; last_name: string | null }[]).map((p) => [p.id, [p.first_name, p.last_name].filter(Boolean).join(' ')]))
  return filas.map((f) => ({
    id: f.id,
    numero: Number(f.numero),
    fecha: f.fecha,
    descripcion: f.descripcion,
    origen: f.origen,
    origen_id: f.origen_id,
    comprobante: f.comprobante,
    usuario: f.created_by ? nombre.get(f.created_by) ?? null : null,
    created_at: f.created_at,
    lineas: [...f.contable_asiento_lineas]
      .sort((x, y) => (y.debe > 0 ? 1 : 0) - (x.debe > 0 ? 1 : 0) || x.id - y.id)
      .map((l) => ({
        cuenta_id: l.cuenta_id,
        codigo: cuentas.get(l.cuenta_id)?.codigo ?? '?',
        nombre: cuentas.get(l.cuenta_id)?.nombre ?? 'Cuenta borrada',
        centro_costo: l.centro_costo,
        debe: Number(l.debe),
        haber: Number(l.haber),
        subcuenta: l.subcuenta,
        detalle: l.detalle,
      })),
  }))
}

export async function leerSinImputar(admin: SupabaseClient): Promise<SinImputar[]> {
  const { data, error } = await admin.from('contable_sin_imputar').select('id, origen, origen_id, fecha, motivo, created_at').order('fecha', { ascending: false }).limit(500)
  if (error) throw error
  return (data ?? []) as SinImputar[]
}
