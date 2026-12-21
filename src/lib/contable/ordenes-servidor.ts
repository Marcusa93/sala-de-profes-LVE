import type { SupabaseClient } from '@supabase/supabase-js'
import { sendPushToUser } from '@/lib/push/send'
import { numeroCheque } from './cheques'
import { NOMBRE_LOCAL } from './cruce'
import { MEDIOS, esCheque, type MedioPago } from './cuentas'
import { armarCuentasCorrientes, armarDetalleCuenta } from './cuentas-servidor'
import {
  permisosOrden,
  type EstadoOrden, type FacturaParaPagar, type FacturasRespuesta, type LineaOrden, type Orden, type OrdenRespuesta,
  type OrdenesRespuesta, type PagoOrden, type ParaArmarRespuesta, type ProveedorParaPagar,
} from './ordenes'

// ---------------------------------------------------------------------------
// Órdenes de pago — lado servidor (lib/contable/ordenes)
// ---------------------------------------------------------------------------
// Armar, pagar y deshacer el pago pasan por funciones de la base
// (contable_armar_orden, contable_pagar_orden, contable_deshacer_pago_orden):
// todo junto o nada. Las facturas y lo pendiente se recalculan acá con Fudo y
// ARCA: no se confía en lo que manda la pantalla.
// ---------------------------------------------------------------------------

export const MENSAJE_FALTA_ORDENES = 'Falta correr la migración 20270104_contable_ordenes_pago.sql en la base de Santa Fe. Hasta entonces no se pueden armar órdenes de pago.'

/** Un error que la persona puede entender y resolver */
export class ErrorOrden extends Error {}

export type Quien = { userId: string; nombre: string | null; esSocio: boolean; esContador: boolean }

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const r2 = (n: number) => Math.round(n * 100) / 100
export const pesos = (n: number) => `$${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`
const fechaAR = (f: string) => f.split('-').reverse().join('/')
/** Cuánto se muestran las pagadas y anuladas */
const DIAS_LISTA = 60
/** Facturas de ARCA que se ofrecen para pagar (los proveedores sin Fudo) */
const DIAS_FACTURAS_ARCA = 180

type FilaOrden = {
  id: string; numero: number; cuit: string; fecha: string; total: number; estado: EstadoOrden; nota: string | null
  creado_por: string | null; created_at: string; autorizado_por: string | null; autorizado_at: string | null
  pagado_por: string | null; pagado_at: string | null; anulado_por: string | null; anulado_at: string | null; anulado_motivo: string | null
  contable_orden_lineas: { tipo: LineaOrden['tipo']; ref: string | null; fecha: string | null; detalle: string; total: number | null; pagado_antes: number; importe: number; id: number }[]
}

async function nombres(admin: SupabaseClient, ids: (string | null)[]): Promise<Map<string, string>> {
  const unicos = [...new Set(ids.filter((x): x is string => !!x))]
  if (!unicos.length) return new Map()
  const { data, error } = await admin.from('profiles').select('id, first_name, last_name').in('id', unicos)
  if (error) throw error
  return new Map(((data ?? []) as { id: string; first_name: string | null; last_name: string | null }[]).map((p) => [p.id, [p.first_name, p.last_name].filter(Boolean).join(' ')]))
}

