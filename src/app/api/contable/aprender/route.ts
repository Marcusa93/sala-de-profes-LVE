import { NextResponse } from 'next/server'
import { sesionContable } from '@/lib/contable/plan-servidor'
import { hoyAR } from '@/lib/contable/generador'
import { LECCION, consejoDelDia, type AprenderRespuesta, type ResumenGeneracion } from '@/lib/contable/automatico'

// ---------------------------------------------------------------------------
// /api/contable/aprender — lecciones vistas y consejo del día
// ---------------------------------------------------------------------------
// GET → { vistas, consejo }  ·  POST { leccion, vista? } marca (o desmarca) una lección
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, config } = auth.sesion
    const [vistas, sinImp, gen, ext, cierre] = await Promise.all([
      admin.from('contable_aprendizaje').select('leccion').eq('user_id', userId),
      admin.from('contable_sin_imputar').select('id', { count: 'exact', head: true }),
      admin.from('contable_corridas').select('resultado').eq('tipo', 'generar').order('created_at', { ascending: false }).limit(1).maybeSingle(),
      admin.from('contable_extracto_lineas').select('id', { count: 'exact', head: true }).eq('estado', 'pendiente'),
      admin.from('contable_cierres').select('periodo'),
    ])
    if (vistas.error) {
      return NextResponse.json({ disponible: true, vistas: [], consejo: { texto: 'Empezá por acá: cómo funciona la contabilidad automática.', leccion: 'como-funciona' } } satisfies AprenderRespuesta)
    }
    const hoy = hoyAR()
    const anterior = new Date(Date.parse(`${hoy.slice(0, 7)}-01T12:00:00Z`) - 86_400_000).toISOString().slice(0, 7)
    const cerrados = new Set(((cierre.data ?? []) as { periodo: string }[]).map((c) => c.periodo.slice(0, 7)))
    const mesSinCerrar = Number(hoy.slice(8, 10)) > 10 && `${anterior}-01` >= config.fecha_arranque.slice(0, 7) + '-01' && !cerrados.has(anterior) ? `${anterior.slice(5, 7)}/${anterior.slice(0, 4)}` : null
    const vistasIds = ((vistas.data ?? []) as { leccion: string }[]).map((v) => v.leccion)
    const r: AprenderRespuesta = {
      disponible: true,
      vistas: vistasIds,
      consejo: consejoDelDia({
        vistas: vistasIds,
        sinImputar: sinImp.count ?? 0,
        faltanReglas: ((gen.data as { resultado: ResumenGeneracion } | null)?.resultado.faltan ?? []).length,
        extractosPendientes: ext.count ?? 0,
        mesSinCerrar,
      }),
    }
    return NextResponse.json(r)
  } catch (err) {
    console.error('[contable/aprender] GET', err)
    return NextResponse.json({ error: 'No se pudo leer' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId } = auth.sesion
    const b = (await request.json().catch(() => null)) as { leccion?: string; vista?: boolean } | null
    if (!b?.leccion || !LECCION[b.leccion]) return NextResponse.json({ error: 'Lección inválida' }, { status: 400 })
    const r = b.vista === false
      ? await admin.from('contable_aprendizaje').delete().eq('user_id', userId).eq('leccion', b.leccion)
      : await admin.from('contable_aprendizaje').upsert({ user_id: userId, leccion: b.leccion, visto_at: new Date().toISOString() }, { onConflict: 'user_id,leccion' })
    if (r.error) throw r.error
    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[contable/aprender] POST', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
