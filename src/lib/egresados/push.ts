import { createHash } from 'node:crypto'
import webpush from 'web-push'
import { db, ErrorEgresados, hoyAr, todasLasFilas } from './nucleo'
import { SITIO_WEB } from '@/lib/tienda/web'
import type { TiendaDb } from '@/lib/tienda/db'

// ---------------------------------------------------------------------------
// Avisos push a "Mi libreta" (web app de abanderados y egresados).
// Mismas claves VAPID que la Sala de Profes. La suscripción la crea el
// navegador en la landing (service worker /sw-libreta.js) y llega acá por
// /api/egresados/publico. Todo es "mejor esfuerzo": si falla, no corta nada.
// ---------------------------------------------------------------------------

const VAPID_PUBLIC = process.env.NEXT_PUBLIC_VAPID_PUBLIC_KEY ?? ''
const VAPID_PRIVATE = process.env.VAPID_PRIVATE_KEY ?? ''
let configurado = false

function listo(): boolean {
  if (!VAPID_PUBLIC || !VAPID_PRIVATE) return false
  if (!configurado) {
    webpush.setVapidDetails('mailto:info@laviejaescuelabar.com.ar', VAPID_PUBLIC, VAPID_PRIVATE)
    configurado = true
  }
  return true
}

export function clavePublicaPush(): string {
  return VAPID_PUBLIC
}

/**
 * mail: si además (o en lugar del teléfono) sale por mail.
 *   'nunca' (por defecto) · 'si_no_push': solo si no le llegó al teléfono · 'siempre'.
 * marketing: los mails de novedades automáticas respetan un tope semanal.
 * bandeja: queda en "Mensajes" de su libreta (por defecto sí).
 */
export type Aviso = {
  titulo: string
  cuerpo: string
  url?: string
  clave?: string
  boton?: string | null
  push?: boolean
  mail?: 'nunca' | 'si_no_push' | 'siempre'
  marketing?: boolean
  bandeja?: boolean
  mensajeId?: string
}
export type ResultadoAviso = { push: number; mail: boolean; nuevo: boolean }

// --- Suscripciones -----------------------------------------------------------------

export async function suscribir(egresadoId: string, s: unknown, userAgent: string | null) {
  const sub = s as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } } | null
  const endpoint = typeof sub?.endpoint === 'string' ? sub.endpoint : ''
  const p256dh = typeof sub?.keys?.p256dh === 'string' ? sub.keys.p256dh : ''
  const auth = typeof sub?.keys?.auth === 'string' ? sub.keys.auth : ''
  if (!/^https:\/\//.test(endpoint) || endpoint.length > 1000 || !p256dh || !auth) throw new ErrorEgresados('La suscripción a los avisos no es válida.')
  const { error } = await db()
    .from('egresados_push')
    .upsert({ egresado_id: egresadoId, endpoint, p256dh, auth, user_agent: userAgent?.slice(0, 300) ?? null }, { onConflict: 'endpoint' })
  if (error) throw error
}

export async function desuscribir(egresadoId: string, endpoint: unknown) {
  if (typeof endpoint !== 'string') return
  await db().from('egresados_push').delete().eq('egresado_id', egresadoId).eq('endpoint', endpoint)
}

// --- Envío ---------------------------------------------------------------------------

/** Tope de mails automáticos de novedades por persona (los del equipo no cuentan). */
const TOPE_MAILS_SEMANA = 2

function conMarca(url: string, id: string | null): string {
  if (!id) return url
  return `${url}${url.includes('?') ? '&' : '?'}m=${id}`
}

/**
 * Manda un aviso a todos los celulares de la persona, lo deja en su bandeja y, si se pide,
 * también por mail (con enlace de baja). Con `clave`, sale una sola vez.
 */
