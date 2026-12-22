'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { ChevronLeft, ChevronRight, FileText, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/LoadingState'
import { NOMBRE_LOCAL, type LocalFudo } from '@/lib/contable/cruce'
import { filtrarFacturas, loQueFalta, sumarFacturas, type FacturaFudo, type FacturasMes, type FiltroFacturas } from '@/lib/contable/facturas'
import { nombrePeriodo, periodoAnterior, periodoSiguiente } from '@/lib/iva/reglas'
import { BOTON_SUAVE, INPUT, TARJETA, fechaCorta, fetcherIva, pesos } from '../../../iva/_components/formato'
import { Encabezado, Estado } from '../../contabilidad/_components/comun'

// ---------------------------------------------------------------------------
// Contable · Facturas de proveedores de los dos locales (Joaquín, 22/12)
// ---------------------------------------------------------------------------
// Lo cargado en el Fudo de Santa Fe y en el de La 24, junto o por local, con
// lo que falta pagar. Es solo para mirar: se carga y se corrige en Fudo.
// ---------------------------------------------------------------------------

const TANDA = 60
const mesDeHoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7)
const LOCALES: LocalFudo[] = ['santa_fe', 'la_24']
const COLOR_LOCAL: Record<LocalFudo, string> = { santa_fe: 'bg-[#e8f4f0] text-[#006d5a]', la_24: 'bg-[#fdf3e3] text-[#9a6418]' }
const chip = (activo: boolean) => cn('shrink-0 rounded-full px-3 py-1.5 text-[12px] font-bold', activo ? 'bg-[#006d5a] text-white' : 'bg-white text-[#3d2c24] ring-1 ring-[#ebe6df]')

const ENCABEZADO = <Encabezado titulo="Facturas de proveedores" subtitulo="Lo cargado en Fudo, de Santa Fe y La 24" icon={FileText} volver="/contable/compras" />

