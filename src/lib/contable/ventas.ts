import { localDePV, r2, signo } from '@/lib/iva/reglas'
import type { Comprobante } from '@/lib/iva/tipos'
import { NOMBRE_LOCAL, type LocalFudo } from './cruce'

// ---------------------------------------------------------------------------
// Contable · Ventas: lo vendido en Fudo contra lo facturado en ARCA (Marco, 13/12)
// ---------------------------------------------------------------------------
// El libro IVA Ventas sale de ARCA (Mis Comprobantes Emitidos, en Impositivo):
// Fudo no da el número de factura ni el CAE de cada venta. Acá se cruzan los
// dos para ver qué se vendió y no se facturó, o al revés.
//
// Cada local factura con su punto de venta (lib/iva/reglas). El punto de venta
// 1 (factura en línea, manual) no es de ningún Fudo: se muestra aparte.
//
// Ojo con los días: Fudo cuenta por día operativo (de 06:00 a 05:59) y ARCA
// por la fecha del comprobante. Lo facturado después de medianoche cae en el
// día siguiente en ARCA, así que el control fino es el del mes; el de cada
// día sirve para encontrar dónde está una diferencia grande.
// Este archivo no importa nada del servidor: lo usan la API y la pantalla.
// ---------------------------------------------------------------------------

/** Punto de venta de cada local en ARCA */
export const PV_DE_LOCAL: Record<LocalFudo, number> = { santa_fe: 2, la_24: 3 }

/** Diferencia del mes que ya conviene mirar: más de $1.000 y más del 1 % */
export const TOLERANCIA_MES = { pesos: 1000, porcentaje: 1 }
/** Diferencia de un día que se marca: más de $5.000 y más del 5 % de lo vendido ese día */
export const TOLERANCIA_DIA = { pesos: 5000, porcentaje: 5 }

/** Una venta cerrada de Fudo, ya reducida a lo que hace falta acá */
export type VentaFudo = {
  /** Día operativo (corte 06:00) */
  dia: string
  canal: CanalVenta
  total: number
  pagos: { medio: string; importe: number }[]
}

/** Por dónde se vendió: cada canal tiene su cuenta de ventas en el plan */
export type CanalVenta = 'salon' | 'take_away' | 'pedidosya'
export const CANALES: CanalVenta[] = ['salon', 'take_away', 'pedidosya']
export const NOMBRE_CANAL: Record<CanalVenta, string> = { salon: 'Salón', take_away: 'Take away', pedidosya: 'PedidosYa' }

const ES_PEDIDOS_YA = /pedidos\s*ya/i

/**
 * El canal de una venta. En Fudo los pedidos de PedidosYa entran como «para
 * llevar» (TAKEAWAY), y algunos se cobran en efectivo: se reconocen por el
 * medio de pago o por la categoría PEDIDOS YA de sus productos, igual que en
 * Ventas (lib/ventas/aggregate). Si Fudo no dice cómo se vendió, es salón.
 */
export function canalDeVenta(v: { saleType: string; medios: string[]; categorias: string[] }): CanalVenta {
  if (v.medios.some((m) => ES_PEDIDOS_YA.test(m)) || v.categorias.some((c) => ES_PEDIDOS_YA.test(c))) return 'pedidosya'
  return v.saleType === 'TAKEAWAY' || v.saleType === 'DELIVERY' ? 'take_away' : 'salon'
}

/** Lo cobrado por medio de pago (adónde entró la plata) y, dentro de cada uno, por canal (qué se vendió) */
export function cobradoPorMedio(ventas: Pick<VentaFudo, 'canal' | 'pagos'>[]): Map<string, Record<CanalVenta, number>> {
  const medios = new Map<string, Record<CanalVenta, number>>()
  for (const v of ventas) {
    for (const p of v.pagos) {
      const m = medios.get(p.medio) ?? { salon: 0, take_away: 0, pedidosya: 0 }
      m[v.canal] += p.importe
      medios.set(p.medio, m)
    }
  }
  return medios
}

export type MedioVenta = { medio: string; total: number; tickets: number }

export type DiaVentas = {
  fecha: string
  /** Fudo: ventas cerradas de ese día operativo */
  fudo: number
  tickets: number
  /** ARCA: facturas y ND − NC con esa fecha, de ese punto de venta */
  arca: number
  comprobantes: number
  diferencia: number
  /** La diferencia pasa la tolerancia del día */
  marcar: boolean
}

export type VentasLocal = {
  local: LocalFudo
  nombre: string
  pv: number
  /** Ese Fudo no respondió o no está configurado */
  error: string | null
  fudo: { total: number; tickets: number }
  arca: { total: number; comprobantes: number; iva: number }
  diferencia: number
  /** diferencia / lo vendido, en % (null si no se vendió nada) */
  porcentaje: number | null
  marcar: boolean
  porMedio: MedioVenta[]
  dias: DiaVentas[]
}

