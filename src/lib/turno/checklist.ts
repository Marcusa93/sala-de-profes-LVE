import type { SupabaseClient } from '@supabase/supabase-js'
import { fechaOperativa, instanteDe } from '@/lib/attendance/jornada'
import { sendPushToUser } from '@/lib/push/send'
import { encargadosDeTurno, saleElDia } from '@/lib/protocolos/protocolos'
import { leerAcceso } from '@/lib/operaciones/acceso'
import { enviarTelegram } from '@/lib/telegram/send'
import { cerrarComprobadas, laCerroElSistema } from '@/lib/turno/automaticas'

// ---------------------------------------------------------------------------
// Checklist del turno (encargados) — Santa Fe
// ---------------------------------------------------------------------------
// Cada día salen las tareas fijas de la lista (apertura, durante y cierre de
// cada turno) y, cada 15 minutos, las que detecta la app (producción sin
// confirmar, stock imposible, precio o cantidad fuera de lo normal, algo por
// vencer, pedido web sin preparar). El encargado de turno asigna cada una a
// alguien del turno; quien la tiene la marca hecha (con el dato o la
// explicación que pida) o «no se pudo» con el motivo.
// Avisos (idempotentes, agrupados por persona):
//   nueva para resolver → encargados de turno
//   vence el plazo      → quien la tiene (o los encargados si nadie)
//   + 60'               → encargados y Joaquín
//   23:55               → resumen del día a Joaquín (aviso) y a los socios (Telegram)
// Lo que se corrige solo (la producción se confirmó, el stock dejó de dar
// negativo, el pedido web se preparó) se cierra solo como «resuelta». Las fijas
// que dejan rastro en la app o en Fudo también se cierran solas (automaticas.ts).
// ---------------------------------------------------------------------------

export type Turno = 'manana' | 'tarde' | 'dia'
export type Momento = 'apertura' | 'turno' | 'cierre'
export type Pide = 'check' | 'dato' | 'nota'
export type Estado = 'pendiente' | 'asignada' | 'hecha' | 'no_se_pudo' | 'resuelta'
export type Origen = 'fija' | 'sistema' | 'externa' | 'manual'

export type Definicion = {
  id: string; titulo: string; detalle: string | null; momento: Momento; turno: Turno | 'ambos'
  dias: number[] | null; hora: string | null; pide: Pide; pide_etiqueta: string | null; enlace_url: string | null; orden: number; activo: boolean
}

export type TareaTurno = {
  id: string; fecha: string; turno: Turno; origen: Origen; def_id: string | null; clave: string; tipo: string | null; ref: string | null
  momento: Momento; titulo: string; detalle: string | null; enlace_url: string | null; pide: Pide; pide_etiqueta: string | null; orden: number
  limite_at: string | null; estado: Estado; asignado_a: string | null; asignado_por: string | null; asignado_at: string | null
  hecho_por: string | null; hecho_at: string | null; nota: string | null; dato: string | null
  aviso_at: string | null; escalado_at: string | null; creado_por: string | null; created_at: string
}

export const ABIERTAS: Estado[] = ['pendiente', 'asignada']
export const NOMBRE_TURNO: Record<Turno, string> = { manana: 'Turno mañana', tarde: 'Turno tarde', dia: 'Del día' }
export const ESCALA_MIN = 60
/** Plazo de lo que genera la app: tiempo para resolverlo antes del aviso. */

// --- Ajustes (app_settings «turno_checklist») ----------------------------------

export type Ajustes = { inicio: string | null; bloquear_salida: boolean; bloquear_desde: string | null }

/** inicio (AAAA-MM-DD): antes de esa fecha la lista se arma y se ve, pero no se manda ningún aviso. */
export async function leerAjustes(admin: SupabaseClient): Promise<Ajustes> {
  const { data } = await admin.from('app_settings').select('value').eq('key', 'turno_checklist').maybeSingle()
  const v = ((data as { value?: Record<string, unknown> } | null)?.value ?? {}) as Record<string, unknown>
  const dia = (x: unknown) => (typeof x === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(x) ? x : null)
  return { inicio: dia(v.inicio), bloquear_salida: v.bloquear_salida === true, bloquear_desde: dia(v.bloquear_desde) }
}

export const enMarcha = (a: Ajustes, fecha: string) => !a.inicio || fecha >= a.inicio
/** bloquear_salida lo prende ya; bloquear_desde, a partir de esa fecha. */
export const bloqueaSalida = (a: Ajustes, fecha: string) =>
  enMarcha(a, fecha) && (a.bloquear_salida || (!!a.bloquear_desde && fecha >= a.bloquear_desde))

// --- «Para resolver»: de a pocas ------------------------------------------------

