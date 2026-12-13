'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { ChevronLeft, ChevronRight, Download, Landmark } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/LoadingState'
import { RAZON_SOCIAL, nombrePeriodo, periodoAnterior, periodoSiguiente } from '@/lib/iva/reglas'
import type { ListaIva, PeriodoIva } from '@/lib/iva/tipos'
import { fetcherIva, pesos } from './_components/formato'
import { Archivos } from './_components/Archivos'
import { Declaracion } from './_components/Declaracion'
import { TabLibro } from './_components/TabLibro'
import { TabCompras } from './_components/TabCompras'
import { TabVentas } from './_components/TabVentas'
import { TabAjustes } from './_components/TabAjustes'
import { TabFudo } from './_components/TabFudo'

// ---------------------------------------------------------------------------
// IVA — libros de compras y ventas y la DDJJ del mes (pedido de Marco, 09/12)
// Es el sector Impositivo de Contable (13/12): los libros salen de ARCA.
// ---------------------------------------------------------------------------
// Una sola razón social para Santa Fe y la 24. Se suben los dos archivos de
// Mis Comprobantes de ARCA del mes, se cargan a mano las notas de débito de
// los bancos y los datos del F.931 / retenciones, y la app arma los libros y
// el resultado. Lo ven los socios y Joaquín (lib/operaciones/acceso).
// ---------------------------------------------------------------------------

type Tab = 'libro' | 'compras' | 'fudo' | 'ventas' | 'ajustes'
const TABS: { v: Tab; label: string }[] = [
  { v: 'libro', label: 'Libro' },
  { v: 'compras', label: 'Compras' },
  { v: 'fudo', label: 'Cruce con Fudo' },
  { v: 'ventas', label: 'Ventas' },
  { v: 'ajustes', label: 'Cargar a mano' },
]

type Respuesta = PeriodoIva | { disponible: false; error: string }

/** El mes de hoy, hora de Argentina */
const mesDeHoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7)

