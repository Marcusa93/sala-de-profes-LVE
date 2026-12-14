import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { MENSAJE_FALTA_PLAN, faltaTablaPlan, sesionContable, soloContador } from '@/lib/contable/plan-servidor'
import { pasosCierre } from '@/lib/contable/cierre-servidor'
import { hoyAR } from '@/lib/contable/generador'
import type { CierreRespuesta } from '@/lib/contable/automatico'

// ---------------------------------------------------------------------------
// /api/contable/cierre — lista de cierre del mes, cerrar y reabrir
// ---------------------------------------------------------------------------
// GET ?periodo=AAAA-MM (por defecto, el mes anterior).
// POST { accion: 'cerrar', periodo, nota?, forzar? }  socios y contador; con lo
//      obligatorio en verde (un socio puede forzar).
// POST { accion: 'reabrir', periodo }  solo socios.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/
const mesAnterior = () => new Date(Date.parse(`${hoyAR().slice(0, 7)}-01T12:00:00Z`) - 86_400_000).toISOString().slice(0, 7)

export async function GET(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, esContador, esSocio } = auth.sesion
    const p = new URL(request.url).searchParams.get('periodo') ?? ''
    const periodo = PERIODO.test(p) ? p : mesAnterior()
    const [{ data: cierre }, pasos] = await Promise.all([
      admin.from('contable_cierres').select('cerrado_por, cerrado_at, nota').eq('periodo', `${periodo}-01`).maybeSingle(),
      pasosCierre(admin, periodo),
    ])
    const c = cierre as { cerrado_por: string | null; cerrado_at: string; nota: string | null } | null
    let por: string | null = null
    if (c?.cerrado_por) {
      const { data } = await admin.from('profiles').select('first_name, last_name').eq('id', c.cerrado_por).maybeSingle()
      por = data ? [(data as { first_name: string | null }).first_name, (data as { last_name: string | null }).last_name].filter(Boolean).join(' ') : null
    }
    const r: CierreRespuesta = {
      disponible: true,
      periodo,
      cerrado: c ? { por, at: c.cerrado_at, nota: c.nota } : null,
      pasos,
      puedeCerrar: pasos.filter((x) => x.obligatorio).every((x) => x.ok),
      esContador,
      esSocio,
    }
    return NextResponse.json(r)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: `${MENSAJE_FALTA_PLAN} Y también 20261226_contable_automatico.sql.` })
    console.error('[contable/cierre] GET', err)
    return NextResponse.json({ error: 'No se pudo leer' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre, esContador, esSocio } = auth.sesion
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    const periodo = String(b?.periodo ?? '')
    if (!b || !PERIODO.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })

    if (b.accion === 'cerrar') {
      if (!esContador) return soloContador()
      const pasos = await pasosCierre(admin, periodo)
      const faltan = pasos.filter((x) => x.obligatorio && !x.ok)
      if (faltan.some((x) => x.id === 'terminado')) return NextResponse.json({ error: 'El mes todavía no terminó' }, { status: 400 })
      if (faltan.length && !(esSocio && b.forzar === true)) return NextResponse.json({ error: `Falta: ${faltan.map((x) => x.titulo).join(' · ')}` }, { status: 400 })
      const { error } = await admin.from('contable_cierres').insert({ periodo: `${periodo}-01`, cerrado_por: userId, checklist: pasos, nota: typeof b.nota === 'string' ? b.nota.slice(0, 500) || null : null })
      if (error) {
        if ((error as { code?: string }).code === '23505') return NextResponse.json({ error: 'Ese mes ya está cerrado' }, { status: 409 })
        throw error
      }
      await logAudit(admin, { userId, userName: nombre, action: 'contable_cierre', module: 'contable', description: `Cerró el mes ${periodo}${faltan.length ? ` (forzado; faltaba: ${faltan.map((x) => x.titulo).join(', ')})` : ''}` })
      return NextResponse.json({ ok: true })
    }
    if (b.accion === 'reabrir') {
      if (!esSocio) return NextResponse.json({ error: 'Un mes cerrado lo reabre solo un socio' }, { status: 403 })
      const { error } = await admin.from('contable_cierres').delete().eq('periodo', `${periodo}-01`)
      if (error) throw error
      await logAudit(admin, { userId, userName: nombre, action: 'contable_cierre', module: 'contable', description: `Reabrió el mes ${periodo}` })
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Acción desconocida' }, { status: 400 })
  } catch (err) {
    console.error('[contable/cierre] POST', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo hacer' }, { status: 500 })
  }
}
