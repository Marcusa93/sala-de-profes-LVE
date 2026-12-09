'use client'

import { localDePV } from '@/lib/iva/reglas'
import type { PeriodoIva } from '@/lib/iva/tipos'
import { fechaCorta, nroComprobante, pesos, TARJETA } from './formato'

// ---------------------------------------------------------------------------
// Ventas del mes: por local (punto de venta) y por tipo, y las que conviene
// mirar (notas de crédito, facturas A y lo del punto de venta manual). El
// detalle de cada ticket va en el Excel.
// ---------------------------------------------------------------------------

export function TabVentas({ p }: { p: PeriodoIva }) {
  const v = p.resumen.ventas
  if (!v.cantidad) {
    return (
      <section className={TARJETA}>
        <p className="text-[12.5px] text-[#7d6c64]">Todavía no hay ventas. Subí Mis Comprobantes Emitidos de ARCA arriba.</p>
      </section>
    )
  }
  return (
    <div className="space-y-3">
      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Por local</p>
        <table className="w-full text-[12px] text-[#3d2c24]">
          <thead>
            <tr className="text-[10.5px] text-[#a39e97]">
              <th className="py-0.5 text-left font-semibold">Local</th>
              <th className="py-0.5 text-right font-semibold">Comp.</th>
              <th className="py-0.5 text-right font-semibold">Facturado</th>
              <th className="py-0.5 text-right font-semibold">IVA</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[#f3efe9]">
            {v.porPV.map((x) => (
              <tr key={x.pv}>
                <td className="py-1.5 pr-2 leading-snug">
                  {x.local}
                  <span className="block text-[10.5px] text-[#a39e97]">Punto de venta {x.pv}</span>
                </td>
                <td className="py-1.5 text-right tabular-nums whitespace-nowrap">{x.cantidad.toLocaleString('es-AR')}</td>
                <td className="py-1.5 pl-2 text-right tabular-nums whitespace-nowrap">{pesos(x.total)}</td>
                <td className="py-1.5 pl-2 text-right tabular-nums whitespace-nowrap">{pesos(x.iva)}</td>
              </tr>
            ))}
            <tr className="font-bold">
              <td className="py-1.5">Total</td>
              <td className="py-1.5 text-right tabular-nums whitespace-nowrap">{v.enLibro.toLocaleString('es-AR')}</td>
              <td className="py-1.5 pl-2 text-right tabular-nums whitespace-nowrap">{pesos(v.total)}</td>
              <td className="py-1.5 pl-2 text-right tabular-nums whitespace-nowrap">{pesos(v.iva)}</td>
            </tr>
          </tbody>
        </table>
        <p className="text-[10.5px] leading-snug text-[#a39e97]">Las notas de crédito restan. El local sale del domicilio de cada punto de venta en ARCA.</p>
      </section>

      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Por tipo de comprobante</p>
        <ul className="divide-y divide-[#f3efe9]">
          {v.porTipo.map((t) => (
            <li key={t.tipo} className="flex items-center gap-2 py-1.5 text-[12px] text-[#3d2c24]">
              <span className="flex-1">{t.desc} · {t.cantidad.toLocaleString('es-AR')}</span>
              <span className="tabular-nums">{pesos(t.total)}</span>
            </li>
          ))}
        </ul>
      </section>

      {p.ventasDestacadas.length > 0 && (
        <section className={TARJETA}>
          <p className="text-[13px] font-bold text-[#3d2c24]">Para mirar</p>
          <p className="text-[11.5px] leading-snug text-[#7d6c64]">Notas de crédito, facturas A y lo facturado a mano desde la web de ARCA.</p>
          <ul className="space-y-1.5">
            {p.ventasDestacadas.map((c) => (
              <li key={c.id} className="flex items-start gap-2 rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#f3efe9]">
                <span className="w-10 shrink-0 pt-px text-[11px] tabular-nums text-[#a39e97]">{fechaCorta(c.fecha)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold text-[#3d2c24]">{c.denominacion ?? (c.doc_nro === '0' ? 'Consumidor final' : c.doc_nro)}</span>
                  <span className="block text-[10.5px] text-[#7d6c64]">{c.tipo_desc} {nroComprobante(c)} · {localDePV(c.punto_venta)}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-[12px] font-semibold tabular-nums">{pesos(c.total)}</span>
                  <span className="block text-[10.5px] tabular-nums text-[#a39e97]">IVA {pesos(c.iva)}</span>
                </span>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