async function armarOrdenes(admin: SupabaseClient, filas: FilaOrden[]): Promise<Orden[]> {
  if (!filas.length) return []
  const ids = filas.map((f) => f.id)
  const [provs, pagos, gente] = await Promise.all([
    admin.from('contable_proveedores').select('cuit, nombre').in('cuit', [...new Set(filas.map((f) => f.cuit))]),
    admin.from('contable_movimientos').select('id, orden_id, fecha, importe, medio, cuenta, numero, fecha_cobro, cheque_estado').in('orden_id', ids).order('fecha'),
    nombres(admin, filas.flatMap((f) => [f.creado_por, f.autorizado_por, f.pagado_por, f.anulado_por])),
  ])
  if (provs.error) throw provs.error
  if (pagos.error) throw pagos.error
  const proveedor = new Map(((provs.data ?? []) as { cuit: string; nombre: string }[]).map((p) => [p.cuit, p.nombre]))
  const pagosDe = new Map<string, PagoOrden[]>()
  for (const m of (pagos.data ?? []) as Record<string, unknown>[]) {
    const lista = pagosDe.get(String(m.orden_id)) ?? []
    lista.push({
      id: String(m.id), fecha: String(m.fecha).slice(0, 10), importe: Number(m.importe), medio: (m.medio as MedioPago | null) ?? null,
      cuenta: (m.cuenta as string | null) ?? null, numero: (m.numero as string | null) ?? null,
      fechaCobro: m.fecha_cobro ? String(m.fecha_cobro).slice(0, 10) : null, chequeEstado: (m.cheque_estado as PagoOrden['chequeEstado']) ?? null,
    })
    pagosDe.set(String(m.orden_id), lista)
  }
  const n = (id: string | null) => (id ? gente.get(id) ?? null : null)
  return filas.map((f): Orden => ({
    id: f.id,
    numero: Number(f.numero),
    cuit: f.cuit,
    proveedor: proveedor.get(f.cuit) ?? f.cuit,
    fecha: String(f.fecha).slice(0, 10),
    total: Number(f.total),
    estado: f.estado,
    nota: f.nota,
    armo: { id: f.creado_por, nombre: n(f.creado_por), at: f.created_at },
    autorizo: f.autorizado_at ? { nombre: n(f.autorizado_por), at: f.autorizado_at } : null,
    pago: f.pagado_at ? { nombre: n(f.pagado_por), at: f.pagado_at } : null,
    anulo: f.anulado_at ? { nombre: n(f.anulado_por), at: f.anulado_at, motivo: f.anulado_motivo } : null,
    lineas: [...f.contable_orden_lineas].sort((a, b) => a.id - b.id).map((l) => ({
      tipo: l.tipo, ref: l.ref, fecha: l.fecha ? String(l.fecha).slice(0, 10) : null, detalle: l.detalle,
      total: l.total == null ? null : Number(l.total), pagadoAntes: Number(l.pagado_antes), importe: Number(l.importe),
    })),
    pagos: pagosDe.get(f.id) ?? [],
  }))
}

const SELECT_ORDEN = '*, contable_orden_lineas(id, tipo, ref, fecha, detalle, total, pagado_antes, importe)'

export async function leerOrdenes(admin: SupabaseClient, quien: Quien, hoy: string): Promise<OrdenesRespuesta> {
  const desde = sumarDias(hoy, -DIAS_LISTA)
  const { data, error } = await admin
    .from('contable_ordenes_pago')
    .select(SELECT_ORDEN)
    .or(`estado.in.(armada,autorizada),fecha.gte.${desde}`)
    .order('numero', { ascending: false })
    .limit(500)
  if (error) throw error
  const ordenes = await armarOrdenes(admin, (data ?? []) as FilaOrden[])
  return { disponible: true, desde, ordenes: ordenes.map((o) => ({ ...o, permisos: permisosOrden(o, quien) })) }
}

async function unaOrden(admin: SupabaseClient, id: string): Promise<Orden | null> {
  const { data, error } = await admin.from('contable_ordenes_pago').select(SELECT_ORDEN).eq('id', id).maybeSingle()
  if (error) throw error
  return data ? (await armarOrdenes(admin, [data as FilaOrden]))[0] : null
}

export async function leerOrden(admin: SupabaseClient, id: string, quien: Quien): Promise<OrdenRespuesta | null> {
  const orden = await unaOrden(admin, id)
  if (!orden) return null
  // Sin pagar todavía: ¿Fudo ya muestra pagadas algunas de sus facturas?
  let fudoYaPagadas: string[] = []
  let fudoError: string | null = null
  const deFudo = orden.lineas.filter((l) => l.tipo === 'fudo' && l.ref)
  if ((orden.estado === 'armada' || orden.estado === 'autorizada') && deFudo.length) {
    const d = await armarDetalleCuenta(admin, orden.cuit)
    fudoError = d?.fudoError ?? null
    const enOrden = d?.cuenta.fudoEnOrden ?? {}
    fudoYaPagadas = deFudo.filter((l) => {
      const f = enOrden[l.ref!]
      return f && (f.pagado > l.pagadoAntes + 0.01 || !f.sinPagar)
    }).map((l) => l.detalle)
  }
  return { disponible: true, orden: { ...orden, permisos: permisosOrden(orden, quien) }, fudoYaPagadas, fudoError }
}

