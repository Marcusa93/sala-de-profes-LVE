import type { SupabaseClient } from '@supabase/supabase-js'
import { NextResponse } from 'next/server'
import * as XLSX from 'xlsx'
import { armarBalance, conSaldo, type AvisosReporte, type CuentaReporte, type MayorRespuesta, type RenglonMayor, type SumasRespuesta } from './mayor'
import { ORIGENES, compararCodigos, diaAnterior, r2, type ConfigContable, type Cuenta } from './plan'
import { leerCentros, leerCuentas } from './plan-servidor'
import { sumas } from './reportes'

// ---------------------------------------------------------------------------
// Sumas y saldos y libro mayor — lado servidor (solo lectura)
// ---------------------------------------------------------------------------

const PRINCIPIO = '2000-01-01'
const PAGINA = 1000

const paraReporte = (c: Cuenta): CuentaReporte => ({ id: c.id, codigo: c.codigo, nombre: c.nombre, nivel: c.nivel, saldo_normal: c.saldo_normal, imputable: c.imputable })

/** Lo que falta para que los números sean los definitivos */
export async function leerAvisos(admin: SupabaseClient, hasta: string): Promise<AvisosReporte> {
  const [sin, apertura] = await Promise.all([
    admin.from('contable_sin_imputar').select('id', { count: 'exact', head: true }).lte('fecha', hasta),
    admin.from('contable_asientos').select('id', { count: 'exact', head: true }).eq('origen', 'apertura'),
  ])
  if (sin.error) throw sin.error
  if (apertura.error) throw apertura.error
  return { sinImputar: sin.count ?? 0, faltaApertura: !apertura.count }
}

export async function leerSumas(admin: SupabaseClient, config: ConfigContable, desde: string, hasta: string): Promise<SumasRespuesta> {
  const [cuentas, centros, previas, periodo, avisos] = await Promise.all([
    leerCuentas(admin),
    leerCentros(admin),
    sumas(admin, PRINCIPIO, diaAnterior(desde)),
    sumas(admin, desde, hasta),
    leerAvisos(admin, hasta),
  ])
  return { disponible: true, desde, hasta, fechaArranque: config.fecha_arranque, cuentas: cuentas.map(paraReporte), centros, previas, periodo, avisos }
}

type FiltroMayor = { desde: string; hasta: string; cuenta?: string; centro?: string | null; sub?: string | null }
type FilaLinea = {
  id: number; cuenta_id: string; centro_costo: string; debe: number; haber: number; subcuenta: string | null; detalle: string | null
  contable_asientos: { id: string; numero: number; fecha: string; descripcion: string; origen: string; comprobante: string | null }
}

/** Renglones de una cuenta (o de todas) entre dos fechas */
async function leerRenglones(admin: SupabaseClient, f: FiltroMayor): Promise<RenglonMayor[]> {
  const out: RenglonMayor[] = []
  for (let i = 0; ; i += PAGINA) {
    let q = admin
      .from('contable_asiento_lineas')
      .select('id, cuenta_id, centro_costo, debe, haber, subcuenta, detalle, contable_asientos!inner(id, numero, fecha, descripcion, origen, comprobante)')
      .gte('contable_asientos.fecha', f.desde)
      .lte('contable_asientos.fecha', f.hasta)
    if (f.cuenta) q = q.eq('cuenta_id', f.cuenta)
    if (f.centro) q = q.eq('centro_costo', f.centro)
    if (f.sub) q = q.eq('subcuenta', f.sub)
    const { data, error } = await q.order('id').range(i, i + PAGINA - 1)
    if (error) throw error
    for (const l of (data ?? []) as unknown as FilaLinea[]) {
      const a = l.contable_asientos
      out.push({
        id: l.id, cuenta_id: l.cuenta_id, asiento_id: a.id, numero: Number(a.numero), fecha: a.fecha, descripcion: a.descripcion, origen: a.origen, comprobante: a.comprobante,
        centro_costo: l.centro_costo, subcuenta: l.subcuenta, detalle: l.detalle, debe: Number(l.debe), haber: Number(l.haber),
      })
    }
    if ((data ?? []).length < PAGINA) break
  }
  return out
}

/** Saldo (debe − haber) de una cuenta el día antes de `desde` */
async function saldoAnterior(admin: SupabaseClient, f: FiltroMayor & { cuenta: string }): Promise<number> {
  const antes = diaAnterior(f.desde)
  // La función de sumas no separa subcuentas: para una sola se suman sus renglones
  const filas = f.sub
    ? await leerRenglones(admin, { ...f, desde: PRINCIPIO, hasta: antes })
    : (await sumas(admin, PRINCIPIO, antes)).filter((s) => s.cuenta_id === f.cuenta && (!f.centro || s.centro_costo === f.centro))
  return r2(filas.reduce((t, s) => t + s.debe - s.haber, 0))
}

