import { codigoPadre, compararCodigos, diaAnterior, r2, type CentroCosto, type Cuenta, type SaldoNormal } from './plan'

// ---------------------------------------------------------------------------
// Contabilidad · sumas y saldos y libro mayor (Matías, 16/12)
// ---------------------------------------------------------------------------
// Las cuentas de los dos reportes, sin nada del servidor: los usan las
// pantallas y los Excel, así muestran siempre lo mismo.
//
// Los saldos se guardan como debe − haber: positivo es deudor, negativo es
// acreedor. Recién al mostrarlos se les pone la D o la A.
// ---------------------------------------------------------------------------

const FECHA = /^\d{4}-\d{2}-\d{2}$/

/** AAAA-MM-DD que existe de verdad (el 31/02 no) */
export function fechaValida(f: string | null | undefined): f is string {
  if (!f || !FECHA.test(f)) return false
  const t = Date.parse(`${f}T12:00:00Z`)
  return !Number.isNaN(t) && new Date(t).toISOString().slice(0, 10) === f
}

/** Lo que suma cada cuenta en cada centro (contable_sumas) */
export type SumaCuenta = { cuenta_id: string; centro_costo: string; debe: number; haber: number }

export type CuentaReporte = Pick<Cuenta, 'id' | 'codigo' | 'nombre' | 'nivel' | 'saldo_normal' | 'imputable'>

/** Lo que hace que los números todavía no sean definitivos */
export type AvisosReporte = {
  /** Movimientos sin imputar hasta la última fecha pedida */
  sinImputar: number
  /** Falta registrar los saldos iniciales */
  faltaApertura: boolean
}

export type SumasRespuesta = {
  disponible: true
  desde: string
  hasta: string
  fechaArranque: string
  cuentas: CuentaReporte[]
  centros: CentroCosto[]
  /** Todo lo anterior a `desde` */
  previas: SumaCuenta[]
  /** Lo del período */
  periodo: SumaCuenta[]
  avisos: AvisosReporte
}

export type FilaBalance = {
  id: string
  codigo: string
  nombre: string
  nivel: number
  /** Tiene movimientos propios: se puede abrir su mayor. Los rubros solo suman a sus cuentas */
  propia: boolean
  anterior: number
  debe: number
  haber: number
  saldo: number
  /** Quedó del lado contrario al suyo (ej. una caja con saldo acreedor) */
  alReves: boolean
}

export type TotalesBalance = { anterior: number; debe: number; haber: number; deudor: number; acreedor: number }

export const letraSaldo = (saldo: number) => (Math.abs(saldo) < 0.005 ? '' : saldo > 0 ? 'D' : 'A')

const alReves = (saldo: number, normal: SaldoNormal) => Math.abs(saldo) >= 0.005 && (saldo > 0) !== (normal === 'D')

/**
 * El balance de sumas y saldos: cada cuenta con movimientos y los rubros que la
 * contienen. Con `centro`, solo lo de ese centro de costo.
 */
