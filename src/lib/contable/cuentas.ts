import { infoTipo, r2 } from '@/lib/iva/reglas'
import { NOMBRE_LOCAL, nombreParecido, type CompraArca, type LocalFudo } from './cruce'
import { estadoFactura, pagadoConOrden, pagosQueCuentan, type Cobertura, type EstadoOrden } from './ordenes'

// ---------------------------------------------------------------------------
// Cuentas corrientes de proveedores (Joaquín, 10/12)
// ---------------------------------------------------------------------------
// Arrancan el 1/12/2026 con el saldo al 30/11. De ahí en adelante, por CUIT:
//   + las compras cargadas en Fudo (cada gasto es una factura: todo se carga
//     en Fudo). Así el saldo coincide con Fudo y cada peso tiene su factura.
//     Si el proveedor no tiene gastos en Fudo, las facturas y notas de débito
//     de ARCA (Mis Comprobantes Recibidos). Con Fudo, ARCA queda de control:
//     las facturas de ARCA que no están en Fudo se listan aparte, sin sumar.
//   − notas de crédito de ARCA
//   − pagos de Fudo (los dos locales). En Fudo, un gasto «a cuenta corriente»
//     tiene un pago con el medio «Cta. Cte.»: eso es deuda, no plata que salió.
//     Cuando se paga (orden de pago), Fudo lo cambia por el pago real.
//   − pagos cargados en la app (cheques de ICBC, transferencias directas) y
//     los de las órdenes de pago. De una factura de Fudo pagada con orden, no
//     cuentan los pagos que se carguen después en Fudo: son el mismo pago.
//   ± ajustes
// Saldo al 30/11: el que se cargó conciliado con el proveedor o, si no se
// cargó, el que sale de Fudo: lo que a esa fecha estaba comprado y sin pagar,
// gasto por gasto (13/12: sin cargar daba «a favor» lo que se pagó en
// diciembre de facturas de noviembre).
// Fudo no tiene el CUIT de los proveedores: cada proveedor de Fudo se une a un
// CUIT por lo que aprendió el cruce de compras (lib/contable/cruce) o a mano.
// Sin base de datos: recibe todo y devuelve las cuentas.
// ---------------------------------------------------------------------------

/** Día del saldo inicial si no se cargó otro (las cuentas arrancan el 1/12/2026) */
export const SALDO_AL_INICIAL = '2026-11-30'

export const MEDIOS = { transferencia: 'Transferencia', cheque: 'Cheque', echeq: 'E-cheq', efectivo: 'Efectivo', otro: 'Otro' } as const
export type MedioPago = keyof typeof MEDIOS
export const esCheque = (medio: string | null | undefined): medio is 'cheque' | 'echeq' => medio === 'cheque' || medio === 'echeq'

/** Estado de un cheque emitido (lib/contable/cheques) */
export type EstadoCheque = 'pendiente' | 'debitado' | 'anulado'

/** contable_proveedores */
export type ProveedorGuardado = {
  cuit: string
  nombre: string
  en_cuenta_corriente: boolean
  saldo_inicial: number | null
  saldo_al: string
  fudo_vinculados: string[]
  fudo_excluidos: string[]
  nota: string | null
}

/** contable_movimientos: lo que no pasa por Fudo */
export type MovimientoManual = {
  id: string
  cuit: string
  tipo: 'pago' | 'ajuste'
  fecha: string
  importe: number
  medio: MedioPago | null
  cuenta: string | null
  numero: string | null
  fecha_cobro: string | null
  nota: string | null
  /** Solo los cheques y e-cheq */
  cheque_estado: EstadoCheque | null
  cheque_debitado_el: string | null
  cheque_motivo: string | null
  /** Es un pago de una orden de pago: se deshace desde la orden */
  orden_id: string | null
}

/** Un gasto de Fudo con sus pagos reales (sin la «Cta. Cte.») */
export type GastoConPagos = {
  local: LocalFudo
  id: string
  proveedorId: string | null
  proveedor: string | null
  /** Día de la compra */
  fecha: string
  numero: string | null
  total: number
  pagos: { fecha: string; importe: number; medio: string }[]
  /** Fudo lo da como impago: falta pagar todo o una parte */
  sinPagar: boolean
}

