import { Resend } from 'resend'
import { SITIO_WEB } from '@/lib/tienda/web'

// ---------------------------------------------------------------------------
// Egresados LVE — mails: invitación, código de ingreso y copia del reglamento.
// Sin RESEND_API_KEY no se manda nada (devuelve false).
// ---------------------------------------------------------------------------

export const URL_LIBRETA = `${SITIO_WEB}/libreta`

function remitente(): string {
  const base = process.env.EMAIL_FROM ?? 'info@laviejaescuelabar.com.ar'
  const direccion = base.match(/<([^>]+)>/)?.[1] ?? base.trim()
  return `La Vieja Escuela <${direccion}>`
}

function esc(t: string): string {
  return t.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

function plantilla(titulo: string, cuerpo: string, pie: string, boton?: { texto: string; url: string }): string {
  return `
  <div style="font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;max-width:560px;margin:0 auto;background:#f4ede1;border-radius:16px;overflow:hidden;color:#1e1a15">
    <div style="background:#005938;padding:18px 24px">
      <p style="color:#fff;margin:0;font-size:16px;font-weight:600">La Vieja Escuela · Egresados LVE</p>
    </div>
    <div style="padding:24px">
      <h1 style="margin:0 0 14px;font-size:20px">${titulo}</h1>
      ${cuerpo}
      ${
        boton
          ? `<p style="margin:22px 0 0"><a href="${esc(boton.url)}" style="display:inline-block;background:#005938;color:#fff;text-decoration:none;padding:11px 20px;border-radius:10px;font-size:14px;font-weight:600">${boton.texto}</a></p>`
          : ''
      }
      <p style="margin:24px 0 0;font-size:12px;color:#5a5047">${pie}</p>
    </div>
  </div>`
}

// Resend acepta pocas solicitudes por segundo: los mails salen en fila, con una pausa entre uno y otro,
// y si igual nos frena (límite), se reintenta con espera. Así un envío masivo no pierde mails.
const PAUSA_MS = 550
let fila: Promise<unknown> = Promise.resolve()
let ultimo = 0
const dormir = (ms: number) => new Promise((r) => setTimeout(r, ms))

function enFila<T>(tarea: () => Promise<T>): Promise<T> {
  const p = fila.then(async () => {
    const espera = ultimo + PAUSA_MS - Date.now()
    if (espera > 0) await dormir(espera)
    try {
      return await tarea()
    } finally {
      ultimo = Date.now()
    }
  })
  fila = p.catch(() => undefined)
  return p
}

async function enviar(para: string, asunto: string, html: string, headers?: Record<string, string>): Promise<boolean> {
  const key = process.env.RESEND_API_KEY
  if (!key) {
    console.error('[egresados] falta RESEND_API_KEY: no se mandó el mail')
    return false
  }
  for (let intento = 0; intento < 4; intento++) {
    try {
      const { error } = await enFila(() => new Resend(key).emails.send({ from: remitente(), to: para, subject: asunto, html, ...(headers ? { headers } : {}) }))
      if (!error) return true
      const limite = /rate_limit|too_many/i.test(error.name ?? '') || (error as { statusCode?: number }).statusCode === 429
      if (limite && intento < 3) {
        await dormir(1500 * (intento + 1))
        continue
      }
      console.error('[egresados] Resend rechazó el mail:', error.name)
      return false
    } catch (e) {
      if (intento < 1) {
        await dormir(1500)
        continue
      }
      console.error('[egresados] no se pudo mandar el mail:', e instanceof Error ? e.name : 'Error')
      return false
    }
  }
  return false
}

export function mandarInvitacion(p: { email: string; nombre: string; tipo: 'abanderado' | 'egresado' }) {
  const nombre = esc(p.nombre.split(' ')[0] ?? p.nombre)
  const rol = p.tipo === 'abanderado' ? 'Abanderado' : 'Egresado'
  return enviar(
    p.email,
    `${nombre}, te sumamos a Egresados LVE`,
    plantilla(
      `¡Bienvenido, ${nombre}!`,
      `<p style="margin:0 0 10px;font-size:15px;line-height:1.5">Desde hoy sos <strong>${rol} de La Vieja Escuela</strong>. Tu libreta digital tiene tu QR personal para usar en Santa Fe y en 24 de Septiembre.</p>
       <p style="margin:0;font-size:15px;line-height:1.5">Para activarla, entrá con este mismo email, leé el reglamento y aceptalo. Te va a llegar un código de 6 números para ingresar, sin contraseña.</p>`,
      'Recibiste este mail porque el equipo de La Vieja Escuela te invitó. Si no esperabas esta invitación, ignoralo.',
      { texto: 'Activar mi libreta', url: URL_LIBRETA },
    ),
  )
}

export function mandarCodigo(p: { email: string; nombre: string; codigo: string }) {
  return enviar(
    p.email,
    `Tu código para entrar: ${p.codigo}`,
    plantilla(
      'Tu código para entrar a la libreta',
      `<p style="margin:0 0 14px;font-size:15px">Escribilo en la web. Vence en 10 minutos.</p>
       <p style="margin:0;font-size:32px;letter-spacing:8px;font-weight:700;color:#005938">${esc(p.codigo)}</p>`,
      'Si no pediste este código, ignoralo: nadie puede entrar sin él.',
    ),
  )
}

export function mandarCopiaReglamento(p: {
  email: string
  nombre_firmado: string
  titulo: string
  texto: string
  version: number
  hash: string
  aceptado_at: string
  ip: string | null
}) {
  const fecha = new Date(p.aceptado_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })
  const parrafos = esc(p.texto)
    .split(/\n{2,}/)
    .map((b) => `<p style="margin:0 0 10px;font-size:14px;line-height:1.55">${b.replace(/\n/g, '<br>')}</p>`)
    .join('')
  return enviar(
    p.email,
    `Tu copia del reglamento aceptado (versión ${p.version})`,
    plantilla(
      esc(p.titulo),
      `<p style="margin:0 0 16px;font-size:14px;background:#fff;border-radius:10px;padding:10px 12px">
         Aceptado por <strong>${esc(p.nombre_firmado)}</strong> el ${esc(fecha)}${p.ip ? ` desde la IP ${esc(p.ip)}` : ''}.<br>
         Versión ${p.version} · Huella del texto (SHA-256): <span style="font-family:monospace;font-size:11px;word-break:break-all">${esc(p.hash)}</span>
       </p>
       ${parrafos}`,
      'Guardá este mail: es tu copia del reglamento que aceptaste en laviejaescuelabar.com.ar. La huella permite comprobar que el texto no cambió.',
      { texto: 'Ver mi libreta', url: URL_LIBRETA },
    ),
  )
}

