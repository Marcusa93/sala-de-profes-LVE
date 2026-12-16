'use client'

import { Suspense, useMemo } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { ChevronRight, Download, Sigma } from 'lucide-react'
import { cn } from '@/lib/utils'
import { CENTROS_BASE, r2, type NoDisponible } from '@/lib/contable/plan'
import { armarBalance, letraSaldo, type FilaBalance, type SumasRespuesta } from '@/lib/contable/mayor'
import { LoadingState } from '@/components/ui/LoadingState'
import { TARJETA, fetcherIva, pesos } from '../../../iva/_components/formato'
import { Ayuda, Encabezado, Estado } from '../_components/comun'
import { Avisos, BOTON_EXCEL, FiltrosReporte, consulta, useFiltrosUrl } from '../_components/Filtros'

// ---------------------------------------------------------------------------
// Contabilidad · Balance de sumas y saldos (Matías, 16/12)
// ---------------------------------------------------------------------------
// Cada cuenta con lo que se movió en el período y el saldo que quedó, dentro de
// sus rubros. Tocando una cuenta se abre su mayor con las mismas fechas.
// ---------------------------------------------------------------------------

const Saldo = ({ n, className }: { n: number; className?: string }) => (
  <span className={cn('shrink-0 whitespace-nowrap tabular-nums', className)}>{pesos(Math.abs(n))}<span className="ml-1 inline-block w-2.5 text-[10px] font-semibold text-[#a39e97]">{letraSaldo(n)}</span></span>
)

function FilaRubro({ f }: { f: FilaBalance }) {
  return (
    <li className={cn('flex items-baseline gap-2 px-3.5', f.nivel === 1 ? 'bg-[#f3efe9] py-2 text-[12.5px] font-bold text-[#3d2c24]' : 'pb-1 pt-2.5 text-[11.5px] font-bold text-[#7d6c64]')}>
      <span className="min-w-0 flex-1">{f.nombre}</span>
      <Saldo n={f.saldo} />
      <span className="w-4 shrink-0" />
    </li>
  )
}

