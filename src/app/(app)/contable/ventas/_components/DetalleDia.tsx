'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { cn } from '@/lib/utils'
import { NOMBRE_CANAL, type VentasDelDia } from '@/lib/contable/ventas'
import type { LocalFudo } from '@/lib/contable/cruce'
import { fechaCorta, fetcherIva, nroComprobante, pesos } from '../../../iva/_components/formato'

// Las ventas de un día, una por una, con el comprobante que tiene cada una en Fudo

type Filtro = 'todas' | 'con' | 'sin'

export function DetalleDia({ local, dia }: { local: LocalFudo; dia: string }) {
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const { data, error } = useSWR<VentasDelDia>(`/api/contable/ventas/${dia.slice(0, 7)}?local=${local}&dia=${dia}`, fetcherIva, { revalidateOnFocus: false })

  if (error) return <p className="px-1 py-2 text-[11.5px] font-semibold text-[#ea504c]">{(error as Error).message}</p>
  if (!data) return <p className="px-1 py-2 text-[11.5px] text-[#a39e97]">Buscando las ventas…</p>

  const con = data.ventas.filter((v) => v.comprobantes.length)
  const sin = data.ventas.filter((v) => !v.comprobantes.length)
  const lista = filtro === 'con' ? con : filtro === 'sin' ? sin : data.ventas
  const filtros: { id: Filtro; label: string }[] = [
    { id: 'todas', label: `Todas ${data.ventas.length}` },
    { id: 'con', label: `Con ${con.length}` },
    { id: 'sin', label: `Sin ${sin.length}` },
  ]

  return (
    <div className="rounded-xl bg-[#faf8f5] p-2">
      <div className="mb-1 flex gap-1.5">
        {filtros.map((f) => (
          <button
            key={f.id}
            type="button"
            onClick={() => setFiltro(f.id)}
            className={cn('rounded-full px-2.5 py-1 text-[11px] font-semibold', filtro === f.id ? 'bg-[#006d5a] text-white' : 'bg-white text-[#7d6c64] ring-1 ring-[#ebe6df]')}
          >
            {f.label}
          </button>
        ))}
      </div>
      <ul className="divide-y divide-[#ebe6df]">
        {lista.map((v) => (
          <li key={v.id} className="flex items-start justify-between gap-2 px-1 py-1.5">
            <div className="min-w-0">
              <p className="text-[11.5px] text-[#3d2c24]">
                {v.abierta.slice(11)} · {NOMBRE_CANAL[v.canal]}
                <span className="text-[#a39e97]"> · {[...new Set(v.pagos.map((p) => p.medio))].join(' + ') || 'sin pago'}</span>
              </p>
              {v.comprobantes.length === 0 && <p className="text-[11px] font-semibold text-[#ea504c]">Sin comprobante</p>}
              {v.comprobantes.map((c) => (
                <p key={`${c.tipo}-${c.pv}-${c.numero}`} className="text-[11px] font-semibold tabular-nums text-[#006d5a]">
                  {c.desc} {nroComprobante({ punto_venta: c.pv, numero: c.numero })}
                  {c.fecha !== v.dia && <span className="font-normal text-[#a39e97]"> · del {fechaCorta(c.fecha)}</span>}
                </p>
              ))}
            </div>
            <div className="shrink-0 text-right">
              <p className="text-[11.5px] font-semibold tabular-nums text-[#3d2c24]">{pesos(v.total)}</p>
              <p className="text-[10px] text-[#a39e97]">venta {v.id}</p>
            </div>
          </li>
        ))}
        {lista.length === 0 && <li className="px-1 py-2 text-[11.5px] text-[#a39e97]">Ninguna.</li>}
      </ul>
    </div>
  )
}