export async function avisarDetalle(egresadoId: string, a: Aviso, admin: TiendaDb = db()): Promise<ResultadoAviso> {
  const out: ResultadoAviso = { push: 0, mail: false, nuevo: false }
  try {
    if (a.clave) {
      const { data: nuevo, error } = await admin
        .from('egresados_avisos')
        .upsert({ egresado_id: egresadoId, clave: a.clave.slice(0, 200) }, { onConflict: 'egresado_id,clave', ignoreDuplicates: true })
        .select('clave')
      if (error || !(nuevo ?? []).length) return out
    }
    out.nuevo = true
    const base = a.url ?? `${SITIO_WEB}/libreta`
    // Bandeja: queda en su libreta (si la tabla todavía no existe, sigue igual).
    let bandejaId: string | null = null
    if (a.bandeja !== false) {
      const { data } = await admin
        .from('club_bandeja')
        .insert({
          egresado_id: egresadoId,
          mensaje_id: a.mensajeId ?? null,
          origen: a.mensajeId ? 'mensaje' : 'auto',
          clave: a.clave?.slice(0, 200) ?? null,
          titulo: a.titulo.slice(0, 120),
          cuerpo: a.cuerpo.slice(0, 800),
          url: a.url ?? null,
        })
        .select('id')
        .maybeSingle()
      bandejaId = (data as { id: string } | null)?.id ?? null
    }
    if (a.push !== false && listo()) {
      const { data: subs } = await admin.from('egresados_push').select('id, endpoint, p256dh, auth').eq('egresado_id', egresadoId)
      const lista = (subs ?? []) as { id: string; endpoint: string; p256dh: string; auth: string }[]
      const mensaje = JSON.stringify({
        title: a.titulo,
        body: a.cuerpo,
        url: conMarca(base, bandejaId),
        tag: a.clave?.split(':')[0] ?? 'libreta',
      })
      await Promise.all(
        lista.map(async (s) => {
          try {
            await webpush.sendNotification({ endpoint: s.endpoint, keys: { p256dh: s.p256dh, auth: s.auth } }, mensaje, { TTL: 24 * 3600 })
            out.push++
            await admin.from('egresados_push').update({ ultimo_ok_at: new Date().toISOString() }).eq('id', s.id)
          } catch (err) {
            const code = (err as { statusCode?: number }).statusCode
            if (code === 404 || code === 410) await admin.from('egresados_push').delete().eq('id', s.id)
          }
        }),
      )
    }
    const modo = a.mail ?? 'nunca'
    if (modo === 'siempre' || (modo === 'si_no_push' && out.push === 0)) {
      out.mail = await mailDeAviso(egresadoId, a, conMarca(base, bandejaId), admin)
    }
    if (bandejaId && (out.push || out.mail)) {
      await admin.from('club_bandeja').update({ push: out.push > 0, mail: out.mail }).eq('id', bandejaId)
    }
    return out
  } catch (e) {
    console.error('[egresados/push]', e instanceof Error ? e.message : e)
    return out
  }
}

/** Compatibilidad: cuántos celulares lo recibieron. */
export async function avisar(egresadoId: string, a: Aviso, admin: TiendaDb = db()): Promise<number> {
  return (await avisarDetalle(egresadoId, a, admin)).push
}

async function mailDeAviso(egresadoId: string, a: Aviso, url: string, admin: TiendaDb): Promise<boolean> {
  const { data } = await admin.from('egresados').select('nombre, email, estado, mail_baja').eq('id', egresadoId).maybeSingle()
  const p = data as { nombre: string; email: string | null; estado: string; mail_baja?: boolean } | null
  if (!p?.email || p.estado === 'baja' || p.mail_baja) return false
  if (a.marketing) {
    const { count } = await admin
      .from('club_bandeja')
      .select('id', { count: 'exact', head: true })
      .eq('egresado_id', egresadoId)
      .eq('mail', true)
      .eq('origen', 'auto')
      .gte('created_at', new Date(Date.now() - 7 * 86400_000).toISOString())
    if ((count ?? 0) >= TOPE_MAILS_SEMANA) return false
  }
  const { mandarNovedad } = await import('./emails')
  const { enlaceBaja } = await import('./mensajes')
  const invitacion = await invitacionAvisos(egresadoId, admin)
  return mandarNovedad({ email: p.email, nombre: p.nombre, titulo: a.titulo, cuerpo: a.cuerpo, boton: a.boton, url, baja: enlaceBaja(egresadoId), invitacion })
}

/**
 * Si no tiene ningún celular con los avisos activados, el mail lo invita a activarlos.
 * Al socio del Club que todavía no ganó el premio por activarlos, se le cuenta cuántas estrellitas son.
 * Ante cualquier error, el mail sale igual sin la invitación.
 */