function FilaCuenta({ f, href }: { f: FilaBalance; href: string }) {
  return (
    <li>
      <Link href={href} className="flex items-center gap-2 px-3.5 py-2 active:bg-[#faf8f5]">
        <span className="min-w-0 flex-1">
          <span className="flex items-baseline gap-2">
            <span className="min-w-0 flex-1 text-[12.5px] font-semibold leading-snug text-[#3d2c24]"><span className="font-mono text-[10.5px] font-normal text-[#a39e97]">{f.codigo}</span> {f.nombre}</span>
            <Saldo n={f.saldo} className={cn('text-[12.5px] font-bold', f.alReves ? 'text-[#c2410c]' : 'text-[#3d2c24]')} />
          </span>
          <span className="block text-[10.5px] tabular-nums text-[#7d6c64]">
            {[f.anterior ? `Antes ${pesos(Math.abs(f.anterior))} ${letraSaldo(f.anterior)}` : null, `Debe ${pesos(f.debe)}`, `Haber ${pesos(f.haber)}`].filter(Boolean).map((x, i) => (
              <span key={i}>{i > 0 && ' · '}<span className="whitespace-nowrap">{x}</span></span>
            ))}
          </span>
          {f.alReves && <span className="block text-[10.5px] font-semibold text-[#c2410c]">Al revés de lo normal: puede faltar un asiento</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-[#a39e97]" />
      </Link>
    </li>
  )
}

const ENCABEZADO = <Encabezado titulo="Sumas y saldos" subtitulo="Cuánto se movió y cuánto quedó en cada cuenta" icon={Sigma} />

function Sumas() {
  const [filtros, cambiar] = useFiltrosUrl()
  const { data, error, isLoading } = useSWR<SumasRespuesta | NoDisponible>(`/api/contable/sumas?${consulta({ desde: filtros.desde, hasta: filtros.hasta })}`, fetcherIva, { revalidateOnFocus: false, keepPreviousData: true })
  const d = data?.disponible ? data : null
  const centro = filtros.centro || null
  const balance = useMemo(() => (d ? armarBalance(d, centro) : null), [d, centro])

  if (!d && (isLoading || (data && !data.disponible))) return <Estado encabezado={ENCABEZADO} cargando={!data} error={null} noDisponible={data && !data.disponible ? data.error : null} />

  const viejo = !!d && (d.desde !== filtros.desde || d.hasta !== filtros.hasta)
  const t = balance?.totales
  const difMovimientos = t ? r2(t.debe - t.haber) : 0
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {ENCABEZADO}
      <Ayuda leccion="mayor-sumas" />
      <FiltrosReporte filtros={filtros} cambiar={cambiar} centros={d?.centros ?? CENTROS_BASE} fechaArranque={d?.fechaArranque ?? null} />
      {error ? (
        <Estado encabezado={null} cargando={false} error={error} />
      ) : !d || !balance || !t || viejo ? (
        <LoadingState message="Sumando…" />
      ) : (
        <>
          <Avisos a={d.avisos} />
          {!balance.filas.length ? (
            <p className={cn(TARJETA, 'text-[12px] leading-snug text-[#7d6c64]')}>No hay asientos hasta esa fecha{centro ? ' en ese centro de costo' : ''}. Los automáticos se generan cada noche; un mes anterior se genera desde «Automático».</p>
          ) : (
            <>
              <section className={TARJETA}>
                <dl className="grid grid-cols-2 gap-x-3 gap-y-2 text-[10.5px] text-[#a39e97]">
                  {([['Debe', t.debe], ['Haber', t.haber], ['Saldos deudores', t.deudor], ['Saldos acreedores', t.acreedor]] as const).map(([titulo, n]) => (
                    <div key={titulo}><dt>{titulo}</dt><dd className="text-[14px] font-bold tabular-nums text-[#3d2c24]">{pesos(n)}</dd></div>
                  ))}
                </dl>
                {centro ? (
                  <p className="text-[11.5px] leading-snug text-[#7d6c64]">Es un solo centro de costo: puede no sumar igual de los dos lados, porque hay asientos que van de un centro a otro.</p>
                ) : difMovimientos || r2(t.deudor - t.acreedor) ? (
                  <p className="text-[12px] font-bold text-[#ea504c]">No balancea por {pesos(Math.abs(difMovimientos || r2(t.deudor - t.acreedor)))}: avisá a sistemas.</p>
                ) : (
                  <p className="text-[12px] font-bold text-[#006d5a]">Balancea: los dos lados suman igual</p>
                )}
              </section>
              <ul className="divide-y divide-[#f3efe9] overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]">
                {balance.filas.map((f) => f.propia
                  ? <FilaCuenta key={f.id} f={f} href={`/contable/contabilidad/mayor?${consulta({ cuenta: f.id, desde: filtros.desde, hasta: filtros.hasta, centro: filtros.centro ?? '' })}`} />
                  : <FilaRubro key={f.id} f={f} />)}
              </ul>
              <p className="px-1 text-[11px] text-[#a39e97]">D: saldo deudor · A: saldo acreedor. Tocá una cuenta para ver sus movimientos.</p>
              <a className={BOTON_EXCEL} href={`/api/contable/sumas?${consulta({ desde: filtros.desde, hasta: filtros.hasta, centro: filtros.centro ?? '', formato: 'excel' })}`}><Download className="size-4" /> Bajar el balance en Excel</a>
              <a className={BOTON_EXCEL} href={`/api/contable/mayor?${consulta({ desde: filtros.desde, hasta: filtros.hasta, centro: filtros.centro ?? '', formato: 'excel' })}`}><Download className="size-4" /> Bajar el mayor de todas las cuentas</a>
            </>
          )}
        </>
      )}
    </div>
  )
}

export default function SumasPage() {
  return <Suspense fallback={<Estado encabezado={ENCABEZADO} cargando error={null} />}><Sumas /></Suspense>
}
