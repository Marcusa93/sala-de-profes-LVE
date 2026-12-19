import { db, hoyAr, todasLasFilas } from './nucleo'
import { leerConfigEstrellitas } from './estrellitas'
import { avisar } from './push'
import { ultimasVisitas } from './mensajes'
import { SITIO_WEB } from '@/lib/tienda/web'
import type { TiendaDb } from '@/lib/tienda/db'
import type { ConfigEstrellitas } from './tipos'

// ---------------------------------------------------------------------------
// Club LVE — motivos para volver. Todo da estrellitas "extra" con una marca en el
// detalle ("[racha:2027-01-04]") que evita darlas dos veces y no se le muestra al socio.
//   · Activar los avisos: una vez.
//   · Racha: venir N semanas seguidas (canje o compra), cada N semanas.
//   · Traé un amigo: cuando el amigo viene por primera vez, los dos ganan.
//   · Sorpresa: al sumar una compra, 1 de cada N (azar).
//   · Bienvenida en tres pasos (gustos, avisos, primera visita), por push o mail.
// ---------------------------------------------------------------------------

type Fila = { id: string; tipo?: string; created_at?: string | null }

function sumarMeses(fecha: string, meses: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + meses)
  return d.toISOString().slice(0, 10)
}

/** Lunes (fecha AR) de la semana de un instante. */
export function lunesDe(iso: string): string {
  const d = new Date(new Date(iso).getTime() - 3 * 3600_000)
  const dia = (d.getUTCDay() + 6) % 7 // 0 = lunes
  d.setUTCDate(d.getUTCDate() - dia)
  return d.toISOString().slice(0, 10)
}