/** Constancia de baja de la suscripción (Res. 316/2018: número de gestión). */
export function mandarBajaClub(p: { email: string; nombre: string; numero: string; plan: string; hasta: string | null; arrepentimiento: boolean }) {
  const nombre = esc(p.nombre.split(' ')[0] ?? p.nombre)
  const hasta = p.hasta ? p.hasta.split('-').reverse().join('/') : null
  return enviar(
    p.email,
    `Baja de tu plan ${p.plan} · Gestión ${p.numero}`,
    plantilla(
      `${nombre}, dimos de baja tu plan`,
      `<p style="margin:0 0 10px;font-size:15px;line-height:1.5">Recibimos tu pedido de baja del plan <strong>${esc(p.plan)}</strong> del Club LVE. Número de gestión: <strong>${esc(p.numero)}</strong>.</p>
       <p style="margin:0 0 10px;font-size:15px;line-height:1.5">${
         p.arrepentimiento
           ? 'Como lo pediste dentro de los 10 días de la contratación, usaste tu derecho de arrepentimiento: te devolvemos el total cobrado en el mismo medio de pago dentro de los 10 días hábiles.'
           : `No se te va a cobrar más.${hasta ? ` Seguís con los beneficios del plan hasta el ${hasta}.` : ''}`
       }</p>
       <p style="margin:0;font-size:15px;line-height:1.5">Seguís en el Club con el plan Gratis. ¡Te esperamos!</p>`,
      'Guardá este mail: es la constancia de tu baja.',
      { texto: 'Ver mi libreta', url: `${SITIO_WEB}/libreta` },
    ),
  )
}

