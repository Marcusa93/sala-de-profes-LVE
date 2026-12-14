'use client'

import { useEffect, useState } from 'react'
import Link from 'next/link'
import { ArrowLeft, ChevronDown, GraduationCap, type LucideIcon } from 'lucide-react'
import { LECCION } from '@/lib/contable/automatico'
import { LoadingState } from '@/components/ui/LoadingState'

// ---------------------------------------------------------------------------
// Piezas comunes de las pantallas de Contabilidad
// ---------------------------------------------------------------------------

export function Encabezado({ titulo, subtitulo, icon: Icon, volver = '/contable/contabilidad' }: { titulo: string; subtitulo: string; icon: LucideIcon; volver?: string }) {
  return (
    <div className="flex items-center gap-2.5">
      <Link href={volver} aria-label="Volver" className="flex size-9 items-center justify-center rounded-xl bg-white ring-1 ring-[#ebe6df] active:bg-[#faf8f5]">
        <ArrowLeft className="size-4 text-[#3d2c24]" />
      </Link>
      <div className="flex size-9 items-center justify-center rounded-xl bg-[#006d5a]/10">
        <Icon className="size-4 text-[#006d5a]" strokeWidth={1.75} />
      </div>
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-[#3d2c24]">{titulo}</h1>
        <p className="text-[12px] text-[#7d6c64]">{subtitulo}</p>
      </div>
    </div>
  )
}

/** Cargando, error o «falta la migración»: lo que se muestra antes de tener datos */
export function Estado({ encabezado, cargando, error, noDisponible }: { encabezado: React.ReactNode; cargando: boolean; error: unknown; noDisponible?: string | null }) {
  const status = (error as { status?: number } | null)?.status
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}
      {cargando ? (
        <LoadingState message="Cargando…" />
      ) : noDisponible ? (
        <p className="rounded-xl bg-[#fdf3e3] px-3 py-2.5 text-[12px] font-semibold text-[#9a6418]">{noDisponible}</p>
      ) : error ? (
        <p className="py-6 text-center text-sm text-[#7d6c64]">{status === 403 ? 'La contabilidad la ven solo los socios y el Jefe de Operaciones.' : (error as Error).message}</p>
      ) : null}
    </div>
  )
}

export const SELECT = 'w-full rounded-xl border border-[#ebe6df] bg-[#faf8f5] px-2.5 py-2 text-[13px] text-[#3d2c24] focus:border-[#006d5a] focus:outline-none'

/** «Cuenta 1.1.1.01 · Caja Santa Fe» para listas desplegables */
export const etiquetaCuenta = (c: { codigo: string; nombre: string }) => `${c.codigo} · ${c.nombre}`

/** «¿Cómo se usa?»: la lección de la pantalla, plegada; se abre sola la primera vez */
export function Ayuda({ leccion }: { leccion: string }) {
  const l = LECCION[leccion]
  const clave = `contable_ayuda_${leccion}`
  const [abierta, setAbierta] = useState(false)
  useEffect(() => {
    try {
      if (!localStorage.getItem(clave)) {
        setAbierta(true)
        localStorage.setItem(clave, '1')
      }
    } catch {
      /* sin localStorage */
    }
  }, [clave])
  if (!l) return null
  return (
    <div className="rounded-2xl bg-[#f0f7f5] px-3.5 py-2.5 ring-1 ring-[#d5ebe5]">
      <button type="button" onClick={() => setAbierta(!abierta)} className="flex w-full items-center gap-2 text-left">
        <GraduationCap className="size-4 shrink-0 text-[#006d5a]" />
        <span className="flex-1 text-[12.5px] font-bold text-[#006d5a]">¿Cómo se usa? {l.titulo}</span>
        <ChevronDown className={`size-4 text-[#006d5a] transition-transform ${abierta ? 'rotate-180' : ''}`} />
      </button>
      {abierta && (
        <div className="mt-2 space-y-1.5 text-[12px] leading-snug text-[#2f4f47]">
          {l.parrafos.map((p, i) => <p key={i}>{p}</p>)}
          <Link href={`/contable/contabilidad/aprender?leccion=${l.id}`} className="inline-block font-bold text-[#006d5a] underline">Ver la lección completa ({l.minutos} min)</Link>
        </div>
      )}
    </div>
  )
}

/** Pestañas simples */
export function Pestanas<T extends string>({ valor, opciones, alCambiar }: { valor: T; opciones: { id: T; titulo: string; marca?: number }[]; alCambiar: (v: T) => void }) {
  return (
    <div className="flex gap-1 rounded-xl bg-[#f3efe9] p-1">
      {opciones.map((o) => (
        <button
          key={o.id}
          type="button"
          onClick={() => alCambiar(o.id)}
          className={`flex-1 rounded-lg px-2 py-1.5 text-[12px] font-bold ${valor === o.id ? 'bg-white text-[#3d2c24] shadow-sm' : 'text-[#7d6c64]'}`}
        >
          {o.titulo}
          {o.marca ? <span className="ml-1 rounded-full bg-[#ea504c] px-1.5 text-[10px] text-white">{o.marca}</span> : null}
        </button>
      ))}
    </div>
  )
}

/** Mes AAAA-MM de hoy (hora Argentina) y del mes anterior */
export const mesDeHoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7)
export const mesAnteriorDe = (m: string) => new Date(Date.parse(`${m}-01T12:00:00Z`) - 86_400_000).toISOString().slice(0, 7)
export const nombreMes = (m: string) => new Date(`${m}-15T12:00:00Z`).toLocaleDateString('es-AR', { month: 'long', year: 'numeric', timeZone: 'UTC' })
