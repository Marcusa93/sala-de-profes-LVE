'use client'

import Link from 'next/link'
import useSWR from 'swr'
import { ChevronRight, Plus, ReceiptText } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible } from '@/lib/contable/plan'
import { ESTADOS_ORDEN, aPagar, type EstadoOrden, type OrdenesRespuesta } from '@/lib/contable/ordenes'
import { TARJETA, fechaCorta, fetcherIva, pesos } from '../../iva/_components/formato'
import { Ayuda, Encabezado, Estado } from '../contabilidad/_components/comun'
import { COLOR_ESTADO } from './_components/estado'

// ---------------------------------------------------------------------------
// Contable · Órdenes de pago (Matías, 21/12; etapa 3 de Joaquín)
// ---------------------------------------------------------------------------
// Las que esperan autorización, las que están para pagar y las de los últimos
// 60 días. Cada una abre su detalle (autorizar, pagar, imprimir).
// ---------------------------------------------------------------------------

type Respuesta = OrdenesRespuesta | NoDisponible

const ENCABEZADO = <Encabezado titulo="Órdenes de pago" subtitulo="Qué se le paga a cada proveedor, quién la arma y quién la autoriza" icon={ReceiptText} volver="/contable/compras" />

export default function OrdenesPage() {
  const { data, error, isLoading } = useSWR<Respuesta>('/api/contable/ordenes', fetcherIva, { revalidateOnFocus: true })
  const d = data?.disponible ? data : null
  if (!d) return <Estado encabezado={ENCABEZADO} cargando={isLoading && !data} error={error} noDisponible={data && !data.disponible ? data.error : null} />

  const grupos: { titulo: string; estados: EstadoOrden[]; vacio: string }[] = [
    { titulo: 'Para autorizar', estados: ['armada'], vacio: 'Ninguna espera autorización.' },
    { titulo: 'Para pagar', estados: ['autorizada'], vacio: 'Ninguna está autorizada sin pagar.' },
    { titulo: 'Pagadas y anuladas, últimos 60 días', estados: ['pagada', 'anulada'], vacio: 'Todavía no hay.' },
  ]
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {ENCABEZADO}
      <Ayuda leccion="ordenes-pago" />
      <Link href="/contable/ordenes/nueva" className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] py-2.5 text-sm font-bold text-white active:scale-[0.98]">
        <Plus className="size-4" /> Armar una orden de pago
      </Link>
      {grupos.map((g) => {
        const lista = d.ordenes.filter((o) => g.estados.includes(o.estado))
        const total = lista.reduce((s, o) => s + (o.estado === 'anulada' ? 0 : aPagar(o)), 0)
        return (
          <section key={g.titulo} className="space-y-2">
            <div className="flex items-baseline justify-between gap-2 px-1">
              <h2 className="text-[13px] font-bold text-[#3d2c24]">{g.titulo}</h2>
              {lista.length > 0 && <span className="text-[12px] font-bold tabular-nums text-[#7d6c64]">{pesos(total)}</span>}
            </div>
            {!lista.length ? (
              <p className={cn(TARJETA, 'text-[12px] text-[#7d6c64]')}>{g.vacio}</p>
            ) : (
              <ul className="divide-y divide-[#f3efe9] overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]">
                {lista.map((o) => (
                  <li key={o.id}>
                    <Link href={`/contable/ordenes/${o.id}`} className="flex items-center gap-2 px-3.5 py-2.5 active:bg-[#faf8f5]">
                      <div className="min-w-0 flex-1">
                        <p className={cn('truncate text-[12.5px] font-semibold text-[#3d2c24]', o.estado === 'anulada' && 'line-through opacity-60')}>N° {o.numero} · {o.proveedor}</p>
                        <p className="text-[10.5px] leading-snug text-[#a39e97]">
                          {[fechaCorta(o.fecha), o.armo.nombre ? `Armó ${o.armo.nombre}` : null, o.autorizo?.nombre ? `Autorizó ${o.autorizo.nombre}` : null].filter(Boolean).join(' · ')}
                        </p>
                        {o.permisos.autorizar && <p className="text-[11px] font-bold text-[#9a6418]">Te toca autorizarla</p>}
                      </div>
                      <div className="shrink-0 text-right">
                        <p className={cn('text-[13px] font-bold tabular-nums text-[#3d2c24]', o.estado === 'anulada' && 'line-through opacity-60')}>{pesos(aPagar(o))}</p>
                        {o.anticipoAplicado > 0 && <p className="text-[10px] text-[#a39e97]">+ {pesos(o.anticipoAplicado)} de anticipo</p>}
                        <span className={cn('rounded-full px-2 py-0.5 text-[10px] font-bold', COLOR_ESTADO[o.estado])}>{ESTADOS_ORDEN[o.estado]}</span>
                      </div>
                      <ChevronRight className="size-4 shrink-0 text-[#a39e97]" />
                    </Link>
                  </li>
                ))}
              </ul>
            )}
          </section>
        )
      })}
    </div>
  )
}
