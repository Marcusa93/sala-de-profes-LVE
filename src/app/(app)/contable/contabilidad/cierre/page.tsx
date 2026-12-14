'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { toast } from 'sonner'
import { CalendarCheck, CheckCircle2, Circle, Loader2, Lock, Unlock, XCircle } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible } from '@/lib/contable/plan'
import type { CierreRespuesta } from '@/lib/contable/automatico'
import { BOTON, BOTON_SUAVE, INPUT, TARJETA, enviarIva, fetcherIva } from '../../../iva/_components/formato'
import { Ayuda, Encabezado, Estado, mesAnteriorDe, mesDeHoy, nombreMes } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Cierre del mes
// ---------------------------------------------------------------------------

export default function CierrePage() {
  const [mes, setMes] = useState(() => mesAnteriorDe(mesDeHoy()))
  useEffect(() => {
    const p = new URLSearchParams(window.location.search).get('periodo')
    if (p && /^\d{4}-\d{2}$/.test(p)) setMes(p)
  }, [])
  const { data, error, isLoading, mutate } = useSWR<CierreRespuesta | NoDisponible>(`/api/contable/cierre?periodo=${mes}`, fetcherIva, { revalidateOnFocus: false })
  const [nota, setNota] = useState('')
  const [enviando, setEnviando] = useState(false)
  const encabezado = <Encabezado titulo="Cierre del mes" subtitulo="Lo que tiene que estar hecho antes de cerrar" icon={CalendarCheck} />
  const d = data?.disponible ? data : null

  async function accion(cuerpo: Record<string, unknown>, ok: string) {
    setEnviando(true)
    const r = await enviarIva('/api/contable/cierre', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ periodo: mes, ...cuerpo }) })
    setEnviando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success(ok)
    mutate()
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}
      <Ayuda leccion="cierre" />
      <input type="month" className={INPUT} value={mes} max={mesDeHoy()} onChange={(e) => e.target.value && setMes(e.target.value)} />
      {!d ? (
        <Estado encabezado={null} cargando={isLoading} error={error} noDisponible={data && !data.disponible ? data.error : null} />
      ) : (
        <>
          {d.cerrado && (
            <p className="flex items-center gap-2 rounded-xl bg-[#f0f7f5] px-3 py-2.5 text-[12.5px] font-semibold text-[#006d5a]">
              <Lock className="size-4" /> {nombreMes(d.periodo)} está cerrado{d.cerrado.por ? ` por ${d.cerrado.por}` : ''} el {new Date(d.cerrado.at).toLocaleDateString('es-AR')}.{d.cerrado.nota ? ` ${d.cerrado.nota}` : ''}
            </p>
          )}
          <section className={TARJETA}>
            <ul className="space-y-2.5">
              {d.pasos.map((p) => (
                <li key={p.id} className="flex items-start gap-2">
                  {p.ok ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#006d5a]" /> : p.obligatorio ? <XCircle className="mt-0.5 size-4 shrink-0 text-[#c2410c]" /> : <Circle className="mt-0.5 size-4 shrink-0 text-[#c9a46a]" />}
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12.5px] font-bold text-[#3d2c24]">{p.titulo}{!p.obligatorio && <span className="ml-1 font-normal text-[#a39e97]">(recomendado)</span>}</span>
                    <span className="block text-[11.5px] leading-snug text-[#7d6c64]">{p.detalle}</span>
                    {!p.ok && (p.href || p.leccion) && (
                      <span className="flex gap-3 text-[11.5px] font-bold">
                        {p.href && <Link href={p.href} className="text-[#006d5a] underline">Resolver</Link>}
                        {p.leccion && <Link href={`/contable/contabilidad/aprender?leccion=${p.leccion}`} className="text-[#7d6c64] underline">Cómo se hace</Link>}
                      </span>
                    )}
                  </span>
                </li>
              ))}
            </ul>
          </section>
          {!d.cerrado && d.esContador && (
            <section className={TARJETA}>
              <input className={INPUT} placeholder="Nota para el contador (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} />
              <button className={BOTON} disabled={enviando || !d.puedeCerrar} onClick={() => confirm(`¿Cerrar ${nombreMes(d.periodo)}? Después nadie puede grabar ni borrar asientos de ese mes.`) && accion({ accion: 'cerrar', nota }, 'Mes cerrado')}>
                {enviando ? <Loader2 className="size-4 animate-spin" /> : <Lock className="size-4" />} Cerrar {nombreMes(d.periodo)}
              </button>
              {!d.puedeCerrar && d.esSocio && (
                <button className={cn(BOTON_SUAVE)} disabled={enviando} onClick={() => confirm('Faltan pasos obligatorios. ¿Cerrar igual? Queda registrado lo que faltaba.') && accion({ accion: 'cerrar', nota, forzar: true }, 'Mes cerrado')}>Cerrar igual (socio)</button>
              )}
              {!d.puedeCerrar && <p className="text-[11.5px] text-[#7d6c64]">Para cerrar, todo lo obligatorio tiene que estar en verde.</p>}
            </section>
          )}
          {d.cerrado && d.esSocio && (
            <button className={BOTON_SUAVE} disabled={enviando} onClick={() => confirm('¿Reabrir el mes? Se va a poder volver a tocar.') && accion({ accion: 'reabrir' }, 'Mes reabierto')}><Unlock className="size-4" /> Reabrir (solo socios)</button>
          )}
        </>
      )}
    </div>
  )
}