/** Los proveedores a los que se les puede armar una orden: los que se les debe algo */
export async function proveedoresParaPagar(admin: SupabaseClient): Promise<ParaArmarRespuesta> {
  const r = await armarCuentasCorrientes(admin)
  const aPagar = (c: (typeof r.cuentas)[number]): ProveedorParaPagar => ({ cuit: c.cuit, nombre: c.nombre, saldo: c.saldo, sinPagar: c.sinPagarFudo.total, enCuentaCorriente: c.guardado && c.enCuentaCorriente })
  const proveedores = [...r.cuentas, ...r.otros.filter((c) => c.saldo > 0.009 || c.sinPagarFudo.total > 0.009)].map(aPagar)
  return { disponible: true, proveedores, conocidos: r.conocidos, fudoError: r.fudoError }
}

/** Facturas de ARCA en órdenes no anuladas: id → orden */
async function arcaEnOrden(admin: SupabaseClient): Promise<Map<string, { numero: number; estado: EstadoOrden }>> {
  type Fila = { ref: string; contable_ordenes_pago: { numero: number; estado: EstadoOrden } }
  const { data, error } = await admin
    .from('contable_orden_lineas')
    .select('ref, contable_ordenes_pago!inner(numero, estado)')
    .eq('tipo', 'arca')
    .neq('contable_ordenes_pago.estado', 'anulada')
    .limit(20000)
  if (error) throw error
  return new Map(((data ?? []) as unknown as Fila[]).map((f) => [f.ref, { numero: Number(f.contable_ordenes_pago.numero), estado: f.contable_ordenes_pago.estado }]))
}

/** Las facturas de un proveedor que se pueden pagar, con lo que falta de cada una */
export async function facturasParaPagar(admin: SupabaseClient, cuit: string, hoy: string): Promise<FacturasRespuesta | null> {
  const [d, arca] = await Promise.all([armarDetalleCuenta(admin, cuit), arcaEnOrden(admin)])
  if (!d) return null
  const c = d.cuenta
  const facturas: FacturaParaPagar[] = []
  // Las de Fudo: las que Fudo tiene en cuenta corriente sin pagar
  for (const g of c.gastosSinPagar) {
    const pagado = r2(g.pagado ?? 0)
    facturas.push({
      tipo: 'fudo',
      ref: `${g.local}:${g.id}`,
      fecha: g.fecha,
      detalle: `Fudo ${NOMBRE_LOCAL[g.local]} #${g.id}${g.numero ? ` · factura ${g.numero}` : ''}`,
      total: g.total,
      pagado,
      pendiente: r2(g.total - pagado),
      enOrden: g.orden ?? null,
    })
  }
  // Los proveedores que no están en Fudo: sus facturas de ARCA de los últimos meses
  if (c.fuenteCompras === 'arca') {
    const desde = sumarDias(hoy, -DIAS_FACTURAS_ARCA)
    for (const m of c.movimientos) {
      if ((m.tipo !== 'factura' && m.tipo !== 'nota_debito') || m.fecha < desde) continue
      const ref = m.clave.replace(/^arca:/, '')
      const o = arca.get(ref) ?? null
      if (o?.estado === 'pagada') continue
      facturas.push({ tipo: 'arca', ref, fecha: m.fecha, detalle: m.detalle, total: m.debe, pagado: 0, pendiente: m.debe, enOrden: o })
    }
  }
  facturas.sort((a, b) => a.fecha.localeCompare(b.fecha))
  return {
    disponible: true,
    proveedor: { cuit: c.cuit, nombre: c.nombre, saldo: c.saldo, sinPagar: c.sinPagarFudo.total, enCuentaCorriente: c.guardado && c.enCuentaCorriente },
    facturas,
    fudoError: d.fudoError,
    hoy,
  }
}

