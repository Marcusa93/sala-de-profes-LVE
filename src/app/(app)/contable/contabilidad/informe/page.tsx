'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { LineChart, Loader2, RefreshCw } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible } from '@/lib/contable/plan'
import type { EstadoResultados, FilaResultado, InformeRespuesta } from '@/lib/contable/automatico'
import { BOTON_SUAVE, INPUT, TARJETA, enviarIva, fetcherIva, pesosRedondo } from '../../../iva/_components/formato'
import { Ayuda, Encabezado, Estado, mesAnteriorDe, mesDeHoy, nombreMes } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Informe y estado de resultados por sucursal
// ---------------------------------------------------------------------------

function Bloque({ titulo, filas, total, centros, signo }: { titulo: string; filas: FilaResultado[]; total: Record<string, number>; centros: { id: string; nombre: string }[]; signo: 1 | -1 }) {
  const [abierto, setAbierto] = useState(false)
  return (
    <>
      <tr className="cursor-pointer border-t border-[#f3efe9] font-bold" onClick={() => setAbierto(!abierto)}>
        <td className="py-1 pr-2 text-[#3d2c24]">{abierto ? '▾' : '▸'} {titulo}</td>
        {centros.map((c) => <td key={c.id} className="py-1 text-right tabular-nums">{total[c.id] ? pesosRedondo(signo * total[c.id]) : ''}</td>)}
        <td className="py-1 text-right tabular-nums">{pesosRedondo(signo * (total.total ?? 0))}</td>
      </tr>
      {abierto && filas.map((f) => (
        <tr key={f.codigo} className="text-[#7d6c64]">
          <td className="py-0.5 pl-3 pr-2">{f.nombre}</td>
          {centros.map((c) => <td key={c.id} className="py-0.5 text-right tabular-nums">{f.porCentro[c.id] ? pesosRedondo(signo * f.porCentro[c.id]) : ''}</td>)}
          <td className="py-0.5 text-right tabular-nums">{pesosRedondo(signo * f.total)}</td>
        </tr>
      ))}
    </>
  )
}

function Tabla({ e }: { e: EstadoResultados }) {
  const usados = new Set([...Object.keys(e.totalIngresos), ...Object.keys(e.totalCostos), ...Object.keys(e.totalGastos)])
  const centros = e.centros.filter((c) => usados.has(c.id))
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11.5px]">
        <thead>
          <tr className="text-[10px] uppercase text-[#a39e97]">
            <th className="text-left font-semibold" />
            {centros.map((c) => <th key={c.id} className="text-right font-semibold">{c.nombre}</th>)}
            <th className="text-right font-semibold">Total</th>
          </tr>
        </thead>
        <tbody>
          <Bloque titulo="Ventas e ingresos" filas={e.ingresos} total={e.totalIngresos} centros={centros} signo={1} />
          <Bloque titulo="Costo de ventas" filas={e.costos} total={e.totalCostos} centros={centros} signo={-1} />
          <Bloque titulo="Gastos" filas={e.gastos} total={e.totalGastos} centros={centros} signo={-1} />
          <tr className="border-t-2 border-[#3d2c24] font-bold">
            <td className="py-1.5 text-[#3d2c24]">Resultado</td>
            {centros.map((c) => <td key={c.id} className={cn('py-1.5 text-right tabular-nums', (e.resultado[c.id] ?? 0) < 0 && 'text-[#c2410c]')}>{pesosRedondo(e.resultado[c.id] ?? 0)}</td>)}
            <td className={cn('py-1.5 text-right tabular-nums', (e.resultado.total ?? 0) < 0 && 'text-[#c2410c]')}>{pesosRedondo(e.resultado.total ?? 0)}</td>
          </tr>
        </tbody>
      </table>
    </div>
  )
}

export default function InformePage() {
  const [mes, setMes] = useState(() => mesAnteriorDe(mesDeHoy()))
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('periodo')
    if (p && /^\d{4}-\d{2}$/.test(p)) setMes(p)
  }, [])
  const { data, error, isLoading, mutate } = useSWR<InformeRespuesta | NoDisponible>(`/api/contable/informe?periodo=${mes}`, fetcherIva, { revalidateOnFocus: false })
  const [armando, setArmando] = useState(false)
  const d = data?.disponible ? data : null

  async function armar() {
    setArmando(true)
    const r = await enviarIva('/api/contable/informe', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ periodo: mes }) })
    setArmando(false)
    if (!r.ok) return void toast.error(r.error)
    mutate()
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      <Encabezado titulo="Informe y resultados" subtitulo="Estado de resultados por sucursal" icon={LineChart} />
      <Ayuda leccion="informe" />
      <input type="month" className={INPUT} value={mes} max={mesDeHoy()} onChange={(e) => e.target.value && setMes(e.target.value)} />
      {!d ? (
        <Estado encabezado={null} cargando={isLoading} error={error} noDisponible={data && !data.disponible ? data.error : null} />
      ) : (
        <>
          <section className={TARJETA}>
            <p className="text-[13px] font-bold text-[#3d2c24]">Informe de {nombreMes(d.periodo)}</p>
            {d.informe ? (
              <>
                <p className="whitespace-pre-wrap text-[12.5px] leading-snug text-[#3d2c24]">{d.informe.texto}</p>
                <p className="text-[10.5px] text-[#a39e97]">Armado el {new Date(d.informe.created_at).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires' })}{d.informe.modelo ? ' con IA, sobre los números de la contabilidad' : ''}</p>
              </>
            ) : <p className="text-[12px] text-[#7d6c64]">Todavía no se armó. Se arma solo el día 5 de cada mes.</p>}
            <button className={BOTON_SUAVE} disabled={armando} onClick={armar}>{armando ? <Loader2 className="size-4 animate-spin" /> : <RefreshCw className="size-4" />} {d.informe ? 'Volver a armar' : 'Armar ahora'}</button>
          </section>
          <section className={TARJETA}>
            <p className="text-[13px] font-bold text-[#3d2c24]">Estado de resultados · {nombreMes(d.periodo)}</p>
            {d.resultados.ingresos.length || d.resultados.gastos.length ? <Tabla e={d.resultados} /> : <p className="text-[12px] text-[#7d6c64]">Sin asientos en el mes.</p>}
            {!d.resultados.costos.length && d.resultados.ingresos.length > 0 && <p className="rounded-lg bg-[#fdf3e3] px-2 py-1 text-[11px] text-[#9a6418]">Falta el costo de la mercadería (CMV): el resultado sale más alto de lo real.</p>}
          </section>
          {(d.anterior.ingresos.length > 0 || d.anterior.gastos.length > 0) && (
            <section className={TARJETA}>
              <p className="text-[13px] font-bold text-[#3d2c24]">Mes anterior · {nombreMes(mesAnteriorDe(d.periodo))}</p>
              <Tabla e={d.anterior} />
            </section>
          )}
        </>
      )}
    </div>
  )
}
