import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { hoyAR } from '@/lib/contable/generador'
import { fechaValida } from '@/lib/contable/mayor'
import { faltaTablaPlan, sesionContable } from '@/lib/contable/plan-servidor'
import {
  ErrorOrden, MENSAJE_FALTA_ORDENES, anularOrden, armarOrden, autorizarOrden, deshacerPagoOrden, facturasParaPagar, leerOrden, leerOrdenes,
  pagarOrden, proveedoresParaPagar, type PagoNuevo, type Quien,
} from '@/lib/contable/ordenes-servidor'

// ---------------------------------------------------------------------------
// /api/contable/ordenes — órdenes de pago a proveedores
// ---------------------------------------------------------------------------
// GET                      las de los últimos 60 días y todas las sin pagar
// GET ?id=                 una, con sus facturas y pagos
// GET ?armar=1             a qué proveedores se les debe
// GET ?armar=1&cuit=       las facturas de ese proveedor que se pueden pagar
// POST, según la acción:
//   { accion: 'armar', cuit, fecha, nota?, facturas: [{ ref, importe }], a_cuenta?, anticipo_aplicado? }
//     importe: hasta lo que falta de la factura; a_cuenta: anticipo (sin factura);
//     anticipo_aplicado: lo que se paga con el anticipo a favor del proveedor
//   { accion: 'autorizar', id }
//   { accion: 'anular', id, motivo? }
//   { accion: 'pagar', id, pagos: [{ fecha, importe, medio, cuenta?, numero?, fecha_cobro?, nota? }], fecha_anticipo? }
//     Los pagos suman lo que queda después del anticipo aplicado (si es 0, ninguno)
//   { accion: 'deshacer', id }
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 60

const UUID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/i
const CLAVE = /^((santa_fe|la_24):\d{1,12}|[0-9a-f-]{36}|\d{1,18})$/i
const MAXIMO = 1e11
const texto = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max) || null
const plata = (v: unknown) => {
  const n = Math.round(Number(v) * 100) / 100
  return Number.isFinite(n) && n > 0 && n <= MAXIMO ? n : null
}