async function socios(admin: SupabaseClient): Promise<string[]> {
  const { data } = await admin.from('profiles').select('id').eq('role', 'socio')
  return ((data ?? []) as { id: string }[]).map((p) => p.id)
}

/** Avisos al celular: nunca frenan la carga */
function avisar(ids: string[], titulo: string, texto: string, id: string) {
  for (const u of ids) void sendPushToUser(u, { title: titulo, body: texto, url: `/contable/ordenes/${id}` }).catch(() => {})
}

export async function armarOrden(
  admin: SupabaseClient,
  quien: Quien,
  p: { cuit: string; fecha: string; nota: string | null; facturas: { ref: string; importe: number }[]; aCuenta: number; hoy: string },
): Promise<{ id: string; numero: number; descripcion: string }> {
  const datos = await facturasParaPagar(admin, p.cuit, p.hoy)
  if (!datos) throw new ErrorOrden('No se encontró ese proveedor')
  if (datos.fudoError && datos.facturas.some((f) => f.tipo === 'fudo')) throw new ErrorOrden(`Fudo no respondió (${datos.fudoError}): probá de nuevo en un rato`)
  const porRef = new Map(datos.facturas.map((f) => [f.ref, f]))
  const lineas: LineaOrden[] = []
  const vistas = new Set<string>()
  for (const x of p.facturas) {
    const f = porRef.get(x.ref)
    if (!f || vistas.has(x.ref)) throw new ErrorOrden('Una de las facturas ya no está para pagar: volvé a cargar la pantalla')
    vistas.add(x.ref)
    if (f.enOrden) throw new ErrorOrden(`${f.detalle} ya está en la orden de pago N° ${f.enOrden.numero}`)
    // Cada factura se paga entera (una parte va como pago a cuenta): así después no queda medio en una orden
    if (Math.abs(x.importe - f.pendiente) > 0.01) throw new ErrorOrden(`Cambió lo que falta pagar de ${f.detalle} (ahora ${pesos(f.pendiente)}): volvé a cargar la pantalla`)
    if (f.pendiente <= 0.009) throw new ErrorOrden(`${f.detalle} ya está pagada en Fudo`)
    lineas.push({ tipo: f.tipo, ref: f.ref, fecha: f.fecha, detalle: f.detalle, total: f.total, pagadoAntes: f.pagado, importe: f.pendiente })
  }
  if (p.aCuenta > 0) lineas.push({ tipo: 'a_cuenta', ref: null, fecha: null, detalle: 'Anticipo (sin factura todavía)', total: null, pagadoAntes: 0, importe: p.aCuenta })
  if (!lineas.length) throw new ErrorOrden('Elegí al menos una factura o poné un importe a cuenta')

  const { data, error } = await admin.rpc('contable_armar_orden', {
    p: {
      cuit: p.cuit, nombre: datos.proveedor.nombre, fecha: p.fecha, nota: p.nota, usuario: quien.userId,
      lineas: lineas.map((l) => ({ tipo: l.tipo, ref: l.ref, fecha: l.fecha, detalle: l.detalle, total: l.total, pagado_antes: l.pagadoAntes, importe: l.importe })),
    },
  })
  if (error) throw error.code === '22023' ? new ErrorOrden(error.message) : error
  const r = data as { id: string; numero: number }
  const total = r2(lineas.reduce((s, l) => s + l.importe, 0))
  const otros = (await socios(admin)).filter((u) => u !== quien.userId)
  avisar(otros, `Orden de pago N° ${r.numero} para autorizar`, `${quien.nombre ?? 'Alguien'} armó una orden a ${datos.proveedor.nombre} por ${pesos(total)}`, r.id)
  return { id: r.id, numero: Number(r.numero), descripcion: `Armó la orden de pago N° ${r.numero} a ${datos.proveedor.nombre} (${p.cuit}) por ${pesos(total)}, ${lineas.length} ${lineas.length === 1 ? 'renglón' : 'renglones'}` }
}

