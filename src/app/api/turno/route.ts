import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { requireRole } from '@/lib/supabase/require-role'
import { esEncargadoAhora } from '@/lib/turnos/rol-del-turno'
import { fechaOperativa } from '@/lib/attendance/jornada'
import { personalDeTurno } from '@/lib/protocolos/protocolos'
import { leerAcceso } from '@/lib/operaciones/acceso'
import { sendPushToUser } from '@/lib/push/send'
import { logAudit } from '@/lib/audit'
import { ABIERTAS, asegurarFijas, enFila, leerAjustes, turnoDeAhora, visiblesParaEncargado, type Definicion, type TareaTurno } from '@/lib/turno/checklist'

// ---------------------------------------------------------------------------
// /api/turno — Checklist del turno
//   GET  ?fecha=YYYY-MM-DD   lo del día (encargado de turno, Joaquín y socios ven
//                            todo; el resto, solo lo que tiene asignado)
//   POST { accion, … }       asignar · hecha · no_se_pudo · reabrir · nueva ·
//                            vencimiento · vencimiento_estado · lista_guardar
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const TODOS = ['socio', 'encargado', 'cajero', 'chef', 'cocina', 'barista', 'runner', 'bacha']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const FECHA = /^\d{4}-\d{2}-\d{2}$/
const HORA = /^([01]\d|2[0-3]):[0-5]\d$/

type Permisos = { puedeAsignar: boolean; puedeControlar: boolean; editarLista: boolean }

async function permisos(admin: SupabaseClient, user: { id: string; role: string }): Promise<Permisos> {
  const acceso = await leerAcceso(admin)
  const socio = user.role === 'socio'
  const puedeControlar = socio || acceso.ids.includes(user.id)
  return {
    puedeControlar,
    puedeAsignar: puedeControlar || (await esEncargadoAhora(admin, user)),
    editarLista: socio || acceso.editores.includes(user.id),
  }
}

const texto = (v: unknown, max: number) => (typeof v === 'string' ? v.trim().slice(0, max) : '')
const err = (msg: string, status = 400) => NextResponse.json({ error: msg }, { status })

export async function GET(request: Request) {
  const auth = await requireRole(TODOS)
  if (auth.response) return auth.response
  try {
    const admin = createAdminClient() as unknown as SupabaseClient
    const real = await permisos(admin, auth.user)
    const params = new URL(request.url).searchParams
    const pedida = params.get('fecha')
    // Vista previa (socios y Joaquín): ver la pantalla como un encargado o como una persona del turno.
    const como = real.puedeControlar ? params.get('como') : null
    const comoPersona = como && UUID.test(como) ? como : null
    const vistaPrevia = como === 'encargado' ? 'encargado' : comoPersona ? 'persona' : null
    const p: Permisos = vistaPrevia === 'encargado' ? { puedeAsignar: true, puedeControlar: false, editarLista: false }
      : vistaPrevia === 'persona' ? { puedeAsignar: false, puedeControlar: false, editarLista: false }
      : real
    const yoId = comoPersona ?? auth.user.id
    const hoy = fechaOperativa()
    const fecha = pedida && FECHA.test(pedida) && real.puedeControlar ? pedida : hoy
    if (fecha === hoy) await asegurarFijas(admin, fecha)

    // Lo del día + lo que sigue abierto de días anteriores (lo que genera la app no se pierde).
    let q = admin.from('turno_tareas').select('*').or(`fecha.eq.${fecha},and(estado.in.(pendiente,asignada),origen.neq.fija)`).order('orden').order('created_at').limit(600)
    if (!p.puedeAsignar) q = q.eq('asignado_a', yoId)
    const { data, error } = await q
    if (error) return NextResponse.json({ disponible: false })
    let tareas = (data ?? []) as TareaTurno[]
    // El encargado ve de a 5 lo que encontró el sistema; Joaquín y los socios ven todo.
    let enEspera = 0
    if (p.puedeAsignar && !p.puedeControlar) {
      const abierta = (t: TareaTurno) => enFila(t) && ABIERTAS.includes(t.estado)
      const vis = visiblesParaEncargado(tareas.filter(abierta))
      const antes = tareas.length
      tareas = tareas.filter((t) => !abierta(t) || vis.has(t.id))
      enEspera = antes - tareas.length
    }

    const [personal, venc, lista, semana] = await Promise.all([
      real.puedeAsignar ? personalDeTurno(admin, hoy) : Promise.resolve([]),
      admin.from('vencimientos').select('id, producto, cantidad, unidad, vence_el, estado, nota').in('estado', ['activo', 'promo_avisada']).order('vence_el').limit(100),
      p.editarLista ? admin.from('turno_tareas_def').select('*').order('orden') : Promise.resolve({ data: [] }),
      p.puedeControlar
        ? admin.from('turno_tareas').select('fecha, turno, estado').eq('origen', 'fija').gte('fecha', new Date(Date.parse(`${hoy}T12:00:00-03:00`) - 6 * 86_400_000).toISOString().slice(0, 10)).lte('fecha', hoy).limit(3000)
        : Promise.resolve({ data: [] }),
    ])

    const ids = [...new Set(tareas.flatMap((t) => [t.asignado_a, t.hecho_por, t.asignado_por]).filter(Boolean) as string[])]
    const { data: perfiles } = ids.length ? await admin.from('profiles').select('id, first_name, last_name').in('id', ids) : { data: [] }
    const nombres: Record<string, string> = {}
    for (const x of (perfiles ?? []) as { id: string; first_name: string | null; last_name: string | null }[]) nombres[x.id] = [x.first_name, x.last_name].filter(Boolean).join(' ')
    for (const x of personal) nombres[x.id] = x.nombre

    const porDia = new Map<string, { total: number; hechas: number }>()
    for (const r of (semana.data ?? []) as { fecha: string; estado: string }[]) {
      const d = porDia.get(r.fecha) ?? { total: 0, hechas: 0 }
      d.total++
      if (r.estado === 'hecha') d.hechas++
      porDia.set(r.fecha, d)
    }

    return NextResponse.json({
      disponible: true,
      fecha,
      hoy,
      turno: turnoDeAhora(),
      yo: { id: yoId, ...p },
      vistaPrevia,
      puedeVerComo: real.puedeControlar,
      inicio: (await leerAjustes(admin)).inicio,
      enEspera,
      tareas,
      nombres,
      personal: (p.puedeAsignar || real.puedeControlar ? personal : []).map((x) => ({ id: x.id, nombre: x.nombre, role: x.role, presente: x.presente })),
      vencimientos: venc.data ?? [],
      lista: (lista.data ?? []) as Definicion[],
      semana: [...porDia].map(([f, v]) => ({ fecha: f, ...v })).sort((a, b) => a.fecha.localeCompare(b.fecha)),
    })
  } catch (e) {
    console.error('[api/turno GET]', e)
    return err('No pudimos cargar el checklist', 500)
  }
}

