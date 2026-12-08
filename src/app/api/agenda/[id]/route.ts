import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/supabase/require-role'
import { fechaOperativa } from '@/lib/attendance/jornada'
import { logAudit } from '@/lib/audit'
import { sendPushToUser } from '@/lib/push/send'
import { esDetalleAceite, nombreTarea, puedeArmarAgenda, ROLES_ARMAN_AGENDA } from '@/lib/agenda/agenda'
import { agendaAdmin, faltaTablaAgenda, nombresDe } from '@/lib/agenda/servidor'

// ---------------------------------------------------------------------------
// /api/agenda/[id]
//   PATCH { accion: 'hecha', litros_nuevos?, litros_descartados?, nota? }
//         → la persona anotada (o quien arma la agenda) la marca hecha. En el
//           aceite los litros nuevos son obligatorios (0 si no se agregó nada).
//   PATCH { accion: 'deshacer' }  → quien la marcó, o quien arma la agenda
//   PATCH { accion: 'cambiar', asignado_a, detalle? } → quien arma la agenda
//   DELETE → quien arma la agenda (solo si no está hecha)
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const TODOS = ['socio', 'encargado', 'chef', 'cocina', 'barista', 'runner', 'bacha']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_LITROS = 200

type Tarea = {
  id: string; fecha: string; tipo: string; detalle: string | null; asignado_a: string | null
  estado: string; hecho_por: string | null; aviso_at: string | null; atraso_at: string | null
}

function litros(v: unknown): number | null | 'mal' {
  if (v == null || v === '') return null
  const n = Number(String(v).replace(',', '.'))
  if (!Number.isFinite(n) || n < 0 || n > MAX_LITROS) return 'mal'
  return Math.round(n * 100) / 100
}