/** El encargado ve de a 5 lo que encontró el sistema; cuando cierra una, entra la siguiente. */
export const TOPE_RESOLVER = 5
const PRIORIDAD: Record<string, number> = { tienda: 0, control: 1, vence: 2, compra: 3, produccion: 4, stock: 5 }
/** Lo que genera la app (sistema o un control externo): entra en la fila de a 5 y no tiene hora límite propia. */
export const enFila = (t: Pick<TareaTurno, 'origen'>) => t.origen === 'sistema' || t.origen === 'externa'

/** Ids de lo que el encargado tiene a la vista: lo asignado, siempre; de lo sin asignar, las 5 más urgentes. */
export function visiblesParaEncargado(abiertas: TareaTurno[]): Set<string> {
  const ids = new Set<string>()
  const libres: TareaTurno[] = []
  for (const t of abiertas) {
    if (!enFila(t) || t.asignado_a) ids.add(t.id)
    else libres.push(t)
  }
  libres
    .sort((a, b) => (PRIORIDAD[a.tipo ?? ''] ?? 9) - (PRIORIDAD[b.tipo ?? ''] ?? 9) || a.created_at.localeCompare(b.created_at))
    .slice(0, TOPE_RESOLVER)
    .forEach((t) => ids.add(t.id))
  return ids
}

/** Plazo por defecto de cada momento del turno (si la tarea no tiene hora). */
const LIMITE: Record<Turno, Record<Momento, string>> = {
  manana: { apertura: '09:00', turno: '15:00', cierre: '15:45' },
  tarde: { apertura: '16:30', turno: '23:00', cierre: '23:45' },
  dia: { apertura: '10:00', turno: '20:00', cierre: '23:45' },
}
/** Desde esta hora (y hasta el corte de las 06) es turno tarde. */
const INICIO_TARDE = '15:30'

export function hhmm(d = new Date()): string {
  return d.toLocaleTimeString('en-GB', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false })
}

/** Turno en curso según la hora: de 06:00 a 15:29 mañana; después, tarde. */
export function turnoDeAhora(d = new Date()): Exclude<Turno, 'dia'> {
  const h = hhmm(d)
  return h >= '06:00' && h < INICIO_TARDE ? 'manana' : 'tarde'
}

/** Turno de una persona según la hora de entrada de su turno: antes de las 14, mañana. */
export function turnoDeEntrada(desde: string): Exclude<Turno, 'dia'> {
  return desde >= '06:00' && desde < '14:00' ? 'manana' : 'tarde'
}

const limpio = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')

// --- Tareas fijas -----------------------------------------------------------

/** Crea las tareas fijas del día (idempotente: la clave evita duplicados). */
export async function asegurarFijas(admin: SupabaseClient, fecha = fechaOperativa()): Promise<number> {
  const { data, error } = await admin.from('turno_tareas_def').select('*').eq('activo', true)
  if (error) return 0 // tabla todavía no creada
  const filas: Record<string, unknown>[] = []
  for (const d of (data ?? []) as Definicion[]) {
    if (!saleElDia(d, fecha)) continue
    const turnos: Turno[] = d.turno === 'ambos' ? ['manana', 'tarde'] : [d.turno]
    for (const t of turnos) {
      filas.push({
        fecha, turno: t, origen: 'fija', def_id: d.id, clave: `fija:${d.id}:${fecha}:${t}`, momento: d.momento,
        titulo: d.titulo, detalle: d.detalle, enlace_url: d.enlace_url, pide: d.pide, pide_etiqueta: d.pide_etiqueta, orden: d.orden,
        limite_at: instanteDe(fecha, d.hora ?? LIMITE[t][d.momento]).toISOString(),
      })
    }
  }
  if (filas.length === 0) return 0
  const { data: nuevas } = await admin.from('turno_tareas').upsert(filas, { onConflict: 'clave', ignoreDuplicates: true }).select('id')
  return (nuevas ?? []).length
}

// --- Lo que detecta la app --------------------------------------------------

type Hallazgo = { ref: string; titulo: string; detalle: string; enlace_url: string | null; pide?: Pide; pide_etiqueta?: string | null }
type Detector = { tipo: string; seCierraSolo: boolean; buscar: (admin: SupabaseClient, ahora: Date) => Promise<Hallazgo[]> }

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`
const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString('es-AR')
const diaMes = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}`

function mediana(xs: number[]): number {
  const s = [...xs].sort((a, b) => a - b)
  const m = Math.floor(s.length / 2)
  return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2
}

