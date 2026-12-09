import * as XLSX from 'xlsx'
import { ALICUOTAS, CUIT_EMPRESA, infoTipo, r2, type Libro } from './reglas'
import type { Alicuota, ComprobanteBase } from './tipos'

// ---------------------------------------------------------------------------
// Lector de "Mis Comprobantes" de ARCA (Emitidos o Recibidos)
// ---------------------------------------------------------------------------
// Acepta el Excel o el CSV que baja ARCA y el que armó Joaquín (09/12/2026),
// que trae una hoja "Comprobantes" con las columnas de ARCA y otra "Resumen".
// Busca las columnas por nombre (sin acentos ni puntos), así que no depende
// del orden ni de si arriba hay un renglón de título. Si trae "Denominación
// Emisor" son compras (Recibidos); si solo trae el receptor, ventas (Emitidos).
// Los importes en otra moneda se pasan a pesos con el tipo de cambio.
// ---------------------------------------------------------------------------

const norm = (v: unknown) =>
  String(v ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9%,]+/g, ' ')
    .trim()

const ALIAS = {
  fecha: ['fecha', 'fecha de emision', 'fecha emision'],
  tipo: ['tipo', 'tipo de comprobante', 'tipo comprobante'],
  tipoDesc: ['descripcion tipo', 'descripcion tipo comprobante'],
  pv: ['punto de venta', 'pto vta', 'punto venta'],
  desde: ['numero desde', 'nro desde', 'numero', 'nro comprobante'],
  hasta: ['numero hasta', 'nro hasta'],
  cae: ['cod autorizacion', 'codigo de autorizacion', 'codigo autorizacion', 'cae'],
  docTipoEmisor: ['tipo doc emisor'],
  docEmisor: ['nro doc emisor'],
  nombreEmisor: ['denominacion emisor'],
  docTipoReceptor: ['tipo doc receptor'],
  docReceptor: ['nro doc receptor'],
  nombreReceptor: ['denominacion receptor'],
  tipoCambio: ['tipo cambio', 'tipo de cambio'],
  moneda: ['moneda'],
  neto: ['neto gravado total', 'imp neto gravado', 'imp neto gravado total', 'neto gravado'],
  noGravado: ['neto no gravado', 'imp neto no gravado'],
  exento: ['op exentas', 'imp op exentas', 'operaciones exentas'],
  otros: ['otros tributos', 'imp otros tributos'],
  iva: ['total iva', 'iva', 'imp total iva'],
  total: ['imp total', 'importe total', 'total'],
} as const

type Campo = keyof typeof ALIAS

const RE_IVA = /^(?:imp )?iva (\d+(?:,\d+)?)%$/
const RE_NETO = /^(?:imp )?neto grav(?:ado)? iva (\d+(?:,\d+)?)%$/

export type LecturaArca = {
  libro: Libro
  hoja: string
  comprobantes: ComprobanteBase[]
  /** Meses (YYYY-MM) que aparecen en el archivo */
  meses: string[]
  avisos: string[]
}

export class ErrorArchivo extends Error {}

function numero(v: unknown): number {
  if (v == null || v === '') return 0
  if (typeof v === 'number') return Number.isFinite(v) ? v : NaN
  let s = String(v).trim().replace(/[$\s]/g, '')
  if (!s || s === '-') return 0
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  const n = Number(s)
  return Number.isFinite(n) ? n : NaN
}

const dos = (n: number) => String(n).padStart(2, '0')

function fecha(v: unknown): string | null {
  if (typeof v === 'number' && v > 20000 && v < 80000) {
    // Serial de Excel: se lee el día sin pasar por la zona horaria
    const d = XLSX.SSF.parse_date_code(v)
    return d ? `${d.y}-${dos(d.m)}-${dos(d.d)}` : null
  }
  const s = String(v ?? '').trim()
  let m = /^(\d{4})-(\d{2})-(\d{2})/.exec(s)
  if (m) return `${m[1]}-${m[2]}-${m[3]}`
  m = /^(\d{1,2})\/(\d{1,2})\/(\d{4})/.exec(s)
  if (m) return `${m[3]}-${dos(Number(m[2]))}-${dos(Number(m[1]))}`
  return null
}

/** "1 - Factura A" o 1 → { tipo: 1, desc } */
function tipoDe(v: unknown): { tipo: number; desc: string | null } | null {
  if (typeof v === 'number' && Number.isInteger(v)) return { tipo: v, desc: null }
  const m = /^\s*(\d+)\s*(?:-\s*(.*))?$/.exec(String(v ?? ''))
  return m ? { tipo: Number(m[1]), desc: m[2]?.trim() || null } : null
}

