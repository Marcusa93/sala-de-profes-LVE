import { createHmac, timingSafeEqual } from 'node:crypto'
import { db, ErrorEgresados, hoyAr } from './nucleo'
import { avisarDetalle } from './push'
import { leerKiosco } from './estrellitas'
import { SITIO_WEB } from '@/lib/tienda/web'
import { APP_URL } from '@/lib/app-url'
import type { TiendaDb } from '@/lib/tienda/db'

// ---------------------------------------------------------------------------
// Club LVE — canal directo con los socios.
// El equipo escribe un mensaje, elige a quiénes y por dónde (aviso al teléfono,
// mail o los dos) y lo manda ahora o lo programa (lo dispara el pulso cada 10 min).
// Cada socio lo ve además en "Mensajes" de su libreta; leido_at cuenta aperturas.
// Los mails siempre llevan enlace de baja (egresados.mail_baja).
// ---------------------------------------------------------------------------

export type Canal = 'push' | 'mail' | 'ambos'
/** Cualquier grupo puede llevar `excluir` (personas que no lo reciben). */
export type Segmento = SegmentoBase & { excluir?: string[] }
type SegmentoBase =
  | { tipo: 'personas'; ids: string[] }
  | { tipo: 'todos' }
  | { tipo: 'club' }
  | { tipo: 'abanderados' }
  | { tipo: 'plan'; plan: string }
  | { tipo: 'inactivos'; dias: number }
  | { tipo: 'nuevos'; dias: number }
  | { tipo: 'cumple_mes' }
  | { tipo: 'vencen'; dias: number }
  | { tipo: 'cerca_premio' }
  | { tipo: 'sin_avisos' }

export type Persona = { id: string; nombre: string; email: string | null; tipo: string; plan: string | null; plan_hasta: string | null; cumple: string | null; created_at: string; mail_baja: boolean }

export type MensajeFila = {
  id: string
  titulo: string
  cuerpo: string
  boton: string | null
  url: string | null
  canal: Canal
  segmento: Segmento
  estado: 'programado' | 'enviando' | 'enviado' | 'cancelado'
  programado_at: string
  enviado_at: string | null
  destinatarios: number
  push_ok: number
  mail_ok: number
  creado_por: string | null
  created_at: string
  abiertos: number
}

export type Alcance = { total: number; con_avisos: number; con_mail: number }
export type SocioLista = { id: string; nombre: string; tipo: string; plan: string | null; avisos: boolean; mail: boolean }

export type PanelMensajes = {
  mensajes: MensajeFila[]
  alcance: Alcance & { mail_baja: number; activos: number }
  planes: { id: string; nombre: string }[]
  /** Todos los activos, para elegir a mano. */
  socios: SocioLista[]
}

// --- Baja de mails ---------------------------------------------------------------------

function secreto(): string {
  return process.env.EGRESADOS_API_SECRET || process.env.CRON_SECRET || process.env.SUPABASE_SERVICE_ROLE_KEY || 'lve'
}

function firma(id: string): string {
  return createHmac('sha256', secreto()).update(`baja:${id}`).digest('base64url').slice(0, 24)
}

export function enlaceBaja(egresadoId: string): string {
  return `${APP_URL}/api/egresados/baja?e=${egresadoId}&t=${firma(egresadoId)}`
}

export function firmaValida(id: string, t: string): boolean {
  if (!/^[0-9a-f-]{36}$/i.test(id) || typeof t !== 'string') return false
  const a = Buffer.from(firma(id))
  const b = Buffer.from(t)
  return a.length === b.length && timingSafeEqual(a, b)
}

export async function cambiarMails(egresadoId: string, quiere: boolean, admin: TiendaDb = db()) {
  const { error } = await admin
    .from('egresados')
    .update({ mail_baja: !quiere, mail_baja_at: quiere ? null : new Date().toISOString() })
    .eq('id', egresadoId)
  if (error) throw error
}

// --- A quiénes -----------------------------------------------------------------------

const NUMERO = (v: unknown, min: number, max: number, def: number) => {
  const n = Math.trunc(Number(v))
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def
}

