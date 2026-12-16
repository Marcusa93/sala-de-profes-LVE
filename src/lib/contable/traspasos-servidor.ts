import type { SupabaseClient } from '@supabase/supabase-js'
import { leerAvisos } from './mayor-servidor'
import { mesCompleto } from './mayor'
import { ORIGENES, centroPropuesto, r2, type ConfigContable } from './plan'
import { cargarPlan } from './plan-servidor'
import { sumas } from './reportes'
import { cuentasDePlata, descripcionTraspaso, origenTraspaso, type OrigenTraspaso, type Traspaso, type TraspasosRespuesta } from './traspasos'

// ---------------------------------------------------------------------------
// Movimientos entre cuentas — lado servidor
// ---------------------------------------------------------------------------
// Grabar y anular pasan por funciones de la base (contable_registrar_traspaso
// y contable_anular_traspaso): el movimiento y su asiento van juntos o no va
// ninguno.
// ---------------------------------------------------------------------------

export const MENSAJE_FALTA_TRASPASOS = 'Falta correr la migración 20261228_contable_traspasos.sql en la base de Santa Fe. Hasta entonces no se pueden cargar movimientos entre cuentas.'

/** Un error que la persona puede entender y resolver */
export class ErrorTraspaso extends Error {}

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const fechaAR = (f: string) => f.split('-').reverse().join('/')

type Fila = {
  id: string; fecha: string; desde_cuenta: string; hasta_cuenta: string; importe: number; origen: OrigenTraspaso; comprobante: string | null; nota: string | null
  creado_por: string | null; created_at: string; anulado_at: string | null; anulado_por: string | null; anulado_motivo: string | null
}

export async function leerTraspasos(admin: SupabaseClient, config: ConfigContable, p: { mes: string; hoy: string; userId: string; esContador: boolean }): Promise<TraspasosRespuesta> {
  const { desde, hasta } = mesCompleto(p.mes)
  const [plan, filas, saldos, avisos] = await Promise.all([
    cargarPlan(admin),
    admin.from('contable_traspasos').select('*').gte('fecha', desde).lte('fecha', hasta).order('fecha', { ascending: false }).order('created_at', { ascending: false }),
    sumas(admin, '2000-01-01', p.hoy),
    leerAvisos(admin, p.hoy),
  ])
  if (filas.error) throw filas.error
  const lista = ((filas.data ?? []) as Fila[])
  const ids = lista.map((t) => t.id)
  const gente = [...new Set(lista.flatMap((t) => [t.creado_por, t.anulado_por]).filter((x): x is string => !!x))]
  const [asientos, perfiles] = await Promise.all([
    ids.length ? admin.from('contable_asientos').select('numero, origen_id').in('origen', ['cierre_caja', 'deposito', 'traspaso']).gte('fecha', desde).lte('fecha', hasta).limit(5000) : { data: [], error: null },
    gente.length ? admin.from('profiles').select('id, first_name, last_name').in('id', gente) : { data: [], error: null },
  ])
  if (asientos.error) throw asientos.error
  const numero = new Map(((asientos.data ?? []) as { numero: number; origen_id: string }[]).map((a) => [a.origen_id, Number(a.numero)]))
  const nombre = new Map(((perfiles.data ?? []) as { id: string; first_name: string | null; last_name: string | null }[]).map((x) => [x.id, [x.first_name, x.last_name].filter(Boolean).join(' ')]))
  const cuenta = new Map(plan.cuentas.map((c) => [c.id, c.nombre]))

  const saldo = new Map<string, number>()
  for (const s of saldos) saldo.set(s.cuenta_id, (saldo.get(s.cuenta_id) ?? 0) + s.debe - s.haber)
  return {
    disponible: true,
    mes: p.mes,
    hoy: p.hoy,
    fechaArranque: config.fecha_arranque,
    cuentas: cuentasDePlata(plan.cuentas, plan.claves).map((c) => {
      const s = r2(saldo.get(c.id) ?? 0)
      return { id: c.id, codigo: c.codigo, nombre: c.nombre, saldo: s, alReves: s < -0.005 }
    }),
    claves: plan.claves,
    traspasos: lista.map((t): Traspaso => ({
      id: t.id, fecha: t.fecha, desde: cuenta.get(t.desde_cuenta) ?? '?', hasta: cuenta.get(t.hasta_cuenta) ?? '?', importe: Number(t.importe), origen: t.origen,
      comprobante: t.comprobante, nota: t.nota, quien: t.creado_por ? nombre.get(t.creado_por) ?? null : null, created_at: t.created_at,
      asiento: numero.get(t.id) ?? null,
      anulado: t.anulado_at ? { at: t.anulado_at, quien: t.anulado_por ? nombre.get(t.anulado_por) ?? null : null, motivo: t.anulado_motivo } : null,
      puedeAnular: !t.anulado_at && (p.esContador || t.creado_por === p.userId),
    })),
    avisos,
  }
}