/** Subcuentas del período con un nombre para leer: las de CUIT, con el del proveedor */
async function nombresSubcuentas(admin: SupabaseClient, renglones: RenglonMayor[]): Promise<{ id: string; nombre: string }[]> {
  const nombres = new Map<string, string>()
  for (const r of renglones) {
    if (!r.subcuenta) continue
    const esCuit = /^\d{11}$/.test(r.subcuenta)
    if (!nombres.get(r.subcuenta)) nombres.set(r.subcuenta, esCuit ? r.detalle ?? '' : r.subcuenta)
  }
  const sinNombre = [...nombres].filter(([, n]) => !n).map(([id]) => id)
  if (sinNombre.length) {
    const { data } = await admin.from('contable_proveedores').select('cuit, nombre').in('cuit', sinNombre)
    for (const p of (data ?? []) as { cuit: string; nombre: string }[]) nombres.set(p.cuit, p.nombre)
  }
  return [...nombres].map(([id, n]) => ({ id, nombre: n || `CUIT ${id}` })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))
}

export async function leerMayor(admin: SupabaseClient, config: ConfigContable, f: FiltroMayor & { cuenta: string }): Promise<MayorRespuesta | null> {
  const cuenta = (await leerCuentas(admin)).find((c) => c.id === f.cuenta)
  if (!cuenta) return null
  // Sin filtrar la subcuenta acá: la lista para elegir tiene que traerlas todas
  const [todos, anterior, avisos] = await Promise.all([leerRenglones(admin, { ...f, sub: null }), saldoAnterior(admin, f), leerAvisos(admin, f.hasta)])
  const r = conSaldo(anterior, f.sub ? todos.filter((m) => m.subcuenta === f.sub) : todos)
  return {
    disponible: true, cuenta: paraReporte(cuenta), desde: f.desde, hasta: f.hasta, fechaArranque: config.fecha_arranque,
    anterior, ...r, subcuentas: await nombresSubcuentas(admin, todos), avisos,
  }
}

// ---------------------------------------------------------------------------
// Excel
// ---------------------------------------------------------------------------

const fechaAR = (f: string) => f.split('-').reverse().join('/')
type Celda = string | number | null

/** Hoja con los importes en formato de plata (siguen siendo números) */
function hoja(filas: Celda[][], anchos: number[], primeraColumnaPlata: number): XLSX.WorkSheet {
  const h = XLSX.utils.aoa_to_sheet(filas)
  h['!cols'] = anchos.map((wch) => ({ wch }))
  filas.forEach((fila, r) => fila.forEach((v, c) => {
    if (typeof v === 'number' && c >= primeraColumnaPlata) h[XLSX.utils.encode_cell({ r, c })].z = '#,##0.00'
  }))
  return h
}

function descargar(wb: XLSX.WorkBook, nombre: string) {
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${nombre}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}

function textoAvisos(a: AvisosReporte): Celda[][] {
  return [
    ...(a.faltaApertura ? [['Ojo: faltan registrar los saldos iniciales. Los saldos solo tienen lo que se movió desde el primer asiento.']] : []),
    ...(a.sinImputar ? [[`Ojo: hay ${a.sinImputar} movimientos sin imputar hasta esa fecha que no están en estos números.`]] : []),
  ]
}