const ID = /^[0-9a-f-]{36}$/i
const ids = (v: unknown): string[] => (Array.isArray(v) ? [...new Set(v.filter((x): x is string => typeof x === 'string' && ID.test(x)))].slice(0, 1000) : [])

export function leerSegmento(v: unknown): Segmento {
  const s = (v ?? {}) as Record<string, unknown>
  const base = leerBase(s)
  const excluir = ids(s.excluir)
  return excluir.length ? { ...base, excluir } : base
}

function leerBase(s: Record<string, unknown>): SegmentoBase {
  switch (s.tipo) {
    case 'personas': {
      const lista = ids(s.ids)
      if (!lista.length) throw new ErrorEgresados('Elegí al menos una persona.')
      return { tipo: 'personas', ids: lista }
    }
    case 'club':
    case 'abanderados':
    case 'cumple_mes':
    case 'cerca_premio':
    case 'sin_avisos':
      return { tipo: s.tipo } as SegmentoBase
    case 'plan':
      if (typeof s.plan !== 'string' || !/^[a-z0-9_-]{1,30}$/.test(s.plan)) throw new ErrorEgresados('Elegí el plan.')
      return { tipo: 'plan', plan: s.plan }
    case 'inactivos':
      return { tipo: 'inactivos', dias: NUMERO(s.dias, 7, 365, 21) }
    case 'nuevos':
      return { tipo: 'nuevos', dias: NUMERO(s.dias, 1, 90, 7) }
    case 'vencen':
      return { tipo: 'vencen', dias: NUMERO(s.dias, 1, 90, 30) }
    default:
      return { tipo: 'todos' }
  }
}

export function textoSegmento(s: Segmento, planes: { id: string; nombre: string }[] = []): string {
  const menos = s.excluir?.length ? ` (menos ${s.excluir.length})` : ''
  return textoBase(s, planes) + menos
}

function textoBase(s: SegmentoBase, planes: { id: string; nombre: string }[]): string {
  switch (s.tipo) {
    case 'personas': return s.ids.length === 1 ? '1 persona elegida' : `${s.ids.length} personas elegidas`
    case 'todos': return 'Todos (Club y abanderados)'
    case 'club': return 'Todo el Club'
    case 'abanderados': return 'Abanderados'
    case 'plan': return `Plan ${planes.find((p) => p.id === s.plan)?.nombre ?? s.plan}`
    case 'inactivos': return `Sin venir hace ${s.dias} días o más`
    case 'nuevos': return `Se sumaron en los últimos ${s.dias} días`
    case 'cumple_mes': return 'Cumplen años este mes'
    case 'vencen': return `Les vencen estrellitas en ${s.dias} días`
    case 'cerca_premio': return 'Cerca de un premio de El Kiosco'
    case 'sin_avisos': return 'Sin los avisos activados'
  }
}

const vigente = (p: Persona, hoy: string) => !!p.plan && p.plan !== 'gratis' && (!p.plan_hasta || p.plan_hasta >= hoy)

async function personasActivas(admin: TiendaDb): Promise<Persona[]> {
  let r = await admin.from('egresados').select('id, nombre, email, tipo, plan, plan_hasta, cumple, created_at, mail_baja').eq('estado', 'activo')
  if (r.error && /mail_baja/.test(r.error.message)) {
    r = (await admin.from('egresados').select('id, nombre, email, tipo, plan, plan_hasta, cumple, created_at').eq('estado', 'activo')) as typeof r
  }
  if (r.error) throw r.error
  return ((r.data ?? []) as Record<string, unknown>[]).map((p) => ({
    id: p.id as string,
    nombre: String(p.nombre ?? ''),
    email: (p.email as string | null) ?? null,
    tipo: String(p.tipo ?? ''),
    plan: (p.plan as string | null) ?? null,
    plan_hasta: (p.plan_hasta as string | null) ?? null,
    cumple: (p.cumple as string | null) ?? null,
    created_at: String(p.created_at ?? ''),
    mail_baja: p.mail_baja === true,
  }))
}

