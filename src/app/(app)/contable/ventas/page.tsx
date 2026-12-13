'use client'

import { useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { ChevronLeft, ChevronRight, Landmark, TrendingUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/LoadingState'
import { nombrePeriodo, periodoAnterior, periodoSiguiente } from '@/lib/iva/reglas'
import { TOLERANCIA_DIA, type VentasLocal, type VentasRespuesta } from '@/lib/contable/ventas'
import { fechaCorta, fetcherIva, pesos, pesosRedondo, TARJETA } from '../../iva/_components/formato'

// ---------------------------------------------------------------------------
// Contable · Ventas (Marco, 13/12)
// ---------------------------------------------------------------------------
// Lo vendido en Fudo en el mes, por medio de pago, contra lo facturado en ARCA
// por el punto de venta de cada local. El libro IVA Ventas está en Impositivo
// (/iva): sale de Mis Comprobantes Emitidos. El cruce está en lib/contable/ventas.
// ---------------------------------------------------------------------------

type Respuesta = VentasRespuesta | { disponible: false; error: string }

const mesDeHoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7)
const DIAS_SEMANA = ['dom', 'lun', 'mar', 'mié', 'jue', 'vie', 'sáb']
const diaSemana = (f: string) => DIAS_SEMANA[new Date(`${f}T12:00:00Z`).getUTCDay()]

function textoDiferencia(dif: number) {
  if (Math.abs(dif) < 0.01) return { txt: 'Coincide', cls: 'text-[#006d5a]' }
  return dif > 0
    ? { txt: `${pesos(dif)} sin facturar`, cls: 'text-[#ea504c]' }
    : { txt: `${pesos(-dif)} facturado de más`, cls: 'text-[#9a6418]' }
}

function Local({ l, arcaCargado }: { l: VentasLocal; arcaCargado: boolean }) {
  const [verDias, setVerDias] = useState(false)
  const d = textoDiferencia(l.diferencia)
  const diasConMovimiento = l.dias.filter((x) => x.fudo > 0 || x.arca > 0)
  const marcados = diasConMovimiento.filter((x) => x.marcar)
  const totalMedios = l.porMedio.reduce((s, m) => s + m.total, 0)

  return (
    <section className={TARJETA}>
      <div className="flex items-baseline justify-between gap-2">
        <p className="text-[14px] font-bold text-[#3d2c24]">{l.nombre}</p>
        <p className="text-[10.5px] text-[#a39e97]">Punto de venta {l.pv}</p>
      </div>
      {l.error && <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] font-semibold text-[#9a6418]">Fudo: {l.error}</p>}

      <div className="grid grid-cols-2 gap-2">
        <div className="rounded-xl bg-[#faf8f5] px-3 py-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]">Vendido en Fudo</p>
          <p className="text-[15px] font-bold tabular-nums text-[#3d2c24]">{l.error ? '—' : pesosRedondo(l.fudo.total)}</p>
          <p className="text-[10.5px] text-[#a39e97]">{l.fudo.tickets} ventas cerradas</p>
        </div>
        <div className="rounded-xl bg-[#faf8f5] px-3 py-2">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]">Facturado en ARCA</p>
          <p className="text-[15px] font-bold tabular-nums text-[#3d2c24]">{arcaCargado ? pesosRedondo(l.arca.total) : '—'}</p>
          <p className="text-[10.5px] text-[#a39e97]">{arcaCargado ? `${l.arca.comprobantes} comprobantes · IVA ${pesosRedondo(l.arca.iva)}` : 'Falta subir el mes'}</p>
        </div>
      </div>

      {arcaCargado && !l.error && (
        <p className={cn('rounded-xl px-3 py-2 text-[12.5px] font-bold', l.marcar ? 'bg-[#fef2f2]' : 'bg-[#e8f3f0]', d.cls)}>
          {d.txt}
          {l.porcentaje != null && Math.abs(l.diferencia) >= 0.01 && <span className="font-semibold"> ({Math.abs(l.porcentaje).toLocaleString('es-AR')} % de lo vendido)</span>}
        </p>
      )}

      {l.porMedio.length > 0 && (
        <div>
          <p className="mb-1 text-[12px] font-bold text-[#3d2c24]">Por medio de pago (Fudo)</p>
          <table className="w-full text-[12px] text-[#3d2c24]">
            <tbody className="divide-y divide-[#f3efe9]">
              {l.porMedio.map((m) => (
                <tr key={m.medio}>
                  <td className="py-1 pr-2">{m.medio}</td>
                  <td className="py-1 text-right text-[10.5px] text-[#a39e97]">{totalMedios > 0 ? `${Math.round((m.total / totalMedios) * 100)} %` : ''}</td>
                  <td className="py-1 pl-2 text-right font-semibold tabular-nums">{pesosRedondo(m.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}

      {diasConMovimiento.length > 0 && (
        <div>
          <button type="button" onClick={() => setVerDias((v) => !v)} className="flex w-full items-center justify-between text-left text-[12px] font-bold text-[#006d5a]">
            <span>
              Día por día
              {arcaCargado && marcados.length > 0 && <span className="ml-1.5 rounded-full bg-[#fef2f2] px-1.5 py-px text-[10.5px] text-[#ea504c]">{marcados.length} para mirar</span>}
            </span>
            <span>{verDias ? 'Ocultar' : 'Ver'}</span>
          </button>
          {verDias && (
            <table className="mt-1.5 w-full text-[11.5px] text-[#3d2c24]">
              <thead>
                <tr className="text-[10px] text-[#a39e97]">
                  <th className="py-0.5 text-left font-semibold">Día</th>
                  <th className="py-0.5 text-right font-semibold">Fudo</th>
                  <th className="py-0.5 text-right font-semibold">ARCA</th>
                  <th className="py-0.5 text-right font-semibold">Diferencia</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#f3efe9]">
                {diasConMovimiento.map((x) => (
                  <tr key={x.fecha} className={cn(x.marcar && arcaCargado && 'bg-[#fef2f2]')}>
                    <td className="py-1 pr-1 whitespace-nowrap">{diaSemana(x.fecha)} {fechaCorta(x.fecha)}</td>
                    <td className="py-1 text-right tabular-nums">{pesosRedondo(x.fudo)}</td>
                    <td className="py-1 text-right tabular-nums">{arcaCargado ? pesosRedondo(x.arca) : '—'}</td>
                    <td className={cn('py-1 text-right font-semibold tabular-nums', x.diferencia > 0 ? 'text-[#ea504c]' : x.diferencia < 0 ? 'text-[#9a6418]' : 'text-[#a39e97]')}>
                      {arcaCargado ? pesosRedondo(x.diferencia) : ''}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </div>
      )}
    </section>
  )
}

export default function VentasContablePage() {
  const [mesActual] = useState(mesDeHoy)
  const [periodo, setPeriodo] = useState(() => periodoAnterior(mesActual))
  const { data, error, isLoading } = useSWR<Respuesta>(`/api/contable/ventas/${periodo}`, fetcherIva, { revalidateOnFocus: false })

  const encabezado = (
    <div className="flex items-center gap-2.5">
      <div className="flex size-9 items-center justify-center rounded-xl bg-[#006d5a]/10">
        <TrendingUp className="size-4 text-[#006d5a]" strokeWidth={1.75} />
      </div>
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-[#3d2c24]">Ventas y facturación</h1>
        <p className="text-[12px] text-[#7d6c64]">Lo vendido en Fudo contra lo facturado en ARCA</p>
      </div>
    </div>
  )

  if (error && !data) {
    const status = (error as { status?: number }).status
    return (
      <div className="mx-auto max-w-lg space-y-4 pb-32">
        {encabezado}
        <p className="py-6 text-center text-sm text-[#7d6c64]">{status === 403 ? 'Lo contable lo ven solo los socios y el Jefe de Operaciones.' : (error as Error).message}</p>
      </div>
    )
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}

      <div className="flex items-center gap-2 rounded-2xl bg-white p-1.5 ring-1 ring-[#ebe6df]">
        <button type="button" aria-label="Mes anterior" className="rounded-xl p-2 text-[#3d2c24] active:bg-[#f3efe9]" onClick={() => setPeriodo(periodoAnterior(periodo))}>
          <ChevronLeft className="size-4" />
        </button>
        <p className="flex-1 text-center text-[14px] font-bold capitalize text-[#3d2c24]">{nombrePeriodo(periodo)}</p>
        <button
          type="button"
          aria-label="Mes siguiente"
          className="rounded-xl p-2 text-[#3d2c24] active:bg-[#f3efe9] disabled:opacity-30"
          disabled={periodo >= mesActual}
          onClick={() => setPeriodo(periodoSiguiente(periodo))}
        >
          <ChevronRight className="size-4" />
        </button>
      </div>

      {isLoading && !data ? (
        <LoadingState />
      ) : !data ? null : !data.disponible ? (
        <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[12px] font-semibold text-[#ea504c]">{data.error}</p>
      ) : data.periodo !== periodo ? (
        <LoadingState />
      ) : (
        <>
          {!data.arcaCargado && (
            <Link href="/iva" className="block rounded-xl bg-[#fdf3e3] px-3 py-2.5 text-[12px] font-semibold text-[#9a6418]">
              Para cruzar con lo facturado, subí Mis Comprobantes Emitidos de {nombrePeriodo(periodo)} en Impositivo.
            </Link>
          )}
          {data.enCurso && <p className="text-[11.5px] text-[#7d6c64]">El mes todavía no terminó: los números van a cambiar.</p>}

          {data.locales.map((l) => <Local key={l.local} l={l} arcaCargado={data.arcaCargado} />)}

          {data.otrosPV.length > 0 && (
            <section className={TARJETA}>
              <p className="text-[13px] font-bold text-[#3d2c24]">Otros puntos de venta</p>
              <p className="text-[11.5px] text-[#7d6c64]">Facturado en ARCA fuera de los dos locales. No tiene ventas de Fudo para cruzar.</p>
              <ul className="divide-y divide-[#f3efe9] text-[12px] text-[#3d2c24]">
                {data.otrosPV.map((x) => (
                  <li key={x.pv} className="flex items-baseline justify-between gap-2 py-1">
                    <span>{x.nombre} <span className="text-[10.5px] text-[#a39e97]">PV {x.pv} · {x.comprobantes} comp.</span></span>
                    <span className="font-semibold tabular-nums">{pesosRedondo(x.total)}</span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <Link href="/iva" className="flex items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-[#006d5a] ring-1 ring-[#ebe6df] active:scale-[0.98]">
            <Landmark className="size-4" /> Libro IVA Ventas (Impositivo)
          </Link>

          <details className="rounded-2xl bg-white p-3.5 text-[12px] text-[#7d6c64] ring-1 ring-[#ebe6df]">
            <summary className="cursor-pointer text-[13px] font-bold text-[#3d2c24]">Cómo se lee</summary>
            <ul className="mt-2 list-disc space-y-1.5 pl-4 leading-snug">
              <li><b>Vendido en Fudo:</b> las ventas cerradas del mes, con descuentos. Cada día va de 06:00 a 05:59.</li>
              <li><b>Facturado en ARCA:</b> facturas y notas de débito menos notas de crédito del punto de venta del local, según Mis Comprobantes Emitidos.</li>
              <li><b>Sin facturar:</b> se vendió más de lo que se facturó. <b>Facturado de más:</b> al revés.</li>
              <li>ARCA usa la fecha del comprobante: lo facturado después de medianoche cae en el día siguiente. Por eso el control que vale es el del mes; en el día por día se marcan solo las diferencias de más de {pesosRedondo(TOLERANCIA_DIA.pesos)} y del {TOLERANCIA_DIA.porcentaje} %.</li>
              <li>El libro IVA Ventas y la declaración del mes están en <b>Impositivo</b>.</li>
            </ul>
          </details>
        </>
      )}
    </div>
  )
}
