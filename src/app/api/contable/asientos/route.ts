import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { diaAnterior, totales, type DiarioRespuesta, type LineaCarga } from '@/lib/contable/plan'
import {
  MENSAJE_FALTA_PLAN, faltaTablaPlan, guardarAjuste, leerAsientos, leerCentros, leerCuentas, leerSinImputar, registrarAsiento, sesionContable, soloContador,
} from '@/lib/contable/plan-servidor'

// ---------------------------------------------------------------------------
// /api/contable/asientos — libro diario, apertura y ajustes del contador
// ---------------------------------------------------------------------------
// GET ?desde=AAAA-MM-DD&hasta=AAAA-MM-DD (por defecto, el mes actual).
// GET ?id=<asiento>: uno solo, entero (lo abre el libro mayor).
// POST (solo socios y contador), según la acción:
//   { accion: 'ajuste', fecha, descripcion, comprobante?, lineas }   «ajuste contador»
//   { accion: 'borrar', id }               solo ajustes del contador y la apertura
//   { accion: 'apertura_borrador', lineas } guarda los saldos iniciales sin registrar
//   { accion: 'apertura_registrar', lineas } graba el asiento de apertura (tiene que balancear)
// Los demás asientos los genera cada módulo (registrarAsiento): no se cargan acá.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f-]{36}$/i
const BORRADOR = 'contable_apertura_borrador'
const hoyAR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
const texto = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max) || null
const pesos = (n: number) => `$${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export async function GET(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, esContador } = auth.sesion
    const url = new URL(request.url)
    const id = url.searchParams.get('id')
    if (id) {
      const [asiento] = UUID.test(id) ? await leerAsientos(admin, { id }) : []
      return asiento ? NextResponse.json({ asiento }) : NextResponse.json({ error: 'Ese asiento ya no está: se volvió a generar. Actualizá la pantalla.' }, { status: 404 })
    }
    const hoy = hoyAR()
    const desde = FECHA.test(url.searchParams.get('desde') ?? '') ? url.searchParams.get('desde')! : `${hoy.slice(0, 7)}-01`
    const hasta = FECHA.test(url.searchParams.get('hasta') ?? '') ? url.searchParams.get('hasta')! : hoy
    const [asientos, sinImputar, { data: borrador }] = await Promise.all([
      leerAsientos(admin, { desde, hasta }),
      leerSinImputar(admin),
      admin.from('app_settings').select('value').eq('key', BORRADOR).maybeSingle(),
    ])
    const valor = (borrador as { value?: { lineas?: unknown; origen?: unknown; registrado?: unknown } } | null)?.value
    const lineas = valor?.lineas
    const r: DiarioRespuesta = {
      disponible: true, desde, hasta, asientos, sinImputar,
      borradorApertura: Array.isArray(lineas) ? (lineas as LineaCarga[]) : null,
      borradorOrigen: typeof valor?.origen === 'string' ? valor.origen : null,
      esContador,
    }
    return NextResponse.json(r)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_PLAN })
    console.error('[contable/asientos]', err)
    return NextResponse.json({ error: 'No se pudo leer el libro diario' }, { status: 500 })
  }
}

/** El origen del borrador (ej. el balance del que se precargó), para no perderlo al guardar */
async function origenBorrador(admin: Parameters<typeof leerCuentas>[0]): Promise<{ origen?: string }> {
  const { data } = await admin.from('app_settings').select('value').eq('key', BORRADOR).maybeSingle()
  const o = (data as { value?: { origen?: unknown } } | null)?.value?.origen
  return typeof o === 'string' ? { origen: o } : {}
}

/** Renglones que manda la pantalla, validados contra el plan y los centros */
async function validarLineas(admin: Parameters<typeof leerCuentas>[0], v: unknown): Promise<{ lineas: LineaCarga[] } | { error: string }> {
  if (!Array.isArray(v)) return { error: 'Faltan los renglones' }
  const [cuentas, centros] = await Promise.all([leerCuentas(admin), leerCentros(admin)])
  const porId = new Map(cuentas.map((c) => [c.id, c]))
  const centrosOk = new Set(centros.map((c) => c.id))
  const lineas: LineaCarga[] = []
  for (const x of v as Record<string, unknown>[]) {
    const c = porId.get(String(x?.cuenta_id ?? ''))
    if (!c) return { error: 'Hay un renglón con una cuenta que no existe' }
    if (!c.imputable || !c.activa) return { error: `La cuenta ${c.codigo} ${c.nombre} no es imputable` }
    const centro = String(x.centro_costo ?? '')
    if (!centrosOk.has(centro)) return { error: `Falta el centro de costo de ${c.codigo} ${c.nombre}` }
    const debe = Math.round(Number(x.debe ?? 0) * 100) / 100
    const haber = Math.round(Number(x.haber ?? 0) * 100) / 100
    if (!Number.isFinite(debe) || !Number.isFinite(haber) || debe < 0 || haber < 0) return { error: `Importe inválido en ${c.codigo}` }
    if (debe > 0 && haber > 0) return { error: `${c.codigo}: un renglón va al debe o al haber, no a los dos` }
    if (!debe && !haber) continue
    lineas.push({ cuenta_id: c.id, centro_costo: centro, debe, haber, subcuenta: texto(x.subcuenta, 60), detalle: texto(x.detalle, 200) })
  }
  return { lineas }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre: quien, esContador, config } = auth.sesion
    if (!esContador) return soloContador()
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    const fechaApertura = diaAnterior(config.fecha_arranque)
    let descripcion = ''

    if (b.accion === 'ajuste') {
      const fecha = String(b.fecha ?? '')
      const desc = texto(b.descripcion, 300)
      if (!FECHA.test(fecha)) return NextResponse.json({ error: 'Fecha inválida' }, { status: 400 })
      if (fecha < config.fecha_arranque) return NextResponse.json({ error: `La contabilidad arranca el ${config.fecha_arranque.split('-').reverse().join('/')}: lo de antes va en los saldos iniciales` }, { status: 400 })
      if (!desc) return NextResponse.json({ error: 'Poné el concepto del ajuste' }, { status: 400 })
      const v = await validarLineas(admin, b.lineas)
      if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
      const t = totales(v.lineas)
      if (v.lineas.length < 2) return NextResponse.json({ error: 'Un asiento lleva al menos dos renglones' }, { status: 400 })
      if (t.diferencia) return NextResponse.json({ error: `No balancea: debe ${pesos(t.debe)} y haber ${pesos(t.haber)}` }, { status: 400 })
      const r = await registrarAsiento(admin, {
        fecha, descripcion: desc, origen: 'ajuste_contador', comprobante: texto(b.comprobante, 60), usuario: userId,
        renglones: v.lineas.map((l) => ({ cuenta: { id: l.cuenta_id }, centro_costo: l.centro_costo, debe: l.debe, haber: l.haber, subcuenta: l.subcuenta, detalle: l.detalle })),
      })
      if (!r.ok) return NextResponse.json({ error: r.motivo }, { status: 400 })
      descripcion = `Ajuste contador del ${fecha}: ${desc} (${pesos(t.debe)})`
    } else if (b.accion === 'borrar') {
      const id = String(b.id ?? '')
      if (!UUID.test(id)) return NextResponse.json({ error: 'Asiento inválido' }, { status: 400 })
      const { data } = await admin.from('contable_asientos').select('numero, origen, descripcion').eq('id', id).maybeSingle()
      const a = data as { numero: number; origen: string; descripcion: string } | null
      if (!a) return NextResponse.json({ error: 'El asiento no existe' }, { status: 404 })
      if (a.origen !== 'ajuste_contador' && a.origen !== 'apertura') {
        return NextResponse.json({ error: 'Este asiento lo generó otro módulo: se corrige desde la carga que lo originó' }, { status: 409 })
      }
      const { error } = await admin.from('contable_asientos').delete().eq('id', id)
      if (error) throw error
      descripcion = `Borró el asiento N° ${a.numero}: ${a.descripcion}`
    } else if (b.accion === 'apertura_borrador') {
      const v = await validarLineas(admin, b.lineas)
      if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
      await guardarAjuste(admin, BORRADOR, { ...(await origenBorrador(admin)), lineas: v.lineas, guardado_por: userId, guardado_at: new Date().toISOString() })
      return NextResponse.json({ ok: true })
    } else if (b.accion === 'apertura_registrar') {
      const v = await validarLineas(admin, b.lineas)
      if ('error' in v) return NextResponse.json({ error: v.error }, { status: 400 })
      const t = totales(v.lineas)
      if (v.lineas.length < 2) return NextResponse.json({ error: 'Cargá al menos dos saldos' }, { status: 400 })
      if (t.diferencia) return NextResponse.json({ error: `Los saldos no balancean: deudores ${pesos(t.debe)} y acreedores ${pesos(t.haber)}` }, { status: 400 })
      const r = await registrarAsiento(admin, {
        fecha: fechaApertura, descripcion: `Saldos iniciales al ${fechaApertura.split('-').reverse().join('/')}`,
        origen: 'apertura', origen_id: 'apertura', usuario: userId,
        renglones: v.lineas.map((l) => ({ cuenta: { id: l.cuenta_id }, centro_costo: l.centro_costo, debe: l.debe, haber: l.haber, subcuenta: l.subcuenta, detalle: l.detalle })),
      })
      if (!r.ok) return NextResponse.json({ error: r.motivo }, { status: 400 })
      await guardarAjuste(admin, BORRADOR, { ...(await origenBorrador(admin)), lineas: v.lineas, guardado_por: userId, guardado_at: new Date().toISOString(), registrado: r.id })
      descripcion = `Registró los saldos iniciales al ${fechaApertura} (${pesos(t.debe)})`
    } else {
      return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
    }

    await logAudit(admin, { userId, userName: quien, action: `contable_asiento_${String(b.accion)}`, module: 'contable', description: descripcion })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ error: MENSAJE_FALTA_PLAN }, { status: 409 })
    console.error('[contable/asientos POST]', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
