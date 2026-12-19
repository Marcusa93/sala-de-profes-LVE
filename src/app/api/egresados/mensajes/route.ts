import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { auditar, nombreDe } from '@/lib/tienda/staff'
import { faltaMigracion } from '@/lib/tienda/db'
import { modoEgresados, respuestaError } from '@/lib/egresados/central'
import { db, ErrorEgresados } from '@/lib/egresados/nucleo'
import { cancelarMensaje, contar, crearMensaje, leerSegmento, panelMensajes, probarMensaje, type Canal } from '@/lib/egresados/mensajes'

// ---------------------------------------------------------------------------
// /api/egresados/mensajes — canal directo con los socios (Santa Fe).
// GET: historial, alcance (cuántos tienen avisos y mail) y planes.
// POST { accion }: contar (a cuántos llega) · probar (mail de prueba a quien lo arma)
//   · crear (manda ahora o programa) · cancelar (un programado).
// Socio y encargado.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const ROLES = ['socio', 'encargado'] as const
const SIN_MIGRACION = { error: 'Falta actualizar la base para los mensajes (migración 20270101_club_mensajes).', codigo: 'sin_migracion' }

export async function GET() {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  if (modoEgresados() !== 'central') return NextResponse.json({ error: 'Solo en Santa Fe.' }, { status: 404 })
  try {
    return NextResponse.json(await panelMensajes(), { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json(SIN_MIGRACION, { status: 503 })
    return respuestaError(e)
  }
}

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  if (modoEgresados() !== 'central') return NextResponse.json({ error: 'Solo en Santa Fe.' }, { status: 404 })
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const admin = db()
  try {
    switch (b.accion) {
      case 'contar': {
        const canal: Canal = b.canal === 'mail' || b.canal === 'ambos' ? b.canal : 'push'
        return NextResponse.json(await contar(leerSegmento(b.segmento), canal, admin), { headers: { 'Cache-Control': 'no-store' } })
      }
      case 'probar':
        return NextResponse.json({ ok: true, email: await probarMensaje(b, auth.user.id, admin) })
      case 'crear': {
        const quien = (await nombreDe(admin, auth.user.id)) ?? 'Equipo'
        const { fila: m, ahora, repetido } = await crearMensaje(b, quien, admin)
        if (!repetido) await auditar(admin, auth.user.id, 'club_mensaje', 'club_mensajes', m.id, `${ahora ? 'Mandó' : 'Programó'} el mensaje "${m.titulo}"`)
        return NextResponse.json({ ok: true, mensaje: m, ahora })
      }
      case 'cancelar': {
        const id = String(b.id ?? '')
        await cancelarMensaje(id, admin)
        await auditar(admin, auth.user.id, 'club_mensaje', 'club_mensajes', id, 'Canceló un mensaje programado')
        return NextResponse.json({ ok: true })
      }
      default:
        throw new ErrorEgresados('Acción desconocida.')
    }
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json(SIN_MIGRACION, { status: 503 })
    return respuestaError(e)
  }
}