export type Movimiento = {
  clave: string
  fecha: string
  tipo: 'factura' | 'nota_debito' | 'nota_credito' | 'compra_fudo' | 'pago_fudo' | 'pago' | 'ajuste'
  detalle: string
  /** Sube lo que se le debe */
  debe: number
  /** Baja lo que se le debe */
  haber: number
  /** Saldo después de este movimiento */
  saldo: number
  origen: 'arca' | 'fudo' | 'app'
  /** Cargado en la app: se puede borrar */
  movimientoId?: string
  /** Cheque anulado o rechazado: no cuenta; el importe que tenía */
  importeAnulado?: number
  /** Pago de una orden de pago: no se borra desde acá */
  deOrden?: boolean
}

export type VinculoFudo = { clave: string; local: LocalFudo; nombre: string | null; origen: 'aprendido' | 'manual' }

export type CuentaProveedor = {
  cuit: string
  nombre: string
  /** Tiene fila en contable_proveedores */
  guardado: boolean
  enCuentaCorriente: boolean
  saldoInicial: number | null
  /** De dónde sale el saldo inicial: cargado a mano (conciliado), calculado con Fudo, o falta */
  saldoInicialOrigen: 'cargado' | 'fudo' | 'falta'
  /** Lo que da Fudo al día del saldo inicial (comprado y sin pagar a esa fecha), para comparar */
  saldoInicialFudo: number | null
  /** De dónde salen las compras: los gastos de Fudo o las facturas de ARCA */
  fuenteCompras: 'fudo' | 'arca'
  saldoAl: string
  nota: string | null
  debe: number
  haber: number
  /** Lo que se le debe hoy (negativo: pagado de más / a favor) */
  saldo: number
  ultimoMovimiento: string | null
  fudo: VinculoFudo[]
  /** Gastos que Fudo tiene en cuenta corriente sin pagar (cualquier fecha): lo que falta de cada uno */
  sinPagarFudo: { cantidad: number; total: number }
  /** Pagados con orden de pago que Fudo sigue teniendo en cuenta corriente (no suman arriba) */
  pagadasConOrden: { cantidad: number; total: number }
}

export type GastoSinPagar = {
  local: LocalFudo
  id: string
  fecha: string
  numero: string | null
  total: number
  /** Lo que ya está pagado: pagos reales de Fudo (sin la «Cta. Cte.») y órdenes de pago pagadas */
  pagado?: number
  /** Lo que se le debe de este gasto */
  debe?: number
  /** Lo que Fudo tiene pagado hoy (todos sus pagos reales) */
  pagadoFudo?: number
  /** Lo que se puede poner en una orden nueva (lo que se debe menos lo que ya está en órdenes sin pagar) */
  pendiente?: number
  /** Está en una orden de pago sin pagar */
  orden?: { numero: number; estado: EstadoOrden; importe: number } | null
}

/** Un gasto de Fudo que al día del saldo inicial estaba sin pagar (o pagado en parte) */
export type PendienteAlCorte = GastoSinPagar & { pagado: number; pendiente: number; pagadoDespues: string | null }

/** Factura de ARCA que no está en Fudo (solo control: no suma) */
export type ArcaSinFudo = { fecha: string; detalle: string; total: number }

export type DetalleCuenta = CuentaProveedor & {
  movimientos: Movimiento[]
  gastosSinPagar: GastoSinPagar[]
  /** Cómo se arma el saldo inicial con Fudo: gasto por gasto */
  pendientesAlCorte: PendienteAlCorte[]
  /** Facturas de ARCA posteriores al saldo inicial que no están en Fudo */
  arcaSinFudo: ArcaSinFudo[]
  /** Proveedores de Fudo que se pueden unir a este CUIT (los parecidos primero) */
  fudoParaVincular: { clave: string; local: LocalFudo; nombre: string; parecido: boolean }[]
  /** Gastos de Fudo que están en órdenes de pago: lo que Fudo sumó de pagos después de la primera orden, lo que pagaron las órdenes y si sigue en cuenta corriente */
  fudoEnOrden: Record<string, { despues: number; conOrden: number; sinPagar: boolean }>
}