export async function POST(request: Request) {
  const auth = await requireRole(TODOS)
  if (auth.response) return auth.response
  try {
    const admin = createAdminClient() as unknown as SupabaseClient
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return err('Pedido inválido')
    const p = await permisos(admin, auth.user)
    const { data: yo } = await admin.from('profiles').select('first_name, last_name').eq('id', auth.user.id).maybeSingle()
    const quien = [yo?.first_name, yo?.last_name].filter(Boolean).join(' ') || 'Alguien'
    const ahora = new Date().toISOString()
    const auditar = (action: string, description: string, entityId?: string) =>
      void logAudit(admin, { userId: auth.user.id, userName: quien, action, module: 'turnos', entityType: 'turno_tarea', entityId, description })

    // ---- Tareas existentes ----
    if (['asignar', 'hecha', 'no_se_pudo', 'reabrir'].includes(String(b.accion))) {
      if (!UUID.test(String(b.id))) return err('Tarea inválida')
      const { data: fila } = await admin.from('turno_tareas').select('*').eq('id', String(b.id)).maybeSingle()
      if (!fila) return err('Tarea no encontrada', 404)
      const t = fila as TareaTurno

      if (b.accion === 'asignar') {
        if (!p.puedeAsignar) return err('Solo el encargado de turno, Joaquín o un socio asigna', 403)
        if (!ABIERTAS.includes(t.estado)) return err('Ya está cerrada', 409)
        const persona = String(b.user_id ?? '')
        if (!UUID.test(persona)) return err('Elegí a quién')
        const { data: perfil } = await admin.from('profiles').select('id, first_name, last_name, is_active').eq('id', persona).maybeSingle()
        if (!perfil?.is_active) return err('Esa persona no está activa')
        if (auth.user.role !== 'socio') {
          const trabajaHoy = (await personalDeTurno(admin, fechaOperativa())).some((x) => x.id === persona)
          if (!trabajaHoy) return err(`${perfil.first_name ?? 'Esa persona'} no trabaja hoy: se asigna a alguien del turno`)
        }
        const { error } = await admin.from('turno_tareas').update({ estado: 'asignada', asignado_a: persona, asignado_por: auth.user.id, asignado_at: ahora, aviso_at: null, updated_at: ahora })
          .eq('id', t.id).in('estado', ABIERTAS)
        if (error) throw error
        if (persona !== auth.user.id) {
          await sendPushToUser(persona, { title: `📋 Te toca: ${t.titulo}`, body: `Te la asignó ${quien.split(' ')[0]}. Cuando la termines, marcala en el checklist.`, url: '/turno' }).catch(() => {})
        }
        auditar('turno_asignar', `${quien} asignó «${t.titulo}» a ${[perfil.first_name, perfil.last_name].filter(Boolean).join(' ')}`, t.id)
        return NextResponse.json({ ok: true })
      }

      const esSuya = t.asignado_a === auth.user.id
      if (!esSuya && !p.puedeAsignar) return err('Esta tarea no es tuya', 403)

      if (b.accion === 'reabrir') {
        if (!p.puedeAsignar) return err('Solo el encargado de turno, Joaquín o un socio la reabre', 403)
        const { error } = await admin.from('turno_tareas').update({ estado: t.asignado_a ? 'asignada' : 'pendiente', hecho_por: null, hecho_at: null, updated_at: ahora }).eq('id', t.id)
        if (error) throw error
        auditar('turno_reabrir', `${quien} reabrió «${t.titulo}»`, t.id)
        return NextResponse.json({ ok: true })
      }

      if (!ABIERTAS.includes(t.estado)) return err('Ya está cerrada', 409)
      const nota = texto(b.nota, 600)
      const dato = texto(b.dato, 200)

      if (b.accion === 'no_se_pudo') {
        if (nota.length < 4) return err('Escribí por qué no se pudo')
        const { error } = await admin.from('turno_tareas').update({ estado: 'no_se_pudo', nota, hecho_por: auth.user.id, hecho_at: ahora, updated_at: ahora }).eq('id', t.id).in('estado', ABIERTAS)
        if (error) throw error
        auditar('turno_no_se_pudo', `${quien}: no se pudo «${t.titulo}» — ${nota}`, t.id)
        return NextResponse.json({ ok: true })
      }

      // hecha
      if (t.pide === 'dato' && !dato) return err(`Completá: ${t.pide_etiqueta ?? 'el dato'}`)
      if (t.pide === 'nota' && nota.length < 4) return err(`Escribí: ${t.pide_etiqueta ?? 'la explicación'}`)
      const { error } = await admin.from('turno_tareas').update({ estado: 'hecha', nota: nota || null, dato: dato || null, hecho_por: auth.user.id, hecho_at: ahora, updated_at: ahora })
        .eq('id', t.id).in('estado', ABIERTAS)
      if (error) throw error

      // Por vencer: la propuesta les llega a Joaquín y a los socios, y el vencimiento queda «promo avisada».
      if (t.tipo === 'vence' && t.pide === 'nota' && nota) {
        const acceso = await leerAcceso(admin)
        const { data: socios } = await admin.from('profiles').select('id').eq('is_active', true).eq('role', 'socio')
        const destino = [...new Set([...acceso.ids, ...((socios ?? []) as { id: string }[]).map((s) => s.id)])].filter((id) => id !== auth.user.id)
        await Promise.allSettled(destino.map((id) => sendPushToUser(id, { title: `🏷️ Propuesta: ${t.titulo}`, body: `${quien.split(' ')[0]}: ${nota}`, url: '/turno#vencimientos' })))
        if (t.ref?.startsWith('v:')) {
          await admin.from('vencimientos').update({ estado: 'promo_avisada', avisado_por: auth.user.id, avisado_at: ahora, nota }).eq('id', t.ref.slice(2)).eq('estado', 'activo')
        }
      }
      auditar('turno_hecha', `${quien} marcó hecha «${t.titulo}»${dato ? ` (${dato})` : ''}${nota ? ` — ${nota}` : ''}`, t.id)
      return NextResponse.json({ ok: true })
    }

    // ---- Tarea nueva (manual) ----
    if (b.accion === 'nueva') {
      if (!p.puedeAsignar) return err('Solo el encargado de turno, Joaquín o un socio agrega tareas', 403)
      const titulo = texto(b.titulo, 140)
      if (titulo.length < 3) return err('Escribí la tarea')
      const persona = UUID.test(String(b.user_id ?? '')) ? String(b.user_id) : null
      const fecha = fechaOperativa()
      const hora = HORA.test(String(b.hora ?? '')) ? String(b.hora) : null
      const { instanteDe } = await import('@/lib/attendance/jornada')
      const { data, error } = await admin.from('turno_tareas').insert({
        fecha, turno: 'dia', origen: 'manual', clave: `man:${crypto.randomUUID()}`, momento: 'turno', titulo, detalle: texto(b.detalle, 600) || null,
        pide: b.pide === 'nota' || b.pide === 'dato' ? b.pide : 'check', pide_etiqueta: b.pide === 'dato' ? 'Dato' : b.pide === 'nota' ? 'Qué se hizo' : null,
        orden: 7, limite_at: hora ? instanteDe(fecha, hora).toISOString() : null, creado_por: auth.user.id,
        ...(persona ? { estado: 'asignada', asignado_a: persona, asignado_por: auth.user.id, asignado_at: ahora } : {}),
      }).select('id').single()
      if (error) throw error
      if (persona && persona !== auth.user.id) {
        await sendPushToUser(persona, { title: `📋 Te toca: ${titulo}`, body: `Te la pidió ${quien.split(' ')[0]}. Cuando la termines, marcala en el checklist.`, url: '/turno' }).catch(() => {})
      }
      auditar('turno_nueva', `${quien} agregó «${titulo}»`, (data as { id: string }).id)
      return NextResponse.json({ ok: true })
    }

    // ---- Vencimientos ----
    if (b.accion === 'vencimiento') {
      const producto = texto(b.producto, 120)
      const vence = String(b.vence_el ?? '')
      if (producto.length < 2) return err('Escribí el producto')
      if (!FECHA.test(vence)) return err('Elegí la fecha de vencimiento')
      const cantidad = Number(b.cantidad)
      const { error } = await admin.from('vencimientos').insert({
        producto, vence_el: vence, cantidad: Number.isFinite(cantidad) && cantidad > 0 ? cantidad : null, unidad: texto(b.unidad, 20) || null,
        stock_item_id: UUID.test(String(b.stock_item_id ?? '')) ? String(b.stock_item_id) : null, cargado_por: auth.user.id,
      })
      if (error) throw error
      auditar('vencimiento_alta', `${quien} cargó el vencimiento de ${producto} (${vence})`)
      return NextResponse.json({ ok: true })
    }
    if (b.accion === 'vencimiento_estado') {
      const estado = String(b.estado)
      if (!UUID.test(String(b.id)) || !['vendido', 'descartado'].includes(estado)) return err('Pedido inválido')
      const { error } = await admin.from('vencimientos').update({ estado, cerrado_por: auth.user.id, cerrado_at: ahora }).eq('id', String(b.id))
      if (error) throw error
      auditar('vencimiento_cierre', `${quien} marcó ${estado} un vencimiento`, String(b.id))
      return NextResponse.json({ ok: true })
    }

    // ---- Lista fija (socios y Joaquín) ----
    if (b.accion === 'lista_guardar') {
      if (!p.editarLista) return err('Solo los socios y Joaquín cambian la lista', 403)
      const titulo = texto(b.titulo, 140)
      if (titulo.length < 2) return err('Escribí la tarea')
      const momento = ['apertura', 'turno', 'cierre'].includes(String(b.momento)) ? String(b.momento) : 'turno'
      const turno = ['manana', 'tarde', 'ambos', 'dia'].includes(String(b.turno)) ? String(b.turno) : 'ambos'
      const dias = Array.isArray(b.dias) ? [...new Set(b.dias.map(Number).filter((d) => Number.isInteger(d) && d >= 0 && d <= 6))] : []
      const fila = {
        titulo, detalle: texto(b.detalle, 600) || null, momento, turno, dias: dias.length && dias.length < 7 ? dias : null,
        hora: HORA.test(String(b.hora ?? '')) ? String(b.hora) : null,
        pide: b.pide === 'nota' || b.pide === 'dato' ? b.pide : 'check', pide_etiqueta: texto(b.pide_etiqueta, 60) || null,
        enlace_url: texto(b.enlace_url, 200).startsWith('/') ? texto(b.enlace_url, 200) : null,
        activo: b.activo !== false, updated_at: ahora,
      }
      if (UUID.test(String(b.id ?? ''))) {
        const { error } = await admin.from('turno_tareas_def').update(fila).eq('id', String(b.id))
        if (error) throw error
        // Lo de hoy que todavía no se hizo toma el cambio (texto, lo que pide y si sigue activa).
        if (fila.activo) {
          await admin.from('turno_tareas').update({ titulo, detalle: fila.detalle, pide: fila.pide, pide_etiqueta: fila.pide_etiqueta, enlace_url: fila.enlace_url })
            .eq('def_id', String(b.id)).eq('fecha', fechaOperativa()).in('estado', ABIERTAS)
        } else {
          await admin.from('turno_tareas').delete().eq('def_id', String(b.id)).eq('fecha', fechaOperativa()).eq('estado', 'pendiente')
        }
      } else {
        const { data: ultimo } = await admin.from('turno_tareas_def').select('orden').order('orden', { ascending: false }).limit(1).maybeSingle()
        const { error } = await admin.from('turno_tareas_def').insert({ ...fila, orden: Number((ultimo as { orden?: number } | null)?.orden ?? 0) + 10 })
        if (error) throw error
      }
      auditar('turno_lista', `${quien} ${UUID.test(String(b.id ?? '')) ? 'cambió' : 'agregó'} en la lista del checklist «${titulo}»${fila.activo ? '' : ' (desactivada)'}`)
      return NextResponse.json({ ok: true })
    }

    return err('Acción desconocida')
  } catch (e) {
    console.error('[api/turno POST]', e)
    return err('No pudimos guardarlo', 500)
  }
}