/** Última visita de cada persona (canje o compra que sumó estrellitas). */
async function ultimasVisitas(admin: TiendaDb): Promise<Map<string, string>> {
  const [canjes, compras] = await Promise.all([
    admin.from('egresados_canjes').select('egresado_id, created_at').eq('anulado', false).order('created_at', { ascending: false }).limit(5000),
    admin.from('club_estrellitas').select('egresado_id, created_at').eq('tipo', 'compra').eq('anulado', false).order('created_at', { ascending: false }).limit(5000),
  ])
  const m = new Map<string, string>()
  for (const v of [...((canjes.data ?? []) as { egresado_id: string; created_at: string }[]), ...((compras.data ?? []) as { egresado_id: string; created_at: string }[])]) {
    const u = m.get(v.egresado_id)
    if (!u || v.created_at > u) m.set(v.egresado_id, v.created_at)
  }
  return m
}

async function saldos(admin: TiendaDb, hoy: string): Promise<Map<string, { saldo: number; vence: { fecha: string; cantidad: number }[] }>> {
  const { data } = await admin.from('club_estrellitas').select('egresado_id, restantes, vence_el').eq('anulado', false).gt('restantes', 0).gte('vence_el', hoy)
  const m = new Map<string, { saldo: number; vence: { fecha: string; cantidad: number }[] }>()
  for (const r of (data ?? []) as { egresado_id: string; restantes: number; vence_el: string }[]) {
    const x = m.get(r.egresado_id) ?? { saldo: 0, vence: [] }
    x.saldo += Number(r.restantes)
    x.vence.push({ fecha: r.vence_el, cantidad: Number(r.restantes) })
    m.set(r.egresado_id, x)
  }
  return m
}

export async function resolverSegmento(s: Segmento, admin: TiendaDb = db()): Promise<Persona[]> {
  const lista = await resolverBase(s, admin)
  if (!s.excluir?.length) return lista
  const fuera = new Set(s.excluir)
  return lista.filter((p) => !fuera.has(p.id))
}

async function resolverBase(s: SegmentoBase, admin: TiendaDb): Promise<Persona[]> {
  const hoy = hoyAr()
  const todas = await personasActivas(admin)
  const club = todas.filter((p) => p.tipo === 'egresado')
  switch (s.tipo) {
    case 'personas': {
      const elegidos = new Set(s.ids)
      return todas.filter((p) => elegidos.has(p.id))
    }
    case 'todos':
      return todas
    case 'club':
      return club
    case 'abanderados':
      return todas.filter((p) => p.tipo === 'abanderado')
    case 'plan':
      return club.filter((p) => (s.plan === 'gratis' ? !vigente(p, hoy) : vigente(p, hoy) && p.plan === s.plan))
    case 'nuevos': {
      const desde = Date.now() - s.dias * 86400_000
      return club.filter((p) => Date.parse(p.created_at) >= desde)
    }
    case 'cumple_mes':
      return todas.filter((p) => p.cumple && p.cumple.slice(5, 7) === hoy.slice(5, 7))
    case 'inactivos': {
      const visitas = await ultimasVisitas(admin)
      const limite = Date.now() - s.dias * 86400_000
      // Sin visitas: cuenta desde que se sumó (no le escribimos "te extrañamos" al que se anotó ayer).
      return todas.filter((p) => Date.parse(visitas.get(p.id) ?? p.created_at) <= limite)
    }
    case 'vencen': {
      const hasta = new Date(Date.parse(`${hoy}T12:00:00Z`) + s.dias * 86400_000).toISOString().slice(0, 10)
      const sal = await saldos(admin, hoy)
      return club.filter((p) => (sal.get(p.id)?.vence ?? []).some((v) => v.fecha <= hasta))
    }
    case 'cerca_premio': {
      const [sal, kiosco] = await Promise.all([saldos(admin, hoy), leerKiosco(admin)])
      const precios = kiosco.map((k) => k.estrellitas).sort((a, b) => a - b)
      if (!precios.length) return []
      return club.filter((p) => {
        const saldo = sal.get(p.id)?.saldo ?? 0
        if (saldo >= precios[0]) return true // ya le alcanza para algo
        return precios[0] - saldo <= Math.max(10, Math.ceil(precios[0] * 0.3))
      })
    }
    case 'sin_avisos': {
      const { data } = await admin.from('egresados_push').select('egresado_id')
      const con = new Set(((data ?? []) as { egresado_id: string }[]).map((r) => r.egresado_id))
      return todas.filter((p) => !con.has(p.id))
    }
  }
}