async function ordenPara(admin: SupabaseClient, id: string, quien: Quien) {
  const o = await unaOrden(admin, id)
  if (!o) throw new ErrorOrden('Esa orden de pago no existe')
  return { o, permisos: permisosOrden(o, quien) }
}

export async function autorizarOrden(admin: SupabaseClient, quien: Quien, id: string): Promise<string> {
  const { o, permisos } = await ordenPara(admin, id, quien)
  if (!permisos.autorizar) {
    throw new ErrorOrden(o.estado !== 'armada' ? `La orden N° ${o.numero} ya está ${o.estado}` : !quien.esSocio ? 'La autoriza un socio' : 'La tiene que autorizar otro socio, no el que la armó')
  }
  const { data, error } = await admin.from('contable_ordenes_pago')
    .update({ estado: 'autorizada', autorizado_por: quien.userId, autorizado_at: new Date().toISOString() })
    .eq('id', id).eq('estado', 'armada').select('id')
  if (error) throw error
  if (!data?.length) throw new ErrorOrden('Alguien la cambió recién: volvé a cargar la pantalla')
  if (o.armo.id) avisar([o.armo.id], `Orden de pago N° ${o.numero} autorizada`, `${quien.nombre ?? 'Un socio'} autorizó la orden a ${o.proveedor}: ya se puede pagar`, id)
  return `Autorizó la orden de pago N° ${o.numero} a ${o.proveedor} por ${pesos(o.total)}`
}

export async function anularOrden(admin: SupabaseClient, quien: Quien, id: string, motivo: string | null): Promise<string> {
  const { o, permisos } = await ordenPara(admin, id, quien)
  if (!permisos.anular) throw new ErrorOrden(o.estado === 'pagada' ? 'Está pagada: primero hay que deshacer el pago' : o.estado === 'anulada' ? 'Ya estaba anulada' : 'La anula quien la armó o un socio')
  const { data, error } = await admin.from('contable_ordenes_pago')
    .update({ estado: 'anulada', anulado_por: quien.userId, anulado_at: new Date().toISOString(), anulado_motivo: motivo })
    .eq('id', id).in('estado', ['armada', 'autorizada']).select('id')
  if (error) throw error
  if (!data?.length) throw new ErrorOrden('Alguien la cambió recién: volvé a cargar la pantalla')
  return `Anuló la orden de pago N° ${o.numero} a ${o.proveedor} por ${pesos(o.total)}${motivo ? `: ${motivo}` : ''}`
}

export type PagoNuevo = { fecha: string; importe: number; medio: string; cuenta: string | null; numero: string | null; fechaCobro: string | null; nota: string | null }

/** Los medios con que se paga una orden: todos llevan a una cuenta (caja, banco o cheques) */
export const MEDIOS_ORDEN: MedioPago[] = ['transferencia', 'cheque', 'echeq', 'efectivo']

