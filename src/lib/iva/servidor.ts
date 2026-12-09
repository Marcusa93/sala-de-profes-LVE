import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { leerAcceso } from '@/lib/operaciones/acceso'
import { calcularLibros, detectarPares, posiblesPares } from './calculo'
import { infoTipo, periodoAnterior, r2, type Libro } from './reglas'
import type { Ajustes, Comprobante, FuenteSaldo, PeriodoIva, Presentado, ResultadoGuardado } from './tipos'

// ---------------------------------------------------------------------------
// Libros de IVA — acceso y base de datos (solo servidor)
// ---------------------------------------------------------------------------
// Entran las mismas personas que al control interno (app_settings
// 'operaciones_acceso': Marco, los socios de la lista y Joaquín) y todas
// pueden cargar. Las tablas iva_* no están en src/types/database.ts: cliente
// sin tipar, como las de la tienda.
// ---------------------------------------------------------------------------

export type SesionIva = { userId: string; nombre: string; admin: SupabaseClient }

export async function sesionIva(): Promise<{ sesion: SesionIva; response?: undefined } | { sesion?: undefined; response: NextResponse }> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return { response: NextResponse.json({ error: 'No autenticado' }, { status: 401 }) }
  const admin = createAdminClient() as unknown as SupabaseClient
  const [acceso, { data: perfil }] = await Promise.all([
    leerAcceso(admin),
    admin.from('profiles').select('first_name, last_name, is_active').eq('id', user.id).maybeSingle(),
  ])
  const p = perfil as { first_name: string | null; last_name: string | null; is_active: boolean } | null
  if (!p?.is_active || !acceso.ids.includes(user.id)) {
    return { response: NextResponse.json({ error: 'El IVA lo ven solo los socios y el Jefe de Operaciones' }, { status: 403 }) }
  }
  return { sesion: { userId: user.id, nombre: [p.first_name, p.last_name].filter(Boolean).join(' '), admin } }
}

export function faltaTablaIva(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return code === '42P01' || code === 'PGRST205' || code === 'PGRST200'
}

export const MENSAJE_FALTA_TABLA = 'Falta correr la migración 20261212_iva_libros.sql en la base de Santa Fe.'

/** '2026-11' → '2026-11-01' (la clave de iva_periodos) */
export const fechaPeriodo = (p: string) => `${p}-01`

type FilaPeriodo = {
  periodo: string
  saldo_tecnico_anterior: number | null
  saldo_libre_anterior: number | null
  retenciones: number
  restituciones: number
  contribuciones_ss: number
  presentado: Presentado | null
  nota: string | null
  archivo_emitidos: string | null
  emitidos_at: string | null
  archivo_recibidos: string | null
  recibidos_at: string | null
  resultado: ResultadoGuardado | null
}

const COLUMNAS_PERIODO = 'periodo, saldo_tecnico_anterior, saldo_libre_anterior, retenciones, restituciones, contribuciones_ss, presentado, nota, archivo_emitidos, emitidos_at, archivo_recibidos, recibidos_at, resultado'

const n = (v: unknown) => (v == null ? 0 : Number(v))
const nn = (v: unknown) => (v == null ? null : Number(v))

function filaPeriodo(d: Record<string, unknown>): FilaPeriodo {
  return {
    periodo: String(d.periodo).slice(0, 7),
    saldo_tecnico_anterior: nn(d.saldo_tecnico_anterior),
    saldo_libre_anterior: nn(d.saldo_libre_anterior),
    retenciones: n(d.retenciones),
    restituciones: n(d.restituciones),
    contribuciones_ss: n(d.contribuciones_ss),
    presentado: (d.presentado as Presentado | null) ?? null,
    nota: (d.nota as string | null) ?? null,
    archivo_emitidos: (d.archivo_emitidos as string | null) ?? null,
    emitidos_at: (d.emitidos_at as string | null) ?? null,
    archivo_recibidos: (d.archivo_recibidos as string | null) ?? null,
    recibidos_at: (d.recibidos_at as string | null) ?? null,
    resultado: (d.resultado as ResultadoGuardado | null) ?? null,
  }
}

