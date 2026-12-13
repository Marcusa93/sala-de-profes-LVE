'use client'

import Link from 'next/link'
import { ArrowLeft, type LucideIcon } from 'lucide-react'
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