const DETECTORES: Detector[] = [
  {
    // Producción cargada que nadie confirmó: el stock no suma hasta que se confirma.
    tipo: 'produccion',
    seCierraSolo: true,
    buscar: async (admin, ahora) => {
      const antes = new Date(ahora.getTime() - 3 * 3_600_000).toISOString()
      const { data } = await admin.from('production_orders').select('id, name, submitted_at').eq('status', 'pending_review').lt('submitted_at', antes).order('submitted_at').limit(200)
      const todas = (data ?? []) as { id: number; name: string; submitted_at: string }[]
      // Las de la última semana, una por una; las más viejas, juntas en una sola tarea.
      const semana = ahora.getTime() - 7 * 86_400_000
      const viejas = todas.filter((o) => Date.parse(o.submitted_at) < semana)
      const out: Hallazgo[] = todas.filter((o) => Date.parse(o.submitted_at) >= semana).map((o) => ({
        ref: String(o.id),
        titulo: `Confirmar producción: ${o.name}`,
        detalle: `Está cargada desde el ${diaMes(o.submitted_at)} y no suma al stock hasta que se confirma (o se rechaza con motivo).`,
        enlace_url: `/cocina/produccion/${o.id}`,
      }))
      if (viejas.length) out.push({
        ref: 'viejas',
        titulo: `${viejas.length} producciones viejas sin confirmar`,
        detalle: `La más antigua es del ${diaMes(viejas[0].submitted_at)}. Confirmar las que se hicieron y rechazar (con motivo) las que no.`,
        enlace_url: '/cocina/produccion',
      })
      return out
    },
  },
  {
    // Stock negativo o imposible (ej. 5.494 pollos): hay que recontar.
    tipo: 'stock',
    seCierraSolo: true,
    buscar: async (admin) => {
      const { data } = await admin.from('stock_items').select('id, name, unit, current_qty, min_qty, cost_per_unit, is_produced').eq('is_active', true)
      const items = (data ?? []) as { id: string; name: string; unit: string; current_qty: number; min_qty: number; cost_per_unit: number | null; is_produced: boolean }[]
      const valor = (i: (typeof items)[number]) => Math.abs(Number(i.current_qty)) * Number(i.cost_per_unit ?? 0)
      const negativos = items.filter((i) => Number(i.current_qty) < 0).sort((a, b) => valor(b) - valor(a)).slice(0, 8)
      const imposibles = items.filter((i) => i.is_produced && Number(i.current_qty) > 20 * Math.max(Number(i.min_qty) || 0, 5)).sort((a, b) => valor(b) - valor(a)).slice(0, 5)
      return [
        ...negativos.map((i) => ({ ref: i.id, titulo: `Recontar ${i.name}`, detalle: `El sistema da ${num(Number(i.current_qty))} ${i.unit} (negativo): falta cargar una entrada o una producción, o el conteo está mal.`, enlace_url: `/stock/item/${i.id}` })),
        ...imposibles.map((i) => ({ ref: i.id, titulo: `Recontar ${i.name}`, detalle: `El sistema da ${num(Number(i.current_qty))} ${i.unit}, mucho más de lo que puede haber: seguro es un error de carga.`, enlace_url: `/stock/item/${i.id}` })),
      ]
    },
  },
  {
    // Compras de las últimas 36 h con precio o cantidad fuera de lo normal: quien recibió explica.
    tipo: 'compra',
    seCierraSolo: false,
    buscar: async (admin, ahora) => {
      const desde = new Date(ahora.getTime() - 60 * 86_400_000).toISOString()
      const recientes = ahora.getTime() - 36 * 3_600_000
      const filas: { id: number; stock_item_id: string; qty: number; unit: string | null; cost_per_unit: number | null; received_at: string }[] = []
      for (let d = 0; d < 20_000; d += 1000) {
        const { data } = await admin.from('stock_receipts').select('id, stock_item_id, qty, unit, cost_per_unit, received_at')
          .gte('received_at', desde).not('stock_item_id', 'is', null).order('id').range(d, d + 999)
        const pagina = (data ?? []) as typeof filas
        filas.push(...pagina)
        if (pagina.length < 1000) break
      }
      const porItem = new Map<string, typeof filas>()
      for (const f of filas) porItem.set(f.stock_item_id, [...(porItem.get(f.stock_item_id) ?? []), f])
      const nuevas = filas.filter((f) => Date.parse(f.received_at) >= recientes)
      if (nuevas.length === 0) return []
      const { data: nombres } = await admin.from('stock_items').select('id, name, unit').in('id', [...new Set(nuevas.map((n) => n.stock_item_id))])
      const item = new Map(((nombres ?? []) as { id: string; name: string; unit: string }[]).map((i) => [i.id, i]))
      const out: Hallazgo[] = []
      for (const n of nuevas) {
        const previas = (porItem.get(n.stock_item_id) ?? []).filter((p) => p.id !== n.id && Date.parse(p.received_at) < Date.parse(n.received_at))
        if (previas.length < 3) continue
        const it = item.get(n.stock_item_id)
        const nombre = it?.name ?? 'insumo'
        const unidad = n.unit ?? it?.unit ?? ''
        const precios = previas.map((p) => Number(p.cost_per_unit)).filter((x) => x > 0)
        const cu = Number(n.cost_per_unit)
        if (cu > 0 && precios.length >= 3) {
          const habitual = mediana(precios)
          if (cu > habitual * 1.15 && (cu - habitual) * Number(n.qty) >= 2000) {
            out.push({
              ref: `precio:${n.id}`,
              titulo: `Explicar el precio de ${nombre}`,
              detalle: `Entró a ${pesos(cu)} por ${unidad}; lo habitual es ${pesos(habitual)} (${Math.round((cu / habitual - 1) * 100)} % más). ¿Subió, se pagó de más o se cargó mal?`,
              enlace_url: `/stock/item/${n.stock_item_id}`,
              pide: 'nota', pide_etiqueta: 'Explicación',
            })
          }
        }
        const cantidades = previas.map((p) => Number(p.qty)).filter((x) => x > 0)
        if (cantidades.length >= 3 && Number(n.qty) > 8 * mediana(cantidades)) {
          out.push({
            ref: `cantidad:${n.id}`,
            titulo: `Revisar la carga de ${nombre}`,
            detalle: `Entraron ${num(Number(n.qty))} ${unidad}; lo normal es unos ${num(mediana(cantidades))}. Si fue un error de unidad, corregilo en Fudo.`,
            enlace_url: `/stock/item/${n.stock_item_id}`,
            pide: 'nota', pide_etiqueta: 'Qué pasó',
          })
        }
      }
      return out
    },
  },
  {
    // Por vencer en 2 días (cargado por el local o lote de producción): proponer promo.
    tipo: 'vence',
    seCierraSolo: true,
    buscar: async (admin, ahora) => {
      const hoy = fechaOperativa(ahora)
      const tope = new Date(Date.parse(`${hoy}T12:00:00-03:00`) + 2 * 86_400_000).toISOString().slice(0, 10)
      const ayer = new Date(Date.parse(`${hoy}T12:00:00-03:00`) - 86_400_000).toISOString().slice(0, 10)
      const [{ data: cargados }, { data: lotes }, { count: lotesViejos }] = await Promise.all([
        admin.from('vencimientos').select('id, producto, cantidad, unidad, vence_el').eq('estado', 'activo').lte('vence_el', tope),
        admin.from('stock_lots').select('id, qty_remaining, unit, expires_at, stock_items(name)').eq('status', 'active').gt('qty_remaining', 0)
          .gte('expires_at', `${ayer}T00:00:00-03:00`).lte('expires_at', `${tope}T23:59:59-03:00`).limit(30),
        admin.from('stock_lots').select('id', { count: 'exact', head: true }).eq('status', 'active').gt('qty_remaining', 0).lt('expires_at', `${ayer}T00:00:00-03:00`),
      ])
      const viejos: Hallazgo[] = lotesViejos ? [{
        ref: 'lotes-vencidos',
        titulo: `Dar de baja ${lotesViejos} lote${lotesViejos > 1 ? 's' : ''} vencido${lotesViejos > 1 ? 's' : ''}`,
        detalle: 'Figuran activos con fecha pasada: si ya no están, dalos de baja; si están, tiralos y registralo como merma.',
        enlace_url: '/stock/lotes',
      }] : []
      const texto = (vence: string) => (vence < hoy ? `venció el ${diaMes(vence)}` : vence === hoy ? 'vence hoy' : `vence el ${diaMes(vence)}`)
      return [
        ...viejos,
        ...((cargados ?? []) as { id: string; producto: string; cantidad: number | null; unidad: string | null; vence_el: string }[]).map((v) => ({
          ref: `v:${v.id}`,
          titulo: `${v.producto}: ${texto(v.vence_el)}`,
          detalle: `${v.cantidad ? `${num(Number(v.cantidad))} ${v.unidad ?? ''} · ` : ''}Proponé cómo moverlo (promo, box, menú) y avisá a Joaquín y a los socios.`,
          enlace_url: '/turno#vencimientos', pide: 'nota' as Pide, pide_etiqueta: 'Qué proponés',
        })),
        ...((lotes ?? []) as unknown as { id: number; qty_remaining: number; unit: string; expires_at: string; stock_items: { name: string } | null }[]).map((l) => ({
          ref: `l:${l.id}`,
          titulo: `${l.stock_items?.name ?? 'Lote'}: ${texto(l.expires_at.slice(0, 10))}`,
          detalle: `Quedan ${num(Number(l.qty_remaining))} ${l.unit}. Proponé cómo moverlo y avisá a Joaquín y a los socios.`,
          enlace_url: '/stock', pide: 'nota' as Pide, pide_etiqueta: 'Qué proponés',
        })),
      ]
    },
  },
  {
    // Pedido web pagado hace más de 20 minutos y todavía sin preparar.
    tipo: 'tienda',
    seCierraSolo: true,
    buscar: async (admin, ahora) => {
      const antes = new Date(ahora.getTime() - 20 * 60_000).toISOString()
      const { data, error } = await admin.from('tienda_ventas').select('id, codigo, cliente_nombre, pagado_at').eq('estado', 'pagado').lt('pagado_at', antes).limit(30)
      if (error) return []
      return ((data ?? []) as { id: string; codigo: string; cliente_nombre: string }[]).map((v) => ({
        ref: v.id,
        titulo: `Preparar el pedido web ${v.codigo}`,
        detalle: `De ${v.cliente_nombre}: está pagado y espera. Cuando esté, marcalo «Listo» en Tienda.`,
        enlace_url: '/tienda',
      }))
    },
  },
]