const texto = (v: unknown) => {
  const s = String(v ?? '').trim()
  return s || null
}

/** Busca el renglón de títulos (puede haber un título de ARCA arriba) */
function encabezado(filas: unknown[][]): number {
  for (let i = 0; i < Math.min(filas.length, 10); i++) {
    const n = (filas[i] ?? []).map(norm)
    if (n.some((c) => (ALIAS.fecha as readonly string[]).includes(c)) && n.some((c) => (ALIAS.pv as readonly string[]).includes(c))) return i
  }
  return -1
}

export function leerMisComprobantes(buf: ArrayBuffer | Buffer): LecturaArca {
  let wb: XLSX.WorkBook
  try {
    // raw: en los CSV no adivina fechas (01/11 no se vuelve 11 de enero)
    wb = XLSX.read(buf, { type: buf instanceof ArrayBuffer ? 'array' : 'buffer', raw: true, cellDates: false })
  } catch {
    throw new ErrorArchivo('No se pudo abrir el archivo. Tiene que ser el Excel o el CSV de Mis Comprobantes de ARCA.')
  }

  const nombres = [...wb.SheetNames].sort((a, b) => (norm(b) === 'comprobantes' ? 1 : 0) - (norm(a) === 'comprobantes' ? 1 : 0))
  let hoja = ''
  let filas: unknown[][] = []
  let fila0 = -1
  for (const n of nombres) {
    const f = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[n], { header: 1, defval: null, raw: true, blankrows: false })
    const i = encabezado(f)
    if (i >= 0) { hoja = n; filas = f; fila0 = i; break }
  }
  if (fila0 < 0) throw new ErrorArchivo('No encontré las columnas de Mis Comprobantes (Fecha, Tipo, Punto de Venta…). ¿Es el archivo de ARCA?')

  const titulos = (filas[fila0] ?? []).map(norm)
  const col = {} as Record<Campo, number>
  for (const campo of Object.keys(ALIAS) as Campo[]) {
    col[campo] = titulos.findIndex((t) => (ALIAS[campo] as readonly string[]).includes(t))
  }
  const colIva = new Map<number, number>()
  const colNeto = new Map<number, number>()
  titulos.forEach((t, i) => {
    const a = RE_IVA.exec(t)
    if (a) colIva.set(Number(a[1].replace(',', '.')), i)
    const b = RE_NETO.exec(t)
    if (b) colNeto.set(Number(b[1].replace(',', '.')), i)
  })

  const libro: Libro = col.nombreEmisor >= 0 || col.docEmisor >= 0 ? 'compras' : 'ventas'
  const faltan = (['fecha', 'tipo', 'pv', 'desde', 'total'] as Campo[]).filter((c) => col[c] < 0)
  if (libro === 'ventas' && col.docReceptor < 0) faltan.push('docReceptor')
  if (faltan.length) throw new ErrorArchivo(`Al archivo le faltan columnas de ARCA: ${faltan.join(', ')}.`)

  const avisos: string[] = []
  const errores: string[] = []
  const vistos = new Set<string>()
  const comprobantes: ComprobanteBase[] = []
  let otraMoneda = 0
  let repetidos = 0
  const cuitsReceptor = new Set<string>()

  for (let i = fila0 + 1; i < filas.length; i++) {
    const f = filas[i] ?? []
    const v = (c: Campo) => (col[c] >= 0 ? f[col[c]] : null)
    if (f.every((x) => x == null || x === '')) continue
    const fechaTxt = fecha(v('fecha'))
    const tipo = tipoDe(v('tipo'))
    const pv = numero(v('pv'))
    const nro = numero(v('desde'))
    // Renglones de totales o notas al pie: sin fecha ni tipo, se saltean
    if (!fechaTxt && !tipo) continue
    if (!fechaTxt || !tipo || !Number.isInteger(pv) || !Number.isInteger(nro) || nro <= 0) {
      errores.push(`renglón ${i + 1}`)
      continue
    }

    const moneda = texto(v('moneda'))
    const tc = numero(v('tipoCambio'))
    const enPesos = !moneda || ['$', 'pes', 'ars'].includes(moneda.toLowerCase())
    const factor = !enPesos && Number.isFinite(tc) && tc > 0 ? tc : 1
    if (!enPesos) otraMoneda++
    const plata = (x: unknown) => {
      const n = numero(x)
      return Number.isFinite(n) ? r2(n * factor) : NaN
    }

    const neto = plata(v('neto'))
    const noGravado = plata(v('noGravado'))
    const exento = plata(v('exento'))
    const otros = plata(v('otros'))
    const iva = plata(v('iva'))
    const total = plata(v('total'))
    if ([neto, noGravado, exento, otros, iva, total].some((n) => Number.isNaN(n))) {
      errores.push(`renglón ${i + 1} (importes)`)
      continue
    }

    // IVA por alícuota: de las columnas de ARCA; si no hay, se deduce
    let alicuotas: Alicuota[] = []
    for (const a of ALICUOTAS) {
      const n = colNeto.has(a) ? plata(f[colNeto.get(a)!]) : 0
      const x = colIva.has(a) ? plata(f[colIva.get(a)!]) : 0
      if ((n && !Number.isNaN(n)) || (x && !Number.isNaN(x))) alicuotas.push({ alicuota: a, neto: n || 0, iva: x || 0 })
    }
    const ivaTotal = col.iva >= 0 ? iva : r2(alicuotas.reduce((s, a) => s + a.iva, 0))
    if (!alicuotas.length && (ivaTotal || neto)) {
      const tasa = neto ? (ivaTotal / neto) * 100 : NaN
      const cerca = ALICUOTAS.find((a) => Math.abs(a - tasa) < 0.15)
      alicuotas = [{ alicuota: cerca ?? null, neto, iva: ivaTotal }]
    } else {
      const dif = r2(ivaTotal - alicuotas.reduce((s, a) => s + a.iva, 0))
      if (Math.abs(dif) >= 0.01) alicuotas.push({ alicuota: null, neto: 0, iva: dif })
    }

    const docTipo = numero(libro === 'compras' ? v('docTipoEmisor') : v('docTipoReceptor'))
    const doc = String(texto(libro === 'compras' ? v('docEmisor') : v('docReceptor')) ?? '0').replace(/\D/g, '') || '0'
    if (libro === 'compras' && col.docReceptor >= 0) {
      const r = String(texto(v('docReceptor')) ?? '').replace(/\D/g, '')
      if (r) cuitsReceptor.add(r)
    }
    const info = infoTipo(tipo.tipo, texto(v('tipoDesc')) ?? tipo.desc)
    const clave = `${tipo.tipo}|${pv}|${nro}|${doc}`
    if (vistos.has(clave)) { repetidos++; continue }
    vistos.add(clave)

    const hasta = numero(v('hasta'))
    comprobantes.push({
      libro,
      fecha: fechaTxt,
      tipo: tipo.tipo,
      tipo_desc: texto(v('tipoDesc')) ?? tipo.desc ?? info.desc,
      punto_venta: pv,
      numero: nro,
      numero_hasta: Number.isInteger(hasta) && hasta > 0 ? hasta : null,
      cae: texto(v('cae')),
      doc_tipo: Number.isInteger(docTipo) && docTipo > 0 ? docTipo : null,
      doc_nro: doc,
      denominacion: texto(libro === 'compras' ? v('nombreEmisor') : v('nombreReceptor')),
      moneda,
      tipo_cambio: Number.isFinite(tc) && tc > 0 ? tc : null,
      neto_gravado: neto,
      no_gravado: noGravado,
      exento,
      otros_tributos: otros,
      iva: ivaTotal,
      total,
      alicuotas,
    })
  }

  if (errores.length) {
    throw new ErrorArchivo(`Hay ${errores.length} renglones que no se pudieron leer (${errores.slice(0, 5).join(', ')}${errores.length > 5 ? '…' : ''}). Revisá que sea el archivo original de ARCA.`)
  }
  if (!comprobantes.length) throw new ErrorArchivo('El archivo no tiene comprobantes.')
  const otros = [...cuitsReceptor].filter((c) => c !== CUIT_EMPRESA)
  if (otros.length) throw new ErrorArchivo(`Este archivo es de otro CUIT (${otros[0]}). Tiene que ser el de La Vieja Escuela S.A.S.`)
  if (otraMoneda) avisos.push(`${otraMoneda} comprobantes en otra moneda: se pasaron a pesos con su tipo de cambio.`)
  if (repetidos) avisos.push(`${repetidos} renglones repetidos en el archivo: se cargaron una sola vez.`)

  const meses = [...new Set(comprobantes.map((c) => c.fecha.slice(0, 7)))].sort()
  return { libro, hoja, comprobantes, meses, avisos }
}
