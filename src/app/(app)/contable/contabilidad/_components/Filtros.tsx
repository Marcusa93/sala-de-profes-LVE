'use client'

import { useMemo } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import { AlertTriangle } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { CentroCosto } from '@/lib/contable/plan'
import { fechaValida, mesCompleto, periodosRapidos, type AvisosReporte } from '@/lib/contable/mayor'
import { INPUT, LABEL } from '../../../iva/_components/formato'
import { SELECT, mesDeHoy } from './comun'

// ---------------------------------------------------------------------------
// Fechas y centro de costo de los reportes
// ---------------------------------------------------------------------------
// Quedan en la dirección de la página: al pasar del balance al mayor y volver,
// se sigue viendo el mismo período.
// ---------------------------------------------------------------------------

const hoyAR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)

/** Los filtros de una dirección (sin fechas, o con unas que no valen: este mes) */
function leerFiltros(params: URLSearchParams): Record<string, string> {
  const q: Record<string, string> = Object.fromEntries(params)
  return fechaValida(q.desde) && fechaValida(q.hasta) && q.desde <= q.hasta ? q : { ...q, ...mesCompleto(mesDeHoy()) }
}

export function useFiltrosUrl() {
  const params = useSearchParams()
  const filtros = useMemo(() => leerFiltros(new URLSearchParams(params)), [params])
  // Se parte de la dirección de ese momento: dos cambios seguidos no se pisan
  const cambiar = (x: Record<string, string>) =>
    window.history.replaceState(null, '', `${window.location.pathname}?${consulta({ ...leerFiltros(new URLSearchParams(window.location.search)), ...x })}`)
  return [filtros, cambiar] as const
}

/** { desde, hasta, centro: '' } → 'desde=…&hasta=…' (sin los vacíos) */
export const consulta = (f: Record<string, string>) => new URLSearchParams(Object.entries(f).filter(([, v]) => v)).toString()

export function FiltrosReporte({ filtros, cambiar, centros, fechaArranque, children }: {
  filtros: Record<string, string>
  cambiar: (x: Record<string, string>) => void
  centros: CentroCosto[]
  fechaArranque: string | null
  children?: React.ReactNode
}) {
  /** Mover una fecha más allá de la otra las deja iguales: nunca queda un período al revés */
  const fecha = (cual: 'desde' | 'hasta', v: string) => {
    if (!fechaValida(v)) return
    const otra = cual === 'desde' ? 'hasta' : 'desde'
    const cruzadas = cual === 'desde' ? v > filtros.hasta : v < filtros.desde
    cambiar({ [cual]: v, ...(cruzadas ? { [otra]: v } : {}) })
  }
  return (
    <section className="space-y-2.5 rounded-2xl bg-white p-3.5 ring-1 ring-[#ebe6df]">
      {children}
      <div className="flex flex-wrap gap-1.5">
        {periodosRapidos(hoyAR(), fechaArranque).map((p) => {
          const elegido = p.desde === filtros.desde && p.hasta === filtros.hasta
          return (
            <button key={p.titulo} type="button" onClick={() => cambiar({ desde: p.desde, hasta: p.hasta })} className={cn('rounded-full px-3 py-1.5 text-[11.5px] font-bold', elegido ? 'bg-[#006d5a] text-white' : 'bg-[#f3efe9] text-[#7d6c64]')}>
              {p.titulo}
            </button>
          )
        })}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0 space-y-1"><span className={LABEL}>Desde</span><input type="date" className={cn(INPUT, 'min-w-0 px-2 text-[13px]')} value={filtros.desde} onChange={(e) => fecha('desde', e.target.value)} /></label>
        <label className="min-w-0 space-y-1"><span className={LABEL}>Hasta</span><input type="date" className={cn(INPUT, 'min-w-0 px-2 text-[13px]')} value={filtros.hasta} onChange={(e) => fecha('hasta', e.target.value)} /></label>
      </div>
      <label className="block space-y-1">
        <span className={LABEL}>Centro de costo</span>
        <select className={SELECT} value={filtros.centro ?? ''} onChange={(e) => cambiar({ centro: e.target.value })}>
          <option value="">Todos</option>
          {centros.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </label>
    </section>
  )
}

/** Lo que falta para que estos números sean los definitivos */
export function Avisos({ a }: { a: AvisosReporte }) {
  if (!a.sinImputar && !a.faltaApertura) return null
  return (
    <section className="space-y-1.5 rounded-2xl bg-[#fdf3e3] p-3.5 text-[11.5px] leading-snug text-[#9a6418]">
      <p className="flex items-center gap-1.5 text-[13px] font-bold"><AlertTriangle className="size-4" /> Todavía no son los números definitivos</p>
      {a.faltaApertura && <p>Faltan los saldos iniciales: los saldos solo tienen lo que se movió desde el primer asiento. <Link href="/contable/contabilidad/apertura" className="font-bold underline">Cargarlos</Link></p>}
      {a.sinImputar > 0 && <p>{a.sinImputar === 1 ? 'Hay 1 movimiento sin imputar que no está acá' : `Hay ${a.sinImputar} movimientos sin imputar que no están acá`}: falta decir a qué cuenta van. <Link href="/contable/contabilidad/automatico?tab=ensenar" className="font-bold underline">Enseñar</Link></p>}
    </section>
  )
}

export const BOTON_EXCEL = 'flex w-full items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-[#006d5a] ring-1 ring-[#ebe6df] active:scale-[0.98]'