function restarSemanas(lunes: string, n: number): string {
  const d = new Date(`${lunes}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() - 7 * n)
  return d.toISOString().slice(0, 10)
}

/**
 * Da estrellitas extra una sola vez por marca. true si las dio.
 * Primero reclama el premio en egresados_avisos (clave única por persona): si dos procesos llegan
 * a la vez, solo uno lo gana. Si después falla la carga, suelta el reclamo para reintentar.
 */
async function premiar(egresadoId: string, cantidad: number, texto: string, marca: string, cfg: ConfigEstrellitas, admin: TiendaDb): Promise<boolean> {
  if (!cfg.activo || cantidad <= 0) return false
  const { count, error: errCuenta } = await admin
    .from('club_estrellitas')
    .select('id', { count: 'exact', head: true })
    .eq('egresado_id', egresadoId)
    .eq('tipo', 'extra')
    .like('detalle', `%[${marca}]%`)
  if (errCuenta || count) return false
  const clave = `premio:${marca}`
  const { data: reclamo, error: errReclamo } = await admin
    .from('egresados_avisos')
    .upsert({ egresado_id: egresadoId, clave }, { onConflict: 'egresado_id,clave', ignoreDuplicates: true })
    .select('clave')
  if (errReclamo || !reclamo?.length) return false
  const soltar = () => admin.from('egresados_avisos').delete().eq('egresado_id', egresadoId).eq('clave', clave)
  const { error } = await admin.from('club_estrellitas').insert({
    egresado_id: egresadoId,
    tipo: 'extra',
    cantidad,
    restantes: cantidad,
    vence_el: sumarMeses(hoyAr(), cfg.vence_meses),
    detalle: `${texto} [${marca}]`.slice(0, 200),
    registrado_por: 'Sistema',
  })
  if (error) {
    console.error('[fidelizacion] premio:', error.message)
    await soltar()
    return false
  }
  return true
}

// --- Activar los avisos ---------------------------------------------------------------

export async function premioAvisos(egresadoId: string, admin: TiendaDb = db()): Promise<number> {
  const { data } = await admin.from('egresados').select('tipo, estado').eq('id', egresadoId).maybeSingle()
  const e = data as { tipo: string; estado: string } | null
  if (e?.tipo !== 'egresado' || e.estado !== 'activo') return 0
  const cfg = await leerConfigEstrellitas(admin)
  if (!cfg || cfg.premio_avisos <= 0) return 0
  return (await premiar(egresadoId, cfg.premio_avisos, 'Activaste los avisos', 'avisos:1', cfg, admin)) ? cfg.premio_avisos : 0
}

// --- Sorpresa en la caja ---------------------------------------------------------------

/** Al sumar una compra: 1 de cada N compras, en promedio, regala estrellitas. */
export async function tirarSorpresa(egresadoId: string, compraId: string, cfg: ConfigEstrellitas, admin: TiendaDb = db()): Promise<number> {
  if (!cfg.activo || cfg.sorpresa_cada <= 0 || cfg.premio_sorpresa <= 0) return 0
  if (Math.random() >= 1 / cfg.sorpresa_cada) return 0
  return (await premiar(egresadoId, cfg.premio_sorpresa, '¡Sorpresa en la caja!', `sorpresa:${compraId}`, cfg, admin)) ? cfg.premio_sorpresa : 0
}

// --- Racha de semanas ------------------------------------------------------------------

export type Racha = { semanas: number; esta_semana: boolean; meta: number; faltan: number; premio: number }

async function semanasConVisita(egresadoId: string, admin: TiendaDb): Promise<Set<string>> {
  const desde = new Date(Date.now() - 30 * 7 * 86400_000).toISOString()
  const [canjes, compras] = await Promise.all([
    admin.from('egresados_canjes').select('created_at').eq('egresado_id', egresadoId).eq('anulado', false).gte('created_at', desde),
    admin.from('club_estrellitas').select('created_at').eq('egresado_id', egresadoId).eq('tipo', 'compra').eq('anulado', false).gte('created_at', desde),
  ])
  return new Set([...((canjes.data ?? []) as { created_at: string }[]), ...((compras.data ?? []) as { created_at: string }[])].map((v) => lunesDe(v.created_at)))
}

/** Semanas seguidas con visita. Si esta semana todavía no vino, la racha sigue viva desde la anterior. */
export async function rachaDe(egresadoId: string, cfg: ConfigEstrellitas, admin: TiendaDb = db()): Promise<Racha> {
  const semanas = await semanasConVisita(egresadoId, admin)
  const hoyLunes = lunesDe(new Date().toISOString())
  const esta = semanas.has(hoyLunes)
  let n = 0
  let l = esta ? hoyLunes : restarSemanas(hoyLunes, 1)
  while (semanas.has(l) && n < 30) {
    n++
    l = restarSemanas(l, 1)
  }
  const meta = Math.max(2, cfg.racha_semanas)
  const enCiclo = n % meta
  return { semanas: n, esta_semana: esta, meta, faltan: enCiclo === 0 && n > 0 && esta ? meta : meta - enCiclo, premio: cfg.premio_racha }
}

async function repasoRachas(socios: Fila[], cfg: ConfigEstrellitas, admin: TiendaDb, hastaMs: number): Promise<number> {
  if (cfg.premio_racha <= 0) return 0
  const hoyLunes = lunesDe(new Date().toISOString())
  // Solo quien vino en los últimos 8 días puede haber completado una racha.
  const visitas = await ultimasVisitas(admin, 8)
  let n = 0
  for (const s of socios) {
    if (!visitas.has(s.id)) continue
    if (Date.now() > hastaMs) break
    const r = await rachaDe(s.id, cfg, admin)
    if (r.semanas < r.meta || r.semanas % r.meta !== 0) continue
    // La marca es la semana que completó la racha: si la completó el domingo a la noche, el lunes se premia igual (y una sola vez).
    const semana = r.esta_semana ? hoyLunes : restarSemanas(hoyLunes, 1)
    if (await premiar(s.id, cfg.premio_racha, `Racha de ${r.semanas} semanas seguidas`, `racha:${semana}`, cfg, admin)) {
      n++
      await avisar(s.id, {
        titulo: `¡Racha de ${r.semanas} semanas! 🔥`,
        cuerpo: `Viniste ${r.semanas} semanas seguidas y te regalamos ${cfg.premio_racha} estrellitas. Seguí así.`,
        clave: `racha:${semana}`,
        mail: 'si_no_push',
      }, admin)
    }
  }
  return n
}

// --- Traé un amigo ---------------------------------------------------------------------

/** Código corto para el enlace: las primeras 8 letras del id. */
export const codigoAmigo = (id: string) => id.slice(0, 8)

export function enlaceAmigo(id: string): string {
  return `${SITIO_WEB}/club?amigo=${codigoAmigo(id)}`
}

/** Quién invitó (por el código del enlace). null si no es válido. */
export async function quienInvito(codigo: unknown, admin: TiendaDb = db()): Promise<string | null> {
  const c = String(codigo ?? '').toLowerCase()
  if (!/^[0-9a-f]{8}$/.test(c)) return null
  const { data } = await admin
    .from('egresados')
    .select('id')
    .gte('id', `${c}-0000-0000-0000-000000000000`)
    .lte('id', `${c}-ffff-ffff-ffff-ffffffffffff`)
    .eq('tipo', 'egresado')
    .eq('estado', 'activo')
    .limit(1)
  return ((data ?? []) as { id: string }[])[0]?.id ?? null
}

async function repasoAmigos(cfg: ConfigEstrellitas, admin: TiendaDb, hastaMs: number): Promise<number> {
  if (cfg.premio_amigo <= 0) return 0
  let lista: { id: string; nombre: string; referido_por: string }[]
  let premiados: Set<string>
  let activos: Set<string>
  try {
    lista = await todasLasFilas<{ id: string; nombre: string; referido_por: string }>((d, h) => admin.from('egresados').select('id, nombre, referido_por').not('referido_por', 'is', null).eq('estado', 'activo').order('id').range(d, h))
    // Reclamos ya hechos (uno por persona): el par está completo cuando los dos tienen el suyo.
    const reclamos = await todasLasFilas<{ egresado_id: string; clave: string }>((d, h) => admin.from('egresados_avisos').select('egresado_id, clave').like('clave', 'premio:amigo:%').order('clave').order('egresado_id').range(d, h))
    premiados = new Set(reclamos.map((r) => `${r.egresado_id}|${r.clave}`))
    const ids = [...new Set(lista.map((a) => a.referido_por))]
    activos = new Set()
    for (let i = 0; i < ids.length; i += 200) {
      const { data } = await admin.from('egresados').select('id').in('id', ids.slice(i, i + 200)).eq('estado', 'activo')
      for (const r of (data ?? []) as { id: string }[]) activos.add(r.id)
    }
  } catch {
    return 0
  }
  let n = 0
  for (const a of lista) {
    if (a.referido_por === a.id) continue
    if (Date.now() > hastaMs) break
    const clave = `premio:amigo:${a.id}`
    const quienActivo = activos.has(a.referido_por)
    if (premiados.has(`${a.id}|${clave}`) && (premiados.has(`${a.referido_por}|${clave}`) || !quienActivo)) continue
    // Cuenta cuando el amigo vino por primera vez (canje o compra), no solo cuando se anotó.
    const [{ count: canjes }, { count: compras }] = await Promise.all([
      admin.from('egresados_canjes').select('id', { count: 'exact', head: true }).eq('egresado_id', a.id).eq('anulado', false),
      admin.from('club_estrellitas').select('id', { count: 'exact', head: true }).eq('egresado_id', a.id).eq('tipo', 'compra').eq('anulado', false),
    ])
    if (!canjes && !compras) continue
    const nombre = a.nombre.split(' ')[0] ?? a.nombre
    const okAmigo = await premiar(a.id, cfg.premio_amigo, 'Llegaste al Club invitado por un amigo', `amigo:${a.id}`, cfg, admin)
    const okQuien = quienActivo && (await premiar(a.referido_por, cfg.premio_amigo, `Trajiste a ${nombre} al Club`, `amigo:${a.id}`, cfg, admin))
    if (okQuien) {
      n++
      await avisar(a.referido_por, {
        titulo: `¡${nombre} vino a LVE! 🎉`,
        cuerpo: `Gracias por traerlo al Club: te regalamos ${cfg.premio_amigo} estrellitas (y a ${nombre} también).`,
        clave: `amigo:${a.id}`,
        mail: 'si_no_push',
      }, admin)
    }
    if (okAmigo) {
      await avisar(a.id, {
        titulo: `Te regalamos ${cfg.premio_amigo} estrellitas`,
        cuerpo: 'Por llegar al Club invitado por un amigo. ¡Bienvenido a La Vieja Escuela!',
        clave: `amigo_llego:${a.id}`,
      }, admin)
    }
  }
  return n
}

export type Amigos = { enlace: string; invitados: number; vinieron: number; premio: number }

export async function amigosDe(egresadoId: string, cfg: ConfigEstrellitas, admin: TiendaDb = db()): Promise<Amigos> {
  const [{ data: inv }, { count: vinieron }] = await Promise.all([
    admin.from('egresados').select('id').eq('referido_por', egresadoId),
    admin.from('club_estrellitas').select('id', { count: 'exact', head: true }).eq('egresado_id', egresadoId).eq('tipo', 'extra').eq('anulado', false).like('detalle', '%[amigo:%').not('detalle', 'like', `%[amigo:${egresadoId}]%`),
  ])
  return { enlace: enlaceAmigo(egresadoId), invitados: (inv ?? []).length, vinieron: vinieron ?? 0, premio: cfg.premio_amigo }
}

// --- Lo que ve el socio en su libreta ------------------------------------------------

export type Fidelidad = { racha: Racha | null; amigos: Amigos | null; premio_avisos: number; avisos_premiados: boolean }

export async function fidelidadDe(e: { id: string; tipo: string }, admin: TiendaDb = db()): Promise<Fidelidad | null> {
  if (e.tipo !== 'egresado') return null
  try {
    const cfg = await leerConfigEstrellitas(admin)
    if (!cfg?.activo) return null
    const [racha, amigos, { count }] = await Promise.all([
      cfg.premio_racha > 0 ? rachaDe(e.id, cfg, admin) : Promise.resolve(null),
      cfg.premio_amigo > 0 ? amigosDe(e.id, cfg, admin) : Promise.resolve(null),
      admin.from('club_estrellitas').select('id', { count: 'exact', head: true }).eq('egresado_id', e.id).like('detalle', '%[avisos:1]%'),
    ])
    return { racha, amigos, premio_avisos: cfg.premio_avisos, avisos_premiados: !!count }
  } catch (err) {
    console.error('[fidelizacion] libreta:', err instanceof Error ? err.message : err)
    return null
  }
}

// --- Bienvenida en tres pasos ----------------------------------------------------------

/** Día 1: gustos · día 3: avisos (va por mail si no los tiene) · día 7: primera visita. */
export async function serieBienvenida(socios: Fila[], admin: TiendaDb = db()): Promise<Record<string, number>> {
  const out: Record<string, number> = {}
  const cfg = await leerConfigEstrellitas(admin)
  const nuevos = socios.filter((s) => s.created_at && Date.now() - Date.parse(s.created_at) < 12 * 86400_000)
  if (!nuevos.length) return out
  const { data: push } = await admin.from('egresados_push').select('egresado_id').in('egresado_id', nuevos.map((s) => s.id))
  const conPush = new Set(((push ?? []) as { egresado_id: string }[]).map((r) => r.egresado_id))
  for (const s of nuevos) {
    const dias = Math.floor((Date.now() - Date.parse(String(s.created_at))) / 86400_000)
    if (dias >= 1 && dias <= 3) {
      const { data } = await admin.from('egresados').select('gustos').eq('id', s.id).maybeSingle()
      const g = ((data as { gustos?: Record<string, unknown> } | null)?.gustos ?? {}) as { favoritos?: unknown[] }
      if (!(g.favoritos ?? []).length) {
        out.bienvenida_gustos = (out.bienvenida_gustos ?? 0) + (await avisar(s.id, {
          titulo: '¿Cortado o latte? ☕',
          cuerpo: 'Contanos en tu libreta qué te gusta de la carta y te avisamos cuánto te falta para tenerlo gratis.',
          clave: 'bienvenida:1',
          boton: 'Contar mis gustos',
          mail: 'si_no_push',
          marketing: true,
        }, admin))
      }
    }
    if (dias >= 3 && dias <= 6 && !conPush.has(s.id)) {
      const premio = cfg?.premio_avisos ?? 0
      out.bienvenida_avisos = (out.bienvenida_avisos ?? 0) + Number(await avisar(s.id, {
        titulo: premio > 0 ? `Activá los avisos y ganá ${premio} estrellitas` : 'Activá los avisos de tu libreta',
        cuerpo: 'Te avisamos cuando sumás estrellitas, cuando te alcanza para un premio y antes de que se te venzan. Se activan en un toque desde tu libreta.',
        clave: 'bienvenida:2',
        boton: 'Activar avisos',
        push: false,
        mail: 'siempre',
        marketing: true,
      }, admin))
    }
    if (dias >= 7 && dias <= 11) {
      const [{ count: canjes }, { count: compras }] = await Promise.all([
        admin.from('egresados_canjes').select('id', { count: 'exact', head: true }).eq('egresado_id', s.id).eq('anulado', false),
        admin.from('club_estrellitas').select('id', { count: 'exact', head: true }).eq('egresado_id', s.id).eq('tipo', 'compra').eq('anulado', false),
      ])
      if (!canjes && !compras) {
        out.bienvenida_visita = (out.bienvenida_visita ?? 0) + (await avisar(s.id, {
          titulo: 'Tu café de bienvenida te espera',
          cuerpo: 'Pasá por La Vieja Escuela, mostrá tu QR y es tuyo. Además, cada compra te suma estrellitas para El Kiosco.',
          clave: 'bienvenida:3',
          boton: 'Ver mi QR',
          mail: 'si_no_push',
          marketing: true,
        }, admin))
      }
    }
  }
  return out
}

// --- Repaso (lo llama el pulso una vez por hora) ---------------------------------------

export async function repasoFidelizacion(admin: TiendaDb = db(), hastaMs = Date.now() + 60_000): Promise<Record<string, number>> {
  const cfg = await leerConfigEstrellitas(admin)
  if (!cfg?.activo) return {}
  const hora = Number(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', hourCycle: 'h23' }))
  if (hora < 10 || hora >= 22) return {}
  const socios = await todasLasFilas<Fila>((d, h) => admin.from('egresados').select('id, tipo, created_at').eq('tipo', 'egresado').eq('estado', 'activo').order('id').range(d, h))
  const [rachas, amigos] = await Promise.all([repasoRachas(socios, cfg, admin, hastaMs), repasoAmigos(cfg, admin, hastaMs)])
  return { rachas, amigos }
}