function fechaCorta(fecha: string): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  return d.toLocaleDateString('es-AR', { weekday: 'long', day: 'numeric', month: 'numeric', timeZone: 'UTC' })
}

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireRole(TODOS)
    if (auth.response) return auth.response
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Tarea inválida' }, { status: 400 })
    const body = await request.json().catch(() => null) as Record<string, unknown> | null
    const accion = body?.accion
    const admin = agendaAdmin()

    const { data } = await admin.from('agenda_tareas').select('id, fecha, tipo, detalle, asignado_a, estado, hecho_por, aviso_at, atraso_at').eq('id', id).maybeSingle()
    const t = data as Tarea | null
    if (!t) return NextResponse.json({ error: 'Tarea no encontrada' }, { status: 404 })
    const arma = puedeArmarAgenda(auth.user.role)
    const yo = (await nombresDe(admin, [auth.user.id])).get(auth.user.id) ?? 'Alguien'
    const nombre = nombreTarea(t)

    // ---- MARCAR HECHA ----
    if (accion === 'hecha') {
      if (t.asignado_a !== auth.user.id && !arma) return NextResponse.json({ error: 'Solo la puede marcar la persona anotada (o un encargado)' }, { status: 403 })
      if (t.estado === 'hecha') return NextResponse.json({ error: 'Ya está marcada' }, { status: 409 })
      if (t.fecha > fechaOperativa()) return NextResponse.json({ error: 'Todavía no es el día: se marca el día que se hace' }, { status: 400 })
      const nuevos = litros(body?.litros_nuevos)
      const tirados = litros(body?.litros_descartados)
      if (nuevos === 'mal' || tirados === 'mal') return NextResponse.json({ error: 'Revisá los litros' }, { status: 400 })
      if (t.tipo === 'aceite' && nuevos == null) return NextResponse.json({ error: 'Anotá cuántos litros de aceite nuevo usaste (0 si no agregaste)' }, { status: 400 })
      const nota = typeof body?.nota === 'string' ? body.nota.trim().slice(0, 500) || null : null
      const { data: ok, error } = await admin.from('agenda_tareas').update({
        estado: 'hecha', hecho_por: auth.user.id, hecho_at: new Date().toISOString(),
        litros_nuevos: t.tipo === 'aceite' ? nuevos : null,
        litros_descartados: t.tipo === 'aceite' ? tirados : null,
        nota, updated_at: new Date().toISOString(),
      }).eq('id', id).eq('estado', 'pendiente').select('id')
      if (error) throw error
      if ((ok ?? []).length === 0) return NextResponse.json({ error: 'Ya está marcada' }, { status: 409 })
      const extra = t.tipo === 'aceite' ? ` (${nuevos} L nuevos${tirados != null ? `, ${tirados} L tirados` : ''})` : ''
      void logAudit(admin, { userId: auth.user.id, userName: yo, action: 'agenda_hecha', module: 'stock', entityType: 'agenda', entityId: id, description: `${yo} marcó hecho: ${nombre} del ${t.fecha}${extra}` })
      return NextResponse.json({ success: true })
    }

    // ---- DESHACER ----
    if (accion === 'deshacer') {
      if (t.estado !== 'hecha') return NextResponse.json({ error: 'No está marcada' }, { status: 409 })
      if (t.hecho_por !== auth.user.id && !arma) return NextResponse.json({ error: 'Solo quien la marcó (o un encargado) la puede desmarcar' }, { status: 403 })
      const { error } = await admin.from('agenda_tareas').update({
        estado: 'pendiente', hecho_por: null, hecho_at: null, litros_nuevos: null, litros_descartados: null, updated_at: new Date().toISOString(),
      }).eq('id', id)
      if (error) throw error
      void logAudit(admin, { userId: auth.user.id, userName: yo, action: 'agenda_deshacer', module: 'stock', entityType: 'agenda', entityId: id, description: `${yo} desmarcó: ${nombre} del ${t.fecha}` })
      return NextResponse.json({ success: true })
    }

    // ---- CAMBIAR PERSONA (o cambio ↔ filtrado) ----
    if (accion === 'cambiar') {
      if (!arma) return NextResponse.json({ error: 'Solo socios, encargados y chef cambian la agenda' }, { status: 403 })
      if (t.estado === 'hecha') return NextResponse.json({ error: 'Ya está hecha: desmarcala primero' }, { status: 409 })
      const asignado = body?.asignado_a == null || body.asignado_a === '' ? null : String(body.asignado_a)
      if (asignado && !UUID.test(asignado)) return NextResponse.json({ error: 'Persona inválida' }, { status: 400 })
      if (asignado) {
        const { data: p } = await admin.from('profiles').select('is_active').eq('id', asignado).maybeSingle()
        if (!(p as { is_active: boolean } | null)?.is_active) return NextResponse.json({ error: 'Esa persona no está activa' }, { status: 400 })
      }
      const detalle = t.tipo === 'aceite' ? (body?.detalle === undefined ? t.detalle : body.detalle) : null
      if (t.tipo === 'aceite' && !esDetalleAceite(detalle)) return NextResponse.json({ error: 'Elegí si es cambio o filtrado' }, { status: 400 })
      const otraPersona = asignado !== t.asignado_a
      const { error } = await admin.from('agenda_tareas').update({
        asignado_a: asignado, detalle,
        ...(otraPersona ? { aviso_at: null, atraso_at: null } : {}),
        updated_at: new Date().toISOString(),
      }).eq('id', id).eq('estado', 'pendiente')
      if (error) throw error
      const nombreNuevo = nombreTarea({ tipo: t.tipo, detalle: detalle as string | null })
      if (otraPersona && asignado && asignado !== auth.user.id && t.fecha >= fechaOperativa()) {
        await sendPushToUser(asignado, {
          title: `📅 Te anotaron: ${nombreNuevo}`,
          body: `El ${fechaCorta(t.fecha)}. Lo ves en la Agenda.`,
          url: '/agenda',
        }).catch(() => {})
      }
      const quien = asignado ? (await nombresDe(admin, [asignado])).get(asignado) : 'nadie'
      void logAudit(admin, { userId: auth.user.id, userName: yo, action: 'agenda_cambiar', module: 'stock', entityType: 'agenda', entityId: id, description: `${yo} cambió ${nombreNuevo} del ${t.fecha}: ahora le toca a ${quien}` })
      return NextResponse.json({ success: true })
    }

    return NextResponse.json({ error: 'Pedido inválido' }, { status: 400 })
  } catch (err) {
    if (faltaTablaAgenda(err)) return NextResponse.json({ error: 'Falta crear la tabla de la Agenda en la base.' }, { status: 503 })
    console.error('[api/agenda/[id] PATCH]', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await requireRole(ROLES_ARMAN_AGENDA)
    if (auth.response) return auth.response
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Tarea inválida' }, { status: 400 })
    const admin = agendaAdmin()
    const { data } = await admin.from('agenda_tareas').select('fecha, tipo, detalle, estado').eq('id', id).maybeSingle()
    const t = data as { fecha: string; tipo: string; detalle: string | null; estado: string } | null
    if (!t) return NextResponse.json({ error: 'Tarea no encontrada' }, { status: 404 })
    if (t.estado === 'hecha') return NextResponse.json({ error: 'Ya está hecha: no se borra' }, { status: 409 })
    const { error } = await admin.from('agenda_tareas').delete().eq('id', id).eq('estado', 'pendiente')
    if (error) throw error
    const yo = (await nombresDe(admin, [auth.user.id])).get(auth.user.id) ?? 'Alguien'
    void logAudit(admin, { userId: auth.user.id, userName: yo, action: 'agenda_borrar', module: 'stock', entityType: 'agenda', entityId: id, description: `${yo} sacó de la agenda: ${nombreTarea(t)} del ${t.fecha}` })
    return NextResponse.json({ success: true })
  } catch (err) {
    console.error('[api/agenda/[id] DELETE]', err)
    return NextResponse.json({ error: 'No se pudo borrar' }, { status: 500 })
  }
}
