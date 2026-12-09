import { daCredito, infoTipo, localDePV, r2, signo } from './reglas'
import type { Ajustes, Comprobante, Ddjj, Excluido, LineaAlicuota, PosiblePar, ResumenLibros } from './tipos'

// ---------------------------------------------------------------------------
// Cálculo de los libros de IVA y de la DDJJ del mes (F.2051)
// ---------------------------------------------------------------------------
// Sin base de datos: recibe los comprobantes y los ajustes cargados a mano.
// Probado con octubre 2026 (09/12): con los archivos de ARCA, las 6 notas de
// débito de los bancos y los datos cargados a mano, da igual al centavo que
// la DDJJ que presentó el estudio (F.2051 y cada renglón del F.2083).
// ---------------------------------------------------------------------------

type Cambio = { id: string; excluido: Excluido | null; par_id: string | null }

/**
 * Facturas de compra anuladas con una NC del mismo proveedor: no entran al
 * libro. Par = misma CUIT, misma letra y mismo total. Si hay varias facturas
 * posibles se elige la de fecha más cercana anterior a la NC. Los
 * comprobantes en $0 también quedan afuera. No toca lo que una persona fijó
 * a mano ni lo cargado a mano. Devuelve solo lo que cambia.
 */
export function detectarPares(compras: Comprobante[]): Cambio[] {
  const libres = compras.filter((c) => !c.fijado && c.origen === 'arca')
  const nuevo = new Map<string, { excluido: Excluido | null; par_id: string | null }>()
  for (const c of libres) nuevo.set(c.id, { excluido: c.total === 0 && c.iva === 0 ? 'cero' : null, par_id: null })

  const disponibles = libres.filter((c) => nuevo.get(c.id)!.excluido === null)
  const usadas = new Set<string>()
  const ncs = disponibles
    .filter((c) => infoTipo(c.tipo, c.tipo_desc).clase === 'nc')
    .sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero - b.numero)
  for (const nc of ncs) {
    const letra = infoTipo(nc.tipo, nc.tipo_desc).letra
    const candidatas = disponibles.filter((f) => {
      const i = infoTipo(f.tipo, f.tipo_desc)
      return !usadas.has(f.id) && i.clase === 'factura' && i.letra === letra && f.doc_nro === nc.doc_nro && Math.abs(f.total - nc.total) < 0.005
    })
    if (!candidatas.length) continue
    // La más cercana anterior a la NC; el mismo día, la de número más alto
    // (la repetida: así lo hizo el estudio en octubre de 2026)
    const antes = candidatas.filter((f) => f.fecha <= nc.fecha).sort((a, b) => b.fecha.localeCompare(a.fecha) || b.numero - a.numero)
    const f = antes[0] ?? candidatas.sort((a, b) => a.fecha.localeCompare(b.fecha) || a.numero - b.numero)[0]
    usadas.add(f.id)
    usadas.add(nc.id)
    nuevo.set(f.id, { excluido: 'par', par_id: nc.id })
    nuevo.set(nc.id, { excluido: 'par', par_id: f.id })
  }

  const cambios: Cambio[] = []
  for (const c of libres) {
    const n = nuevo.get(c.id)!
    if (n.excluido !== c.excluido || n.par_id !== c.par_id) cambios.push({ id: c.id, ...n })
  }
  return cambios
}

/**
 * NC que quedaron en el libro y tienen una factura del mismo proveedor por
 * casi el mismo total (hasta $1 de diferencia): puede ser una anulación con
 * redondeo o una NC parcial. No se sacan solas: las decide una persona. En
 * octubre de 2026 el estudio dejó en el libro dos NC con 2 centavos de
 * diferencia; en noviembre apareció una con 1 centavo.
 */
export function posiblesPares(compras: Comprobante[]): PosiblePar[] {
  const libres = compras.filter((c) => !c.excluido)
  const usadas = new Set<string>()
  const out: PosiblePar[] = []
  // Las NC que una persona ya decidió (fijadas) no se vuelven a preguntar
  for (const nc of libres.filter((c) => !c.fijado && infoTipo(c.tipo, c.tipo_desc).clase === 'nc')) {
    const letra = infoTipo(nc.tipo, nc.tipo_desc).letra
    const f = libres
      .filter((x) => {
        const i = infoTipo(x.tipo, x.tipo_desc)
        return !usadas.has(x.id) && i.clase === 'factura' && i.letra === letra && x.doc_nro === nc.doc_nro && Math.abs(x.total - nc.total) <= 1
      })
      .sort((a, b) => Math.abs(a.total - nc.total) - Math.abs(b.total - nc.total) || Math.abs(Date.parse(a.fecha) - Date.parse(nc.fecha)) - Math.abs(Date.parse(b.fecha) - Date.parse(nc.fecha)))[0]
    if (!f) continue
    usadas.add(f.id)
    out.push({ nc_id: nc.id, factura_id: f.id, diferencia: r2(nc.total - f.total) })
  }
  return out
}

/** Suma por alícuota (de mayor a menor, lo sin desglose al final) */
function porAlicuota(lista: Comprobante[]): LineaAlicuota[] {
  const m = new Map<string, LineaAlicuota>()
  for (const c of lista) {
    const vistas = new Set<string>()
    for (const a of c.alicuotas) {
      const k = a.alicuota == null ? 'x' : String(a.alicuota)
      const l = m.get(k) ?? { alicuota: a.alicuota, neto: 0, iva: 0, cantidad: 0 }
      l.neto += a.neto
      l.iva += a.iva
      if (!vistas.has(k)) { l.cantidad++; vistas.add(k) }
      m.set(k, l)
    }
  }
  return [...m.values()]
    .map((l) => ({ ...l, neto: r2(l.neto), iva: r2(l.iva) }))
    .sort((a, b) => (b.alicuota ?? -1) - (a.alicuota ?? -1))
}

