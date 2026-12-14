'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { CheckCircle2, ChevronDown, Circle, GraduationCap } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LECCIONES, type AprenderRespuesta, type Leccion } from '@/lib/contable/automatico'
import { TARJETA, enviarIva, fetcherIva, pesosRedondo } from '../../../iva/_components/formato'
import { Encabezado } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Aprender
// ---------------------------------------------------------------------------
// Lecciones cortas con un paso práctico en la app. Cada persona marca las que
// vio; el consejo del día de la portada sugiere la siguiente.
// ---------------------------------------------------------------------------

const PARA: Record<Leccion['para'], string> = { todos: 'Para todos', operaciones: 'Para operaciones', contador: 'Para el contador' }

function TarjetaLeccion({ l, vista, abierta, alAbrir, alMarcar }: { l: Leccion; vista: boolean; abierta: boolean; alAbrir: () => void; alMarcar: (v: boolean) => void }) {
  return (
    <li id={l.id} className={cn(TARJETA, abierta && 'ring-[#006d5a]/40')}>
      <button type="button" onClick={alAbrir} className="flex w-full items-start gap-2 text-left">
        {vista ? <CheckCircle2 className="mt-0.5 size-4 shrink-0 text-[#006d5a]" /> : <Circle className="mt-0.5 size-4 shrink-0 text-[#c9c2b8]" />}
        <span className="min-w-0 flex-1">
          <span className="block text-[13.5px] font-bold text-[#3d2c24]">{l.titulo}</span>
          <span className="block text-[10.5px] text-[#a39e97]">{l.minutos} min · {PARA[l.para]}</span>
        </span>
        <ChevronDown className={cn('size-4 shrink-0 text-[#a39e97] transition-transform', abierta && 'rotate-180')} />
      </button>
      {abierta && (
        <div className="space-y-2 text-[12.5px] leading-snug text-[#3d2c24]">
          {l.parrafos.map((p, i) => <p key={i}>{p}</p>)}
          {l.ejemplo && (
            <div className="space-y-1 rounded-xl bg-[#faf8f5] p-2.5 ring-1 ring-[#ebe6df]">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#a39e97]">Ejemplo: {l.ejemplo.titulo}</p>
              <table className="w-full text-[12px]">
                <thead><tr className="text-[10px] uppercase text-[#a39e97]"><th className="text-left font-semibold">Cuenta</th><th className="text-right font-semibold">Debe</th><th className="text-right font-semibold">Haber</th></tr></thead>
                <tbody>
                  {l.ejemplo.renglones.map((r, i) => (
                    <tr key={i}><td className={cn(r.haber && 'pl-4')}>{r.cuenta}</td><td className="text-right tabular-nums">{r.debe ? pesosRedondo(r.debe) : ''}</td><td className="text-right tabular-nums">{r.haber ? pesosRedondo(r.haber) : ''}</td></tr>
                  ))}
                </tbody>
              </table>
              <p className="text-[11.5px] text-[#7d6c64]">{l.ejemplo.nota}</p>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-3 pt-1">
            {l.practica && <Link href={l.practica.href} className="rounded-lg bg-[#006d5a] px-3 py-1.5 text-[12px] font-bold text-white">Practicar: {l.practica.texto}</Link>}
            <button onClick={() => alMarcar(!vista)} className="text-[12px] font-semibold text-[#7d6c64] underline">{vista ? 'Marcar como no vista' : 'Ya la entendí'}</button>
          </div>
        </div>
      )}
    </li>
  )
}

export default function AprenderPage() {
  const { data, mutate } = useSWR<AprenderRespuesta>('/api/contable/aprender', fetcherIva, { revalidateOnFocus: false })
  const [abierta, setAbierta] = useState<string | null>(null)
  useEffect(() => {
    const l = new URLSearchParams(window.location.search).get('leccion')
    if (l) {
      setAbierta(l)
      setTimeout(() => document.getElementById(l)?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 300)
    }
  }, [])
  const vistas = new Set(data?.vistas ?? [])

  async function marcar(id: string, vista: boolean) {
    mutate({ disponible: true, vistas: vista ? [...vistas, id] : [...vistas].filter((x) => x !== id), consejo: data?.consejo ?? null }, false)
    await enviarIva('/api/contable/aprender', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ leccion: id, vista }) })
    mutate()
  }
  async function abrir(id: string) {
    const nueva = abierta === id ? null : id
    setAbierta(nueva)
    // Abrir una lección la marca como vista (se puede desmarcar)
    if (nueva && !vistas.has(id)) marcar(id, true)
  }

  const hechas = LECCIONES.filter((l) => vistas.has(l.id)).length
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      <Encabezado titulo="Aprender" subtitulo="Contabilidad en palabras simples" icon={GraduationCap} />
      <div className="space-y-1.5 rounded-2xl bg-white p-3.5 ring-1 ring-[#ebe6df]">
        <p className="text-[12.5px] font-bold text-[#3d2c24]">Tu avance: {hechas} de {LECCIONES.length}</p>
        <div className="h-2 overflow-hidden rounded-full bg-[#f3efe9]"><div className="h-full rounded-full bg-[#006d5a]" style={{ width: `${(hechas / LECCIONES.length) * 100}%` }} /></div>
        <p className="text-[11.5px] leading-snug text-[#7d6c64]">Cada pantalla tiene su «¿Cómo se usa?». Para dudas puntuales, preguntale al contable virtual.</p>
      </div>
      <ul className="space-y-2">
        {LECCIONES.map((l) => <TarjetaLeccion key={l.id} l={l} vista={vistas.has(l.id)} abierta={abierta === l.id} alAbrir={() => abrir(l.id)} alMarcar={(v) => marcar(l.id, v)} />)}
      </ul>
    </div>
  )
}