export function armarBalance(d: Pick<SumasRespuesta, 'cuentas' | 'previas' | 'periodo'>, centro: string | null = null): { filas: FilaBalance[]; totales: TotalesBalance } {
  type Suma = { anterior: number; debe: number; haber: number }
  const propias = new Map<string, Suma>()
  const de = (m: Map<string, Suma>, k: string) => {
    let x = m.get(k)
    if (!x) m.set(k, (x = { anterior: 0, debe: 0, haber: 0 }))
    return x
  }
  for (const s of d.previas) if (!centro || s.centro_costo === centro) de(propias, s.cuenta_id).anterior += s.debe - s.haber
  for (const s of d.periodo) {
    if (centro && s.centro_costo !== centro) continue
    const x = de(propias, s.cuenta_id)
    x.debe += s.debe
    x.haber += s.haber
  }

  // Cada cuenta suma en la suya y en todos los rubros de arriba
  const codigos = d.cuentas.map((c) => c.codigo)
  const porId = new Map(d.cuentas.map((c) => [c.id, c]))
  const porCodigo = new Map<string, Suma>()
  const totales: TotalesBalance = { anterior: 0, debe: 0, haber: 0, deudor: 0, acreedor: 0 }
  for (const [id, s] of propias) {
    const c = porId.get(id)
    if (!c) continue
    const saldo = r2(s.anterior + s.debe - s.haber)
    if (Math.abs(s.anterior) < 0.005 && s.debe < 0.005 && s.haber < 0.005) {
      propias.delete(id)
      continue
    }
    for (let k: string | null = c.codigo; k; k = codigoPadre(k, codigos)) {
      const x = de(porCodigo, k)
      x.anterior += s.anterior
      x.debe += s.debe
      x.haber += s.haber
    }
    totales.anterior += s.anterior
    totales.debe += s.debe
    totales.haber += s.haber
    if (saldo > 0) totales.deudor += saldo
    else totales.acreedor -= saldo
  }

  const filas: FilaBalance[] = []
  for (const c of d.cuentas) {
    const s = porCodigo.get(c.codigo)
    if (!s) continue
    const propia = propias.has(c.id)
    const saldo = r2(s.anterior + s.debe - s.haber)
    filas.push({
      id: c.id, codigo: c.codigo, nombre: c.nombre, nivel: c.nivel, propia,
      anterior: r2(s.anterior), debe: r2(s.debe), haber: r2(s.haber), saldo,
      alReves: propia && alReves(saldo, c.saldo_normal),
    })
  }
  filas.sort((a, b) => compararCodigos(a.codigo, b.codigo))
  return {
    filas,
    totales: { anterior: r2(totales.anterior), debe: r2(totales.debe), haber: r2(totales.haber), deudor: r2(totales.deudor), acreedor: r2(totales.acreedor) },
  }
}

// ---------------------------------------------------------------------------
// Libro mayor
// ---------------------------------------------------------------------------

export type RenglonMayor = {
  /** Id del renglón del asiento */
  id: number
  cuenta_id: string
  asiento_id: string
  numero: number
  fecha: string
  descripcion: string
  origen: string
  comprobante: string | null
  centro_costo: string
  subcuenta: string | null
  detalle: string | null
  debe: number
  haber: number
}

export type MovimientoMayor = RenglonMayor & { saldo: number }

export type MayorRespuesta = {
  disponible: true
  cuenta: CuentaReporte
  desde: string
  hasta: string
  fechaArranque: string
  anterior: number
  movimientos: MovimientoMayor[]
  debe: number
  haber: number
  saldo: number
  /** Subcuentas con movimientos en el período (ej. los proveedores) */
  subcuentas: { id: string; nombre: string }[]
  avisos: AvisosReporte
}

/** Ordena los renglones y les pone el saldo que va quedando */
export function conSaldo(anterior: number, renglones: RenglonMayor[]): { movimientos: MovimientoMayor[]; debe: number; haber: number; saldo: number } {
  const orden = [...renglones].sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero - b.numero || a.id - b.id)
  let saldo = r2(anterior)
  let debe = 0
  let haber = 0
  const movimientos = orden.map((m) => {
    debe += m.debe
    haber += m.haber
    saldo = r2(saldo + m.debe - m.haber)
    return { ...m, saldo }
  })
  return { movimientos, debe: r2(debe), haber: r2(haber), saldo }
}

// ---------------------------------------------------------------------------
// Períodos que se eligen de un toque
// ---------------------------------------------------------------------------

export type Filtros = { desde: string; hasta: string; centro: string }

const ultimoDia = (mes: string) => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10)

export const mesCompleto = (mes: string) => ({ desde: `${mes}-01`, hasta: ultimoDia(mes) })

export function periodosRapidos(hoy: string, fechaArranque: string | null): { titulo: string; desde: string; hasta: string }[] {
  const mes = hoy.slice(0, 7)
  const anterior = diaAnterior(`${mes}-01`).slice(0, 7)
  return [
    { titulo: 'Este mes', ...mesCompleto(mes) },
    { titulo: 'Mes anterior', ...mesCompleto(anterior) },
    ...(fechaArranque && fechaArranque <= hoy ? [{ titulo: 'Desde el arranque', desde: fechaArranque, hasta: ultimoDia(mes) }] : []),
  ]
}
