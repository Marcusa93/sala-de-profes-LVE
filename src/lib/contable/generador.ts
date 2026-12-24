import { createHash } from 'node:crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { fudoLa24 } from '@/lib/fudo/cuenta'
import { leerComprobantes } from '@/lib/iva/servidor'
import { daCredito, signo } from '@/lib/iva/reglas'
import { NOMBRE_LOCAL, claveGasto, cruzarCompras, type LocalFudo } from './cruce'
import { leerCompras, leerDecisiones, leerFudo } from './servidor'
import { ventasFudoDelMes } from './ventas-servidor'
import { CANALES, PV_DE_LOCAL, cobradoPorMedio } from './ventas'
import { leerAnticipos, leerAnticiposAplicados, leerCoberturas, leerGuardados } from './cuentas-servidor'
import { pagadoConOrden, pagosQueCuentan, repartirAnticipo } from './ordenes'
import { cargarPlan, leerConfig, registrarAsiento, type NuevoAsiento, type RenglonAsiento } from './plan-servidor'
import { PREFIJO_PAGO, normalizar, type FaltaRegla, type ResumenGeneracion, type TipoRegla } from './automatico'
import { r2, type ClaveCuenta } from './plan'

// ---------------------------------------------------------------------------
// Generador de asientos automáticos (corre cada noche y a pedido por mes)
// ---------------------------------------------------------------------------
// Lee Fudo (ventas, gastos y sus pagos de los dos locales), Cuentas corrientes
// (pagos y cheques) y ARCA (IVA de ventas, facturas que no están en Fudo) y
// arma un asiento por cosa, con un origen_id estable: volver a generar el mes
// reemplaza en vez de duplicar, y si el asiento no cambió no se toca (no
// cambia su número). Lo que no tiene regla no se inventa: queda en «Sin
// imputar» con el motivo, y en la lista de «falta enseñar».
// Un mes cerrado no se genera. Tampoco lo anterior a la fecha de arranque.
// ---------------------------------------------------------------------------

/** Orígenes que escribe este generador (los demás no se tocan) */
export const ORIGENES_AUTOMATICOS = ['venta_dia', 'factura_gasto', 'pago_gasto', 'pago_proveedor', 'debito_cheque', 'imputacion_anticipo', 'iva_ventas', 'compra_arca'] as const

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const ultimoDia = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10)
export const hoyAR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
const periodoAnt = (p: string) => sumarDias(`${p}-01`, -1).slice(0, 7)
const periodoSig = (p: string) => sumarDias(ultimoDia(p), 1).slice(0, 7)

type ReglaLeida = { cuenta_id: string | null; ignorar: boolean; centro: string | null }
export type Reglas = Record<TipoRegla, Map<string, ReglaLeida>>

export async function leerReglas(admin: SupabaseClient): Promise<Reglas> {
  const reglas: Reglas = { medio_pago: new Map(), categoria_gasto: new Map(), cuit_proveedor: new Map(), concepto_banco: new Map() }
  const { data, error } = await admin.from('contable_mapeos').select('tipo, clave, cuenta_id, ignorar, centro_costo').neq('tipo', 'cuenta')
  if (error) throw error
  for (const r of (data ?? []) as { tipo: TipoRegla; clave: string; cuenta_id: string | null; ignorar: boolean | null; centro_costo: string | null }[]) {
    reglas[r.tipo]?.set(r.clave, { cuenta_id: r.cuenta_id, ignorar: !!r.ignorar, centro: r.centro_costo })
  }
  return reglas
}

/** Suma uso a las reglas que se usaron (para mostrar cuáles sirven) */
async function contarUsos(admin: SupabaseClient, usos: Map<string, number>) {
  for (const [k, n] of usos) {
    const [tipo, ...resto] = k.split('|')
    const clave = resto.join('|')
    const { data } = await admin.from('contable_mapeos').select('veces').eq('tipo', tipo).eq('clave', clave).maybeSingle()
    if (data) await admin.from('contable_mapeos').update({ veces: Math.max(Number((data as { veces: number }).veces ?? 0), n) }).eq('tipo', tipo).eq('clave', clave)
  }
}

const huella = (a: NuevoAsiento) =>
  createHash('sha1').update(JSON.stringify([a.fecha, a.descripcion, a.comprobante ?? null, a.renglones])).digest('hex').slice(0, 20)