async function invitacionAvisos(egresadoId: string, admin: TiendaDb): Promise<{ premio: number } | null> {
  try {
    const { count } = await admin.from('egresados_push').select('id', { count: 'exact', head: true }).eq('egresado_id', egresadoId)
    if ((count ?? 0) > 0) return null
    const [{ data: e }, { leerConfigEstrellitas }] = await Promise.all([
      admin.from('egresados').select('tipo').eq('id', egresadoId).maybeSingle(),
      import('./estrellitas'),
    ])
    if ((e as { tipo?: string } | null)?.tipo !== 'egresado') return { premio: 0 }
    const cfg = await leerConfigEstrellitas(admin)
    if (!cfg || cfg.premio_avisos <= 0) return { premio: 0 }
    const { count: ganado } = await admin
      .from('club_estrellitas')
      .select('id', { count: 'exact', head: true })
      .eq('egresado_id', egresadoId)
      .like('detalle', '%[avisos:1]%')
    return { premio: ganado ? 0 : cfg.premio_avisos }
  } catch {
    return null
  }
}

/** Para todos los que no están de baja (reglamento nuevo, novedades). */
export async function avisarATodos(a: Aviso, admin: TiendaDb = db()): Promise<number> {
  const { data } = await admin.from('egresados_push').select('egresado_id, egresados!inner(estado)').neq('egresados.estado', 'baja')
  const ids = [...new Set(((data ?? []) as { egresado_id: string }[]).map((r) => r.egresado_id))]
  let n = 0
  for (const id of ids) n += await avisar(id, a, admin)
  return n
}

// --- Avisos de cada momento ------------------------------------------------------------

const NOMBRE: Record<string, string> = {
  carta: 'tu plato a la carta',
  menu: 'el menú del día',
  cafe: 'tu café del plan',
  producto: 'tu producto',
  otro: 'tu consumo',
  bienvenida: 'tu café de bienvenida',
  cuarto: 'tu 1/4 de café del mes',
  box: 'tu box dulce del mes',
  cumple: 'tu regalo de cumpleaños',
  regalo: 'el regalo de tu plan',
}

export function avisoCanje(egresadoId: string, tipo: string, horas: number, abanderado: boolean) {
  const debe = abanderado && (tipo === 'carta' || tipo === 'menu')
  return avisar(egresadoId, {
    titulo: '¡Presente! ✓',
    cuerpo: debe
      ? `Quedó registrado ${NOMBRE[tipo] ?? 'tu consumo'}. Tenés ${horas} h para subir tu historia mencionando a @laviejaescuelatuc.`
      : `Quedó registrado ${NOMBRE[tipo] ?? 'tu consumo'}. ¡Que lo disfrutes!`,
  })
}

// --- Recordatorios automáticos (los dispara el pulso cada 10 minutos) --------------------

