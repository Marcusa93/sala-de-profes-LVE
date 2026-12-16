'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { ORIGENES, totales, type Asiento } from '@/lib/contable/plan'
import { explicarAsiento } from '@/lib/contable/automatico'
import { TARJETA, enviarIva, pesos } from '../../../iva/_components/formato'

// ---------------------------------------------------------------------------
// Un asiento entero, con sus renglones y la explicación en palabras
// ---------------------------------------------------------------------------
// Lo usan el libro diario y el mayor (al tocar un movimiento).
// ---------------------------------------------------------------------------

const fechaCorta = (f: string) => f.split('-').reverse().join('/')

export function TarjetaAsiento({ a, centros, puedeBorrar, alBorrar }: { a: Asiento; centros: Map<string, string>; puedeBorrar?: boolean; alBorrar?: () => void }) {
  const t = totales(a.lineas)
  const manual = a.origen === 'ajuste_contador' || a.origen === 'apertura'
  const [porQue, setPorQue] = useState(false)
  const explicacion = porQue ? explicarAsiento(a) : null
  async function borrar() {
    if (!confirm(`¿Borrar el asiento N° ${a.numero}?`)) return
    const r = await enviarIva<{ ok: true }>('/api/contable/asientos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'borrar', id: a.id }) })
    if (!r.ok) return void toast.error(r.error)
    toast.success('Asiento borrado')
    alBorrar?.()
  }
  return (
    <li className={TARJETA}>
      <div className="flex items-start gap-2">
        <span className="shrink-0 font-mono text-[11px] text-[#a39e97]">N° {a.numero}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold leading-snug text-[#3d2c24]">{a.descripcion}</span>
          <span className="block text-[10.5px] text-[#a39e97]">
            {fechaCorta(a.fecha)} · {ORIGENES[a.origen] ?? a.origen}{a.comprobante ? ` · ${a.comprobante}` : ''}{a.usuario ? ` · ${a.usuario}` : ''}
          </span>
        </span>
        {a.origen === 'ajuste_contador' && <span className="shrink-0 rounded-full bg-[#fdf3e3] px-2 py-0.5 text-[10px] font-bold text-[#9a6418]">Ajuste contador</span>}
      </div>
      <table className="w-full text-[11.5px]">
        <tbody>
          {a.lineas.map((l, i) => (
            <tr key={i} className="align-top">
              <td className={cn('py-0.5 pr-2 text-[#3d2c24]', l.haber > 0 && 'pl-4')}>
                <span className="font-mono text-[10.5px] text-[#7d6c64]">{l.codigo}</span> {l.nombre}
                <span className="block text-[10px] text-[#a39e97]">{[centros.get(l.centro_costo) ?? l.centro_costo, l.subcuenta, l.detalle].filter(Boolean).join(' · ')}</span>
              </td>
              <td className="w-[92px] py-0.5 text-right tabular-nums text-[#3d2c24]">{l.debe ? pesos(l.debe) : ''}</td>
              <td className="w-[92px] py-0.5 text-right tabular-nums text-[#3d2c24]">{l.haber ? pesos(l.haber) : ''}</td>
            </tr>
          ))}
          <tr className="border-t border-[#f3efe9] font-bold">
            <td className="pt-1 text-[10.5px] uppercase text-[#a39e97]">Total</td>
            <td className="pt-1 text-right tabular-nums">{pesos(t.debe)}</td>
            <td className="pt-1 text-right tabular-nums">{pesos(t.haber)}</td>
          </tr>
        </tbody>
      </table>
      <button onClick={() => setPorQue(!porQue)} className="text-[11.5px] font-semibold text-[#006d5a]">{porQue ? 'Ocultar explicación' : '¿Por qué este asiento?'}</button>
      {explicacion && (
        <div className="space-y-1 rounded-xl bg-[#f0f7f5] px-3 py-2 text-[11.5px] leading-snug text-[#2f4f47]">
          <p>{explicacion.resumen}</p>
          <ul className="list-disc space-y-0.5 pl-4">{explicacion.renglones.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <p className="text-[#7d6c64]">Debe = adónde fue la plata o qué se usó. Haber = de dónde salió. Siempre suman lo mismo.</p>
        </div>
      )}
      {puedeBorrar && manual && <button onClick={borrar} className="text-[11.5px] font-semibold text-[#ea504c]">Borrar asiento</button>}
    </li>
  )
}
