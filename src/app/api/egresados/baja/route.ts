import { NextResponse } from 'next/server'
import { cambiarMails, firmaValida } from '@/lib/egresados/mensajes'
import { SITIO_WEB } from '@/lib/tienda/web'

// ---------------------------------------------------------------------------
// /api/egresados/baja?e=<id>&t=<firma> — dejar de recibir novedades del Club por mail.
// GET: muestra la confirmación (los lectores de correo abren enlaces solos: no da de baja).
// POST: da de baja (botón de la página y "List-Unsubscribe-Post" de Gmail y Apple Mail).
// Con ?volver=1 vuelve a recibirlas.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

function pagina(titulo: string, texto: string, form?: { accion: string; boton: string }) {
  const html = `<!doctype html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${titulo}</title><meta name="robots" content="noindex"></head>
<body style="margin:0;background:#f4ede1;font-family:-apple-system,BlinkMacSystemFont,'Segoe UI',Roboto,sans-serif;color:#1e1a15">
<main style="max-width:460px;margin:48px auto;padding:0 20px">
<div style="background:#005938;color:#fff;border-radius:16px 16px 0 0;padding:16px 22px;font-weight:600">La Vieja Escuela · Club LVE</div>
<div style="background:#fffdf8;border-radius:0 0 16px 16px;padding:24px 22px">
<h1 style="font-size:20px;margin:0 0 10px">${titulo}</h1>
<p style="font-size:15px;line-height:1.5;margin:0 0 18px">${texto}</p>
${form ? `<form method="post" action="${form.accion}"><button style="border:0;background:#005938;color:#fff;font-size:15px;font-weight:600;padding:12px 20px;border-radius:10px;cursor:pointer">${form.boton}</button></form>` : ''}
<p style="font-size:13px;margin:18px 0 0"><a href="${SITIO_WEB}/libreta" style="color:#005938">Ir a mi libreta</a></p>
</div></main></body></html>`
  return new NextResponse(html, { headers: { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' } })
}

function leer(request: Request) {
  const u = new URL(request.url)
  const e = u.searchParams.get('e') ?? ''
  const t = u.searchParams.get('t') ?? ''
  let ok = false
  try {
    ok = firmaValida(e, t)
  } catch (err) {
    console.error('[baja] firma:', err instanceof Error ? err.message : err)
  }
  return { e, t, volver: u.searchParams.get('volver') === '1', ok }
}

export async function GET(request: Request) {
  const p = leer(request)
  if (!p.ok) return pagina('Enlace no válido', 'Este enlace no funciona. Podés cambiar tus preferencias de mail desde tu libreta, en Mensajes.')
  const accion = `?e=${p.e}&t=${encodeURIComponent(p.t)}${p.volver ? '&volver=1' : ''}`
  return p.volver
    ? pagina('¿Volver a recibir novedades?', 'Te vamos a mandar por mail las novedades del Club: premios, eventos y avisos de tus estrellitas.', { accion, boton: 'Sí, quiero recibirlas' })
    : pagina('¿Dejar de recibir novedades por mail?', 'No te vamos a mandar más novedades del Club por mail. Los mails de tu cuenta (código de ingreso, pagos) te siguen llegando.', { accion, boton: 'Sí, no quiero más mails' })
}

export async function POST(request: Request) {
  const p = leer(request)
  if (!p.ok) return pagina('Enlace no válido', 'Este enlace no funciona. Podés cambiar tus preferencias de mail desde tu libreta, en Mensajes.')
  try {
    await cambiarMails(p.e, p.volver)
  } catch (err) {
    console.error('[baja]', err instanceof Error ? err.message : err)
    return pagina('No pudimos guardarlo', 'Tuvimos un problema. Probá de nuevo en un rato o cambialo desde tu libreta, en Mensajes.')
  }
  const volver = `?e=${p.e}&t=${encodeURIComponent(p.t)}&volver=1`
  return p.volver
    ? pagina('¡Listo!', 'Vas a volver a recibir las novedades del Club por mail.')
    : pagina('Listo, no te mandamos más mails', `Si cambiás de idea, <a href="${volver}" style="color:#005938">volvé a recibirlas</a> o activalas desde tu libreta.`)
}