export async function leerPeriodo(admin: SupabaseClient, periodo: string): Promise<FilaPeriodo | null> {
  const { data, error } = await admin.from('iva_periodos').select(COLUMNAS_PERIODO).eq('periodo', fechaPeriodo(periodo)).maybeSingle()
  if (error) throw error
  return data ? filaPeriodo(data as Record<string, unknown>) : null
}

/** Crea el mes si no existe (sin tocar lo que ya tenga) */
export async function asegurarPeriodo(admin: SupabaseClient, periodo: string): Promise<void> {
  const { error } = await admin.from('iva_periodos').upsert({ periodo: fechaPeriodo(periodo) }, { onConflict: 'periodo', ignoreDuplicates: true })
  if (error) throw error
}

function comprobanteDe(d: Record<string, unknown>): Comprobante {
  return {
    id: String(d.id),
    libro: d.libro as Libro,
    origen: d.origen as 'arca' | 'manual',
    fecha: String(d.fecha),
    tipo: Number(d.tipo),
    tipo_desc: String(d.tipo_desc ?? infoTipo(Number(d.tipo)).desc),
    punto_venta: Number(d.punto_venta),
    numero: Number(d.numero),
    numero_hasta: nn(d.numero_hasta),
    cae: (d.cae as string | null) ?? null,
    doc_tipo: nn(d.doc_tipo),
    doc_nro: String(d.doc_nro ?? '0'),
    denominacion: (d.denominacion as string | null) ?? null,
    moneda: (d.moneda as string | null) ?? null,
    tipo_cambio: nn(d.tipo_cambio),
    neto_gravado: n(d.neto_gravado),
    no_gravado: n(d.no_gravado),
    exento: n(d.exento),
    otros_tributos: n(d.otros_tributos),
    iva: n(d.iva),
    total: n(d.total),
    alicuotas: Array.isArray(d.alicuotas)
      ? (d.alicuotas as { alicuota: unknown; neto: unknown; iva: unknown }[]).map((a) => ({ alicuota: nn(a.alicuota), neto: n(a.neto), iva: n(a.iva) }))
      : [],
    excluido: (d.excluido as Comprobante['excluido']) ?? null,
    par_id: (d.par_id as string | null) ?? null,
    fijado: Boolean(d.fijado),
    nota: (d.nota as string | null) ?? null,
  }
}

/** Todos los comprobantes del mes (de a 1000: PostgREST no devuelve más por vez) */
export async function leerComprobantes(admin: SupabaseClient, periodo: string, libro?: Libro): Promise<Comprobante[]> {
  const out: Comprobante[] = []
  for (let desde = 0; ; desde += 1000) {
    let q = admin
      .from('iva_comprobantes')
      .select('*')
      .eq('periodo', fechaPeriodo(periodo))
      .order('fecha', { ascending: true })
      .order('punto_venta', { ascending: true })
      .order('numero', { ascending: true })
      .order('id', { ascending: true })
      .range(desde, desde + 999)
    if (libro) q = q.eq('libro', libro)
    const { data, error } = await q
    if (error) throw error
    const filas = (data ?? []) as Record<string, unknown>[]
    out.push(...filas.map(comprobanteDe))
    if (filas.length < 1000) break
  }
  return out
}

/** Vuelve a buscar los pares factura/NC del mes y guarda lo que cambió */
export async function actualizarPares(admin: SupabaseClient, periodo: string): Promise<number> {
  const compras = await leerComprobantes(admin, periodo, 'compras')
  const cambios = detectarPares(compras)
  for (let i = 0; i < cambios.length; i += 20) {
    const tanda = cambios.slice(i, i + 20)
    const res = await Promise.all(
      tanda.map((c) => admin.from('iva_comprobantes').update({ excluido: c.excluido, par_id: c.par_id, updated_at: new Date().toISOString() }).eq('id', c.id)),
    )
    const err = res.find((r) => r.error)?.error
    if (err) throw err
  }
  return cambios.length
}