/** Mercado Pago no pudo cobrar la cuota mensual: pedir que actualice la tarjeta. */
export function mandarCobroFallido(p: { email: string; nombre: string; plan: string; hasta: string | null }) {
  const nombre = esc(p.nombre.split(' ')[0] ?? p.nombre)
  const hasta = p.hasta ? p.hasta.split('-').reverse().join('/') : null
  return enviar(
    p.email,
    `No pudimos cobrar tu plan ${p.plan}`,
    plantilla(
      `${nombre}, no pudimos cobrar tu cuota`,
      `<p style="margin:0 0 10px;font-size:15px;line-height:1.5">Mercado Pago no pudo cobrar la cuota de tu plan <strong>${esc(p.plan)}</strong>. Suele pasar cuando la tarjeta venció, cambió o no tenía saldo.</p>
       <p style="margin:0 0 10px;font-size:15px;line-height:1.5">Para seguir con tus beneficios, entrá a la app de Mercado Pago, abrí <strong>Suscripciones</strong>, elegí <strong>Club LVE</strong> y cambiá el medio de pago. Mercado Pago vuelve a intentar el cobro solo.</p>
       <p style="margin:0;font-size:15px;line-height:1.5">${hasta ? `Tus beneficios siguen activos hasta el ${hasta}.` : 'Tus beneficios siguen activos unos días más.'} Si no se puede cobrar, pasás al plan Gratis y no perdés nada de lo que ya tenés.</p>`,
      'Si ya la actualizaste, ignorá este mail.',
      { texto: 'Ver mi libreta', url: `${SITIO_WEB}/libreta#tu-plan` },
    ),
  )
}

/**
 * Novedades del Club (mensajes del equipo y avisos automáticos por mail).
 * Siempre con enlace de baja y cabecera List-Unsubscribe (un toque en Gmail).
 */
export function mandarNovedad(p: {
  email: string
  nombre: string
  titulo: string
  cuerpo: string
  boton?: string | null
  url: string
  baja: string
  /** No tiene los avisos del celular activados: se lo invita (con premio si todavía no lo ganó). */
  invitacion?: { premio: number } | null
}) {
  const nombre = esc(p.nombre.split(' ')[0] ?? p.nombre)
  const parrafos = esc(p.cuerpo)
    .split(/\n{2,}/)
    .map((t) => `<p style="margin:0 0 10px;font-size:15px;line-height:1.5">${t.replace(/\n/g, '<br>')}</p>`)
    .join('')
  const invitacion = p.invitacion
    ? `<div style="margin:16px 0 4px;padding:14px 16px;border-radius:14px;background:#fff4cc;color:#2b211c">
        <p style="margin:0 0 6px;font-size:15px;font-weight:bold">${p.invitacion.premio > 0 ? `Activá los avisos y te regalamos ${p.invitacion.premio} estrellitas` : 'Enterate al instante desde tu celular'}</p>
        <p style="margin:0 0 8px;font-size:14px;line-height:1.5">Te avisamos cuando sumás estrellitas, cuando te alcanza para un premio y antes de que se te venzan, sin depender del mail. Se activa en un toque desde tu libreta.</p>
        <a href="${esc(`${URL_LIBRETA}#avisos`)}" style="font-size:14px;font-weight:bold;color:#b3261e">Activar los avisos en mi libreta</a>
      </div>`
    : ''
  return enviar(
    p.email,
    p.titulo,
    plantilla(
      esc(p.titulo),
      `<p style="margin:0 0 10px;font-size:15px;line-height:1.5">Hola ${nombre},</p>${parrafos}${invitacion}`,
      `Te escribimos porque sos parte del Club LVE. <a href="${esc(p.baja)}" style="color:#5a5047">No quiero recibir más novedades por mail</a>.`,
      { texto: esc(p.boton || 'Abrir mi libreta'), url: p.url },
    ),
    { 'List-Unsubscribe': `<${p.baja}>`, 'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click' },
  )
}