/** Busca lo que hay que resolver, crea las tareas nuevas y cierra solas las que ya se corrigieron. */
export async function detectar(admin: SupabaseClient, ahora = new Date()): Promise<{ nuevas: TareaTurno[]; resueltas: number }> {
  const fecha = fechaOperativa(ahora)
  const nuevas: TareaTurno[] = []
  let resueltas = 0
  for (const d of DETECTORES) {
    let hallados: Hallazgo[]
    try {
      hallados = await d.buscar(admin, ahora)
    } catch (err) {
      console.error(`[turno/detectar] ${d.tipo}`, err instanceof Error ? err.message : err)
      continue
    }
    const { data: abiertas, error } = await admin.from('turno_tareas').select('id, ref').eq('origen', 'sistema').eq('tipo', d.tipo).in('estado', ABIERTAS)
    if (error) return { nuevas, resueltas } // tabla todavía no creada
    const yaAbiertas = new Set(((abiertas ?? []) as { ref: string }[]).map((a) => a.ref))
    const filas = hallados.filter((h) => !yaAbiertas.has(h.ref)).map((h) => ({
      fecha, turno: 'dia', origen: 'sistema', tipo: d.tipo, ref: h.ref, clave: `sis:${d.tipo}:${h.ref}:${fecha}`, momento: 'turno',
      titulo: h.titulo.slice(0, 140), detalle: h.detalle, enlace_url: h.enlace_url, pide: h.pide ?? 'check', pide_etiqueta: h.pide_etiqueta ?? null,
      orden: 5, limite_at: null,
    }))
    if (filas.length) {
      const { data } = await admin.from('turno_tareas').upsert(filas, { onConflict: 'clave', ignoreDuplicates: true }).select('*')
      nuevas.push(...((data ?? []) as TareaTurno[]))
    }
    if (d.seCierraSolo) {
      const siguen = new Set(hallados.map((h) => h.ref))
      const corregidas = ((abiertas ?? []) as { id: string; ref: string }[]).filter((a) => !siguen.has(a.ref)).map((a) => a.id)
      if (corregidas.length) {
        const { data } = await admin.from('turno_tareas').update({ estado: 'resuelta', hecho_at: ahora.toISOString(), nota: 'Se corrigió (lo vio el sistema).', updated_at: ahora.toISOString() })
          .in('id', corregidas).in('estado', ABIERTAS).select('id')
        resueltas += (data ?? []).length
      }
    }
  }
  return { nuevas, resueltas }
}

