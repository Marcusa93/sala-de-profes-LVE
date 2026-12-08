import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { fechaOperativa, instanteDe } from '@/lib/attendance/jornada'
import { sendPushToUser } from '@/lib/push/send'
import { notifyEvent } from '@/lib/push/notify-event'
import { HORA_ATRASO, HORA_AVISO, iconoTarea, nombreTarea, type AgendaTarea } from './agenda'

// ---------------------------------------------------------------------------
// Agenda — lado servidor: cliente, lectura con nombres y avisos
// ---------------------------------------------------------------------------
// La tabla agenda_tareas no está en src/types/database.ts (ese archivo difiere
// entre sucursales y no lo tocamos): se usa el cliente sin tipar, como la
// tienda. Solo server-side.
// ---------------------------------------------------------------------------

export function agendaAdmin(): SupabaseClient {
  return createAdminClient() as unknown as SupabaseClient
}

/** ¿El error es porque todavía no se corrió la migración 20261210_agenda_tareas.sql? */
export function faltaTablaAgenda(err: unknown): boolean {
  const code = (err as { code?: unknown } | null)?.code
  return code === '42P01' || code === 'PGRST205'
}

type Fila = {
  id: string; fecha: string; tipo: string; detalle: string | null
  asignado_a: string | null; estado: string; hecho_por: string | null; hecho_at: string | null
  litros_nuevos: number | string | null; litros_descartados: number | string | null; nota: string | null
  aviso_at: string | null; atraso_at: string | null; created_at: string
}

const num = (v: number | string | null) => (v == null ? null : Number(v))

export async function nombresDe(admin: SupabaseClient, ids: (string | null)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))]
  if (unicos.length === 0) return new Map()
  const { data } = await admin.from('profiles').select('id, first_name, last_name').in('id', unicos)
  return new Map(((data ?? []) as { id: string; first_name: string | null; last_name: string | null }[])
    .map((p) => [p.id, [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Sin nombre']))
}

/** Tareas entre dos fechas (inclusive), con los nombres de quién la tiene y quién la hizo. */
export async function leerTareas(admin: SupabaseClient, desde: string, hasta: string): Promise<AgendaTarea[]> {
  const { data, error } = await admin.from('agenda_tareas').select('*')
    .gte('fecha', desde).lte('fecha', hasta)
    .order('fecha').order('tipo')
  if (error) throw error
  const filas = (data ?? []) as Fila[]
  const nombres = await nombresDe(admin, filas.flatMap((f) => [f.asignado_a, f.hecho_por]))
  return filas.map((f) => ({
    id: f.id,
    fecha: f.fecha,
    tipo: f.tipo as AgendaTarea['tipo'],
    detalle: f.detalle as AgendaTarea['detalle'],
    asignado_a: f.asignado_a,
    asignado_nombre: f.asignado_a ? nombres.get(f.asignado_a) ?? null : null,
    estado: f.estado === 'hecha' ? 'hecha' : 'pendiente',
    hecho_por: f.hecho_por,
    hecho_por_nombre: f.hecho_por ? nombres.get(f.hecho_por) ?? null : null,
    hecho_at: f.hecho_at,
    litros_nuevos: num(f.litros_nuevos),
    litros_descartados: num(f.litros_descartados),
    nota: f.nota,
  }))
}

/**
 * Avisos de la agenda (los corre el cron de protocolos cada 5 minutos).
 * Idempotente: cada aviso se reserva en la fila antes de mandarlo.
 *   09:00 → «hoy te toca» a la persona anotada.
 *   22:30 → «no se marcó» a quienes elijan en Notificaciones (encargados y
 *           Joaquín) y a la persona, si sigue pendiente.
 * Solo mira el día operativo de hoy (hasta las 06:00 sigue siendo ayer), así
 * que nunca avisa atrasos viejos.
 */
export async function procesarAvisosAgenda(admin: SupabaseClient, ahora = new Date()): Promise<{ aviso: number; atraso: number }> {
  const cont = { aviso: 0, atraso: 0 }
  const fecha = fechaOperativa(ahora)
  const { data, error } = await admin.from('agenda_tareas').select('*').eq('fecha', fecha).eq('estado', 'pendiente')
  if (error) {
    if (faltaTablaAgenda(error)) return cont
    throw error
  }
  const filas = (data ?? []) as Fila[]
  if (filas.length === 0) return cont

  const t = ahora.getTime()
  const aviso = instanteDe(fecha, HORA_AVISO).getTime()
  const atraso = instanteDe(fecha, HORA_ATRASO).getTime()
  const nombres = await nombresDe(admin, filas.map((f) => f.asignado_a))

  const reservar = async (id: string, campo: 'aviso_at' | 'atraso_at'): Promise<boolean> => {
    const { data: ok } = await admin.from('agenda_tareas').update({ [campo]: ahora.toISOString() })
      .eq('id', id).eq('estado', 'pendiente').is(campo, null).select('id')
    return (ok ?? []).length > 0
  }

  for (const f of filas) {
    const nombre = nombreTarea(f)
    const icono = iconoTarea(f)
    if (t >= atraso) {
      // Cargada después de las 22:30: nadie pudo cumplirla, no se avisa.
      if (f.atraso_at || Date.parse(f.created_at) >= atraso) continue
      if (!(await reservar(f.id, 'atraso_at'))) continue
      const quien = f.asignado_a ? nombres.get(f.asignado_a)?.split(' ')[0] ?? 'alguien' : null
      await notifyEvent(admin, 'agenda_no_hecha', {
        title: `⚠️ No se marcó: ${nombre}`,
        body: quien ? `Le tocaba a ${quien}. Si se hizo, que lo marque en la Agenda.` : 'No tenía a nadie anotado.',
        url: '/agenda',
      }, { excludeUserId: f.asignado_a }).catch(() => {})
      if (f.asignado_a) {
        await sendPushToUser(f.asignado_a, {
          title: `⏰ Falta marcar: ${nombre}`,
          body: 'Te tocaba hoy. Si ya lo hiciste, marcalo en la Agenda.',
          url: '/agenda',
        }).catch(() => {})
      }
      cont.atraso++
    } else if (t >= aviso && f.asignado_a && !f.aviso_at) {
      if (!(await reservar(f.id, 'aviso_at'))) continue
      await sendPushToUser(f.asignado_a, {
        title: `${icono} Hoy te toca: ${nombre}`,
        body: f.tipo === 'aceite'
          ? 'Cuando termines, anotá los litros en la Agenda y marcalo como hecho.'
          : 'Está en tu Agenda. Cuando termines, marcalo como hecho.',
        url: '/agenda',
      }).catch(() => {})
      cont.aviso++
    }
  }
  return cont
}
