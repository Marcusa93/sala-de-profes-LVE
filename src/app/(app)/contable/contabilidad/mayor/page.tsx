'use client'

import { Suspense, useMemo, useState } from 'react'
import useSWR from 'swr'
import { BookText, ChevronDown, Download } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { Asiento, NoDisponible, PlanRespuesta } from '@/lib/contable/plan'
import { letraSaldo, type MayorRespuesta, type MovimientoMayor } from '@/lib/contable/mayor'
import { LoadingState } from '@/components/ui/LoadingState'
import { BOTON_SUAVE, LABEL, TARJETA, fetcherIva, pesos } from '../../../iva/_components/formato'
import { Ayuda, Encabezado, Estado, SELECT, etiquetaCuenta } from '../_components/comun'
import { Avisos, BOTON_EXCEL, FiltrosReporte, consulta, useFiltrosUrl } from '../_components/Filtros'
import { TarjetaAsiento } from '../_components/TarjetaAsiento'

// ---------------------------------------------------------------------------
// Contabilidad · Libro mayor (Matías, 16/12)
// ---------------------------------------------------------------------------
// Los movimientos de una cuenta en orden, con el saldo que va quedando. Se
// puede ver un solo centro de costo o una sola subcuenta (un proveedor).
// Tocando un movimiento se abre el asiento entero.
// ---------------------------------------------------------------------------

/** Cuántos movimientos se muestran de entrada (el resto, con «Ver más») */
const TANDA = 100
const fechaAR = (f: string) => f.split('-').reverse().join('/')
const conLetra = (n: number) => `${pesos(Math.abs(n))} ${letraSaldo(n)}`.trim()

function AsientoEntero({ id, centros }: { id: string; centros: Map<string, string> }) {
  const { data, error } = useSWR<{ asiento: Asiento }>(`/api/contable/asientos?id=${id}`, fetcherIva, { revalidateOnFocus: false })
  if (error) return <p className="px-3.5 pb-3 text-[11.5px] text-[#ea504c]">{(error as Error).message}</p>
  if (!data) return <p className="px-3.5 pb-3 text-[11.5px] text-[#a39e97]">Abriendo el asiento…</p>
  return <ul className="px-2 pb-2"><TarjetaAsiento a={data.asiento} centros={centros} /></ul>
}

function Movimiento({ m, centros, verCentro }: { m: MovimientoMayor; centros: Map<string, string>; verCentro: boolean }) {
  const [abierto, setAbierto] = useState(false)
  // La descripción ya suele nombrar al proveedor: el detalle va solo si agrega algo
  const detalle = m.detalle && !m.descripcion.includes(m.detalle) ? m.detalle : null
  return (
    <li className={cn(abierto && 'bg-[#faf8f5]')}>
      <button type="button" aria-expanded={abierto} onClick={() => setAbierto(!abierto)} className="flex w-full items-start gap-2 px-3.5 py-2 text-left active:bg-[#faf8f5]">
        <span className="min-w-0 flex-1">
          <span className="block text-[12.5px] font-semibold leading-snug text-[#3d2c24]">{m.descripcion}</span>
          <span className="block text-[10.5px] leading-snug text-[#a39e97]">
            {[fechaAR(m.fecha), `N° ${m.numero}`, verCentro ? centros.get(m.centro_costo) ?? m.centro_costo : null, detalle, m.comprobante].filter(Boolean).join(' · ')}
          </span>
        </span>
        <span className="shrink-0 text-right tabular-nums">
          <span className="block text-[12.5px] font-bold text-[#3d2c24]"><span className="text-[10px] font-semibold text-[#a39e97]">{m.debe ? 'Debe' : 'Haber'}</span> {pesos(m.debe || m.haber)}</span>
          <span className="block text-[10.5px] text-[#7d6c64]">Saldo {conLetra(m.saldo)}</span>
        </span>
        <ChevronDown className={cn('mt-0.5 size-4 shrink-0 text-[#a39e97] transition-transform', abierto && 'rotate-180')} />
      </button>
      {abierto && <AsientoEntero id={m.asiento_id} centros={centros} />}
    </li>
  )
}

const ENCABEZADO = <Encabezado titulo="Libro mayor" subtitulo="Los movimientos de una cuenta y su saldo" icon={BookText} />