// --- Tareas que mandan los controles programados ------------------------------

export type Externa = { clave: string; titulo: string; detalle?: string; enlace_url?: string; pide?: Pide }

/**
 * Alta de anomalías que detectan los controles programados (producción, stock, compras, pan).
 * La clave identifica el problema: si ya hay una abierta con esa clave no se repite; si se
 * cerró y vuelve a aparecer otro día, entra de nuevo.
 */
export async function cargarExternas(admin: SupabaseClient, items: unknown[], ahora = new Date()): Promise<TareaTurno[]> {
  const fecha = fechaOperativa(ahora)
  const { data: abiertas } = await admin.from('turno_tareas').select('ref').eq('origen', 'externa').in('estado', ABIERTAS).limit(500)
  const yaAbiertas = new Set(((abiertas ?? []) as { ref: string | null }[]).map((a) => a.ref))
  const filas = items.slice(0, 40).map((x) => {
    const v = (x ?? {}) as Record<string, unknown>
    const clave = limpio(v.clave, 120).replace(/[^\w:.-]/g, '')
    const titulo = limpio(v.titulo, 140)
    if (!clave || titulo.length < 3 || yaAbiertas.has(clave)) return null
    const pide: Pide = v.pide === 'nota' || v.pide === 'dato' ? v.pide : 'check'
    const enlace = limpio(v.enlace_url, 200)
    return {
      fecha, turno: 'dia', origen: 'externa', tipo: 'control', ref: clave, clave: `ext:${clave}:${fecha}`, momento: 'turno',
      titulo, detalle: limpio(v.detalle, 800) || null, enlace_url: enlace.startsWith('/') ? enlace : null,
      pide, pide_etiqueta: pide === 'nota' ? 'Qué se hizo' : null, orden: 6,
      limite_at: null,
    }
  }).filter(Boolean) as Record<string, unknown>[]
  if (!filas.length) return []
  const { data, error } = await admin.from('turno_tareas').upsert(filas, { onConflict: 'clave', ignoreDuplicates: true }).select('*')
  if (error) throw error
  return (data ?? []) as TareaTurno[]
}