export async function GET(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre, esSocio, esContador } = auth.sesion
    const quien: Quien = { userId, nombre, esSocio, esContador }
    const q = new URL(request.url).searchParams
    const hoy = hoyAR()
    if (q.get('armar') === '1') {
      const cuit = (q.get('cuit') ?? '').replace(/\D/g, '')
      if (!cuit) return NextResponse.json(await proveedoresParaPagar(admin))
      if (cuit.length !== 11) return NextResponse.json({ error: 'CUIT inválido' }, { status: 400 })
      const r = await facturasParaPagar(admin, cuit, hoy)
      return r ? NextResponse.json(r) : NextResponse.json({ error: 'No se encontró ese proveedor' }, { status: 404 })
    }
    const id = q.get('id')
    if (id) {
      if (!UUID.test(id)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
      const r = await leerOrden(admin, id, quien)
      return r ? NextResponse.json(r) : NextResponse.json({ error: 'Esa orden de pago no existe' }, { status: 404 })
    }
    return NextResponse.json(await leerOrdenes(admin, quien, hoy))
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_ORDENES })
    console.error('[contable/ordenes] GET', err)
    return NextResponse.json({ error: 'No se pudo leer' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre, esSocio, esContador, config } = auth.sesion
    const quien: Quien = { userId, nombre, esSocio, esContador }
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    const hoy = hoyAR()
    const id = String(b.id ?? '')
    if (b.accion !== 'armar' && !UUID.test(id)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    let descripcion: string
    let respuesta: Record<string, unknown> = { ok: true }

    switch (b.accion) {
      case 'armar': {
        const cuit = String(b.cuit ?? '').replace(/\D/g, '')
        const fecha = String(b.fecha ?? '')
        if (cuit.length !== 11) return NextResponse.json({ error: 'El CUIT tiene que tener 11 números' }, { status: 400 })
        if (!fechaValida(fecha) || fecha > hoy || fecha < config.fecha_arranque) return NextResponse.json({ error: 'Revisá la fecha de la orden' }, { status: 400 })
        const lista = Array.isArray(b.facturas) ? b.facturas : []
        if (lista.length > 300) return NextResponse.json({ error: 'Son demasiadas facturas para una orden' }, { status: 400 })
        const facturas: { ref: string; importe: number }[] = []
        for (const x of lista as Record<string, unknown>[]) {
          const ref = String(x?.ref ?? '')
          const importe = plata(x?.importe)
          if (!CLAVE.test(ref) || importe == null) return NextResponse.json({ error: 'Revisá el importe de cada factura' }, { status: 400 })
          facturas.push({ ref, importe })
        }
        const cero = (v: unknown) => v == null || v === '' || Number(v) === 0
        const aCuenta = cero(b.a_cuenta) ? 0 : plata(b.a_cuenta)
        if (aCuenta == null) return NextResponse.json({ error: 'Revisá el importe del anticipo' }, { status: 400 })
        const anticipoAplicado = cero(b.anticipo_aplicado) ? 0 : plata(b.anticipo_aplicado)
        if (anticipoAplicado == null) return NextResponse.json({ error: 'Revisá el anticipo a aplicar' }, { status: 400 })
        const r = await armarOrden(admin, quien, { cuit, fecha, nota: texto(b.nota, 300), facturas, aCuenta, anticipoAplicado, hoy })
        descripcion = r.descripcion
        respuesta = { ok: true, id: r.id, numero: r.numero }
        break
      }
      case 'autorizar':
        descripcion = await autorizarOrden(admin, quien, id)
        break
      case 'anular':
        descripcion = await anularOrden(admin, quien, id, texto(b.motivo, 200))
        break
      case 'pagar': {
        const lista = Array.isArray(b.pagos) ? b.pagos : []
        if (lista.length > 30) return NextResponse.json({ error: 'Son demasiados pagos' }, { status: 400 })
        const fechaAnticipo = b.fecha_anticipo ? String(b.fecha_anticipo) : null
        if (fechaAnticipo && !fechaValida(fechaAnticipo)) return NextResponse.json({ error: 'Revisá la fecha en que se aplica el anticipo' }, { status: 400 })
        const pagos: PagoNuevo[] = []
        for (const x of lista as Record<string, unknown>[]) {
          const fecha = String(x?.fecha ?? '')
          const fechaCobro = x?.fecha_cobro ? String(x.fecha_cobro) : null
          const importe = plata(x?.importe)
          if (!fechaValida(fecha) || (fechaCobro && !fechaValida(fechaCobro))) return NextResponse.json({ error: 'Revisá las fechas de los pagos' }, { status: 400 })
          if (importe == null) return NextResponse.json({ error: 'Cada pago tiene que ser mayor que 0' }, { status: 400 })
          pagos.push({ fecha, importe, medio: String(x?.medio ?? ''), cuenta: texto(x?.cuenta, 60), numero: texto(x?.numero, 60), fechaCobro, nota: texto(x?.nota, 200) })
        }
        descripcion = await pagarOrden(admin, quien, id, pagos, hoy, fechaAnticipo)
        break
      }
      case 'deshacer':
        descripcion = await deshacerPagoOrden(admin, quien, id)
        break
      default:
        return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
    }

    await logAudit(admin, {
      userId, userName: nombre, action: `orden_pago_${String(b.accion)}`, module: 'contable', entityType: 'contable_orden_pago',
      entityId: String(respuesta.id ?? id), description: descripcion,
    })
    return NextResponse.json(respuesta)
  } catch (err) {
    if (err instanceof ErrorOrden) return NextResponse.json({ error: err.message }, { status: 400 })
    if (faltaTablaPlan(err)) return NextResponse.json({ error: MENSAJE_FALTA_ORDENES }, { status: 503 })
    console.error('[contable/ordenes] POST', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