function Mayor() {
  const [filtros, cambiar] = useFiltrosUrl()
  const plan = useSWR<PlanRespuesta | NoDisponible>('/api/contable/plan', fetcherIva, { revalidateOnFocus: false })
  const p = plan.data?.disponible ? plan.data : null
  const pedido = filtros.cuenta ? consulta({ cuenta: filtros.cuenta, desde: filtros.desde, hasta: filtros.hasta, centro: filtros.centro ?? '', sub: filtros.sub ?? '' }) : null
  const mayor = useSWR<MayorRespuesta | NoDisponible>(pedido ? `/api/contable/mayor?${pedido}` : null, fetcherIva, { revalidateOnFocus: false })
  const d = mayor.data?.disponible ? mayor.data : null
  const [ver, setVer] = useState<{ pedido: string | null; n: number }>({ pedido: null, n: TANDA })
  const cuantos = ver.pedido === pedido ? ver.n : TANDA

  const { conMovimientos, sinMovimientos } = useMemo(() => {
    const usadas = new Set(p?.usadas)
    const elegibles = (p?.cuentas ?? []).filter((c) => c.imputable || usadas.has(c.id))
    return { conMovimientos: elegibles.filter((c) => usadas.has(c.id)), sinMovimientos: elegibles.filter((c) => !usadas.has(c.id)) }
  }, [p])

  const noDisp = (plan.data && !plan.data.disponible ? plan.data.error : null) ?? (mayor.data && !mayor.data.disponible ? mayor.data.error : null)
  if (!p || noDisp) return <Estado encabezado={ENCABEZADO} cargando={!plan.error && !noDisp} error={plan.error} noDisponible={noDisp} />

  const centros = new Map(p.centros.map((c) => [c.id, c.nombre]))
  const subs = d?.subcuentas ?? []
  const visibles = d?.movimientos.slice(0, cuantos) ?? []
  const faltan = (d?.movimientos.length ?? 0) - visibles.length
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {ENCABEZADO}
      <Ayuda leccion="mayor-sumas" />
      <FiltrosReporte filtros={filtros} cambiar={cambiar} centros={p.centros} fechaArranque={p.config.fecha_arranque}>
        <label className="block space-y-1">
          <span className={LABEL}>Cuenta</span>
          <select className={SELECT} value={filtros.cuenta ?? ''} onChange={(e) => cambiar({ cuenta: e.target.value, sub: '' })}>
            <option value="">Elegí una cuenta…</option>
            <optgroup label="Con movimientos">{conMovimientos.map((c) => <option key={c.id} value={c.id}>{etiquetaCuenta(c)}</option>)}</optgroup>
            <optgroup label="Sin movimientos">{sinMovimientos.map((c) => <option key={c.id} value={c.id}>{etiquetaCuenta(c)}</option>)}</optgroup>
          </select>
        </label>
        {(subs.length > 0 || filtros.sub) && (
          <label className="block space-y-1">
            <span className={LABEL}>Subcuenta</span>
            <select className={SELECT} value={filtros.sub ?? ''} onChange={(e) => cambiar({ sub: e.target.value })}>
              <option value="">Todas</option>
              {filtros.sub && !subs.some((s) => s.id === filtros.sub) && <option value={filtros.sub}>{filtros.sub}</option>}
              {subs.map((s) => <option key={s.id} value={s.id}>{s.nombre}</option>)}
            </select>
          </label>
        )}
      </FiltrosReporte>

      {!filtros.cuenta ? (
        <p className={cn(TARJETA, 'text-[12px] leading-snug text-[#7d6c64]')}>Elegí la cuenta que querés ver. También podés tocarla en «Sumas y saldos».</p>
      ) : mayor.error ? (
        <Estado encabezado={null} cargando={false} error={mayor.error} />
      ) : !d ? (
        <LoadingState message="Buscando los movimientos…" />
      ) : (
        <>
          <Avisos a={d.avisos} />
          <section className={TARJETA}>
            <p className="text-[13px] font-bold leading-snug text-[#3d2c24]"><span className="font-mono text-[11px] font-normal text-[#a39e97]">{d.cuenta.codigo}</span> {d.cuenta.nombre}</p>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[10.5px] text-[#a39e97]">
              {([[`Saldo antes del ${fechaAR(d.desde)}`, conLetra(d.anterior)], [`Saldo al ${fechaAR(d.hasta)}`, conLetra(d.saldo)], ['Debe', pesos(d.debe)], ['Haber', pesos(d.haber)]] as const).map(([titulo, v]) => (
                <div key={titulo}><dt>{titulo}</dt><dd className="text-[14px] font-bold tabular-nums text-[#3d2c24]">{v}</dd></div>
              ))}
            </dl>
            <p className="text-[11px] text-[#a39e97]">D: saldo deudor · A: saldo acreedor</p>
          </section>
          {!d.movimientos.length ? (
            <p className={cn(TARJETA, 'text-[12px] text-[#7d6c64]')}>Sin movimientos en esas fechas.</p>
          ) : (
            <ul className="divide-y divide-[#f3efe9] overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]">
              {visibles.map((m) => <Movimiento key={m.id} m={m} centros={centros} verCentro={!filtros.centro} />)}
            </ul>
          )}
          {faltan > 0 && <button type="button" className={BOTON_SUAVE} onClick={() => setVer({ pedido, n: cuantos + TANDA * 3 })}>Ver más ({faltan} sin mostrar)</button>}
          <a className={BOTON_EXCEL} href={`/api/contable/mayor?${pedido}&formato=excel`}><Download className="size-4" /> Bajar este mayor en Excel</a>
        </>
      )}
    </div>
  )
}

export default function MayorPage() {
  return <Suspense fallback={<Estado encabezado={ENCABEZADO} cargando error={null} />}><Mayor /></Suspense>
}
