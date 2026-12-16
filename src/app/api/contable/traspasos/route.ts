import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { hoyAR } from '@/lib/contable/generador'
import { fechaValida } from '@/lib/contable/mayor'
import { faltaTablaPlan, sesionContable } from '@/lib/contable/plan-servidor'
import { ErrorTraspaso, MENSAJE_FALTA_TRASPASOS, anularTraspaso, cargarTraspaso, leerTraspasos } from '@/lib/contable/traspasos-servidor'

// ---------------------------------------------------------------------------
// /api/contable/traspasos — plata que pasa de una cuenta a otra
// ---------------------------------------------------------------------------
// GET ?mes=AAAA-MM: el saldo de cada caja y banco, y los movimientos del mes.
// POST, según la acción:
//   { accion: 'cargar', id?, fecha, desde, hasta, importe, comprobante?, nota?, confirmar? }
//     Si ya hay uno igual responde { parecido } y no guarda: se manda de nuevo
//     con confirmar. `id` lo pone la pantalla, para que un reintento no duplique.
//   { accion: 'anular', id, motivo? }
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const MES = /^\d{4}-(0[1-9]|1[0-2])$/
const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const MAXIMO = 1e11
const texto = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max) || null

export async function GET(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, esContador, config } = auth.sesion
    const hoy = hoyAR()
    const m = new URL(request.url).searchParams.get('mes') ?? ''
    return NextResponse.json(await leerTraspasos(admin, config, { mes: MES.test(m) ? m : hoy.slice(0, 7), hoy, userId, esContador }))
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_TRASPASOS })
    console.error('[contable/traspasos] GET', err)
    return NextResponse.json({ error: 'No se pudo leer' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre, esContador, config } = auth.sesion
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

    if (b.accion === 'cargar') {
      const fecha = String(b.fecha ?? '')
      const importe = Math.round(Number(b.importe) * 100) / 100
      const desde = String(b.desde ?? '')
      const hasta = String(b.hasta ?? '')
      const id = b.id == null ? null : String(b.id)
      if (!fechaValida(fecha)) return NextResponse.json({ error: 'Revisá la fecha' }, { status: 400 })
      if (fecha > hoyAR()) return NextResponse.json({ error: 'La fecha no puede ser posterior a hoy' }, { status: 400 })
      if (fecha < config.fecha_arranque) return NextResponse.json({ error: `La contabilidad arranca el ${config.fecha_arranque.split('-').reverse().join('/')}: lo de antes va en los saldos iniciales` }, { status: 400 })
      if (!Number.isFinite(importe) || importe <= 0 || importe > MAXIMO) return NextResponse.json({ error: 'El importe tiene que ser mayor que 0' }, { status: 400 })
      if (!UUID.test(desde) || !UUID.test(hasta)) return NextResponse.json({ error: 'Elegí de dónde sale y a dónde va la plata' }, { status: 400 })
      if (id && !UUID.test(id)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
      const r = await cargarTraspaso(admin, { id, fecha, desde, hasta, importe, comprobante: texto(b.comprobante, 60), nota: texto(b.nota, 200), confirmar: b.confirmar === true, usuario: userId })
      if ('parecido' in r) return NextResponse.json({ parecido: r.parecido })
      await logAudit(admin, {
        userId, userName: nombre, action: 'contable_traspaso', module: 'contable', entityType: 'contable_traspaso', entityId: id ?? undefined,
        description: `${r.descripcion} · $${importe.toLocaleString('es-AR', { minimumFractionDigits: 2 })} del ${fecha.split('-').reverse().join('/')}`,
      })
      return NextResponse.json({ ok: true })
    }

    if (b.accion === 'anular') {
      const id = String(b.id ?? '')
      if (!UUID.test(id)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
      const motivo = texto(b.motivo, 200)
      const cual = await anularTraspaso(admin, { id, motivo, usuario: userId, esContador })
      await logAudit(admin, { userId, userName: nombre, action: 'contable_traspaso_anular', module: 'contable', entityType: 'contable_traspaso', entityId: id, description: `Anuló el movimiento entre cuentas ${cual}${motivo ? `: ${motivo}` : ''}` })
      return NextResponse.json({ ok: true })
    }
    return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
  } catch (err) {
    if (err instanceof ErrorTraspaso) return NextResponse.json({ error: err.message }, { status: 400 })
    if (faltaTablaPlan(err)) return NextResponse.json({ error: MENSAJE_FALTA_TRASPASOS }, { status: 503 })
    console.error('[contable/traspasos] POST', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
