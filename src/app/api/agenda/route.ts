import { NextResponse } from 'next/server'
import { requireRole } from '@/lib/supabase/require-role'
import { fechaOperativa } from '@/lib/attendance/jornada'
import { isManagerOrAbove } from '@/lib/roles'
import { logAudit } from '@/lib/audit'
import {
  FECHA_RE, MES_RE, esAgendaTipo, esDetalleAceite, nombreTarea, primerDiaDelMes, puedeArmarAgenda,
  sumarDias, ultimoDiaDelMes, ROLES_ARMAN_AGENDA, type AgendaTipo,
} from '@/lib/agenda/agenda'
import { agendaAdmin, faltaTablaAgenda, leerTareas, nombresDe } from '@/lib/agenda/servidor'

// ---------------------------------------------------------------------------
// /api/agenda — la planificación del mes (control de stock y aceite)
//   GET ?mes=YYYY-MM   → las tareas del mes (y, para quien arma, la lista de
//                        personas y cómo terminó el mes anterior)
//   GET ?vista=hoy     → hoy y los próximos 6 días (para «Lo de hoy»)
//   POST { tareas: [{ fecha, tipo, detalle, asignado_a }], reemplazar?: { mes, tipo } }
//        → socios, encargados y chef: guarda el plan. Con `reemplazar`, borra
//          lo pendiente de ese tipo y mes que no esté en el plan nuevo. Lo que
//          ya está hecho no se toca nunca.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const TODOS = ['socio', 'encargado', 'chef', 'cocina', 'barista', 'runner', 'bacha']
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i
const MAX_FILAS = 62

export async function GET(request: Request) {
  try {
    const auth = await requireRole(TODOS)
    if (auth.response) return auth.response
    const admin = agendaAdmin()
    const url = new URL(request.url)
    const hoy = fechaOperativa()
    const puedeArmar = puedeArmarAgenda(auth.user.role)

    if (url.searchParams.get('vista') === 'hoy') {
      const tareas = await leerTareas(admin, hoy, sumarDias(hoy, 6))
      return NextResponse.json({ disponible: true, hoy, yo: auth.user.id, puedeArmar, tareas })
    }

    const mesParam = url.searchParams.get('mes')
    const mes = mesParam && MES_RE.test(mesParam) ? mesParam : hoy.slice(0, 7)
    const desde = primerDiaDelMes(mes)
    const tareas = await leerTareas(admin, desde, ultimoDiaDelMes(mes))

    let personas: { id: string; nombre: string; role: string }[] = []
    const previas: Partial<Record<AgendaTipo, { orden: string[]; ultimo: string | null; quien_cambia: string | null; ultimo_cambio: string | null }>> = {}
    if (puedeArmar) {
      const { data: perfiles } = await admin.from('profiles').select('id, first_name, last_name, role').eq('is_active', true)
      const orden = ['chef', 'cocina', 'encargado', 'socio']
      personas = ((perfiles ?? []) as { id: string; first_name: string | null; last_name: string | null; role: string }[])
        .map((p) => ({ id: p.id, nombre: [p.first_name, p.last_name].filter(Boolean).join(' ') || 'Sin nombre', role: p.role }))
        .sort((a, b) => {
          const ra = orden.indexOf(a.role), rb = orden.indexOf(b.role)
          return (ra < 0 ? 99 : ra) - (rb < 0 ? 99 : rb) || a.nombre.localeCompare(b.nombre, 'es')
        })
      // Cómo terminó lo anterior, para seguir la rotación donde quedó: el
      // orden es el de la última vez que le tocó a cada uno (6 semanas), y el
      // último cambio de aceite se busca más atrás (10 semanas).
      const { data: antes } = await admin.from('agenda_tareas').select('fecha, tipo, detalle, asignado_a')
        .lt('fecha', desde).gte('fecha', sumarDias(desde, -70)).order('fecha')
      const filasAntes = (antes ?? []) as { fecha: string; tipo: string; detalle: string | null; asignado_a: string | null }[]
      for (const tipo of ['control_stock', 'aceite'] as AgendaTipo[]) {
        const delTipo = filasAntes.filter((f) => f.tipo === tipo)
        if (delTipo.length === 0) continue
        const ultimaVez = new Map<string, string>()
        for (const f of delTipo) {
          if (!f.asignado_a || f.fecha < sumarDias(desde, -42) || (tipo === 'aceite' && f.detalle === 'cambio')) continue
          ultimaVez.set(f.asignado_a, f.fecha)
        }
        const ordenPrevio = [...ultimaVez.entries()].sort((a, b) => a[1].localeCompare(b[1])).map(([id]) => id)
        const cambios = delTipo.filter((f) => f.detalle === 'cambio')
        previas[tipo] = {
          orden: ordenPrevio,
          ultimo: ordenPrevio.at(-1) ?? null,
          quien_cambia: cambios.at(-1)?.asignado_a ?? null,
          ultimo_cambio: cambios.at(-1)?.fecha ?? null,
        }
      }
    }

    // Precio del litro de aceite (para el resumen del mes): solo encargados y socios
    let precioLitro: number | null = null
    if (isManagerOrAbove(auth.user.role)) {
      const { data: aceite } = await admin.from('stock_items').select('cost_per_unit, unit')
        .eq('is_active', true).ilike('name', 'aceite gastron%').limit(1).maybeSingle()
      const a = aceite as { cost_per_unit: number | string | null; unit: string | null } | null
      if (a?.cost_per_unit != null && (a.unit ?? '').toLowerCase().startsWith('l')) precioLitro = Number(a.cost_per_unit)
    }

    return NextResponse.json({ disponible: true, hoy, mes, yo: auth.user.id, puedeArmar, tareas, personas, previas, precioLitro })
  } catch (err) {
    if (faltaTablaAgenda(err)) return NextResponse.json({ disponible: false })
    console.error('[api/agenda GET]', err)
    return NextResponse.json({ error: 'No se pudo leer la agenda' }, { status: 500 })
  }
}

