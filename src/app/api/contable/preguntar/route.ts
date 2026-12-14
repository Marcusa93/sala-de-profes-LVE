import { NextResponse } from 'next/server'
import { sesionContable } from '@/lib/contable/plan-servidor'
import { contextoPregunta } from '@/lib/contable/informe-servidor'
import { responderIA } from '@/lib/contable/ia-tareas'
import { iaDisponible } from '@/lib/contable/ia'

// ---------------------------------------------------------------------------
// /api/contable/preguntar — el contador virtual
// ---------------------------------------------------------------------------
// POST { pregunta, historial? }  → { respuesta, id }
// POST { accion: 'util', id, util } marca si la respuesta sirvió
// La IA responde con los números que calcula el sistema (informe-servidor):
// nunca con números propios.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId } = auth.sesion
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

    if (b.accion === 'util') {
      const id = Number(b.id)
      if (!Number.isInteger(id)) return NextResponse.json({ error: 'Inválido' }, { status: 400 })
      await admin.from('contable_preguntas').update({ util: b.util === true }).eq('id', id).eq('user_id', userId)
      return NextResponse.json({ ok: true })
    }

    const pregunta = String(b.pregunta ?? '').trim().slice(0, 800)
    if (pregunta.length < 3) return NextResponse.json({ error: 'Escribí la pregunta' }, { status: 400 })
    if (!iaDisponible()) return NextResponse.json({ error: 'El contador virtual necesita la IA, que no está configurada' }, { status: 503 })
    const historial = Array.isArray(b.historial)
      ? (b.historial as { pregunta?: unknown; respuesta?: unknown }[]).slice(-4).map((h) => ({ pregunta: String(h.pregunta ?? '').slice(0, 800), respuesta: String(h.respuesta ?? '').slice(0, 2000) }))
      : []
    const contexto = await contextoPregunta(admin, pregunta)
    const respuesta = await responderIA(pregunta, contexto, historial)
    const { data } = await admin.from('contable_preguntas').insert({ user_id: userId, pregunta, respuesta }).select('id').single()
    return NextResponse.json({ ok: true, respuesta, id: (data as { id: number } | null)?.id ?? null })
  } catch (err) {
    console.error('[contable/preguntar]', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo responder' }, { status: 500 })
  }
}