/**
 * Un asiento igual (mismas dos cuentas, mismo importe, hasta 4 días de
 * diferencia), venga de donde venga: cargado dos veces, o ya confirmado desde
 * el extracto del banco.
 */
async function buscarParecido(admin: SupabaseClient, p: { fecha: string; desde: string; hasta: string; importe: number }): Promise<string | null> {
  type L = { asiento_id: string; contable_asientos: { numero: number; fecha: string; origen: string } }
  const { data, error } = await admin
    .from('contable_asiento_lineas')
    .select('asiento_id, contable_asientos!inner(numero, fecha, origen)')
    .eq('cuenta_id', p.hasta)
    .eq('debe', p.importe)
    .gte('contable_asientos.fecha', sumarDias(p.fecha, -4))
    .lte('contable_asientos.fecha', sumarDias(p.fecha, 4))
    .limit(50)
  if (error) throw error
  const entran = (data ?? []) as unknown as L[]
  if (!entran.length) return null
  const { data: salen, error: e2 } = await admin.from('contable_asiento_lineas').select('asiento_id').eq('cuenta_id', p.desde).eq('haber', p.importe).in('asiento_id', entran.map((l) => l.asiento_id))
  if (e2) throw e2
  const ids = new Set(((salen ?? []) as { asiento_id: string }[]).map((s) => s.asiento_id))
  const igual = entran.find((l) => ids.has(l.asiento_id))
  if (!igual) return null
  const a = igual.contable_asientos
  return `Ya hay uno igual del ${fechaAR(a.fecha)} (asiento N° ${a.numero}, ${a.origen === 'extracto' ? 'del extracto del banco' : (ORIGENES[a.origen] ?? a.origen).toLowerCase()})`
}

export async function cargarTraspaso(
  admin: SupabaseClient,
  p: { id: string | null; fecha: string; desde: string; hasta: string; importe: number; comprobante: string | null; nota: string | null; confirmar: boolean; usuario: string },
): Promise<{ parecido: string } | { descripcion: string }> {
  const plan = await cargarPlan(admin)
  const plata = cuentasDePlata(plan.cuentas, plan.claves)
  const desde = plata.find((c) => c.id === p.desde)
  const hasta = plata.find((c) => c.id === p.hasta)
  if (!desde || !hasta) throw new ErrorTraspaso('Elegí de dónde sale y a dónde va la plata')
  if (desde.id === hasta.id) throw new ErrorTraspaso('La cuenta de la que sale y a la que va no pueden ser la misma')
  if (!p.confirmar) {
    const parecido = await buscarParecido(admin, p)
    if (parecido) return { parecido }
  }
  const origen = origenTraspaso(desde.id, hasta.id, plan.claves)
  const descripcion = descripcionTraspaso(origen, desde.nombre, hasta.nombre)
  const { error } = await admin.rpc('contable_registrar_traspaso', {
    p: {
      id: p.id, fecha: p.fecha, importe: p.importe, origen, descripcion, comprobante: p.comprobante, nota: p.nota, usuario: p.usuario,
      desde_cuenta: desde.id, desde_centro: centroPropuesto(desde), hasta_cuenta: hasta.id, hasta_centro: centroPropuesto(hasta),
    },
  })
  // 23505: el mismo envío llegó dos veces (se cortó la conexión y se reintentó): ya está guardado
  if (error && error.code !== '23505') throw error.code === '22023' ? new ErrorTraspaso(error.message) : error
  return { descripcion }
}

export async function anularTraspaso(admin: SupabaseClient, p: { id: string; motivo: string | null; usuario: string; esContador: boolean }): Promise<string> {
  const { data, error } = await admin.from('contable_traspasos').select('fecha, importe, creado_por').eq('id', p.id).maybeSingle()
  if (error) throw error
  const t = data as { fecha: string; importe: number; creado_por: string | null } | null
  if (!t) throw new ErrorTraspaso('Ese movimiento no existe')
  if (!p.esContador && t.creado_por !== p.usuario) throw new ErrorTraspaso('Lo puede anular quien lo cargó, un socio o el contador')
  const r = await admin.rpc('contable_anular_traspaso', { p_id: p.id, p_usuario: p.usuario, p_motivo: p.motivo })
  if (r.error) throw r.error.code === '22023' ? new ErrorTraspaso(r.error.message) : r.error
  return `del ${fechaAR(t.fecha)} por $${Number(t.importe).toLocaleString('es-AR', { minimumFractionDigits: 2 })}`
}