function Fila({ f }: { f: FacturaFudo }) {
  const falta = loQueFalta(f)
  return (
    <li className="flex items-start gap-2 px-3.5 py-2.5">
      <div className="min-w-0 flex-1">
        <p className="truncate text-[12.5px] font-semibold text-[#3d2c24]">{f.proveedor ?? 'Sin proveedor'}</p>
        <p className="text-[10.5px] leading-snug text-[#a39e97]">
          {[fechaCorta(f.fecha), [f.tipo ?? 'Sin comprobante', f.numero].filter(Boolean).join(' '), f.categoria, `Fudo #${f.id}`].filter(Boolean).join(' · ')}
        </p>
        <span className={cn('mt-1 inline-block rounded-full px-2 py-0.5 text-[10px] font-bold', COLOR_LOCAL[f.local])}>{NOMBRE_LOCAL[f.local]}</span>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-[13px] font-bold tabular-nums text-[#3d2c24]">{pesos(f.total)}</p>
        <p className={cn('text-[10.5px] font-semibold', f.estado === 'pagada' ? 'text-[#006d5a]' : f.estado === 'debe' ? 'text-[#c8312c]' : 'text-[#a39e97]')}>
          {f.estado === 'pagada' ? 'Pagada' : f.estado === 'debe' ? (f.pagado > 0.01 ? `Falta ${pesos(falta)}` : 'Sin pagar') : 'Sin pago cargado'}
        </p>
      </div>
    </li>
  )
}

export default function FacturasProveedoresPage() {
  const [mesActual] = useState(mesDeHoy)
  const [periodo, setPeriodo] = useState(mesActual)
  const [filtro, setFiltro] = useState<FiltroFacturas>({ local: 'todos', que: 'todas', texto: '' })
  const [cuantas, setCuantas] = useState(TANDA)
  const { data, error, isLoading } = useSWR<FacturasMes>(`/api/contable/compras?periodo=${periodo}`, fetcherIva, { revalidateOnFocus: false })

  const cambiar = (x: Partial<FiltroFacturas>) => {
    setFiltro({ ...filtro, ...x })
    setCuantas(TANDA)
  }
  const irA = (p: string) => {
    setPeriodo(p)
    setCuantas(TANDA)
  }

  const lista = useMemo(() => filtrarFacturas(data?.facturas ?? [], filtro), [data, filtro])
  // Los totales de cada local siguen los demás filtros
  const porLocal = useMemo(() => {
    const todas = filtrarFacturas(data?.facturas ?? [], { ...filtro, local: 'todos' })
    return LOCALES.map((l) => ({ local: l, ...sumarFacturas(todas.filter((f) => f.local === l)) }))
  }, [data, filtro])
  const total = sumarFacturas(lista)

  if (error && !data) return <Estado encabezado={ENCABEZADO} cargando={false} error={error} />

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {ENCABEZADO}

      <div className="flex items-center gap-2 rounded-2xl bg-white p-1.5 ring-1 ring-[#ebe6df]">
        <button type="button" aria-label="Mes anterior" className="rounded-xl p-2 text-[#3d2c24] active:bg-[#f3efe9]" onClick={() => irA(periodoAnterior(periodo))}>
          <ChevronLeft className="size-4" />
        </button>
        <p className="flex-1 text-center text-[14px] font-bold capitalize text-[#3d2c24]">{nombrePeriodo(periodo)}</p>
        <button type="button" aria-label="Mes siguiente" className="rounded-xl p-2 text-[#3d2c24] active:bg-[#f3efe9] disabled:opacity-30" disabled={periodo >= mesActual} onClick={() => irA(periodoSiguiente(periodo))}>
          <ChevronRight className="size-4" />
        </button>
      </div>

      {isLoading || !data ? (
        <LoadingState message="Leyendo los dos Fudo…" />
      ) : (
        <>
          {data.fudoError && <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[12px] font-semibold text-[#ea504c]">Falta un local: {data.fudoError}. Probá de nuevo en un rato.</p>}
          {data.faltaLa24 && <p className="rounded-xl bg-[#fdf3e3] px-3 py-2.5 text-[12px] font-semibold text-[#9a6418]">El Fudo de La 24 no está conectado en este servidor: se ven solo las de Santa Fe.</p>}

          <section className={TARJETA}>
            <div className="grid grid-cols-2 gap-2">
              {porLocal.map((x) => (
                <button
                  key={x.local}
                  type="button"
                  aria-pressed={filtro.local === x.local}
                  onClick={() => cambiar({ local: filtro.local === x.local ? 'todos' : x.local })}
                  className={cn('rounded-xl px-3 py-2 text-left', filtro.local === x.local ? 'bg-[#e8f4f0] ring-1 ring-[#006d5a]' : 'bg-[#faf8f5]')}
                >
                  <span className="block text-[11.5px] font-bold text-[#7d6c64]">{NOMBRE_LOCAL[x.local]} · {x.cantidad}</span>
                  <span className="block text-[14px] font-bold tabular-nums text-[#3d2c24]">{pesos(x.total)}</span>
                  <span className={cn('block text-[10.5px] tabular-nums', x.debe > 0 ? 'text-[#c8312c]' : 'text-[#a39e97]')}>{x.debe > 0 ? `Sin pagar ${pesos(x.debe)}` : 'Nada sin pagar'}</span>
                </button>
              ))}
            </div>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
              {([['todas', 'Todo'], ['facturas', 'Solo facturas'], ['debe', 'Sin pagar']] as const).map(([v, t]) => (
                <button key={v} type="button" aria-pressed={filtro.que === v} className={chip(filtro.que === v)} onClick={() => cambiar({ que: v })}>{t}</button>
              ))}
            </div>
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#a39e97]" />
              <input className={cn(INPUT, 'pl-8')} aria-label="Buscar" placeholder="Proveedor, número o categoría" value={filtro.texto} onChange={(e) => cambiar({ texto: e.target.value })} />
            </label>
          </section>

          <section className="space-y-2">
            <div className="flex items-baseline justify-between gap-2 px-1">
              <h2 className="text-[13px] font-bold text-[#3d2c24]">{filtro.local === 'todos' ? 'Los dos locales' : NOMBRE_LOCAL[filtro.local]} · {total.cantidad}</h2>
              <span className="text-[12px] font-bold tabular-nums text-[#7d6c64]">{pesos(total.total)}</span>
            </div>
            {!lista.length ? (
              <p className={cn(TARJETA, 'text-[12px] text-[#7d6c64]')}>No hay compras con ese filtro.</p>
            ) : (
              <ul className="divide-y divide-[#f3efe9] overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]">
                {lista.slice(0, cuantas).map((f) => <Fila key={`${f.local}:${f.id}`} f={f} />)}
              </ul>
            )}
            {lista.length > cuantas && <button type="button" className={BOTON_SUAVE} onClick={() => setCuantas(cuantas + TANDA)}>Ver más ({lista.length - cuantas})</button>}
          </section>
          <p className="px-1 text-[11px] leading-snug text-[#a39e97]">Se cargan y se corrigen en Fudo. El control contra ARCA está en Impositivo › Cruce con Fudo.</p>
        </>
      )}
    </div>
  )
}
