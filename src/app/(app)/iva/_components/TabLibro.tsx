'use client'

import type { LineaAlicuota, PeriodoIva } from '@/lib/iva/tipos'
import { pesos, TARJETA } from './formato'

// ---------------------------------------------------------------------------
// El libro del mes resumido como el F.2083: neto e IVA por alícuota
// ---------------------------------------------------------------------------

const pct = (a: number | null) => (a == null ? 'sin desglose' : `${String(a).replace('.', ',')}%`)

function Tabla({ titulo, filas, vacio }: { titulo: string; filas: { label: string; neto: number | null; iva: number | null; fuerte?: boolean }[]; vacio?: string }) {
  return (
    <div className="space-y-1">
      <p className="text-[11px] font-bold uppercase tracking-wider text-[#a39e97]">{titulo}</p>
      {filas.length === 0 ? (
        <p className="text-[12px] text-[#a39e97]">{vacio ?? 'Nada este mes'}</p>
      ) : (
        <table className="w-full text-[12px] text-[#3d2c24]">
          <thead>
            <tr className="text-[10.5px] text-[#a39e97]">
              <th className="py-0.5 text-left font-semibold" />
              <th className="py-0.5 text-right font-semibold">Neto</th>
              <th className="py-0.5 text-right font-semibold">IVA</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f3efe9]">
            {filas.map((f) => (
              <tr key={f.label} className={f.fuerte ? 'font-bold' : undefined}>
                <td className="py-1 pr-2 leading-snug">{f.label}</td>
                <td className="py-1 text-right tabular-nums whitespace-nowrap">{f.neto == null ? '' : pesos(f.neto)}</td>
                <td className="py-1 pl-2 text-right tabular-nums whitespace-nowrap">{f.iva == null ? '' : pesos(f.iva)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </div>
  )
}

const lineas = (l: LineaAlicuota[], prefijo = '') => l.map((x) => ({ label: `${prefijo}${pct(x.alicuota)} · ${x.cantidad} comp.`, neto: x.neto, iva: x.iva }))

export function TabLibro({ p }: { p: PeriodoIva }) {
  const v = p.resumen.ventas
  const c = p.resumen.compras
  const sumaNeto = (l: LineaAlicuota[]) => l.reduce((s, x) => s + x.neto, 0)
  return (
    <div className="space-y-3">
      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Libro IVA Ventas</p>
        <Tabla
          titulo="Facturas y notas de débito"
          filas={[...lineas(v.operaciones), ...(v.notasCredito.length ? lineas(v.notasCredito, 'Notas de crédito ') : [])]}
          vacio="Falta subir las ventas"
        />
        {v.enLibro > 0 && (
          <Tabla titulo="Total" filas={[{ label: `Débito por ventas · ${v.enLibro.toLocaleString('es-AR')} comp.`, neto: sumaNeto(v.operaciones) - sumaNeto(v.notasCredito), iva: v.iva, fuerte: true }]} />
        )}
      </section>

      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Libro IVA Compras</p>
        <Tabla titulo="Con crédito fiscal (A y M)" filas={lineas(c.operaciones)} vacio="Falta subir las compras" />
        {c.enLibro > 0 && (
          <Tabla
            titulo="Además"
            filas={[
              { label: 'Exento y no gravado de esas compras', neto: c.noGravadoExento, iva: null },
              ...lineas(c.notasCredito, 'Notas de crédito ').map((l) => ({ ...l, label: `${l.label} (a restituir: van al débito)` })),
              { label: `No dan crédito (B, C…) · ${c.sinCredito.cantidad} comp. · importe total`, neto: c.sinCredito.total, iva: null },
            ]}
          />
        )}
        {c.enLibro > 0 && (
          <p className="text-[11px] leading-snug text-[#7d6c64]">
            {c.enLibro} comprobantes en el libro ({c.manuales} cargados a mano). Fuera del libro: {c.excluidos.par} anulados en pares, {c.excluidos.cero} en $0
            {c.excluidos.manual ? `, ${c.excluidos.manual} sacados a mano` : ''}.
          </p>
        )}
      </section>
    </div>
  )
}