/** Avisa al encargado de turno lo nuevo que entra en las 5 que tiene a la vista. Antes del arranque, nada. */
export async function avisarNuevas(admin: SupabaseClient, nuevas: TareaTurno[], ahora = new Date()): Promise<number> {
  const fecha = fechaOperativa(ahora)
  if (!nuevas.length || !enMarcha(await leerAjustes(admin), fecha)) return 0
  const { data: fila } = await admin.from('turno_tareas').select('*').in('estado', ABIERTAS).in('origen', ['sistema', 'externa']).limit(500)
  const vis = visiblesParaEncargado((fila ?? []) as TareaTurno[])
  const aVista = nuevas.filter((n) => vis.has(n.id))
  if (!aVista.length) return 0
  const b = new Buzon()
  b.agregar(await encargadosDeTurno(admin, fecha), aVista.map((n) => n.titulo).join(' · '))
  await b.mandar(() => (aVista.length === 1 ? '📋 Nueva para resolver' : `📋 ${aVista.length} nuevas para resolver`), '/turno')
  return aVista.length
}

// --- Avisos -------------------------------------------------------------------

/** Junta los avisos por persona: uno solo con todas sus tareas, en vez de diez seguidos. */
class Buzon {
  private porPersona = new Map<string, string[]>()
  agregar(ids: string[], linea: string) {
    for (const id of new Set(ids)) this.porPersona.set(id, [...(this.porPersona.get(id) ?? []), linea])
  }
  async mandar(titulo: (n: number) => string, url: string) {
    await Promise.allSettled([...this.porPersona].map(([id, lineas]) =>
      sendPushToUser(id, { title: titulo(lineas.length), body: lineas.slice(0, 4).join(' · ') + (lineas.length > 4 ? ` y ${lineas.length - 4} más` : ''), url }),
    ))
    return this.porPersona.size
  }
}

