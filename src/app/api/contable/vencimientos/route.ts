import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { MENSAJE_FALTA_PLAN, faltaTablaPlan, sesionContable } from '@/lib/contable/plan-servidor'
import { leerVencimientos, proximaFecha, proximosVencimientos } from '@/lib/contable/vencimientos-servidor'
import { TIPOS_VENCIMIENTO, VENCIMIENTOS_SUGERIDOS, type TipoVencimiento } from '@/lib/contable/automatico'

// ---------------------------------------------------------------------------
// /api/contable/vencimientos
// ---------------------------------------------------------------------------
// GET: los cargados y los próximos (con los cheques diferidos).
// POST: { accion: 'guardar', id?, titulo, tipo, fecha?, dia_mes?, monto?, aviso_dias?, nota? }
//       { accion: 'hecho', id }   marca hecho el próximo (los mensuales pasan al mes siguiente)
//       { accion: 'borrar', id }  { accion: 'sugeridos' } carga los de siempre
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f-]{36}$/i
const FECHA = /^\d{4}-\d{2}-\d{2}$/

export async function GET() {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin } = auth.sesion
    const [vencimientos, proximos] = await Promise.all([leerVencimientos(admin), proximosVencimientos(admin, 60)])
    return NextResponse.json({ disponible: true, vencimientos, proximos })
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: `${MENSAJE_FALTA_PLAN} Y también 20261226_contable_automatico.sql.` })
    console.error('[contable/vencimientos] GET', err)
    return NextResponse.json({ error: 'No se pudo leer' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre } = auth.sesion
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    const id = String(b.id ?? '')

    switch (b.accion) {
      case 'guardar': {
        const titulo = String(b.titulo ?? '').trim().slice(0, 120)
        const tipo = String(b.tipo ?? 'otro') as TipoVencimiento
        const fecha = FECHA.test(String(b.fecha ?? '')) ? String(b.fecha) : null
        const dia = b.dia_mes == null || b.dia_mes === '' ? null : Number(b.dia_mes)
        const monto = b.monto == null || b.monto === '' ? null : Number(b.monto)
        const aviso = b.aviso_dias == null || b.aviso_dias === '' ? 3 : Number(b.aviso_dias)
        if (!titulo) return NextResponse.json({ error: 'Falta el nombre' }, { status: 400 })
        if (!(tipo in TIPOS_VENCIMIENTO)) return NextResponse.json({ error: 'Tipo inválido' }, { status: 400 })
        if (!fecha && !(dia && Number.isInteger(dia) && dia >= 1 && dia <= 31)) return NextResponse.json({ error: 'Poné una fecha o un día del mes' }, { status: 400 })
        if (monto != null && !(Number.isFinite(monto) && monto >= 0)) return NextResponse.json({ error: 'Monto inválido' }, { status: 400 })
        if (!Number.isInteger(aviso) || aviso < 0 || aviso > 30) return NextResponse.json({ error: 'Avisar entre 0 y 30 días antes' }, { status: 400 })
        const fila = { titulo, tipo, fecha: dia ? null : fecha, dia_mes: dia, monto, aviso_dias: aviso, nota: typeof b.nota === 'string' ? b.nota.slice(0, 300) || null : null }
        const r = UUID.test(id)
          ? await admin.from('contable_vencimientos').update(fila).eq('id', id)
          : await admin.from('contable_vencimientos').insert({ ...fila, creado_por: userId })
        if (r.error) throw r.error
        return NextResponse.json({ ok: true })
      }
      case 'hecho': {
        if (!UUID.test(id)) return NextResponse.json({ error: 'Vencimiento inválido' }, { status: 400 })
        const v = (await leerVencimientos(admin)).find((x) => x.id === id)
        if (!v) return NextResponse.json({ error: 'No existe' }, { status: 404 })
        const f = proximaFecha(v)
        if (!f) return NextResponse.json({ error: 'Ya está hecho' }, { status: 400 })
        const { error } = await admin.from('contable_vencimientos').update({ hecho_hasta: f }).eq('id', id)
        if (error) throw error
        await logAudit(admin, { userId, userName: nombre, action: 'contable_vencimiento', module: 'contable', description: `Marcó hecho «${v.titulo}» del ${f}` })
        return NextResponse.json({ ok: true })
      }
      case 'borrar': {
        if (!UUID.test(id)) return NextResponse.json({ error: 'Vencimiento inválido' }, { status: 400 })
        const { error } = await admin.from('contable_vencimientos').delete().eq('id', id)
        if (error) throw error
        return NextResponse.json({ ok: true })
      }
      case 'sugeridos': {
        const ya = new Set((await leerVencimientos(admin)).map((v) => v.titulo))
        const nuevos = VENCIMIENTOS_SUGERIDOS.filter((s) => !ya.has(s.titulo)).map((s) => ({ ...s, creado_por: userId }))
        if (nuevos.length) {
          const { error } = await admin.from('contable_vencimientos').insert(nuevos)
          if (error) throw error
        }
        return NextResponse.json({ ok: true, agregados: nuevos.length })
      }
      default:
        return NextResponse.json({ error: 'Acción desconocida' }, { status: 400 })
    }
  } catch (err) {
    console.error('[contable/vencimientos] POST', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo guardar' }, { status: 500 })
  }
}
