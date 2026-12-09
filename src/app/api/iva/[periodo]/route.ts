import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { PERIODO_RE, nombrePeriodo } from '@/lib/iva/reglas'
import { MENSAJE_FALTA_TABLA, armarPeriodo, asegurarPeriodo, faltaTablaIva, fechaPeriodo, plata, sesionIva } from '@/lib/iva/servidor'
import type { Presentado } from '@/lib/iva/tipos'

// ---------------------------------------------------------------------------
// /api/iva/[periodo]   (periodo = YYYY-MM)
//   GET   → libros de ventas y compras del mes, la DDJJ y lo cargado a mano
//   PATCH { saldo_tecnico_anterior?, saldo_libre_anterior?, retenciones?,
//           restituciones?, contribuciones_ss?, presentado?, nota? }
//         → guarda lo que se carga a mano. Los saldos en null = tomarlos del
//           mes anterior.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET(_request: Request, { params }: { params: Promise<{ periodo: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { periodo } = await params
    if (!PERIODO_RE.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
    try {
      return NextResponse.json(await armarPeriodo(auth.sesion.admin, periodo, true))
    } catch (err) {
      if (faltaTablaIva(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_TABLA })
      throw err
    }
  } catch (err) {
    console.error('[iva/periodo]', err)
    return NextResponse.json({ error: 'No se pudo armar el IVA del mes' }, { status: 500 })
  }
}

const CAMPOS_PRESENTADO: (keyof Presentado)[] = ['debito', 'credito', 'saldo_tecnico', 'libre_final', 'a_pagar']

export async function PATCH(request: Request, { params }: { params: Promise<{ periodo: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { periodo } = await params
    if (!PERIODO_RE.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
    const body = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

    const cambios: Record<string, unknown> = {}
    for (const k of ['saldo_tecnico_anterior', 'saldo_libre_anterior'] as const) {
      if (!(k in body)) continue
      if (body[k] === null || body[k] === '') { cambios[k] = null; continue }
      const v = plata(body[k])
      if (v == null) return NextResponse.json({ error: 'Los saldos tienen que ser números de 0 para arriba' }, { status: 400 })
      cambios[k] = v
    }
    for (const k of ['retenciones', 'restituciones', 'contribuciones_ss'] as const) {
      if (!(k in body)) continue
      const v = body[k] === null || body[k] === '' ? 0 : plata(body[k])
      if (v == null) return NextResponse.json({ error: 'Los importes tienen que ser números de 0 para arriba' }, { status: 400 })
      cambios[k] = v
    }
    if ('presentado' in body) {
      const p = body.presentado as Record<string, unknown> | null
      if (p == null) cambios.presentado = null
      else if (typeof p !== 'object') return NextResponse.json({ error: 'Lo presentado no es válido' }, { status: 400 })
      else {
        const out: Presentado = {}
        for (const k of CAMPOS_PRESENTADO) {
          if (p[k] == null || p[k] === '') continue
          const v = plata(p[k])
          if (v == null) return NextResponse.json({ error: 'Lo presentado tiene que ser números de 0 para arriba' }, { status: 400 })
          out[k] = v
        }
        cambios.presentado = Object.keys(out).length ? out : null
      }
    }
    if ('nota' in body) {
      const t = String(body.nota ?? '').trim()
      if (t.length > 2000) return NextResponse.json({ error: 'La nota es muy larga' }, { status: 400 })
      cambios.nota = t || null
    }
    if (!Object.keys(cambios).length) return NextResponse.json({ error: 'No hay nada para guardar' }, { status: 400 })

    const admin = auth.sesion.admin
    try {
      await asegurarPeriodo(admin, periodo)
    } catch (err) {
      if (faltaTablaIva(err)) return NextResponse.json({ error: MENSAJE_FALTA_TABLA }, { status: 503 })
      throw err
    }
    const { error } = await admin
      .from('iva_periodos')
      .update({ ...cambios, updated_by: auth.sesion.userId, updated_at: new Date().toISOString() })
      .eq('periodo', fechaPeriodo(periodo))
    if (error) throw error

    await logAudit(admin, {
      userId: auth.sesion.userId,
      userName: auth.sesion.nombre,
      action: 'iva_ajustes',
      module: 'contable',
      entityType: 'iva_periodo',
      entityId: periodo,
      description: `Cargó datos a mano del IVA de ${nombrePeriodo(periodo)}`,
      metadata: cambios,
    })
    return NextResponse.json(await armarPeriodo(admin, periodo, true))
  } catch (err) {
    console.error('[iva/periodo PATCH]', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