/** Lo que una cosa necesita y no tiene: se junta para la lista de «falta enseñar» */
class Faltantes {
  private m = new Map<string, FaltaRegla>()
  add(tipo: TipoRegla, clave: string, texto: string, local: string | null, importe: number) {
    const k = `${tipo}|${clave}`
    const x = this.m.get(k) ?? { tipo, clave, texto, local, veces: 0, importe: 0 }
    x.veces++
    x.importe = r2(x.importe + Math.abs(importe))
    this.m.set(k, x)
  }
  lista() {
    return [...this.m.values()].sort((a, b) => b.importe - a.importe)
  }
}

type Item = { asiento: NuevoAsiento; falta: string | null }

const BANCO_DE: Record<string, ClaveCuenta> = { icbc: 'banco_icbc', bbva: 'banco_bbva', macro: 'banco_macro', supervielle: 'banco_supervielle' }

/**
 * Genera (o regenera) los asientos automáticos de un mes. Devuelve qué hizo.
 * `hasta`: último día a generar (por defecto, ayer o fin de mes).
 */
export async function generarMes(admin: SupabaseClient, periodo: string, opciones: { usuario?: string | null } = {}): Promise<ResumenGeneracion> {
  const resumen: ResumenGeneracion = { periodo, grabados: 0, sinCambios: 0, borrados: 0, sinImputar: 0, saltados: [], errores: [], faltan: [] }
  const config = await leerConfig(admin)
  const primerDia = `${periodo}-01`
  const desde = primerDia < config.fecha_arranque ? config.fecha_arranque : primerDia
  const ayer = sumarDias(hoyAR(), -1)
  const hasta = ultimoDia(periodo) < ayer ? ultimoDia(periodo) : ayer
  if (desde > hasta) {
    resumen.saltados.push(hasta < config.fecha_arranque ? 'El mes es anterior a la fecha de arranque' : 'El mes todavía no empezó')
    return resumen
  }
  const { data: cierre } = await admin.from('contable_cierres').select('periodo').eq('periodo', primerDia).maybeSingle()
  if (cierre) {
    resumen.saltados.push('El mes está cerrado: no se regenera')
    return resumen
  }
  // Sin las claves del Fudo de La 24 (una computadora de desarrollo) sus gastos y
  // pagos parecerían borrados y se perderían sus asientos: no se toca nada
  if (!fudoLa24.configurada()) {
    const { count, error } = await admin.from('contable_asientos').select('id', { count: 'exact', head: true }).like('origen_id', 'la_24:%')
    if (error) throw error
    if (count) {
      resumen.errores.push('Faltan las claves del Fudo de La 24 en este servidor: no se actualizó ningún asiento')
      return resumen
    }
  }
  const mesCompleto = hasta === ultimoDia(periodo)
  const enRango = (f: string) => f >= desde && f <= hasta

  const [plan, reglas] = await Promise.all([cargarPlan(admin), leerReglas(admin)])
  const faltan = new Faltantes()
  const usos = new Map<string, number>()
  const usar = (tipo: TipoRegla, clave: string) => usos.set(`${tipo}|${clave}`, (usos.get(`${tipo}|${clave}`) ?? 0) + 1)
  const items: Item[] = []
  /** Qué orígenes se leyeron bien: solo en esos se borran los asientos que ya no corresponden */
  const leidos = new Set<string>()

  /**
   * Cuenta de un medio de pago de Fudo: { id } | 'ignorar' | null (falta enseñar).
   * Los pagos a proveedores tienen su propia regla: las transferencias de los
   * clientes entran a un banco y las de los pagos salen de otro. Sin ella, un
   * pago usa la de los cobros solo si es una caja (el efectivo) o se ignora.
   */
  const cajas = new Set([plan.claves.caja_santa_fe, plan.claves.caja_la_24, plan.claves.caja_principal].filter(Boolean))
  const cuentaMedio = (uso: 'cobro' | 'pago', local: LocalFudo, medio: string, importe: number): { id: string } | 'ignorar' | null => {
    const claveCobro = `${local}:${normalizar(medio)}`
    let clave = claveCobro
    let r = reglas.medio_pago.get(claveCobro)
    if (uso === 'pago') {
      const propia = reglas.medio_pago.get(`${PREFIJO_PAGO}${claveCobro}`)
      const sirveLaDeCobros = r?.ignorar || (!!r?.cuenta_id && cajas.has(r.cuenta_id))
      if (propia || !sirveLaDeCobros) {
        clave = `${PREFIJO_PAGO}${claveCobro}`
        r = propia
      }
    }
    if (r?.ignorar) {
      usar('medio_pago', clave)
      return 'ignorar'
    }
    if (r?.cuenta_id) {
      usar('medio_pago', clave)
      return { id: r.cuenta_id }
    }
    faltan.add('medio_pago', clave, `${uso === 'pago' ? 'Pagos a proveedores con' : 'Cobros con'} ${medio} (${NOMBRE_LOCAL[local]})`, local, importe)
    return null
  }

  const locales: { local: LocalFudo; cuenta: typeof fudoLa24 | null }[] = [{ local: 'santa_fe', cuenta: null }]
  if (fudoLa24.configurada()) locales.push({ local: 'la_24', cuenta: fudoLa24 })

  // --- A. Ventas del día, por local y medio de pago ---------------------------
  await Promise.all(locales.map(async ({ local, cuenta }) => {
    try {
      const ventas = await ventasFudoDelMes(local, cuenta, periodo, !mesCompleto)
      const porDia = new Map<string, typeof ventas>()
      for (const v of ventas) if (enRango(v.dia)) porDia.set(v.dia, [...(porDia.get(v.dia) ?? []), v])
      for (const [dia, delDia] of porDia) {
        const renglones: RenglonAsiento[] = []
        const sinRegla: string[] = []
        const vendido = { salon: 0, take_away: 0, pedidosya: 0 }
        for (const [medio, porCanal] of cobradoPorMedio(delDia)) {
          const importe = r2(CANALES.reduce((n, c) => n + porCanal[c], 0))
          if (CANALES.every((c) => Math.abs(porCanal[c]) < 0.005)) continue
          const c = cuentaMedio('cobro', local, medio, importe)
          if (c === 'ignorar') continue
          if (!c) {
            sinRegla.push(medio)
            continue
          }
          renglones.push(importe > 0
            ? { cuenta: c, centro_costo: local, debe: importe, detalle: medio }
            : { cuenta: c, centro_costo: local, haber: -importe, detalle: medio })
          vendido.take_away += r2(porCanal.take_away)
          vendido.pedidosya += r2(porCanal.pedidosya)
          // El salón se lleva el resto: así las tres cuentas suman justo lo cobrado
          vendido.salon += importe - r2(porCanal.take_away) - r2(porCanal.pedidosya)
        }
        for (const canal of CANALES) {
          const importe = r2(vendido[canal])
          if (!importe) continue
          const cuenta = { clave: `ventas_${canal}` as const }
          renglones.push(importe > 0 ? { cuenta, centro_costo: local, haber: importe } : { cuenta, centro_costo: local, debe: -importe })
        }
        items.push({
          asiento: { fecha: dia, descripcion: `Ventas del día · ${NOMBRE_LOCAL[local]}`, origen: 'venta_dia', origen_id: `${local}:${dia}`, renglones },
          falta: sinRegla.length ? `Falta enseñar a qué cuenta va ${sinRegla.map((m) => `«${m}»`).join(', ')} de ${NOMBRE_LOCAL[local]}` : null,
        })
      }
      leidos.add(`venta_dia:${local}`)
    } catch (err) {
      resumen.errores.push(`Ventas de ${NOMBRE_LOCAL[local]}: ${err instanceof Error ? err.message : 'no se pudieron leer'}`)
    }
  }))

  // --- B. Gastos de Fudo y sus pagos (con el IVA de ARCA si la factura cruza) --
  try {
    const desdeFudo = sumarDias(primerDia, -150)
    const [fudo, compras, { decisiones }, coberturas] = await Promise.all([
      leerFudo(desdeFudo),
      leerCompras(admin, { periodos: [periodoAnt(periodo), periodo, periodoSig(periodo)] }),
      leerDecisiones(admin),
      leerCoberturas(admin),
    ])
    const leidosOk = fudo.filter((x) => !x.error)
    for (const x of fudo) if (x.error) resumen.errores.push(`Gastos de ${NOMBRE_LOCAL[x.local]}: ${x.error}`)
    const gastos = leidosOk.flatMap((x) => x.gastos)
    const ventana = (f: string) => f >= sumarDias(primerDia, -45) && f <= sumarDias(ultimoDia(periodo), 45)
    const cruce = cruzarCompras({
      compras,
      gastos: gastos.map((g) => g.gasto).filter((g) => ventana(g.fecha)),
      decisiones,
      compraDelMes: (c) => (c as typeof c & { periodo: string }).periodo === periodo,
      gastoDelMes: (g) => g.fecha.startsWith(periodo),
    })
    // IVA crédito de cada gasto: el de su factura de ARCA, repartido si son varios
    const ivaDe = new Map<string, { iva: number; cuit: string; comprobante: string }>()
    for (const c of cruce.cruzadas) {
      if (!daCredito(c.compra.tipo, c.compra.tipo_desc) || !c.compra.iva) continue
      const suma = c.gastos.reduce((s, g) => s + g.total, 0) || 1
      for (const g of c.gastos) {
        ivaDe.set(claveGasto(g), {
          iva: r2((c.compra.iva * signo(c.compra.tipo, c.compra.tipo_desc) * g.total) / suma),
          cuit: c.compra.doc_nro,
          comprobante: `${c.compra.tipo_desc} ${String(c.compra.punto_venta).padStart(4, '0')}-${String(c.compra.numero).padStart(8, '0')}`,
        })
      }
    }
    const cuitDeProveedor = (local: LocalFudo, proveedorId: string | null) => (proveedorId ? cruce.proveedores[`${local}:${proveedorId}`]?.cuit ?? null : null)

    for (const { gasto: g, conPagos } of gastos) {
      const sub = ivaDe.get(claveGasto(g))?.cuit ?? cuitDeProveedor(g.local, g.proveedorId) ?? g.proveedor ?? null
      // El gasto
      if (enRango(g.fecha) && Math.abs(g.total) >= 0.005) {
        const cat = normalizar(g.categoria ?? 'sin categoria')
        const r = reglas.categoria_gasto.get(cat)
        const iva = ivaDe.get(claveGasto(g))
        let falta: string | null = null
        const renglones: RenglonAsiento[] = []
        if (r?.ignorar) {
          usar('categoria_gasto', cat)
        } else {
          if (r?.cuenta_id) usar('categoria_gasto', cat)
          else {
            faltan.add('categoria_gasto', cat, g.categoria ?? 'Sin categoría', null, g.total)
            falta = `Falta enseñar a qué cuenta va la categoría «${g.categoria ?? 'sin categoría'}»`
          }
          const neto = r2(g.total - (iva?.iva ?? 0))
          if (r?.cuenta_id) renglones.push({ cuenta: { id: r.cuenta_id }, centro_costo: r.centro ?? g.local, debe: neto, detalle: g.descripcion?.slice(0, 120) ?? null })
          if (iva?.iva) renglones.push({ cuenta: { clave: 'iva_credito' }, centro_costo: g.local, debe: iva.iva, detalle: iva.comprobante })
          renglones.push({ cuenta: { clave: 'proveedores' }, centro_costo: g.local, haber: g.total, subcuenta: sub, detalle: g.proveedor })
          items.push({
            asiento: {
              fecha: g.fecha,
              descripcion: `${g.proveedor ?? 'Sin proveedor'} · ${g.categoria ?? 'sin categoría'}`,
              origen: 'factura_gasto',
              origen_id: claveGasto(g),
              comprobante: iva?.comprobante ?? ([g.tipo, g.numero].filter(Boolean).join(' ') || null),
              renglones,
            },
            falta,
          })
        }
      }
      // Sus pagos (los de este mes, aunque el gasto sea de antes). Pagado (todo
      // o en parte) con órdenes de pago: lo que Fudo sume después, hasta lo que
      // pagaron las órdenes, es el mismo pago, que ya tiene su asiento
      // (pago_proveedor o imputacion_anticipo)
      const cob = coberturas[claveGasto(g)]
      const conOrden = cob ? pagadoConOrden(cob) : 0
      const pagos = cob && conOrden > 0 ? pagosQueCuentan(conPagos.pagos, cob.pagadoAntes, conOrden) : conPagos.pagos
      for (const p of pagos) {
        if (!enRango(p.fecha) || Math.abs(p.importe) < 0.005) continue
        const c = cuentaMedio('pago', g.local, p.medio, p.importe)
        if (c === 'ignorar') continue
        items.push({
          asiento: {
            fecha: p.fecha,
            descripcion: `Pago a ${g.proveedor ?? 'proveedor'} · ${p.medio}`,
            origen: 'pago_gasto',
            origen_id: `${claveGasto(g)}:${p.fecha}:${r2(p.importe)}`,
            renglones: [
              { cuenta: { clave: 'proveedores' }, centro_costo: g.local, debe: p.importe, subcuenta: sub, detalle: g.proveedor },
              ...(c ? [{ cuenta: c, centro_costo: g.local, haber: p.importe, detalle: p.medio }] : []),
            ],
          },
          falta: c ? null : `Falta enseñar de qué cuenta salen los pagos con «${p.medio}» de ${NOMBRE_LOCAL[g.local]}`,
        })
      }
    }
    if (leidosOk.length === fudo.length) {
      leidos.add('factura_gasto')
      leidos.add('pago_gasto')
    }

    // --- E. Facturas de ARCA que no están en Fudo --------------------------------
    for (const c of cruce.faltanEnFudo) {
      if (!c.fecha.startsWith(periodo) || !enRango(c.fecha) || c.excluido) continue
      const s = signo(c.tipo, c.tipo_desc)
      const total = r2(c.total * s)
      const iva = daCredito(c.tipo, c.tipo_desc) ? r2(c.iva * s) : 0
      const r = reglas.cuit_proveedor.get(c.doc_nro)
      if (r?.ignorar) {
        usar('cuit_proveedor', c.doc_nro)
        continue
      }
      if (r?.cuenta_id) usar('cuit_proveedor', c.doc_nro)
      else faltan.add('cuit_proveedor', c.doc_nro, `${c.denominacion ?? c.doc_nro} (CUIT ${c.doc_nro})`, null, total)
      const lado = (n: number, cuenta: RenglonAsiento['cuenta'], debe: boolean, extra: Partial<RenglonAsiento> = {}): RenglonAsiento =>
        (n >= 0) === debe ? { cuenta, centro_costo: r?.centro ?? 'administracion', debe: Math.abs(n), ...extra } : { cuenta, centro_costo: r?.centro ?? 'administracion', haber: Math.abs(n), ...extra }
      const renglones: RenglonAsiento[] = []
      if (r?.cuenta_id) renglones.push(lado(r2(total - iva), { id: r.cuenta_id }, true))
      if (iva) renglones.push(lado(iva, { clave: 'iva_credito' }, true))
      renglones.push(lado(total, { clave: 'proveedores' }, false, { subcuenta: c.doc_nro, detalle: c.denominacion }))
      items.push({
        asiento: {
          fecha: c.fecha,
          descripcion: `${c.denominacion ?? c.doc_nro} · factura de ARCA`,
          origen: 'compra_arca',
          origen_id: String(c.id),
          comprobante: `${c.tipo_desc} ${String(c.punto_venta).padStart(4, '0')}-${String(c.numero).padStart(8, '0')}`,
          renglones,
        },
        falta: r?.cuenta_id ? null : `Falta enseñar a qué cuenta van las facturas de ${c.denominacion ?? c.doc_nro}`,
      })
    }
    if (leidosOk.length === fudo.length) leidos.add('compra_arca')
  } catch (err) {
    resumen.errores.push(`Gastos y facturas: ${err instanceof Error ? err.message : 'no se pudieron leer'}`)
  }

  // --- C. Pagos de Cuentas corrientes y cheques debitados ----------------------
  try {
    const { manuales, sinTabla } = await leerGuardados(admin)
    if (!sinTabla) {
      // De los pagos de órdenes con anticipo, qué parte va a Anticipos a proveedores
      const anticipos = await leerAnticipos(admin)
      const anticipoDe: Record<string, number> = {}
      for (const [ordenId, importe] of Object.entries(anticipos)) {
        Object.assign(anticipoDe, repartirAnticipo(manuales.filter((m) => m.tipo === 'pago' && m.orden_id === ordenId), importe))
      }
      for (const m of manuales) {
        if (m.tipo !== 'pago') continue
        const banco = m.cuenta ? BANCO_DE[normalizar(m.cuenta)] : undefined
        if (enRango(m.fecha)) {
          const anticipo = Math.min(anticipoDe[m.id] ?? 0, m.importe)
          const aProveedores = Math.round((m.importe - anticipo) * 100) / 100
          let haber: RenglonAsiento['cuenta'] | null = null
          if (m.medio === 'cheque' || m.medio === 'echeq') haber = { clave: 'cheques_diferidos' }
          else if (m.medio === 'efectivo') haber = { clave: 'caja_principal' }
          else if (m.medio === 'transferencia' && banco) haber = { clave: banco }
          if (!haber) faltan.add('medio_pago', `cuentas_corrientes:${m.medio ?? 'sin medio'}:${normalizar(m.cuenta ?? '')}`, `Pago a proveedor por ${m.medio ?? 'sin medio'}${m.cuenta ? ` (${m.cuenta})` : ' sin banco'}`, null, m.importe)
          items.push({
            asiento: {
              fecha: m.fecha,
              descripcion: `${anticipo > 0 && aProveedores < 0.005 ? 'Anticipo' : 'Pago'} a proveedor (CUIT ${m.cuit})${m.medio ? ` · ${m.medio}` : ''}`,
              origen: 'pago_proveedor',
              origen_id: m.id,
              comprobante: m.numero,
              renglones: [
                ...(aProveedores > 0.005 ? [{ cuenta: { clave: 'proveedores' } as RenglonAsiento['cuenta'], centro_costo: 'administracion', debe: aProveedores, subcuenta: m.cuit }] : []),
                ...(anticipo > 0 ? [{ cuenta: { clave: 'anticipos_proveedores' } as RenglonAsiento['cuenta'], centro_costo: 'administracion', debe: anticipo, subcuenta: m.cuit, detalle: 'Anticipo sin factura' }] : []),
                ...(haber ? [{ cuenta: haber, centro_costo: 'administracion', haber: m.importe, detalle: m.cuenta ?? m.medio }] : []),
              ],
            },
            falta: haber ? null : 'Falta el banco del pago: completalo en Cuentas corrientes',
          })
        }
        if ((m.medio === 'cheque' || m.medio === 'echeq') && m.cheque_estado === 'debitado' && m.cheque_debitado_el && enRango(m.cheque_debitado_el)) {
          items.push({
            asiento: {
              fecha: m.cheque_debitado_el,
              descripcion: `Débito de cheque ${m.numero ?? ''} (CUIT ${m.cuit})`.replace('  ', ' '),
              origen: 'debito_cheque',
              origen_id: m.id,
              comprobante: m.numero,
              renglones: [
                { cuenta: { clave: 'cheques_diferidos' }, centro_costo: 'administracion', debe: m.importe, subcuenta: m.cuit },
                ...(banco ? [{ cuenta: { clave: banco } as RenglonAsiento['cuenta'], centro_costo: 'administracion', haber: m.importe }] : []),
              ],
            },
            falta: banco ? null : 'Falta el banco del cheque: completalo en Cheques',
          })
        }
      }
      leidos.add('pago_proveedor')
      leidos.add('debito_cheque')
    }
    // Anticipos aplicados a facturas: el anticipo se da de baja contra Proveedores
    for (const o of await leerAnticiposAplicados(admin)) {
      if (!enRango(o.fecha)) continue
      items.push({
        asiento: {
          fecha: o.fecha,
          descripcion: `Anticipo aplicado a facturas (CUIT ${o.cuit}) · orden de pago N° ${o.numero}`,
          origen: 'imputacion_anticipo',
          origen_id: o.id,
          comprobante: `OP ${o.numero}`,
          renglones: [
            { cuenta: { clave: 'proveedores' }, centro_costo: 'administracion', debe: o.importe, subcuenta: o.cuit },
            { cuenta: { clave: 'anticipos_proveedores' }, centro_costo: 'administracion', haber: o.importe, subcuenta: o.cuit, detalle: 'Anticipo aplicado' },
          ],
        },
        falta: null,
      })
    }
    leidos.add('imputacion_anticipo')
  } catch (err) {
    resumen.errores.push(`Cuentas corrientes: ${err instanceof Error ? err.message : 'no se pudieron leer'}`)
  }

  // --- D. IVA débito de lo facturado (mes completo y con ARCA cargado) ---------
  if (mesCompleto) {
    try {
      const emitidos = (await leerComprobantes(admin, periodo, 'ventas')).filter((c) => c.excluido == null)
      const porLocal = new Map<string, number>()
      for (const c of emitidos) {
        const local = (Object.entries(PV_DE_LOCAL).find(([, pv]) => pv === c.punto_venta)?.[0] ?? 'administracion') as string
        porLocal.set(local, r2((porLocal.get(local) ?? 0) + Number(c.iva) * signo(c.tipo, c.tipo_desc)))
      }
      const renglones: RenglonAsiento[] = []
      for (const [local, iva] of porLocal) {
        if (iva <= 0) continue
        renglones.push({ cuenta: { clave: 'ventas_salon' }, centro_costo: local, debe: iva, detalle: 'IVA incluido en las ventas del mes' })
        renglones.push({ cuenta: { clave: 'iva_debito' }, centro_costo: local, haber: iva, detalle: 'Comprobantes emitidos en ARCA' })
      }
      if (renglones.length) {
        items.push({ asiento: { fecha: ultimoDia(periodo), descripcion: 'IVA débito de las ventas facturadas del mes', origen: 'iva_ventas', origen_id: periodo, renglones }, falta: null })
      }
      if (emitidos.length) leidos.add('iva_ventas')
    } catch (err) {
      resumen.errores.push(`IVA de ventas: ${err instanceof Error ? err.message : 'no se pudo leer'}`)
    }
  }

  // --- Grabar -------------------------------------------------------------------
  const { data: previos, error: errPrevios } = await admin
    .from('contable_asientos')
    .select('id, origen, origen_id, huella')
    .in('origen', ORIGENES_AUTOMATICOS as unknown as string[])
    .gte('fecha', desde)
    .lte('fecha', hasta)
    .limit(20000)
  if (errPrevios) throw errPrevios
  const existentes = new Map(((previos ?? []) as { id: string; origen: string; origen_id: string | null; huella: string | null }[]).map((a) => [`${a.origen}|${a.origen_id}`, a]))
  const vistos = new Set<string>()
  const { data: pend } = await admin
    .from('contable_sin_imputar')
    .select('id, origen, origen_id')
    .in('origen', ORIGENES_AUTOMATICOS as unknown as string[])
    .gte('fecha', desde)
    .lte('fecha', hasta)
    .limit(20000)
  const pendientes = new Map(((pend ?? []) as { id: number; origen: string; origen_id: string }[]).map((p) => [`${p.origen}|${p.origen_id}`, p.id]))

  for (const it of items) {
    if (!it.falta && it.asiento.renglones.length < 2) continue
    const a = { ...it.asiento, usuario: opciones.usuario ?? null }
    const k = `${a.origen}|${a.origen_id}`
    vistos.add(k)
    if (it.falta) {
      await admin.from('contable_sin_imputar').upsert(
        { origen: a.origen, origen_id: a.origen_id, fecha: a.fecha, motivo: it.falta, datos: a },
        { onConflict: 'origen,origen_id' },
      )
      const viejo = existentes.get(k)
      if (viejo) {
        await admin.from('contable_asientos').delete().eq('id', viejo.id)
        resumen.borrados++
      }
      pendientes.delete(k)
      resumen.sinImputar++
      continue
    }
    a.huella = huella(a)
    if (existentes.get(k)?.huella === a.huella) {
      resumen.sinCambios++
      if (pendientes.has(k)) await admin.from('contable_sin_imputar').delete().eq('id', pendientes.get(k)!)
      pendientes.delete(k)
      continue
    }
    const r = await registrarAsiento(admin, a, plan)
    pendientes.delete(k)
    if (r.ok) resumen.grabados++
    else resumen.sinImputar++
  }

  // Lo que ya no está en el origen (un gasto borrado en Fudo): se borra su asiento
  const grupoDe = (origen: string, origenId: string | null) =>
    origen === 'venta_dia' ? `venta_dia:${(origenId ?? '').split(':')[0]}` : origen
  for (const [k, a] of existentes) {
    if (vistos.has(k) || !leidos.has(grupoDe(a.origen, a.origen_id))) continue
    await admin.from('contable_asientos').delete().eq('id', a.id)
    resumen.borrados++
  }
  // Y lo que esperaba en «Sin imputar» y ya no existe
  for (const [k, id] of pendientes) {
    const [origen, ...resto] = k.split('|')
    if (!vistos.has(k) && leidos.has(grupoDe(origen, resto.join('|')))) await admin.from('contable_sin_imputar').delete().eq('id', id)
  }

  resumen.faltan = faltan.lista()
  await contarUsos(admin, usos).catch(() => {})
  await admin.from('contable_corridas').insert({ tipo: 'generar', periodo: primerDia, resultado: resumen, hecho_por: opciones.usuario ?? null })
  return resumen
}