async function conAvisos(admin: TiendaDb): Promise<Set<string>> {
  const { data } = await admin.from('egresados_push').select('egresado_id')
  return new Set(((data ?? []) as { egresado_id: string }[]).map((r) => r.egresado_id))
}

const aSocio = (p: Persona, push: Set<string>): SocioLista => ({ id: p.id, nombre: p.nombre, tipo: p.tipo, plan: p.plan, avisos: push.has(p.id), mail: !!p.email && !p.mail_baja })

/** A cuántos llega y quiénes: `grupo` es todo el grupo (también los sacados, para volver a sumarlos). */
export async function contar(s: Segmento, canal: Canal, admin: TiendaDb = db()): Promise<Alcance & { nombres: string[]; grupo: SocioLista[] }> {
  const [grupo, push] = await Promise.all([resolverSegmento({ ...s, excluir: undefined }, admin), conAvisos(admin)])
  const fuera = new Set(s.excluir ?? [])
  const lista = grupo.filter((p) => !fuera.has(p.id))
  const mail = (p: Persona) => !!p.email && !p.mail_baja
  return {
    grupo: grupo.map((p) => aSocio(p, push)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
    total: lista.length,
    con_avisos: canal === 'mail' ? 0 : lista.filter((p) => push.has(p.id)).length,
    con_mail:
      canal === 'push'
        ? lista.filter((p) => !push.has(p.id) && mail(p)).length // le llega por mail porque no tiene avisos
        : lista.filter(mail).length,
    nombres: lista.slice(0, 8).map((p) => p.nombre.split(' ')[0] ?? p.nombre),
  }
}

// --- Mensajes ---------------------------------------------------------------------------

function aFila(r: Record<string, unknown>, abiertos = 0): MensajeFila {
  return {
    id: r.id as string,
    titulo: String(r.titulo ?? ''),
    cuerpo: String(r.cuerpo ?? ''),
    boton: (r.boton as string | null) ?? null,
    url: (r.url as string | null) ?? null,
    canal: (r.canal as Canal) ?? 'push',
    segmento: leerSegmento(r.segmento),
    estado: r.estado as MensajeFila['estado'],
    programado_at: String(r.programado_at ?? ''),
    enviado_at: (r.enviado_at as string | null) ?? null,
    destinatarios: Number(r.destinatarios ?? 0),
    push_ok: Number(r.push_ok ?? 0),
    mail_ok: Number(r.mail_ok ?? 0),
    creado_por: (r.creado_por as string | null) ?? null,
    created_at: String(r.created_at ?? ''),
    abiertos,
  }
}

function leerUrl(v: unknown): string | null {
  const t = String(v ?? '').trim()
  if (!t) return null
  if (!/^https:\/\/[^\s]{3,300}$/.test(t)) throw new ErrorEgresados('El enlace tiene que empezar con https://')
  return t
}

export function leerBorrador(b: Record<string, unknown>) {
  const titulo = String(b.titulo ?? '').trim().replace(/\s+/g, ' ')
  const cuerpo = String(b.cuerpo ?? '').trim().replace(/\n{3,}/g, '\n\n')
  if (titulo.length < 3 || titulo.length > 80) throw new ErrorEgresados('El título va de 3 a 80 letras.')
  if (cuerpo.length < 5 || cuerpo.length > 600) throw new ErrorEgresados('El texto va de 5 a 600 letras.')
  const canal: Canal = b.canal === 'mail' || b.canal === 'ambos' ? b.canal : 'push'
  const boton = String(b.boton ?? '').trim().slice(0, 40) || null
  return { titulo, cuerpo, canal, boton, url: leerUrl(b.url), segmento: leerSegmento(b.segmento) }
}

export async function crearMensaje(b: Record<string, unknown>, por: string, admin: TiendaDb = db()): Promise<MensajeFila> {
  const m = leerBorrador(b)
  let cuando = new Date()
  if (b.programado_at) {
    const t = Date.parse(String(b.programado_at))
    if (!Number.isFinite(t)) throw new ErrorEgresados('Revisá la fecha y hora.')
    if (t > Date.now() + 60 * 86400_000) throw new ErrorEgresados('Se puede programar hasta 60 días adelante.')
    if (t > Date.now() + 60_000) cuando = new Date(t)
  }
  const { data, error } = await admin
    .from('club_mensajes')
    .insert({ ...m, estado: 'programado', programado_at: cuando.toISOString(), creado_por: por.slice(0, 120) })
    .select('*')
    .single()
  if (error) throw error
  const fila = aFila(data as Record<string, unknown>)
  if (cuando.getTime() <= Date.now()) return (await enviarMensaje(fila.id, admin)) ?? fila
  return fila
}

/** Lo manda (una sola vez: toma el mensaje pasándolo a "enviando"). */
export async function enviarMensaje(id: string, admin: TiendaDb = db()): Promise<MensajeFila | null> {
  const { data: tomado } = await admin.from('club_mensajes').update({ estado: 'enviando' }).eq('id', id).eq('estado', 'programado').select('*').maybeSingle()
  if (!tomado) return null
  const m = aFila(tomado as Record<string, unknown>)
  let lista: Persona[] = []
  try {
    lista = await resolverSegmento(m.segmento, admin)
  } catch (e) {
    await admin.from('club_mensajes').update({ estado: 'programado' }).eq('id', id)
    throw e
  }
  let push = 0
  let mail = 0
  for (const p of lista) {
    const r = await avisarDetalle(p.id, {
      titulo: m.titulo,
      cuerpo: m.cuerpo,
      url: m.url ?? undefined,
      boton: m.boton,
      clave: `msg:${m.id}`,
      mensajeId: m.id,
      push: m.canal !== 'mail',
      mail: m.canal === 'push' ? 'si_no_push' : 'siempre',
    }, admin)
    if (r.push) push++
    if (r.mail) mail++
  }
  const { data } = await admin
    .from('club_mensajes')
    .update({ estado: 'enviado', enviado_at: new Date().toISOString(), destinatarios: lista.length, push_ok: push, mail_ok: mail })
    .eq('id', id)
    .select('*')
    .single()
  return aFila((data ?? tomado) as Record<string, unknown>)
}

/** Los programados que ya tocan (lo llama el pulso). */
export async function procesarMensajes(admin: TiendaDb = db()): Promise<number> {
  const { data, error } = await admin.from('club_mensajes').select('id').eq('estado', 'programado').lte('programado_at', new Date().toISOString()).order('programado_at').limit(5)
  if (error) return 0
  let n = 0
  for (const r of (data ?? []) as { id: string }[]) {
    try {
      if (await enviarMensaje(r.id, admin)) n++
    } catch (e) {
      console.error('[mensajes] envío:', e instanceof Error ? e.message : e)
    }
  }
  // Si un envío quedó colgado (se cortó el servidor), vuelve a la cola a los 15 minutos.
  await admin.from('club_mensajes').update({ estado: 'programado' }).eq('estado', 'enviando').eq('destinatarios', 0).lt('programado_at', new Date(Date.now() - 15 * 60_000).toISOString())
  return n
}

export async function cancelarMensaje(id: string, admin: TiendaDb = db()) {
  const { data, error } = await admin.from('club_mensajes').update({ estado: 'cancelado' }).eq('id', id).eq('estado', 'programado').select('id').maybeSingle()
  if (error) throw error
  if (!data) throw new ErrorEgresados('Ese mensaje ya salió o no existe.', 409)
}

/** Prueba: le llega por mail a quien lo está armando (el equipo no tiene libreta). */
export async function probarMensaje(b: Record<string, unknown>, userId: string, admin: TiendaDb = db()): Promise<string> {
  const m = leerBorrador(b)
  const { data } = await admin.auth.admin.getUserById(userId)
  const email = data?.user?.email
  if (!email) throw new ErrorEgresados('Tu usuario no tiene email para mandarte la prueba.')
  const { nombreDe } = await import('@/lib/tienda/staff')
  const { mandarNovedad } = await import('./emails')
  const ok = await mandarNovedad({
    email,
    nombre: (await nombreDe(admin, userId)) ?? 'equipo',
    titulo: `[Prueba] ${m.titulo}`,
    cuerpo: m.cuerpo,
    boton: m.boton,
    url: m.url ?? `${SITIO_WEB}/libreta`,
    baja: `${SITIO_WEB}/libreta`,
  })
  if (!ok) throw new ErrorEgresados('No se pudo mandar el mail de prueba.', 502)
  return email
}

export async function panelMensajes(admin: TiendaDb = db()): Promise<PanelMensajes> {
  const [msgs, todas, push, planes] = await Promise.all([
    admin.from('club_mensajes').select('*').order('created_at', { ascending: false }).limit(40),
    personasActivas(admin),
    conAvisos(admin),
    admin.from('club_planes').select('id, nombre, orden').order('orden'),
  ])
  if (msgs.error) throw msgs.error
  const filas = (msgs.data ?? []) as Record<string, unknown>[]
  const ids = filas.filter((r) => r.estado === 'enviado').map((r) => r.id as string)
  const abiertos = new Map<string, number>()
  if (ids.length) {
    const { data } = await admin.from('club_bandeja').select('mensaje_id').in('mensaje_id', ids).not('leido_at', 'is', null)
    for (const r of (data ?? []) as { mensaje_id: string }[]) abiertos.set(r.mensaje_id, (abiertos.get(r.mensaje_id) ?? 0) + 1)
  }
  return {
    mensajes: filas.map((r) => aFila(r, abiertos.get(r.id as string) ?? 0)),
    alcance: {
      activos: todas.length,
      total: todas.length,
      con_avisos: todas.filter((p) => push.has(p.id)).length,
      con_mail: todas.filter((p) => !!p.email && !p.mail_baja).length,
      mail_baja: todas.filter((p) => p.mail_baja).length,
    },
    planes: ((planes.data ?? []) as { id: string; nombre: string }[]).map((p) => ({ id: p.id, nombre: p.nombre })),
    socios: todas.map((p) => aSocio(p, push)).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es')),
  }
}

// --- Bandeja de la libreta ----------------------------------------------------------------

export type ItemBandeja = { id: string; titulo: string; cuerpo: string; url: string | null; leido: boolean; fecha: string; del_equipo: boolean }

export async function bandejaDe(egresadoId: string, admin: TiendaDb = db()): Promise<{ items: ItemBandeja[]; sin_leer: number } | null> {
  const { data, error } = await admin
    .from('club_bandeja')
    .select('id, titulo, cuerpo, url, leido_at, created_at, origen')
    .eq('egresado_id', egresadoId)
    .order('created_at', { ascending: false })
    .limit(30)
  if (error) return null
  const items = ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    titulo: String(r.titulo ?? ''),
    cuerpo: String(r.cuerpo ?? ''),
    url: (r.url as string | null) ?? null,
    leido: !!r.leido_at,
    fecha: String(r.created_at ?? ''),
    del_equipo: r.origen === 'mensaje',
  }))
  return { items, sin_leer: items.filter((i) => !i.leido).length }
}

/** id de un mensaje, o "todos". */
export async function marcarLeido(egresadoId: string, id: unknown, admin: TiendaDb = db()) {
  let q = admin.from('club_bandeja').update({ leido_at: new Date().toISOString() }).eq('egresado_id', egresadoId).is('leido_at', null)
  if (id !== 'todos') {
    if (typeof id !== 'string' || !/^[0-9a-f-]{36}$/i.test(id)) return
    q = q.eq('id', id)
  }
  await q
}