type FilaPedida = { fecha?: unknown; tipo?: unknown; detalle?: unknown; asignado_a?: unknown }

export async function POST(request: Request) {
  try {
    const auth = await requireRole(ROLES_ARMAN_AGENDA)
    if (auth.response) return auth.response
    const body = await request.json().catch(() => null) as { tareas?: FilaPedida[]; reemplazar?: { mes?: unknown; tipo?: unknown } } | null
    const pedidas = Array.isArray(body?.tareas) ? body.tareas : null
    if (!pedidas || pedidas.length > MAX_FILAS) return NextResponse.json({ error: 'Plan inválido' }, { status: 400 })

    // Validar cada fila
    const filas: { fecha: string; tipo: AgendaTipo; detalle: string | null; asignado_a: string | null }[] = []
    const vistos = new Set<string>()
    for (const f of pedidas) {
      if (typeof f.fecha !== 'string' || !FECHA_RE.test(f.fecha) || !esAgendaTipo(f.tipo)) return NextResponse.json({ error: 'Hay una fila con fecha o tarea inválida' }, { status: 400 })
      const detalle = f.tipo === 'aceite' ? f.detalle : null
      if (f.tipo === 'aceite' && !esDetalleAceite(detalle)) return NextResponse.json({ error: `El ${f.fecha}: elegí si es cambio o filtrado` }, { status: 400 })
      const asignado = f.asignado_a == null || f.asignado_a === '' ? null : String(f.asignado_a)
      if (asignado && !UUID.test(asignado)) return NextResponse.json({ error: 'Persona inválida' }, { status: 400 })
      const clave = `${f.fecha}|${f.tipo}`
      if (vistos.has(clave)) return NextResponse.json({ error: `El ${f.fecha} está dos veces` }, { status: 400 })
      vistos.add(clave)
      filas.push({ fecha: f.fecha, tipo: f.tipo, detalle: detalle as string | null, asignado_a: asignado })
    }
    let reemplazar: { mes: string; tipo: AgendaTipo } | null = null
    if (body?.reemplazar) {
      const { mes, tipo } = body.reemplazar
      if (typeof mes !== 'string' || !MES_RE.test(mes) || !esAgendaTipo(tipo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
      if (filas.some((f) => f.tipo !== tipo || !f.fecha.startsWith(mes))) return NextResponse.json({ error: 'El plan tiene días de otro mes o de otra tarea' }, { status: 400 })
      reemplazar = { mes, tipo }
    }

    const admin = agendaAdmin()
    // Las personas tienen que estar activas
    const ids = [...new Set(filas.map((f) => f.asignado_a).filter((x): x is string => !!x))]
    if (ids.length > 0) {
      const { data: activos } = await admin.from('profiles').select('id').in('id', ids).eq('is_active', true)
      if ((activos ?? []).length !== ids.length) return NextResponse.json({ error: 'Hay alguien en el plan que no está activo' }, { status: 400 })
    }

    // Lo que ya existe en esas fechas: lo hecho no se toca; si cambia la
    // persona, el aviso del día se le vuelve a mandar a la nueva.
    const fechas = [...new Set(filas.map((f) => f.fecha))]
    const existentes = new Map<string, { id: string; estado: string; asignado_a: string | null; aviso_at: string | null; atraso_at: string | null }>()
    if (fechas.length > 0) {
      const { data } = await admin.from('agenda_tareas').select('id, fecha, tipo, estado, asignado_a, aviso_at, atraso_at').in('fecha', fechas)
      for (const e of (data ?? []) as { id: string; fecha: string; tipo: string; estado: string; asignado_a: string | null; aviso_at: string | null; atraso_at: string | null }[]) {
        existentes.set(`${e.fecha}|${e.tipo}`, e)
      }
    }
    const ahora = new Date().toISOString()
    let saltadas = 0
    const guardar = filas.flatMap((f) => {
      const e = existentes.get(`${f.fecha}|${f.tipo}`)
      if (e?.estado === 'hecha') { saltadas++; return [] }
      const misma = e && e.asignado_a === f.asignado_a
      return [{
        fecha: f.fecha, tipo: f.tipo, detalle: f.detalle, asignado_a: f.asignado_a,
        aviso_at: misma ? e.aviso_at : null, atraso_at: misma ? e.atraso_at : null,
        creado_por: auth.user.id, updated_at: ahora,
      }]
    })
    if (guardar.length > 0) {
      const { error } = await admin.from('agenda_tareas').upsert(guardar, { onConflict: 'fecha,tipo' })
      if (error) throw error
    }

    // Rearmar un mes ya empezado: los días que pasaron quedan como estaban
    // (si no se marcaron, que siga viéndose).
    let borradas = 0
    if (reemplazar) {
      const desde = [primerDiaDelMes(reemplazar.mes), fechaOperativa()].sort()[1]
      const { data: delMes } = await admin.from('agenda_tareas').select('id, fecha')
        .eq('tipo', reemplazar.tipo).eq('estado', 'pendiente')
        .gte('fecha', desde).lte('fecha', ultimoDiaDelMes(reemplazar.mes))
      const sobran = ((delMes ?? []) as { id: string; fecha: string }[]).filter((x) => !vistos.has(`${x.fecha}|${reemplazar!.tipo}`)).map((x) => x.id)
      if (sobran.length > 0) {
        const { error } = await admin.from('agenda_tareas').delete().in('id', sobran).eq('estado', 'pendiente')
        if (error) throw error
        borradas = sobran.length
      }
    }

    const yo = (await nombresDe(admin, [auth.user.id])).get(auth.user.id) ?? 'Alguien'
    const que = reemplazar ? `${nombreTarea({ tipo: reemplazar.tipo })} de ${reemplazar.mes}` : `${guardar.length} día(s)`
    void logAudit(admin, {
      userId: auth.user.id, userName: yo, action: 'agenda_armar', module: 'stock', entityType: 'agenda',
      description: `${yo} armó la agenda: ${que} (${guardar.length} guardados${borradas ? `, ${borradas} borrados` : ''}${saltadas ? `, ${saltadas} ya hechos sin tocar` : ''})`,
    })
    return NextResponse.json({ success: true, guardadas: guardar.length, borradas, saltadas })
  } catch (err) {
    if (faltaTablaAgenda(err)) return NextResponse.json({ error: 'Falta crear la tabla de la Agenda en la base (migración 20261210_agenda_tareas.sql).' }, { status: 503 })
    console.error('[api/agenda POST]', err)
    return NextResponse.json({ error: 'No se pudo guardar la agenda' }, { status: 500 })
  }
}