function horaAr(): number {
  return Number(new Date().toLocaleString('en-US', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', hourCycle: 'h23' }))
}

function diaSemanaAr(): number {
  const d = new Date(`${hoyAr()}T12:00:00Z`)
  return d.getUTCDay() // 0 domingo, 1 lunes
}

function corto(t: string): string {
  return createHash('sha256').update(t).digest('hex').slice(0, 10)
}

export async function recordatorios(): Promise<Record<string, number>> {
  const admin = db()
  // Aunque nadie tenga los avisos activados, los importantes salen por mail y quedan en la bandeja.
  const out: Record<string, number> = {}
  const suma = (k: string, n: number) => (out[k] = (out[k] ?? 0) + n)
  const hoy = hoyAr()
  const hora = horaAr()
  const ahora = Date.now()
  const dia = Number(hoy.slice(8, 10))

  // 1. Historias por vencer (quedan menos de 6 horas)
  const { data: porVencer } = await admin
    .from('egresados_contenidos')
    .select('id, egresado_id, vence_at')
    .eq('estado', 'pendiente')
    .gt('vence_at', new Date(ahora).toISOString())
    .lt('vence_at', new Date(ahora + 6 * 3600_000).toISOString())
  for (const c of (porVencer ?? []) as { id: string; egresado_id: string; vence_at: string }[]) {
    const h = Math.max(1, Math.round((new Date(c.vence_at).getTime() - ahora) / 3600_000))
    suma('por_vencer', await avisar(c.egresado_id, {
      titulo: 'Tu historia está por vencer ⏳',
      cuerpo: `Te quedan ${h === 1 ? '1 hora' : `${h} horas`} para subirla mencionando a @laviejaescuelatuc. Si no, cuenta como vencida.`,
      clave: `vence:${c.id}`,
    }, admin))
  }

  // 1b. Estrellitas que vencen en los próximos 15 días (un aviso por fecha, de 10 a 21 h)
  if (hora >= 10 && hora < 21) {
    const en15 = new Date(Date.parse(`${hoy}T12:00:00Z`) + 15 * 86400_000).toISOString().slice(0, 10)
    const { data: venc } = await admin
      .from('club_estrellitas')
      .select('egresado_id, restantes, vence_el')
      .eq('anulado', false)
      .gt('restantes', 0)
      .gte('vence_el', hoy)
      .lte('vence_el', en15)
    const porPersona = new Map<string, { total: number; fecha: string }>()
    for (const v of (venc ?? []) as { egresado_id: string; restantes: number; vence_el: string }[]) {
      const x = porPersona.get(v.egresado_id) ?? { total: 0, fecha: v.vence_el }
      x.total += v.restantes
      if (v.vence_el < x.fecha) x.fecha = v.vence_el
      porPersona.set(v.egresado_id, x)
    }
    for (const [id, x] of porPersona) {
      const [, m, d] = x.fecha.split('-')
      suma('estrellitas_vencen', await avisar(id, {
        titulo: `Se te vencen ${x.total} estrellitas ⭐`,
        cuerpo: `Vencen el ${d}/${m}. Canjealas en El Kiosco antes: mirá en tu libreta para qué te alcanzan.`,
        clave: `estrellitas_vencen:${x.fecha}`,
        boton: 'Ver para qué me alcanzan',
        mail: 'si_no_push',
      }, admin))
    }
  }

  const personas = await todasLasFilas<Record<string, unknown>>((d, h) =>
    admin.from('egresados').select('id, tipo, estado, motivo_estado, vence_el, updated_at, plan, plan_hasta, created_at').neq('estado', 'baja').order('id').range(d, h),
  )
  const lista = personas as unknown as {
    id: string
    tipo: string
    estado: string
    motivo_estado: string | null
    vence_el: string | null
    updated_at: string
    plan?: string | null
    plan_hasta?: string | null
  }[]

  for (const e of lista) {
    // 2. Suspensión (manual o automática)
    if (e.estado === 'suspendido') {
      suma('suspendidas', await avisar(e.id, {
        titulo: 'Tu libreta está suspendida',
        cuerpo: e.motivo_estado || 'Escribinos para ver cómo reactivarla.',
        clave: `suspendido:${e.updated_at.slice(0, 10)}:${corto(e.motivo_estado ?? '')}`,
      }, admin))
      continue
    }
    if (e.estado !== 'activo') continue

    // 3. Lunes 10 h: se renovó el plato de la semana
    if (e.tipo === 'abanderado' && diaSemanaAr() === 1 && hora >= 10 && hora < 13) {
      suma('lunes', await avisar(e.id, {
        titulo: 'Nueva semana, nuevo plato 🍽️',
        cuerpo: 'Ya tenés disponible tu plato a la carta de esta semana. ¡Te esperamos!',
        clave: `lunes:${hoy}`,
      }, admin))
    }

    // 3b. Club: el día en que empieza su mes de socio, a las 10, se renuevan los cupos mensuales
    if (e.tipo === 'egresado' && hora >= 10) {
      const { cicloDe } = await import('./club')
      const c = cicloDe((e as { created_at?: string | null }).created_at, hoy)
      const pago = e.plan && e.plan !== 'gratis' && (!e.plan_hasta || e.plan_hasta >= hoy)
      const altaAr = (e as { created_at?: string | null }).created_at ? new Date(new Date((e as { created_at: string }).created_at).getTime() - 3 * 3600_000).toISOString().slice(0, 10) : null
      if (c.desde === hoy && altaAr && altaAr < hoy) {
        suma('club_mes', await avisar(e.id, {
          titulo: 'Se renovaron tus beneficios ☕',
          cuerpo: pago ? 'Empieza tu nuevo mes de socio: ya tenés tu 1/4 de café para retirar. ¡Te esperamos!' : 'Empieza tu nuevo mes de socio: ya tenés tu café del mes. ¡Te esperamos!',
          clave: `club_mes:${hoy}`,
        }, admin))
      }
    }

    // 4. Libreta por vencer (7 días antes)
    if (e.vence_el) {
      const dias = Math.round((new Date(`${e.vence_el}T12:00:00Z`).getTime() - new Date(`${hoy}T12:00:00Z`).getTime()) / 86400_000)
      if (dias >= 0 && dias <= 7 && hora >= 11) {
        suma('libreta_vence', await avisar(e.id, {
          titulo: 'Tu libreta vence pronto',
          cuerpo: `Vence el ${e.vence_el.split('-').reverse().join('/')}. Escribinos si querés renovarla.`,
          clave: `vence_libreta:${e.vence_el}`,
        }, admin))
      }
    }
  }

  // 6. Club: cumpleaños, cupos sin usar el día 25, regalo por permanencia, "te extrañamos"
  //    y recordatorio de cursos el día anterior.
  try {
    const club = await import('./club')
    const socios = lista.filter((e) => e.tipo === 'egresado' && e.estado === 'activo')
    const { data: cumples } = await admin.from('egresados').select('id, cumple').eq('tipo', 'egresado').eq('estado', 'activo').not('cumple', 'is', null)
    const mmdd = hoy.slice(5)
    for (const c of (cumples ?? []) as { id: string; cumple: string }[]) {
      if (c.cumple.slice(5) !== mmdd || hora < 9) continue
      const b = await club.beneficiosDe({ ...(socios.find((s) => s.id === c.id) ?? { id: c.id }), id: c.id, email: '', nombre: '', tipo: 'egresado', cumple: c.cumple }, admin)
      suma('cumple', await avisar(c.id, {
        titulo: '¡Feliz cumpleaños! 🎂',
        cuerpo: b?.cumple.regalo ? `Te espera tu ${b.cumple.regalo.toLowerCase()} en La Vieja Escuela. Vale hasta dentro de 7 días. Y este mes tus compras suman estrellitas dobles.` : '¡Que tengas un gran día! Te esperamos para festejar.',
        clave: `cumple:${hoy.slice(0, 4)}`,
        boton: 'Ver mi regalo',
        mail: 'si_no_push',
      }, admin))
    }
    const pagos = socios.filter((e) => e.plan && e.plan !== 'gratis' && (!e.plan_hasta || e.plan_hasta >= hoy))
    // 5 días antes de que termine su mes de socio: si le queda algo del mes, recordárselo.
    if (hora >= 12) {
      for (const e of socios) {
        const c = club.cicloDe((e as { created_at?: string | null }).created_at, hoy)
        const faltan = Math.round((new Date(`${c.renueva}T12:00:00Z`).getTime() - new Date(`${hoy}T12:00:00Z`).getTime()) / 86400_000)
        if (faltan !== 5) continue
        const b = await club.beneficiosDe({ ...e, email: '', nombre: '' }, admin)
        if (!b) continue
        const queda: string[] = []
        if (b.cafes_por !== 'dia' && b.cafes.quedan > 0) queda.push(b.cafes.quedan === 1 ? 'tu café del mes' : `${b.cafes.quedan} cafés`)
        if (b.cuarto.quedan > 0) queda.push('tu 1/4 de café')
        if (b.box.quedan > 0) queda.push('tu box dulce')
        if (!queda.length) continue
        suma('cupos', await avisar(e.id, {
          titulo: `Todavía tenés ${queda.join(' y ')} ☕`,
          cuerpo: `Se renueva el ${b.ciclo.renueva_texto} y no se acumula: vení a buscarlo antes.`,
          clave: `cupos:${c.desde}`,
          mail: 'si_no_push',
          marketing: true,
        }, admin))
      }
    }
    for (const e of pagos) {
      const b = await club.beneficiosDe({ ...e, email: '', nombre: '' }, admin)
      if (b?.regalo?.disponible && hora >= 10) {
        suma('regalo', await avisar(e.id, { titulo: `¡Tu ${b.regalo.texto} te espera! 🎁`, cuerpo: 'Es un regalo de tu plan por seguir con nosotros. Retirala mostrando tu QR.', clave: `regalo:${b.plan.id}`, mail: 'si_no_push' }, admin))
      }
    }
    if (hora >= 11 && hora < 20) {
      // "Te extrañamos": a los 21 días de su última visita (canje o compra), una vez por visita.
      const desde = new Date(Date.now() - 90 * 86400_000).toISOString()
      // Todas las visitas (paginado: Supabase corta en 1000 y sin esto se perdían las más nuevas).
      type V = { id: string; egresado_id: string; created_at: string }
      const [canjes, compras] = await Promise.all([
        todasLasFilas<V>((d, h) => admin.from('egresados_canjes').select('id, egresado_id, created_at').eq('anulado', false).gte('created_at', desde).order('created_at', { ascending: false }).order('id').range(d, h)),
        todasLasFilas<V>((d, h) => admin.from('club_estrellitas').select('id, egresado_id, created_at').eq('tipo', 'compra').eq('anulado', false).gte('created_at', desde).order('created_at', { ascending: false }).order('id').range(d, h)),
      ])
      const ultima = new Map<string, { id: string; at: string }>()
      for (const v of [...canjes, ...compras]) {
        const u = ultima.get(v.egresado_id)
        if (!u || v.created_at > u.at) ultima.set(v.egresado_id, { id: v.id, at: v.created_at })
      }
      const deSocios = new Set(socios.map((s) => s.id))
      for (const [id, u] of ultima) {
        if (!deSocios.has(id)) continue
        const dias = Math.floor((Date.now() - new Date(u.at).getTime()) / 86400_000)
        if (dias < 21) continue
        const { data: est } = await admin.from('club_estrellitas').select('restantes').eq('egresado_id', id).eq('anulado', false).gt('restantes', 0).gte('vence_el', hoy)
        const saldo = ((est ?? []) as { restantes: number }[]).reduce((a, r) => a + Number(r.restantes), 0)
        suma('te_extranamos', await avisar(id, {
          titulo: 'Hace rato que no te vemos ☕',
          cuerpo: saldo > 0
            ? `Tu mesa te espera. Tenés ${saldo} estrellitas guardadas: mirá en tu libreta para qué te alcanzan.`
            : 'Tu mesa te espera. Pasá por La Vieja Escuela, tenemos novedades.',
          clave: `volve:${u.id}`,
          mail: 'si_no_push',
          marketing: true,
        }, admin))
      }
      // Bienvenida en tres pasos (solo dentro de su ventana: a los que ya pasaron no les llega todo junto).
      try {
        const fid = await import('./fidelizacion')
        for (const [k, n] of Object.entries(await fid.serieBienvenida(socios, admin))) suma(k, n)
      } catch (err) {
        console.error('[push] bienvenida:', err instanceof Error ? err.message : err)
      }
    }
    const manana = new Date(Date.now() + 24 * 3600_000).toISOString()
    const { data: proximos } = await admin
      .from('club_eventos')
      .select('id, titulo, fecha, club_inscripciones(egresado_id)')
      .gte('fecha', new Date().toISOString())
      .lte('fecha', manana)
    for (const ev of (proximos ?? []) as { id: string; titulo: string; fecha: string; club_inscripciones: { egresado_id: string }[] }[]) {
      const h = new Date(ev.fecha).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit' })
      for (const i of ev.club_inscripciones) {
        suma('evento', await avisar(i.egresado_id, { titulo: `Mañana: ${ev.titulo}`, cuerpo: `Te esperamos a las ${h}. Si no podés venir, liberá tu lugar desde la libreta.`, clave: `evento:${ev.id}` }, admin))
      }
    }
  } catch (err) {
    out.club_error = 1
    console.error('[push] club:', err instanceof Error ? err.message : err)
  }

  // 5. Día 25, 11 h: falta la publicación del mes (si la conexión con Instagram la puede ver)
  if (dia >= 25 && hora >= 11) {
    const { data: con } = await admin.from('instagram_conexion').select('estado').eq('id', 1).maybeSingle()
    if ((con as { estado: string } | null)?.estado === 'vigente') {
      const { data: hechas } = await admin
        .from('instagram_menciones')
        .select('egresado_id')
        .eq('tipo', 'publicacion')
        .gte('publicado_at', `${hoy.slice(0, 8)}01T03:00:00.000Z`)
      const conPub = new Set(((hechas ?? []) as { egresado_id: string | null }[]).map((r) => r.egresado_id))
      for (const e of lista) {
        if (e.tipo !== 'abanderado' || e.estado !== 'activo' || conPub.has(e.id)) continue
        suma('mes', await avisar(e.id, {
          titulo: 'Falta tu publicación del mes 📸',
          cuerpo: 'Subí un posteo o reel a tu feed mencionando a @laviejaescuelatuc antes de fin de mes.',
          clave: `mes:${hoy.slice(0, 7)}`,
        }, admin))
      }
    }
  }
  return out
}