/** Revisa el checklist y manda los avisos que correspondan. Idempotente. */
export async function procesarChecklist(admin: SupabaseClient, ahora = new Date()): Promise<Record<string, number>> {
  const fecha = fechaOperativa(ahora)
  const cont = { fijas: 0, nuevas: 0, resueltas: 0, automaticas: 0, avisos: 0, escaladas: 0, resumen: 0 }
  cont.fijas = await asegurarFijas(admin, fecha)
  const { error: sinTabla } = await admin.from('turno_tareas').select('id', { head: true, count: 'exact' }).limit(1)
  if (sinTabla) return cont

  // Antes de avisar atrasos: cerrar las fijas que ya se ven hechas.
  cont.automaticas = await cerrarComprobadas(admin, fecha, ahora).catch((err) => {
    console.error('[turno/automaticas]', err instanceof Error ? err.message : err)
    return 0
  })

  // Lo que detecta la app: cada 15 minutos (las consultas no son livianas).
  const ajustes = await leerAjustes(admin)
  let nuevas: TareaTurno[] = []
  if (ahora.getUTCMinutes() % 15 < 5) {
    const r = await detectar(admin, ahora)
    nuevas = r.nuevas
    cont.nuevas = nuevas.length
    cont.resueltas = r.resueltas
  }

  // Antes del arranque la lista se arma y se ve, pero no se avisa nada a nadie.
  if (!enMarcha(ajustes, fecha)) {
    cont.nuevas = 0
    return cont
  }
  // Desde las 06:00, que es cuando empieza el día operativo («00:00» sería la medianoche siguiente).
  const arranque = ajustes.inicio ? instanteDe(ajustes.inicio, '06:00').getTime() : 0

  let encargados: string[] | null = null
  const getEncargados = async () => (encargados ??= await encargadosDeTurno(admin, fecha))

  // Solo se avisa lo nuevo que entra en las 5 que ve el encargado; el resto espera su turno.
  await avisarNuevas(admin, nuevas, ahora)

  const { data } = await admin.from('turno_tareas').select('*').in('estado', ABIERTAS).not('limite_at', 'is', null).lte('limite_at', ahora.toISOString()).limit(300)
  const vencidas = (data ?? []) as TareaTurno[]
  const reservar = async (t: TareaTurno, campo: 'aviso_at' | 'escalado_at') => {
    const { data: ok } = await admin.from('turno_tareas').update({ [campo]: ahora.toISOString() }).eq('id', t.id).is(campo, null).in('estado', ABIERTAS).select('id')
    return (ok ?? []).length > 0
  }
  const aviso = new Buzon()
  const escala = new Buzon()
  for (const t of vencidas) {
    // Lo del sistema no corre contra reloj: va de a 5 y lo que quede abierto sale en el resumen.
    if (enFila(t)) continue
    const limite = Date.parse(t.limite_at!)
    // Creada después de su plazo (lista cambiada a mitad del día): no se avisa un atraso que nadie pudo cumplir.
    if (Date.parse(t.created_at) >= limite) continue
    // Atrasos de antes del arranque: no se avisan.
    if (limite < arranque) continue
    if (!t.aviso_at && await reservar(t, 'aviso_at')) {
      aviso.agregar(t.asignado_a ? [t.asignado_a] : await getEncargados(), t.titulo)
      cont.avisos++
    }
    if (!t.escalado_at && ahora.getTime() >= limite + ESCALA_MIN * 60_000 && await reservar(t, 'escalado_at')) {
      // Al momento, solo al encargado; Joaquín lo ve en el resumen de la noche.
      escala.agregar(await getEncargados(), t.titulo)
      cont.escaladas++
    }
  }
  await aviso.mandar((n) => (n === 1 ? '⏰ Se vence una tarea del turno' : `⏰ Se vencen ${n} tareas del turno`), '/turno')
  await escala.mandar((n) => (n === 1 ? '⚠️ Sigue sin hacer' : `⚠️ ${n} tareas siguen sin hacer`), '/turno')

  cont.resumen = await resumenDelDia(admin, ahora)
  return cont
}

// --- Resumen del día ------------------------------------------------------------

const CLAVE_RESUMEN = 'turno_resumen_ultimo'

/** Telegram recibe HTML: un «<» o «&» en una nota haría que rechace el mensaje entero. */
const aHtml = (t: string) => t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/^\*(.+)\*$/gm, '<b>$1</b>')

/** A las 23:55: lo que no se hizo, con el motivo, y lo que explicaron. Una vez por día. */
export async function resumenDelDia(admin: SupabaseClient, ahora = new Date(), forzar = false): Promise<number> {
  const h = hhmm(ahora)
  if (!forzar && !(h >= '23:55' || h < '00:30')) return 0
  const fecha = fechaOperativa(ahora)
  const { data: marca } = await admin.from('app_settings').select('value').eq('key', CLAVE_RESUMEN).maybeSingle()
  if (!forzar && (marca as { value?: { fecha?: string } } | null)?.value?.fecha === fecha) return 0
  if (!forzar) await admin.from('app_settings').upsert({ key: CLAVE_RESUMEN, value: { fecha } }, { onConflict: 'key' })

  const texto = await textoResumen(admin, fecha)
  if (!texto) return 0
  const control = (await leerAcceso(admin)).editores
  await Promise.allSettled(control.map((id) => sendPushToUser(id, { title: '📋 Checklist del día', body: texto.corto, url: '/turno' })))
  await enviarTelegram(admin, aHtml(texto.largo)).catch(() => null)
  return 1
}

