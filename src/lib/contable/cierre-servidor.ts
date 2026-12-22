import type { SupabaseClient } from '@supabase/supabase-js'
import { fudoLa24 } from '@/lib/fudo/cuenta'
import { leerPeriodo } from '@/lib/iva/servidor'
import { NOMBRE_LOCAL, type LocalFudo } from './cruce'
import { hoyAR } from './generador'
import { cargarPlan, leerConfig } from './plan-servidor'
import { BANCOS, type BancoClave, type PasoCierre } from './automatico'

// ---------------------------------------------------------------------------
// Cierre del mes: la lista de lo que tiene que estar hecho antes de cerrar
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const ultimoDia = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10)

export async function pasosCierre(admin: SupabaseClient, periodo: string): Promise<PasoCierre[]> {
  const desde = `${periodo}-01`
  const hasta = ultimoDia(periodo)
  const config = await leerConfig(admin)
  const inicio = desde < config.fecha_arranque ? config.fecha_arranque : desde
  const pasos: PasoCierre[] = []

  // 0. El mes tiene que haber terminado
  const terminado = hoyAR() > hasta
  pasos.push({ id: 'terminado', titulo: 'El mes terminó', ok: terminado, detalle: terminado ? 'Sí' : `Se puede cerrar desde el ${sumarDias(hasta, 1).split('-').reverse().join('/')}`, obligatorio: true })

  // 1. Generado después de terminar el mes (con todo lo que se cargó tarde)
  const { data: gen } = await admin.from('contable_corridas').select('created_at, resultado').eq('tipo', 'generar').eq('periodo', desde).order('created_at', { ascending: false }).limit(1).maybeSingle()
  const g = gen as { created_at: string; resultado: { errores?: string[] } } | null
  const genOk = !!g && g.created_at.slice(0, 10) > hasta && !(g.resultado.errores?.length)
  pasos.push({ id: 'generado', titulo: 'Asientos automáticos generados con el mes completo', ok: genOk, detalle: !g ? 'Todavía no se generó el mes' : g.resultado.errores?.length ? `La última vez hubo errores: ${g.resultado.errores.join(' · ')}` : genOk ? 'Generado después del último día' : 'Generalo de nuevo ahora que terminó el mes', href: '/contable/contabilidad/automatico', obligatorio: true })

  // 2. Ventas de todos los días
  const { data: ventas } = await admin.from('contable_asientos').select('origen_id').eq('origen', 'venta_dia').gte('fecha', inicio).lte('fecha', hasta)
  const hechos = new Set(((ventas ?? []) as { origen_id: string }[]).map((v) => v.origen_id))
  const locales: LocalFudo[] = fudoLa24.configurada() ? ['santa_fe', 'la_24'] : ['santa_fe']
  const faltan: string[] = []
  for (const local of locales) {
    let n = 0
    for (let f = inicio; f <= hasta && f < hoyAR(); f = sumarDias(f, 1)) if (!hechos.has(`${local}:${f}`)) n++
    if (n) faltan.push(`${NOMBRE_LOCAL[local]}: ${n} día${n === 1 ? '' : 's'}`)
  }
  pasos.push({ id: 'ventas', titulo: 'Ventas asentadas todos los días', ok: !faltan.length, detalle: faltan.length ? `Faltan ${faltan.join(' · ')} (si el local estuvo cerrado, está bien)` : 'Todos los días', href: '/contable/contabilidad/diario', obligatorio: false })

  // 3. Nada sin imputar
  const { count: sinImp } = await admin.from('contable_sin_imputar').select('id', { count: 'exact', head: true }).gte('fecha', inicio).lte('fecha', hasta)
  pasos.push({ id: 'sin_imputar', titulo: 'Nada sin imputar', ok: !sinImp, detalle: sinImp ? `${sinImp} movimiento${sinImp === 1 ? '' : 's'} esperando una regla` : 'Todo imputado', href: '/contable/contabilidad/automatico?tab=ensenar', leccion: 'sin-imputar', obligatorio: true })

  // 4. Bancos conciliados (los que tienen movimientos en el mes)
  const plan = await cargarPlan(admin)
  const { data: ext } = await admin.from('contable_extractos').select('id, banco, desde, hasta').lte('desde', hasta).gte('hasta', desde)
  const extractos = (ext ?? []) as { id: string; banco: BancoClave; desde: string; hasta: string }[]
  const { data: pend } = extractos.length ? await admin.from('contable_extracto_lineas').select('extracto_id').eq('estado', 'pendiente').in('extracto_id', extractos.map((e) => e.id)) : { data: [] }
  const conPendientes = new Set(((pend ?? []) as { extracto_id: string }[]).map((p) => p.extracto_id))
  for (const banco of ['banco_bbva', 'banco_macro', 'banco_icbc', 'banco_supervielle'] as BancoClave[]) {
    const cuenta = plan.claves[banco]
    if (!cuenta) continue
    const { count } = await admin.from('contable_asiento_lineas').select('id, contable_asientos!inner(fecha)', { count: 'exact', head: true }).eq('cuenta_id', cuenta).gte('contable_asientos.fecha', inicio).lte('contable_asientos.fecha', hasta)
    const del = extractos.filter((e) => e.banco === banco)
    if (!count && !del.length) continue
    const cubre = del.some((e) => e.desde <= sumarDias(desde, 3) && e.hasta >= sumarDias(hasta, -3))
    const pendientes = del.some((e) => conPendientes.has(e.id))
    pasos.push({
      id: `banco_${banco}`,
      titulo: `${BANCOS[banco]} conciliado`,
      ok: cubre && !pendientes,
      detalle: !del.length ? 'Falta subir el extracto del mes' : !cubre ? 'El extracto no cubre todo el mes' : pendientes ? 'Quedan renglones para revisar' : 'Conciliado',
      href: '/contable/contabilidad/bancos',
      leccion: 'bancos',
      obligatorio: true,
    })
  }

  // 5. ARCA cargado (compras y ventas) e IVA de ventas asentado
  const iva = await leerPeriodo(admin, periodo).catch(() => null)
  const arca = !!iva?.archivo_emitidos && !!iva?.archivo_recibidos
  pasos.push({ id: 'arca', titulo: 'Comprobantes de ARCA subidos (emitidos y recibidos)', ok: arca, detalle: arca ? 'Subidos en Impositivo' : `Falta ${[!iva?.archivo_emitidos && 'emitidos', !iva?.archivo_recibidos && 'recibidos'].filter(Boolean).join(' y ')}`, href: '/iva', obligatorio: true })
  const { count: ivaVentas } = await admin.from('contable_asientos').select('id', { count: 'exact', head: true }).eq('origen', 'iva_ventas').eq('origen_id', periodo)
  pasos.push({ id: 'iva_ventas', titulo: 'IVA débito del mes asentado', ok: !!ivaVentas, detalle: ivaVentas ? 'Asentado' : 'Se asienta solo al generar el mes completo con los emitidos de ARCA', leccion: 'iva-ventas', obligatorio: true })

  // 6. CMV (ajuste del contador con el conteo de stock): recomendado
  const cmv = plan.cuentas.filter((c) => c.codigo.startsWith('5.')).map((c) => c.id)
  const { count: cmvN } = cmv.length ? await admin.from('contable_asiento_lineas').select('id, contable_asientos!inner(fecha)', { count: 'exact', head: true }).in('cuenta_id', cmv).gte('contable_asientos.fecha', inicio).lte('contable_asientos.fecha', hasta) : { count: 0 }
  pasos.push({ id: 'cmv', titulo: 'Costo de la mercadería vendida (CMV)', ok: !!cmvN, detalle: cmvN ? 'Asentado' : 'Lo carga el contador como ajuste con el conteo de stock. Sin él, el resultado del mes sale más alto', href: '/contable/contabilidad/diario', leccion: 'para-el-contador', obligatorio: false })

  return pasos
}