export default function IvaPage() {
  // Arranca en el mes que toca presentar: el anterior al de hoy
  const [mesActual] = useState(mesDeHoy)
  const [periodo, setPeriodo] = useState(() => periodoAnterior(mesActual))
  const [tab, setTab] = useState<Tab>('libro')
  // Desde Contable se llega con ?tab=compras o ?tab=libro
  useEffect(() => {
    const pedido = new URLSearchParams(window.location.search).get('tab')
    if (pedido && TABS.some((t) => t.v === pedido)) setTab(pedido as Tab)
  }, [])
  const { data: lista, mutate: mutateLista } = useSWR<ListaIva>('/api/iva', fetcherIva)
  const { data, error, isLoading, mutate } = useSWR<Respuesta>(`/api/iva/${periodo}`, fetcherIva, { revalidateOnFocus: false })

  function actualizar(p: PeriodoIva) {
    void mutate(p, { revalidate: false })
    void mutateLista()
  }

  const encabezado = (
    <div className="flex items-center gap-2.5">
      <div className="flex size-9 items-center justify-center rounded-xl bg-[#006d5a]/10">
        <Landmark className="size-4 text-[#006d5a]" strokeWidth={1.75} />
      </div>
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-[#3d2c24]">Impositivo · IVA</h1>
        <p className="text-[12px] text-[#7d6c64]">Libros IVA Ventas y Compras y la declaración · {RAZON_SOCIAL}</p>
      </div>
    </div>
  )

  if (error && !data) {
    const status = (error as { status?: number }).status
    return (
      <div className="mx-auto max-w-lg space-y-4 pb-32">
        {encabezado}
        <p className="py-6 text-center text-sm text-[#7d6c64]">{status === 403 ? 'El IVA lo ven solo los socios y el Jefe de Operaciones.' : (error as Error).message}</p>
      </div>
    )
  }

  const cargados = (lista?.periodos ?? []).filter((x) => x.archivo_emitidos || x.archivo_recibidos)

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
      {cargados.length > 0 && (
        <div className="-mt-2 flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {cargados.map((x) => (
            <button
              key={x.periodo}
              type="button"
              onClick={() => setPeriodo(x.periodo)}
              className={cn('shrink-0 rounded-full px-3 py-1 text-[11px] font-semibold capitalize', x.periodo === periodo ? 'bg-[#006d5a] text-white' : 'bg-white text-[#3d2c24] ring-1 ring-[#ebe6df]')}
              title={x.resultado ? (x.resultado.a_pagar > 0 ? `A pagar ${pesos(x.resultado.a_pagar)}` : `Saldo a favor ${pesos(x.resultado.saldo_tecnico)}`) : undefined}
            >
              {nombrePeriodo(x.periodo)}
            </button>
          ))}
        </div>
      )}

      {isLoading && !data ? (
        <LoadingState />
      ) : !data ? null : !data.disponible ? (
        <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[12px] font-semibold text-[#ea504c]">{data.error}</p>
      ) : data.periodo !== periodo ? (
        <LoadingState />
      ) : (
        <>
          <Archivos p={data} onCambio={actualizar} />
          <Declaracion p={data} />

          <nav aria-label="Secciones" className="sticky top-0 z-10 -mx-4 overflow-x-auto bg-background/95 px-4 py-2 backdrop-blur [scrollbar-width:none]">
            <div className="flex gap-1.5" role="tablist">
              {TABS.map((t) => (
                <button
                  key={t.v}
                  type="button"
                  role="tab"
                  aria-selected={tab === t.v}
                  onClick={() => setTab(t.v)}
                  className={cn('flex shrink-0 items-center gap-1.5 rounded-full px-3.5 py-2 text-[12.5px] font-bold transition-colors', tab === t.v ? 'bg-[#006d5a] text-white' : 'bg-white text-[#3d2c24] ring-1 ring-[#ebe6df]')}
                >
                  {t.label}
                  {t.v === 'compras' && data.posibles.length > 0 && <span className="rounded-full bg-[#d4943a] px-1.5 text-[10px] text-white">{data.posibles.length}</span>}
                </button>
              ))}
            </div>
          </nav>

          {tab === 'libro' && <TabLibro p={data} />}
          {tab === 'compras' && <TabCompras p={data} onCambio={actualizar} />}
          {tab === 'fudo' && <TabFudo periodo={periodo} onCambioIva={actualizar} />}
          {tab === 'ventas' && <TabVentas p={data} />}
          {tab === 'ajustes' && <TabAjustes key={`${periodo}:${JSON.stringify(data.datos)}`} p={data} onCambio={actualizar} />}

          {(data.resumen.ventas.cantidad > 0 || data.resumen.compras.cantidad > 0) && (
            <a
              href={`/api/iva/${periodo}/excel`}
              className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-white py-2.5 text-sm font-bold text-[#006d5a] ring-1 ring-[#ebe6df] active:scale-[0.98]"
            >
              <Download className="size-4" /> Bajar los libros en Excel
            </a>
          )}

          <details className="rounded-2xl bg-white p-3.5 text-[12px] text-[#7d6c64] ring-1 ring-[#ebe6df]">
            <summary className="cursor-pointer text-[13px] font-bold text-[#3d2c24]">Cómo se usa</summary>
            <ol className="mt-2 list-decimal space-y-1.5 pl-4 leading-snug">
              <li><b>Subí los dos archivos de ARCA</b> del mes (Mis Comprobantes Emitidos y Recibidos). La app se da cuenta sola de cuál es cuál.</li>
              <li><b>Compras:</b> la app saca del libro las facturas anuladas con una NC del mismo proveedor y las de $0. Si te pregunta por alguna NC, decidí si anula la factura o no.</li>
              <li><b>Cargá a mano</b> las notas de débito de los bancos (en Compras) y, en «Cargar a mano», las retenciones, las contribuciones del F.931 y, el primer mes, los saldos a favor del mes anterior. Después los saldos pasan solos de un mes al otro.</li>
              <li><b>Cruce con Fudo:</b> la app une cada compra de ARCA con su gasto en Fudo. Muestra lo que falta cargar en Fudo y las facturas A que están en Fudo pero no en ARCA: esas se suman al IVA con un botón.</li>
              <li><b>Comparar:</b> si cargás lo que presentó el estudio, la declaración muestra si da igual.</li>
              <li><b>Excel:</b> baja la DDJJ, el libro de ventas, el de compras y lo que quedó afuera, para el contador.</li>
            </ol>
          </details>
        </>
      )}
    </div>
  )
}