export async function pagarOrden(admin: SupabaseClient, quien: Quien, id: string, pagos: PagoNuevo[], hoy: string): Promise<string> {
  const { o, permisos } = await ordenPara(admin, id, quien)
  if (!permisos.pagar) throw new ErrorOrden(o.estado === 'armada' ? 'Primero la tiene que autorizar un socio' : `La orden N° ${o.numero} ya está ${o.estado}`)
  if (!pagos.length) throw new ErrorOrden('Cargá con qué se pagó')
  const { data: prov, error: e0 } = await admin.from('contable_proveedores').select('saldo_al').eq('cuit', o.cuit).maybeSingle()
  if (e0) throw e0
  const saldoAl = String((prov as { saldo_al?: string } | null)?.saldo_al ?? '2026-11-30').slice(0, 10)

  const cheques: { numero: string; cuenta: string }[] = []
  for (const x of pagos) {
    if (!MEDIOS_ORDEN.includes(x.medio as MedioPago)) throw new ErrorOrden('Elegí el medio de cada pago')
    if (x.fecha > hoy) throw new ErrorOrden('La fecha de un pago no puede ser posterior a hoy')
    if (x.fecha <= saldoAl) throw new ErrorOrden(`La fecha de un pago tiene que ser posterior al ${fechaAR(saldoAl)}, el día del saldo inicial de ${o.proveedor}`)
    if (!(x.importe > 0)) throw new ErrorOrden('Cada pago tiene que ser mayor que 0')
    if (x.medio !== 'efectivo' && !x.cuenta) throw new ErrorOrden(`Elegí de qué banco sale ${esCheque(x.medio) ? 'el cheque' : 'la transferencia'}`)
    if (esCheque(x.medio)) {
      if (!x.numero) throw new ErrorOrden('Poné el número de cada cheque')
      const cobro = x.fechaCobro ?? x.fecha
      if (cobro < x.fecha || cobro > sumarDias(x.fecha, 366)) throw new ErrorOrden('La fecha de cobro de un cheque va desde el día que se da hasta un año después')
      cheques.push({ numero: x.numero, cuenta: x.cuenta! })
    }
  }
  const suma = r2(pagos.reduce((s, x) => s + x.importe, 0))
  if (Math.abs(suma - o.total) > 0.005) throw new ErrorOrden(`Los pagos suman ${pesos(suma)} y la orden es por ${pesos(o.total)}`)
  if (cheques.length) {
    // El mismo número del mismo banco no puede estar dos veces (salvo que uno se haya anulado)
    const { data: otros, error } = await admin.from('contable_movimientos').select('numero, cuenta, cheque_estado').in('medio', ['cheque', 'echeq'])
    if (error) throw error
    const usados = ((otros ?? []) as { numero: string | null; cuenta: string | null; cheque_estado: string | null }[])
      .filter((x) => x.cheque_estado !== 'anulado')
      .map((x) => `${(x.cuenta ?? '').toLowerCase()}|${numeroCheque(x.numero)}`)
    const vistos = new Set(usados)
    for (const ch of cheques) {
      const k = `${ch.cuenta.toLowerCase()}|${numeroCheque(ch.numero)}`
      if (vistos.has(k)) throw new ErrorOrden(`Ya está cargado el cheque N° ${ch.numero} de ${ch.cuenta}`)
      vistos.add(k)
    }
  }
  const { error } = await admin.rpc('contable_pagar_orden', {
    p: {
      id, usuario: quien.userId,
      pagos: pagos.map((x) => ({
        fecha: x.fecha, importe: x.importe, medio: x.medio, cuenta: x.medio === 'efectivo' ? null : x.cuenta, numero: x.numero,
        fecha_cobro: esCheque(x.medio) ? x.fechaCobro ?? x.fecha : null, nota: x.nota,
      })),
    },
  })
  if (error) throw error.code === '22023' ? new ErrorOrden(error.message) : error
  const medios = pagos.map((x) => `${MEDIOS[x.medio as MedioPago]}${x.cuenta && x.medio !== 'efectivo' ? ` ${x.cuenta}` : ''}${x.numero ? ` N° ${x.numero}` : ''} ${pesos(x.importe)}`).join(', ')
  return `Pagó la orden de pago N° ${o.numero} a ${o.proveedor}: ${medios}`
}

export async function deshacerPagoOrden(admin: SupabaseClient, quien: Quien, id: string): Promise<string> {
  const { o, permisos } = await ordenPara(admin, id, quien)
  if (!permisos.deshacer) throw new ErrorOrden(o.estado !== 'pagada' ? 'Esa orden no está pagada' : 'El pago lo deshace un socio o el contador')
  const { error } = await admin.rpc('contable_deshacer_pago_orden', { p_id: id })
  if (error) throw error.code === '22023' ? new ErrorOrden(error.message) : error
  return `Deshizo el pago de la orden N° ${o.numero} a ${o.proveedor} (${pesos(o.total)}): vuelve a estar para pagar`
}