export function excelSumas(d: SumasRespuesta, centro: string | null) {
  const { filas, totales: t } = armarBalance(d, centro)
  const nombreCentro = centro ? d.centros.find((c) => c.id === centro)?.nombre ?? centro : 'Todos los centros de costo'
  const propias = filas.filter((f) => f.propia)
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, hoja([
    [`Balance de sumas y saldos · del ${fechaAR(d.desde)} al ${fechaAR(d.hasta)} · ${nombreCentro}`],
    ...textoAvisos(d.avisos),
    [],
    ['Código', 'Cuenta', 'Saldo anterior', 'Debe', 'Haber', 'Saldo deudor', 'Saldo acreedor'],
    ...propias.map((f): Celda[] => [f.codigo, f.nombre, f.anterior, f.debe, f.haber, f.saldo > 0 ? f.saldo : 0, f.saldo < 0 ? -f.saldo : 0]),
    ['', 'TOTAL', t.anterior, t.debe, t.haber, t.deudor, t.acreedor],
    [],
    ['Saldo anterior: positivo es deudor, negativo es acreedor.'],
  ], [12, 44, 18, 18, 18, 18, 18], 2), 'Sumas y saldos')

  if (!centro) {
    const porCentro = d.centros.map((c) => new Map(armarBalance(d, c.id).filas.map((f) => [f.id, f.saldo])))
    XLSX.utils.book_append_sheet(wb, hoja([
      [`Saldo de cada cuenta por centro de costo al ${fechaAR(d.hasta)} (positivo es deudor, negativo es acreedor)`],
      [],
      ['Código', 'Cuenta', ...d.centros.map((c) => c.nombre), 'Total'],
      ...propias.map((f): Celda[] => [f.codigo, f.nombre, ...porCentro.map((m) => m.get(f.id) ?? 0), f.saldo]),
    ], [12, 44, ...d.centros.map(() => 18), 18], 2), 'Por centro de costo')
  }
  return descargar(wb, `Sumas_y_saldos_${d.desde}_a_${d.hasta}${centro ? `_${centro}` : ''}`)
}

/** El mayor de una cuenta o, sin `cuenta`, el de todas las que tienen movimientos */
export async function excelMayor(admin: SupabaseClient, f: FiltroMayor) {
  const [cuentas, centros, renglones, previas, avisos] = await Promise.all([
    leerCuentas(admin), leerCentros(admin), leerRenglones(admin, f),
    f.cuenta && f.sub ? null : sumas(admin, PRINCIPIO, diaAnterior(f.desde)),
    leerAvisos(admin, f.hasta),
  ])
  const anterior = new Map<string, number>()
  if (previas) {
    for (const s of previas) if ((!f.cuenta || s.cuenta_id === f.cuenta) && (!f.centro || s.centro_costo === f.centro)) anterior.set(s.cuenta_id, (anterior.get(s.cuenta_id) ?? 0) + s.debe - s.haber)
  } else if (f.cuenta) anterior.set(f.cuenta, await saldoAnterior(admin, { ...f, cuenta: f.cuenta }))

  const porCuenta = new Map<string, RenglonMayor[]>()
  for (const r of renglones) porCuenta.set(r.cuenta_id, [...(porCuenta.get(r.cuenta_id) ?? []), r])
  const nombreCentro = new Map(centros.map((c) => [c.id, c.nombre]))
  const filas: Celda[][] = []
  for (const c of cuentas.sort((a, b) => compararCodigos(a.codigo, b.codigo))) {
    const ant = r2(anterior.get(c.id) ?? 0)
    const suyos = porCuenta.get(c.id)
    if (!suyos && !ant) continue
    const { movimientos } = conSaldo(ant, suyos ?? [])
    filas.push([c.codigo, c.nombre, fechaAR(f.desde), null, 'Saldo anterior', null, null, null, null, null, null, null, ant])
    for (const m of movimientos) {
      filas.push([
        c.codigo, c.nombre, fechaAR(m.fecha), m.numero, m.descripcion, ORIGENES[m.origen] ?? m.origen, m.comprobante, nombreCentro.get(m.centro_costo) ?? m.centro_costo,
        m.subcuenta, m.detalle, m.debe || null, m.haber || null, m.saldo,
      ])
    }
  }
  const cuenta = f.cuenta ? cuentas.find((c) => c.id === f.cuenta) : null
  const de = [cuenta ? `${cuenta.codigo} ${cuenta.nombre}` : 'todas las cuentas', f.sub, f.centro ? nombreCentro.get(f.centro) ?? f.centro : null].filter(Boolean).join(' · ')
  const wb = XLSX.utils.book_new()
  XLSX.utils.book_append_sheet(wb, hoja([
    [`Libro mayor · del ${fechaAR(f.desde)} al ${fechaAR(f.hasta)} · ${de}`],
    ...textoAvisos(avisos),
    ['Saldo: positivo es deudor, negativo es acreedor.'],
    [],
    ['Código', 'Cuenta', 'Fecha', 'Asiento', 'Concepto', 'Origen', 'Comprobante', 'Centro de costo', 'Subcuenta', 'Detalle', 'Debe', 'Haber', 'Saldo'],
    ...filas,
  ], [11, 32, 11, 9, 44, 30, 24, 15, 24, 30, 16, 16, 16], 10), 'Libro mayor')
  return descargar(wb, `Libro_mayor_${cuenta ? `${cuenta.codigo}_` : ''}${f.desde}_a_${f.hasta}${f.centro ? `_${f.centro}` : ''}`)
}