const claveProveedor = (g: Pick<GastoConPagos, 'local' | 'proveedorId'>) => (g.proveedorId ? `${g.local}:${g.proveedorId}` : null)
const claveGasto = (g: Pick<GastoConPagos, 'local' | 'id'>) => `${g.local}:${g.id}`

export function armarCuentas(p: {
  guardados: ProveedorGuardado[]
  manuales: MovimientoManual[]
  /** Compras de ARCA (y las cargadas a mano en IVA) desde el día del saldo inicial más viejo */
  compras: CompraArca[]
  gastos: GastoConPagos[]
  /** Proveedor de Fudo (local:id) → CUIT, aprendido del cruce de compras */
  aprendidos: Record<string, string>
  /** Gasto de Fudo (local:id) → CUIT de la compra de ARCA con la que cruzó */
  cuitPorGasto: Record<string, string>
  /** Compras de ARCA (id) que cruzaron con un gasto de Fudo */
  comprasCruzadas?: string[]
  /** Gastos de Fudo (local:id) que están en una orden de pago no anulada */
  coberturas?: Record<string, Cobertura>
}): { cuentas: CuentaProveedor[]; detalle: (cuit: string) => DetalleCuenta | null } {
  const guardado = new Map(p.guardados.map((g) => [g.cuit, g]))

  // 1. Qué proveedor de Fudo es qué CUIT: lo aprendido, menos lo que una
  //    persona sacó, más lo que unió a mano (a mano gana)
  const cuitDe = new Map<string, { cuit: string; origen: VinculoFudo['origen'] }>()
  for (const [clave, cuit] of Object.entries(p.aprendidos)) cuitDe.set(clave, { cuit, origen: 'aprendido' })
  for (const g of p.guardados) {
    for (const clave of g.fudo_excluidos) if (cuitDe.get(clave)?.cuit === g.cuit) cuitDe.delete(clave)
  }
  for (const g of p.guardados) for (const clave of g.fudo_vinculados) cuitDe.set(clave, { cuit: g.cuit, origen: 'manual' })

  const nombreFudo = new Map<string, string>()
  for (const g of p.gastos) {
    const k = claveProveedor(g)
    if (k && g.proveedor && !nombreFudo.has(k)) nombreFudo.set(k, g.proveedor)
  }
  const nombreArca = new Map<string, string>()
  for (const c of p.compras) if (c.denominacion && !nombreArca.has(c.doc_nro)) nombreArca.set(c.doc_nro, c.denominacion)

  /** CUIT de un gasto: por su proveedor de Fudo o, si no, por la compra con la que cruzó */
  const cuitDeGasto = (g: GastoConPagos) => {
    const k = claveProveedor(g)
    return (k ? cuitDe.get(k)?.cuit : undefined) ?? p.cuitPorGasto[claveGasto(g)] ?? null
  }

  const saldoAl = (cuit: string) => guardado.get(cuit)?.saldo_al ?? SALDO_AL_INICIAL

  // 2. Los movimientos de cada CUIT, después del día de su saldo inicial
  const movs = new Map<string, Omit<Movimiento, 'saldo'>[]>()
  const agregar = (cuit: string, m: Omit<Movimiento, 'saldo'>) => {
    const lista = movs.get(cuit) ?? []
    lista.push(m)
    movs.set(cuit, lista)
  }

  // Qué CUIT tiene compras en Fudo: esos toman las compras de Fudo y ARCA queda de control
  const conFudo = new Set<string>()
  for (const g of p.gastos) {
    const cuit = cuitDeGasto(g)
    if (cuit) conFudo.add(cuit)
  }
  const cruzadas = new Set(p.comprasCruzadas ?? [])
  const arcaSinFudo = new Map<string, ArcaSinFudo[]>()

  for (const c of p.compras) {
    if (c.excluido === 'par' || c.excluido === 'cero' || c.fecha <= saldoAl(c.doc_nro)) continue
    const clase = infoTipo(c.tipo, c.tipo_desc).clase
    const nro = `${String(c.punto_venta).padStart(4, '0')}-${String(c.numero).padStart(8, '0')}`
    const detalle = `${c.tipo_desc} ${nro}${c.origen === 'manual' ? ' (cargada a mano en IVA)' : ''}`
    // Con Fudo, las facturas salen de Fudo: la de ARCA es control (las notas de crédito sí bajan la deuda)
    if (clase !== 'nc' && conFudo.has(c.doc_nro)) {
      if (!cruzadas.has(String(c.id))) arcaSinFudo.set(c.doc_nro, [...(arcaSinFudo.get(c.doc_nro) ?? []), { fecha: c.fecha, detalle, total: c.total }])
      continue
    }
    agregar(c.doc_nro, {
      clave: `arca:${c.id}`,
      fecha: c.fecha,
      tipo: clase === 'nc' ? 'nota_credito' : clase === 'nd' ? 'nota_debito' : 'factura',
      detalle,
      debe: clase === 'nc' ? 0 : c.total,
      haber: clase === 'nc' ? c.total : 0,
      origen: 'arca',
    })
  }

  const sinPagar = new Map<string, GastoSinPagar[]>()
  const conOrden = new Map<string, GastoSinPagar[]>()
  const enOrden = new Map<string, Record<string, { despues: number; conOrden: number; sinPagar: boolean }>>()
  const alCorte = new Map<string, PendienteAlCorte[]>()
  const dm0 = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`
  for (const gasto of p.gastos) {
    const cuit = cuitDeGasto(gasto)
    if (!cuit) continue
    const cob = p.coberturas?.[claveGasto(gasto)]
    const pagadoFudo = r2(gasto.pagos.reduce((s2, x) => s2 + x.importe, 0))
    const pagadoOrden = cob ? pagadoConOrden(cob) : 0
    const est = estadoFactura(gasto.total, pagadoFudo, cob)
    if (cob) enOrden.set(cuit, { ...(enOrden.get(cuit) ?? {}), [claveGasto(gasto)]: { despues: est.despues, conOrden: pagadoOrden, sinPagar: gasto.sinPagar } })
    // Pagada (toda o en parte) con órdenes: lo que Fudo sume después hasta lo
    // que pagaron las órdenes es el mismo pago; los pagos de la orden ya están
    // en la cuenta (los carga la orden)
    const g = cob && pagadoOrden > 0 ? { ...gasto, pagos: pagosQueCuentan(gasto.pagos, cob.pagadoAntes, pagadoOrden) } : gasto
    const base = { local: g.local, id: g.id, fecha: g.fecha, numero: g.numero, total: g.total }
    if (g.sinPagar) {
      const abierta = cob?.ordenes.find((o) => o.estado !== 'pagada')
      const debe = r2(Math.max(0, g.total - est.pagado))
      const x: GastoSinPagar = { ...base, pagado: est.pagado, debe, pagadoFudo, pendiente: est.pendiente, orden: abierta ? { numero: abierta.numero, estado: abierta.estado, importe: abierta.importe } : null }
      if (pagadoOrden > 0 && debe <= 0.009) conOrden.set(cuit, [...(conOrden.get(cuit) ?? []), x])
      else sinPagar.set(cuit, [...(sinPagar.get(cuit) ?? []), x])
    }
    const corte = saldoAl(cuit)
    const ref = `gasto #${g.id}${g.numero ? ` · factura ${g.numero}` : ''}`
    if (g.fecha <= corte) {
      // Comprado antes del corte: lo que seguía sin pagar ese día es parte del saldo inicial
      const pagado = r2(g.pagos.filter((x) => x.fecha <= corte).reduce((s2, x) => s2 + x.importe, 0))
      const pendiente = r2(g.total - pagado)
      if (pendiente > 0.009) {
        const despues = g.pagos.filter((x) => x.fecha > corte).map((x) => x.fecha).sort()
        alCorte.set(cuit, [...(alCorte.get(cuit) ?? []), { ...base, pagado, pendiente, pagadoDespues: despues.at(-1) ?? null }])
      }
    } else {
      agregar(cuit, {
        clave: `fudo:${claveGasto(g)}:compra`,
        fecha: g.fecha,
        tipo: 'compra_fudo',
        detalle: `Compra en Fudo ${NOMBRE_LOCAL[g.local]} · ${ref}${g.sinPagar ? ' · sin pagar' : ''}`,
        debe: g.total,
        haber: 0,
        origen: 'fudo',
      })
    }
    g.pagos.forEach((pago, i) => {
      if (pago.fecha <= saldoAl(cuit)) return
      agregar(cuit, {
        clave: `fudo:${claveGasto(g)}:${i}`,
        fecha: pago.fecha,
        tipo: 'pago_fudo',
        detalle: `Pago en Fudo ${NOMBRE_LOCAL[g.local]} · ${pago.medio} · ${ref} (comprado el ${dm0(g.fecha)})`,
        debe: 0,
        haber: pago.importe,
        origen: 'fudo',
      })
    })
  }

  const dm = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`
  for (const m of p.manuales) {
    // Lo de antes del saldo inicial ya está adentro (los cheques viejos se cargan solo para el control)
    if (m.fecha <= saldoAl(m.cuit)) continue
    const anulado = m.cheque_estado === 'anulado'
    const estado = !esCheque(m.medio)
      ? null
      : anulado
        ? `ANULADO${m.cheque_motivo ? `: ${m.cheque_motivo}` : ''}`
        : m.cheque_estado === 'debitado' && m.cheque_debitado_el
          ? `debitado el ${dm(m.cheque_debitado_el)}`
          : m.fecha_cobro ? `se debita desde el ${dm(m.fecha_cobro)}` : 'por debitar'
    const partes = [m.medio ? MEDIOS[m.medio] : null, m.cuenta, m.numero ? `N° ${m.numero}` : null, estado, m.nota].filter(Boolean)
    agregar(m.cuit, {
      clave: `app:${m.id}`,
      fecha: m.fecha,
      tipo: m.tipo,
      detalle: `${m.tipo === 'pago' ? 'Pago' : 'Ajuste'}${partes.length ? ` · ${partes.join(' · ')}` : ''}`,
      debe: !anulado && m.tipo === 'ajuste' && m.importe > 0 ? m.importe : 0,
      haber: anulado ? 0 : m.tipo === 'pago' ? m.importe : m.importe < 0 ? -m.importe : 0,
      origen: 'app',
      movimientoId: m.id,
      ...(anulado ? { importeAnulado: m.importe } : {}),
      ...(m.orden_id ? { deOrden: true } : {}),
    })
  }

  // 3. Las cuentas: los guardados y todo CUIT con algún movimiento
  const vinculos = new Map<string, VinculoFudo[]>()
  for (const [clave, v] of cuitDe) {
    const local = clave.split(':')[0] as LocalFudo
    vinculos.set(v.cuit, [...(vinculos.get(v.cuit) ?? []), { clave, local, nombre: nombreFudo.get(clave) ?? null, origen: v.origen }])
  }

  const orden: Record<Movimiento['tipo'], number> = { factura: 0, nota_debito: 0, compra_fudo: 0, ajuste: 1, nota_credito: 2, pago_fudo: 3, pago: 3 }
  const armar = (cuit: string): { cuenta: CuentaProveedor; movimientos: Movimiento[] } => {
    const g = guardado.get(cuit)
    const fuenteCompras: CuentaProveedor['fuenteCompras'] = conFudo.has(cuit) ? 'fudo' : 'arca'
    const pendientes = alCorte.get(cuit) ?? []
    const inicialFudo = fuenteCompras === 'fudo' ? r2(pendientes.reduce((s2, x) => s2 + x.pendiente, 0)) : null
    const cargado = g?.saldo_inicial ?? null
    const inicial = cargado ?? inicialFudo
    const saldoInicialOrigen: CuentaProveedor['saldoInicialOrigen'] = cargado != null ? 'cargado' : inicialFudo != null ? 'fudo' : 'falta'
    let saldo = inicial ?? 0
    const movimientos = (movs.get(cuit) ?? [])
      .sort((a, b) => a.fecha.localeCompare(b.fecha) || orden[a.tipo] - orden[b.tipo])
      .map((m) => {
        saldo = r2(saldo + m.debe - m.haber)
        return { ...m, saldo }
      })
    const sp = sinPagar.get(cuit) ?? []
    const po = conOrden.get(cuit) ?? []
    return {
      cuenta: {
        cuit,
        nombre: g?.nombre ?? nombreArca.get(cuit) ?? vinculos.get(cuit)?.[0]?.nombre ?? cuit,
        guardado: !!g,
        enCuentaCorriente: g?.en_cuenta_corriente ?? false,
        saldoInicial: inicial,
        saldoInicialOrigen,
        saldoInicialFudo: inicialFudo,
        fuenteCompras,
        saldoAl: saldoAl(cuit),
        nota: g?.nota ?? null,
        debe: r2(movimientos.reduce((s, m) => s + m.debe, 0)),
        haber: r2(movimientos.reduce((s, m) => s + m.haber, 0)),
        saldo: r2(saldo),
        ultimoMovimiento: movimientos.at(-1)?.fecha ?? null,
        fudo: vinculos.get(cuit) ?? [],
        sinPagarFudo: { cantidad: sp.length, total: r2(sp.reduce((s, x) => s + (x.debe ?? x.total), 0)) },
        pagadasConOrden: { cantidad: po.length, total: r2(po.reduce((s, x) => s + x.total, 0)) },
      },
      movimientos,
    }
  }

  const cuits = new Set<string>([...guardado.keys(), ...movs.keys()])
  const cuentas = [...cuits].map((c) => armar(c).cuenta)

  const detalle = (cuit: string): DetalleCuenta | null => {
    if (!/^\d{11}$/.test(cuit)) return null
    const { cuenta, movimientos } = armar(cuit)
    if (!cuenta.guardado && !movimientos.length && !cuenta.fudo.length) {
      // Un CUIT de ARCA sin movimientos desde el inicio: igual se puede abrir para cargar el saldo
      if (!nombreArca.has(cuit)) return null
    }
    const unidos = new Set(cuitDe.keys())
    const fudoParaVincular = [...nombreFudo]
      .filter(([clave]) => !unidos.has(clave))
      .map(([clave, nombre]) => ({ clave, local: clave.split(':')[0] as LocalFudo, nombre, parecido: nombreParecido(nombre, cuenta.nombre) }))
      .sort((a, b) => Number(b.parecido) - Number(a.parecido) || a.nombre.localeCompare(b.nombre, 'es'))
    return {
      ...cuenta,
      movimientos,
      gastosSinPagar: (sinPagar.get(cuit) ?? []).sort((a, b) => a.fecha.localeCompare(b.fecha)),
      pendientesAlCorte: (alCorte.get(cuit) ?? []).sort((a, b) => a.fecha.localeCompare(b.fecha)),
      arcaSinFudo: (arcaSinFudo.get(cuit) ?? []).sort((a, b) => a.fecha.localeCompare(b.fecha)),
      fudoParaVincular,
      fudoEnOrden: enOrden.get(cuit) ?? {},
    }
  }

  return { cuentas, detalle }
}

/** GET /api/contable/cuentas */
export type CuentasRespuesta = {
  disponible: true
  /** Los que se llevan en cuenta corriente */
  cuentas: CuentaProveedor[]
  /** El resto de los proveedores con movimientos desde el inicio (para agregar) */
  otros: CuentaProveedor[]
  /** Todos los proveedores de ARCA de los últimos meses, para buscar y agregar */
  conocidos: { cuit: string; nombre: string }[]
  /** Última fecha de las facturas de ARCA cargadas (en IVA) */
  arcaHasta: string | null
  locales: LocalFudo[]
  fudoError: string | null
  sinTabla: boolean
}

/** GET /api/contable/cuentas/[cuit] */
export type DetalleRespuesta = {
  disponible: true
  cuenta: DetalleCuenta
  arcaHasta: string | null
  locales: LocalFudo[]
  fudoError: string | null
  sinTabla: boolean
}
