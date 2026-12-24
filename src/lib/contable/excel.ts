import { NextResponse } from 'next/server'
import * as XLSX from 'xlsx'

// ---------------------------------------------------------------------------
// Excel de Contable (solo servidor): lo que comparten el mayor, el balance y
// las ventas para armar las hojas y mandar el archivo
// ---------------------------------------------------------------------------

/** 'AAAA-MM-DD' → 'DD/MM/AAAA' */
export const fechaAR = (f: string) => f.split('-').reverse().join('/')
export type Celda = string | number | null

/** Hoja con los importes en formato de plata (siguen siendo números) */
export function hoja(filas: Celda[][], anchos: number[], primeraColumnaPlata: number): XLSX.WorkSheet {
  const h = XLSX.utils.aoa_to_sheet(filas)
  h['!cols'] = anchos.map((wch) => ({ wch }))
  filas.forEach((fila, r) => fila.forEach((v, c) => {
    if (typeof v === 'number' && c >= primeraColumnaPlata) h[XLSX.utils.encode_cell({ r, c })].z = '#,##0.00'
  }))
  return h
}

export function descargar(wb: XLSX.WorkBook, nombre: string) {
  const buf = XLSX.write(wb, { type: 'buffer', bookType: 'xlsx' }) as Buffer
  return new NextResponse(new Uint8Array(buf), {
    headers: {
      'Content-Type': 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
      'Content-Disposition': `attachment; filename="${nombre}.xlsx"`,
      'Cache-Control': 'no-store',
    },
  })
}