const suma = <T>(lista: T[], f: (x: T) => number) => r2(lista.reduce((s, x) => s + f(x), 0))

export function calcularDdjj(debitoVentas: number, restituir: number, creditoComprobantes: number, a: Ajustes): Ddjj {
  const debito = r2(debitoVentas + restituir)
  const credito = r2(creditoComprobantes + a.contribuciones_ss)
  const dif = r2(debito - credito - a.saldo_tecnico_anterior)
  const saldoTecnico = dif < 0 ? -dif : 0
  const impuestoDeterminado = dif > 0 ? dif : 0
  const libreDisponible = r2(a.saldo_libre_anterior + a.retenciones - a.restituciones)
  const usoLibre = r2(Math.max(0, Math.min(libreDisponible, impuestoDeterminado)))
  return {
    debitoVentas,
    restituir,
    debito,
    creditoComprobantes,
    contribucionesSS: a.contribuciones_ss,
    credito,
    saldoTecnicoAnterior: a.saldo_tecnico_anterior,
    saldoTecnico,
    impuestoDeterminado,
    libreAnterior: a.saldo_libre_anterior,
    retenciones: a.retenciones,
    restituciones: a.restituciones,
    libreDisponible,
    usoLibre,
    aPagar: r2(impuestoDeterminado - usoLibre),
    libreFinal: r2(libreDisponible - usoLibre),
  }
}

export function calcularLibros(comprobantes: Comprobante[], ajustes: Ajustes): ResumenLibros {
  // --- Ventas ---------------------------------------------------------------
  const ventas = comprobantes.filter((c) => c.libro === 'ventas')
  const vLibro = ventas.filter((c) => !c.excluido)
  const vNc = vLibro.filter((c) => signo(c.tipo, c.tipo_desc) < 0)
  const vOps = vLibro.filter((c) => signo(c.tipo, c.tipo_desc) > 0)
  const s = (c: Comprobante) => signo(c.tipo, c.tipo_desc)

  const pvs = new Map<number, { pv: number; local: string; cantidad: number; total: number; iva: number }>()
  const tiposV = new Map<number, { tipo: number; desc: string; cantidad: number; total: number; iva: number }>()
  for (const c of vLibro) {
    const p = pvs.get(c.punto_venta) ?? { pv: c.punto_venta, local: localDePV(c.punto_venta), cantidad: 0, total: 0, iva: 0 }
    p.cantidad++
    p.total += s(c) * c.total
    p.iva += s(c) * c.iva
    pvs.set(c.punto_venta, p)
    const t = tiposV.get(c.tipo) ?? { tipo: c.tipo, desc: c.tipo_desc, cantidad: 0, total: 0, iva: 0 }
    t.cantidad++
    t.total += c.total
    t.iva += c.iva
    tiposV.set(c.tipo, t)
  }
  const debitoVentas = suma(vLibro, (c) => s(c) * c.iva)

  // --- Compras --------------------------------------------------------------
  const compras = comprobantes.filter((c) => c.libro === 'compras')
  const cLibro = compras.filter((c) => !c.excluido)
  const conCredito = cLibro.filter((c) => daCredito(c.tipo, c.tipo_desc))
  const cOps = conCredito.filter((c) => s(c) > 0)
  const cNc = conCredito.filter((c) => s(c) < 0)
  const sinCredito = cLibro.filter((c) => !daCredito(c.tipo, c.tipo_desc))
  const excluidos: Record<Excluido, number> = { par: 0, cero: 0, manual: 0 }
  for (const c of compras) if (c.excluido) excluidos[c.excluido]++

  const creditoComprobantes = suma(cOps, (c) => c.iva)
  const restituir = suma(cNc, (c) => c.iva)

  return {
    ventas: {
      cantidad: ventas.length,
      enLibro: vLibro.length,
      operaciones: porAlicuota(vOps),
      notasCredito: porAlicuota(vNc),
      netoGravado: suma(vLibro, (c) => s(c) * c.neto_gravado),
      noGravadoExento: suma(vLibro, (c) => s(c) * (c.no_gravado + c.exento)),
      total: suma(vLibro, (c) => s(c) * c.total),
      iva: debitoVentas,
      porPV: [...pvs.values()].map((p) => ({ ...p, total: r2(p.total), iva: r2(p.iva) })).sort((a, b) => a.pv - b.pv),
      porTipo: [...tiposV.values()].map((t) => ({ ...t, total: r2(t.total), iva: r2(t.iva) })).sort((a, b) => a.tipo - b.tipo),
    },
    compras: {
      cantidad: compras.length,
      enLibro: cLibro.length,
      excluidos,
      manuales: compras.filter((c) => c.origen === 'manual').length,
      operaciones: porAlicuota(cOps),
      netoGravado: suma(cOps, (c) => c.neto_gravado),
      noGravadoExento: suma(cOps, (c) => c.no_gravado + c.exento),
      notasCredito: porAlicuota(cNc),
      sinCredito: { cantidad: sinCredito.length, total: suma(sinCredito, (c) => s(c) * c.total) },
      credito: creditoComprobantes,
      restituir,
    },
    ddjj: calcularDdjj(debitoVentas, restituir, creditoComprobantes, ajustes),
  }
}