export type VentasRespuesta = {
  disponible: true
  periodo: string
  /** ¿Se subió Mis Comprobantes Emitidos de ese mes? */
  arcaCargado: boolean
  locales: VentasLocal[]
  /** Comprobantes de puntos de venta que no son de ningún local (la factura en línea) */
  otrosPV: { pv: number; nombre: string; total: number; comprobantes: number }[]
  /** El mes todavía no terminó */
  enCurso: boolean
}

const supera = (dif: number, base: number, t: { pesos: number; porcentaje: number }) =>
  Math.abs(dif) > t.pesos && (base <= 0 || (Math.abs(dif) / base) * 100 > t.porcentaje)

/** Todos los días del mes 'AAAA-MM' */
export function diasDelMes(periodo: string): string[] {
  const y = Number(periodo.slice(0, 4)), m = Number(periodo.slice(5, 7))
  const n = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return Array.from({ length: n }, (_, i) => `${periodo}-${String(i + 1).padStart(2, '0')}`)
}

/** Lo que cuenta en ventas: facturas y ND suman, NC restan; lo excluido no */
export const importeVenta = (c: Pick<Comprobante, 'tipo' | 'tipo_desc' | 'total'>) => signo(c.tipo, c.tipo_desc) * c.total

/** Cruza las ventas de un Fudo con los comprobantes de su punto de venta */
export function cruzarLocal(p: {
  local: LocalFudo
  periodo: string
  ventas: VentaFudo[]
  comprobantes: Pick<Comprobante, 'fecha' | 'tipo' | 'tipo_desc' | 'total' | 'iva' | 'punto_venta'>[]
  error: string | null
}): VentasLocal {
  const pv = PV_DE_LOCAL[p.local]
  const dias = new Map<string, DiaVentas>(diasDelMes(p.periodo).map((f) => [f, { fecha: f, fudo: 0, tickets: 0, arca: 0, comprobantes: 0, diferencia: 0, marcar: false }]))
  const medios = new Map<string, MedioVenta>()
  let fudoTotal = 0, tickets = 0

  for (const v of p.ventas) {
    const d = dias.get(v.dia)
    if (!d) continue
    d.fudo += v.total
    d.tickets++
    fudoTotal += v.total
    tickets++
    for (const pago of v.pagos) {
      const m = medios.get(pago.medio) ?? { medio: pago.medio, total: 0, tickets: 0 }
      m.total += pago.importe
      m.tickets++
      medios.set(pago.medio, m)
    }
  }

  let arcaTotal = 0, arcaIva = 0, comprobantes = 0
  for (const c of p.comprobantes) {
    if (c.punto_venta !== pv) continue
    const importe = importeVenta(c)
    arcaTotal += importe
    arcaIva += signo(c.tipo, c.tipo_desc) * c.iva
    comprobantes++
    const d = dias.get(c.fecha)
    if (d) {
      d.arca += importe
      d.comprobantes++
    }
  }

  const listaDias = [...dias.values()].map((d) => {
    const fudo = r2(d.fudo), arca = r2(d.arca)
    const diferencia = r2(fudo - arca)
    return { ...d, fudo, arca, diferencia, marcar: (fudo > 0 || arca > 0) && supera(diferencia, fudo, TOLERANCIA_DIA) }
  })
  const diferencia = r2(fudoTotal - arcaTotal)
  return {
    local: p.local,
    nombre: NOMBRE_LOCAL[p.local],
    pv,
    error: p.error,
    fudo: { total: r2(fudoTotal), tickets },
    arca: { total: r2(arcaTotal), comprobantes, iva: r2(arcaIva) },
    diferencia,
    porcentaje: fudoTotal > 0 ? r2((diferencia / fudoTotal) * 100) : null,
    marcar: !p.error && supera(diferencia, fudoTotal, TOLERANCIA_MES),
    porMedio: [...medios.values()].map((m) => ({ ...m, total: r2(m.total) })).sort((a, b) => b.total - a.total),
    dias: listaDias,
  }
}

/** Los puntos de venta que no son de ningún local */
export function otrosPuntosDeVenta(comprobantes: Pick<Comprobante, 'tipo' | 'tipo_desc' | 'total' | 'punto_venta'>[]) {
  const deLocales = new Set(Object.values(PV_DE_LOCAL))
  const m = new Map<number, { pv: number; nombre: string; total: number; comprobantes: number }>()
  for (const c of comprobantes) {
    if (deLocales.has(c.punto_venta)) continue
    const x = m.get(c.punto_venta) ?? { pv: c.punto_venta, nombre: localDePV(c.punto_venta), total: 0, comprobantes: 0 }
    x.total = r2(x.total + importeVenta(c))
    x.comprobantes++
    m.set(c.punto_venta, x)
  }
  return [...m.values()].sort((a, b) => a.pv - b.pv)
}
