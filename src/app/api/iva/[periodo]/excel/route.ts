import { NextResponse } from 'next/server'
import * as XLSX from 'xlsx'
import { PERIODO_RE, RAZON_SOCIAL, daCredito, localDePV, nombrePeriodo } from '@/lib/iva/reglas'
import { armarPeriodo, faltaTablaIva, leerComprobantes, sesionIva } from '@/lib/iva/servidor'
import type { Comprobante } from '@/lib/iva/tipos'

// ---------------------------------------------------------------------------
// GET /api/iva/[periodo]/excel — los libros y la DDJJ del mes en un Excel
//   Hojas: DDJJ · Libro IVA Ventas · Libro IVA Compras · Fuera del libro
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const fechaAR = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}/${f.slice(0, 4)}`
const nro = (c: Comprobante) => `${String(c.punto_venta).padStart(5, '0')}-${String(c.numero).padStart(8, '0')}`
const etiqueta = (a: number | null) => (a == null ? 'IVA sin desglose' : `IVA ${String(a).replace('.', ',')}%`)
const MOTIVO = { par: 'Anulada con NC del mismo proveedor', cero: 'Comprobante en $0', manual: 'Sacado a mano' } as const

function columnasIva(lista: Comprobante[]) {
  const set = new Set<string>()
  for (const c of lista) for (const a of c.alicuotas) set.add(a.alicuota == null ? 'x' : String(a.alicuota))
  return [...set].sort((a, b) => (b === 'x' ? -1 : a === 'x' ? 1 : Number(b) - Number(a))).map((k) => (k === 'x' ? null : Number(k)))
}

function ivaPor(c: Comprobante, alicuotas: (number | null)[]) {
  const out: Record<string, number | ''> = {}
  for (const a of alicuotas) {
    const v = c.alicuotas.filter((x) => x.alicuota === a).reduce((s, x) => s + x.iva, 0)
    out[etiqueta(a)] = v || ''
  }
  return out
}

export async function GET(_request: Request, { params }: { params: Promise<{ periodo: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { periodo } = await params
    if (!PERIODO_RE.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
    const admin = auth.sesion.admin
    let p, todos: Comprobante[]
    try {
      ;[p, todos] = await Promise.all([armarPeriodo(admin, periodo, true), leerComprobantes(admin, periodo)])
    } catch (err) {
      if (faltaTablaIva(err)) return NextResponse.json({ error: 'Falta la migración del IVA' }, { status: 503 })
      throw err
    }
    const d = p.resumen.ddjj
    const r = p.resumen

    const pct = (a: number | null) => (a == null ? 'sin desglose' : `${String(a).replace('.', ',')}%`)
    const ddjj: (string | number)[][] = [
      [`${RAZON_SOCIAL} — IVA ${nombrePeriodo(periodo)}`],
      ['Armado por Sala de Profes con Mis Comprobantes de ARCA y lo cargado a mano. Lo revisa el contador antes de presentar.'],
      [],
      ['DDJJ (F.2051)', '', 'Importe'],
      ['IVA de ventas (facturas y ND − NC)', '', d.debitoVentas],
      ['+ Crédito a restituir (NC de compras)', '', d.restituir],
      ['Total del débito fiscal del período', '', d.debito],
      ['Crédito de compras (facturas, ND y liquidaciones A/M)', '', d.creditoComprobantes],
      ['+ Contribuciones seguridad social (Anexo I Ley 27.541)', '', d.contribucionesSS],
      ['Total del crédito fiscal del período', '', d.credito],
      ['Saldo técnico a favor del período anterior', '', d.saldoTecnicoAnterior],
      ['Saldo técnico a favor de la empresa', '', d.saldoTecnico],
      ['Impuesto determinado (a favor de ARCA)', '', d.impuestoDeterminado],
      ['Libre disponibilidad del período anterior', '', d.libreAnterior],
      ['+ Retenciones y percepciones del período', '', d.retenciones],
      ['− Restituciones de retenciones y percepciones', '', d.restituciones],
      ['− Libre disponibilidad usada para pagar', '', d.usoLibre],
      ['Saldo de libre disponibilidad', '', d.libreFinal],
      ['IVA A PAGAR', '', d.aPagar],
      [],
      ['LIBRO IVA (F.2083)', 'Neto', 'IVA'],
      ...r.ventas.operaciones.map((l) => [`Ventas ${pct(l.alicuota)}`, l.neto, l.iva]),
      ...r.ventas.notasCredito.map((l) => [`Ventas · notas de crédito ${pct(l.alicuota)}`, l.neto, l.iva]),
      ...r.compras.operaciones.map((l) => [`Compras con crédito ${pct(l.alicuota)}`, l.neto, l.iva]),
      ['Compras con crédito · exento y no gravado', r.compras.noGravadoExento, ''],
      ...r.compras.notasCredito.map((l) => [`Compras · notas de crédito ${pct(l.alicuota)} (a restituir)`, l.neto, l.iva]),
      ['Operaciones que no generan crédito fiscal (importe)', r.compras.sinCredito.total, ''],
      [],
      ['VENTAS POR LOCAL', 'Total', 'IVA'],
      ...r.ventas.porPV.map((v) => [`PV ${v.pv} · ${v.local} (${v.cantidad} comprobantes)`, v.total, v.iva]),
    ]
    if (p.datos.nota) ddjj.push([], ['Nota', p.datos.nota])

    const ventas = todos.filter((c) => c.libro === 'ventas')
    const ivaV = columnasIva(ventas)
    const hojaVentas = ventas.map((c) => ({
      Fecha: fechaAR(c.fecha),
      Tipo: c.tipo_desc,
      Comprobante: nro(c),
      Hasta: c.numero_hasta && c.numero_hasta !== c.numero ? c.numero_hasta : '',
      Local: localDePV(c.punto_venta),
      'Doc. cliente': c.doc_nro === '0' ? '' : c.doc_nro,
      Cliente: c.denominacion ?? (c.doc_nro === '0' ? 'Consumidor final' : ''),
      'Neto gravado': c.neto_gravado,
      'No gravado': c.no_gravado || '',
      Exento: c.exento || '',
      ...ivaPor(c, ivaV),
      'IVA total': c.iva,
      Total: c.total,
      CAE: c.cae ?? '',
      'En el libro': c.excluido ? `No (${MOTIVO[c.excluido]})` : 'Sí',
    }))

    const compras = todos.filter((c) => c.libro === 'compras')
    const enLibro = compras.filter((c) => !c.excluido)
    const ivaC = columnasIva(enLibro)
    const filaCompra = (c: Comprobante) => ({
      Fecha: fechaAR(c.fecha),
      Tipo: c.tipo_desc,
      'Pto. venta': c.punto_venta,
      Número: c.numero,
      CUIT: c.doc_nro,
      Proveedor: c.denominacion ?? '',
      'Neto gravado': c.neto_gravado,
      'No gravado': c.no_gravado || '',
      Exento: c.exento || '',
      ...ivaPor(c, ivaC),
      'IVA total': c.iva,
      'Otros tributos': c.otros_tributos || '',
      Total: c.total,
      'Crédito fiscal': daCredito(c.tipo, c.tipo_desc) ? 'Sí' : 'No',
      Origen: c.origen === 'manual' ? 'Cargado a mano' : 'ARCA',
      Nota: c.nota ?? '',
    })
    const fuera = compras.filter((c) => c.excluido).map((c) => ({ Motivo: MOTIVO[c.excluido!], ...filaCompra(c) }))

    const wb = XLSX.utils.book_new()
    const w1 = XLSX.utils.aoa_to_sheet(ddjj)
    w1['!cols'] = [{ wch: 60 }, { wch: 16 }, { wch: 16 }]
    XLSX.utils.book_append_sheet(wb, w1, 'DDJJ')
    const w2 = XLSX.utils.json_to_sheet(hojaVentas)
    w2['!cols'] = [{ wch: 11 }, { wch: 18 }, { wch: 16 }, { wch: 8 }, { wch: 22 }, { wch: 13 }, { wch: 26 }, { wch: 13 }]
    XLSX.utils.book_append_sheet(wb, w2, 'Libro IVA Ventas')
    const w3 = XLSX.utils.json_to_sheet(enLibro.map(filaCompra))
    w3['!cols'] = [{ wch: 11 }, { wch: 20 }, { wch: 9 }, { wch: 10 }, { wch: 13 }, { wch: 32 }, { wch: 13 }]
    XLSX.utils.book_append_sheet(wb, w3, 'Libro IVA Compras')
    const w4 = XLSX.utils.json_to_sheet(fuera.length ? fuera : [{ Motivo: 'No hay comprobantes fuera del libro' }])
    w4['!cols'] = [{ wch: 34 }, { wch: 11 }, { wch: 20 }, { wch: 9 }, { wch: 10 }, { wch: 13 }, { wch: 32 }]
    XLSX.utils.book_append_sheet(wb, w4, 'Fuera del libro')

    const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
    return new NextResponse(new Uint8Array(buf), {
      headers: {
        'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
        'Content-Disposition': `attachment; filename="IVA_${periodo}_La_Vieja_Escuela.xlsx"`,
        'Cache-Control': 'no-store',
      },
    })
  } catch (err) {
    console.error('[iva/excel]', err)
    return NextResponse.json({ error: 'No se pudo armar el Excel' }, { status: 500 })
  }
}