export async function textoResumen(admin: SupabaseClient, fecha: string): Promise<{ corto: string; largo: string } | null> {
  const { data } = await admin.from('turno_tareas').select('*').or(`fecha.eq.${fecha},and(estado.in.(pendiente,asignada),origen.neq.fija)`).limit(500)
  const todas = (data ?? []) as TareaTurno[]
  const fijas = todas.filter((t) => t.origen === 'fija' && t.fecha === fecha)
  if (todas.length === 0) return null
  const ids = [...new Set(todas.flatMap((t) => [t.asignado_a, t.hecho_por]).filter(Boolean) as string[])]
  const { data: perfiles } = ids.length ? await admin.from('profiles').select('id, first_name').in('id', ids) : { data: [] }
  const nombre = new Map(((perfiles ?? []) as { id: string; first_name: string | null }[]).map((p) => [p.id, p.first_name ?? '']))
  const quien = (t: TareaTurno) => laCerroElSistema(t) ? 'lo vio el sistema' : nombre.get(t.hecho_por ?? t.asignado_a ?? '') || 'sin asignar'

  const lineas: string[] = [`*Checklist del turno · ${diaMes(fecha)}*`]
  for (const turno of ['manana', 'tarde', 'dia'] as Turno[]) {
    const del = fijas.filter((t) => t.turno === turno)
    if (!del.length) continue
    const hechas = del.filter((t) => t.estado === 'hecha').length
    const solas = del.filter(laCerroElSistema).length
    lineas.push(`${NOMBRE_TURNO[turno]}: ${hechas} de ${del.length} (${Math.round((hechas / del.length) * 100)} %)${solas ? `, ${solas} las comprobó el sistema` : ''}`)
  }
  const sinHacer = fijas.filter((t) => ABIERTAS.includes(t.estado))
  const noSePudo = todas.filter((t) => t.estado === 'no_se_pudo' && t.fecha === fecha)
  const explicadas = todas.filter((t) => t.origen !== 'fija' && t.estado === 'hecha' && t.nota && t.fecha === fecha)
  const abiertas = todas.filter((t) => t.origen !== 'fija' && ABIERTAS.includes(t.estado))
  const resueltas = todas.filter((t) => t.origen !== 'fija' && (t.estado === 'hecha' || t.estado === 'resuelta') && (t.hecho_at ?? '').slice(0, 10) >= fecha)

  if (sinHacer.length) lineas.push('', `*Sin hacer (${sinHacer.length})*`, ...sinHacer.map((t) => `- ${t.titulo} (${NOMBRE_TURNO[t.turno].replace('Turno ', '')}, ${quien(t)})`))
  const tarde = fijas.filter((t) => t.escalado_at && t.estado === 'hecha')
  if (tarde.length) lineas.push('', `*Hechas con más de una hora de atraso (${tarde.length})*`, ...tarde.map((t) => `- ${t.titulo} (${quien(t)})`))
  if (noSePudo.length) lineas.push('', `*No se pudo (${noSePudo.length})*`, ...noSePudo.map((t) => `- ${t.titulo}: ${t.nota ?? 'sin motivo'} (${quien(t)})`))
  if (explicadas.length) lineas.push('', '*Explicaciones y propuestas*', ...explicadas.map((t) => `- ${t.titulo}: ${t.nota} (${quien(t)})`))
  lineas.push('', `Para resolver: ${resueltas.length} resueltas hoy, ${abiertas.length} siguen abiertas.`)
  if (abiertas.length) lineas.push(...abiertas.slice(0, 10).map((t) => `- ${t.titulo}`))

  const hechasFijas = fijas.filter((t) => t.estado === 'hecha').length
  const corto = `${hechasFijas} de ${fijas.length} hechas · ${sinHacer.length} sin hacer · ${abiertas.length} para resolver abiertas`
  return { corto, largo: lineas.join('\n') }
}

// --- Cierre de turno: el encargado no ficha la salida con tareas sin cerrar --------

/**
 * Tareas fijas del turno de esta persona que siguen abiertas, si hoy trabaja de
 * encargado o cajero. Cada una se cierra con «hecha» o con «no se pudo» y el
 * motivo: así nadie se va sin dar cuenta. Ante cualquier error, no frena.
 */
export async function pendientesDeCierre(admin: SupabaseClient, userId: string, ahora = new Date()): Promise<string[]> {
  try {
    // Se enciende desde la app_settings «turno_checklist» → { bloquear_salida: true }.
    const ajustes = await leerAjustes(admin)
    const fecha = fechaOperativa(ahora)
    if (!bloqueaSalida(ajustes, fecha)) return []
    const { turnosDelDia, ROLES_ENCARGADO_TURNO } = await import('@/lib/turnos/rol-del-turno')
    const suyo = (await turnosDelDia(admin, fecha))
      .filter((t) => t.user_id === userId && (ROLES_ENCARGADO_TURNO as readonly string[]).includes(t.rol))
      .sort((a, b) => Math.abs(a.inicio - ahora.getTime()) - Math.abs(b.inicio - ahora.getTime()))[0]
    if (!suyo) return []
    const turno = turnoDeEntrada(suyo.desde)
    // Lo que terminó recién se comprueba ahora, sin esperar la próxima pasada. Si Fudo tarda, no demora la salida.
    await Promise.race([cerrarComprobadas(admin, fecha, ahora, turno).catch(() => 0), new Promise((ok) => setTimeout(ok, 6000))])
    const { data, error } = await admin.from('turno_tareas').select('titulo').eq('fecha', fecha).eq('origen', 'fija').eq('turno', turno).in('estado', ABIERTAS).order('orden')
    if (error) return []
    return ((data ?? []) as { titulo: string }[]).map((t) => t.titulo)
  } catch {
    return []
  }
}