/** De dónde sale el saldo del mes anterior: lo cargado a mano o el cálculo del mes anterior */
async function saldosAnteriores(admin: SupabaseClient, fila: FilaPeriodo | null, periodo: string) {
  let prev: FilaPeriodo | null = null
  if (fila?.saldo_tecnico_anterior == null || fila?.saldo_libre_anterior == null) prev = await leerPeriodo(admin, periodoAnterior(periodo))
  const uno = (cargado: number | null | undefined, delPrevio: number | undefined): { valor: number; fuente: FuenteSaldo } =>
    cargado != null ? { valor: cargado, fuente: 'cargado' } : delPrevio != null ? { valor: delPrevio, fuente: 'mes_anterior' } : { valor: 0, fuente: 'sin_dato' }
  const t = uno(fila?.saldo_tecnico_anterior, prev?.resultado?.saldo_tecnico)
  const l = uno(fila?.saldo_libre_anterior, prev?.resultado?.libre_final)
  return { saldo_tecnico: t.valor, fuente_tecnico: t.fuente, saldo_libre: l.valor, fuente_libre: l.fuente }
}

const mismoResultado = (a: ResultadoGuardado | null, b: ResultadoGuardado) =>
  !!a && (Object.keys(b) as (keyof ResultadoGuardado)[]).every((k) => Math.abs(n(a[k]) - b[k]) < 0.005)

/**
 * Arma todo lo que muestra la pantalla de un mes y guarda el resultado (lo
 * usa el mes siguiente para su saldo anterior).
 */
export async function armarPeriodo(admin: SupabaseClient, periodo: string, puedeEditar: boolean): Promise<PeriodoIva> {
  const [fila, comprobantes] = await Promise.all([leerPeriodo(admin, periodo), leerComprobantes(admin, periodo)])
  const anterior = await saldosAnteriores(admin, fila, periodo)
  const ajustes: Ajustes = {
    saldo_tecnico_anterior: anterior.saldo_tecnico,
    saldo_libre_anterior: anterior.saldo_libre,
    retenciones: fila?.retenciones ?? 0,
    restituciones: fila?.restituciones ?? 0,
    contribuciones_ss: fila?.contribuciones_ss ?? 0,
  }
  const resumen = calcularLibros(comprobantes, ajustes)
  const d = resumen.ddjj
  const resultado: ResultadoGuardado = {
    debito: d.debito,
    credito: d.credito,
    saldo_tecnico: d.saldoTecnico,
    libre_final: d.libreFinal,
    a_pagar: d.aPagar,
    ventas: resumen.ventas.cantidad,
    compras: resumen.compras.cantidad,
  }
  if (fila && !mismoResultado(fila.resultado, resultado)) {
    await admin.from('iva_periodos').update({ resultado }).eq('periodo', fechaPeriodo(periodo))
  }

  const compras = comprobantes.filter((c) => c.libro === 'compras')
  const ventasDestacadas = comprobantes.filter((c) => {
    if (c.libro !== 'ventas') return false
    const i = infoTipo(c.tipo, c.tipo_desc)
    return i.clase !== 'factura' || i.letra !== 'B' || c.punto_venta === 1 || c.excluido !== null
  })

  return {
    disponible: true,
    periodo,
    puedeEditar,
    datos: {
      saldo_tecnico_anterior: fila?.saldo_tecnico_anterior ?? null,
      saldo_libre_anterior: fila?.saldo_libre_anterior ?? null,
      retenciones: fila?.retenciones ?? 0,
      restituciones: fila?.restituciones ?? 0,
      contribuciones_ss: fila?.contribuciones_ss ?? 0,
      presentado: fila?.presentado ?? null,
      nota: fila?.nota ?? null,
      archivo_emitidos: fila?.archivo_emitidos ?? null,
      emitidos_at: fila?.emitidos_at ?? null,
      archivo_recibidos: fila?.archivo_recibidos ?? null,
      recibidos_at: fila?.recibidos_at ?? null,
    },
    anterior,
    resumen,
    compras,
    ventasDestacadas,
    posibles: posiblesPares(compras),
  }
}

/** Número con hasta 2 decimales, o null si no es válido */
export function plata(v: unknown, { negativo = false }: { negativo?: boolean } = {}): number | null {
  if (v == null || v === '') return null
  const x = typeof v === 'number' ? v : Number(v)
  if (!Number.isFinite(x) || Math.abs(x) > 1e12 || (!negativo && x < 0)) return null
  return r2(x)
}
