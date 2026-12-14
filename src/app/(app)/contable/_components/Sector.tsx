'use client'

import Link from 'next/link'
import { ChevronRight, type LucideIcon } from 'lucide-react'

// ---------------------------------------------------------------------------
// Portada de un sector contable (Ventas, Compras, Finanzas, Impositivo)
// ---------------------------------------------------------------------------
// Cada sector lista sus pantallas. Las que todavía no están hechas se muestran
// sin enlace, con «En preparación», para que se vea la estructura completa.
// ---------------------------------------------------------------------------

export type ParteSector = {
  titulo: string
  descripcion: string
  icon: LucideIcon
  /** Sin href: todavía no está hecha */
  href?: string
}

export function Sector({ titulo, subtitulo, icon: Icon, partes, children, arriba }: {
  titulo: string
  subtitulo: string
  icon: LucideIcon
  partes: ParteSector[]
  children?: React.ReactNode
  /** Lo que va entre el título y la lista */
  arriba?: React.ReactNode
}) {
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      <div className="flex items-center gap-2.5">
        <div className="flex size-9 items-center justify-center rounded-xl bg-[#006d5a]/10">
          <Icon className="size-4 text-[#006d5a]" strokeWidth={1.75} />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="font-display text-xl font-bold tracking-tight text-[#3d2c24]">{titulo}</h1>
          <p className="text-[12px] text-[#7d6c64]">{subtitulo}</p>
        </div>
      </div>
      {arriba}
      <ul className="space-y-2">
        {partes.map((p) => {
          const contenido = (
            <>
              <span className="flex size-8 shrink-0 items-center justify-center rounded-lg bg-[#f3efe9]">
                <p.icon className="size-4 text-[#3d2c24]" strokeWidth={1.75} />
              </span>
              <span className="min-w-0 flex-1">
                <span className="block text-[13.5px] font-bold text-[#3d2c24]">{p.titulo}</span>
                <span className="block text-[11.5px] leading-snug text-[#7d6c64]">{p.descripcion}</span>
              </span>
              {p.href ? (
                <ChevronRight className="size-4 shrink-0 text-[#a39e97]" />
              ) : (
                <span className="shrink-0 rounded-full bg-[#f3efe9] px-2 py-0.5 text-[10px] font-semibold text-[#7d6c64]">En preparación</span>
              )}
            </>
          )
          return (
            <li key={p.titulo}>
              {p.href ? (
                <Link href={p.href} className="flex items-center gap-3 rounded-2xl bg-white px-3.5 py-3 ring-1 ring-[#ebe6df] active:bg-[#faf8f5]">{contenido}</Link>
              ) : (
                <div className="flex items-center gap-3 rounded-2xl bg-white/60 px-3.5 py-3 ring-1 ring-[#ebe6df]">{contenido}</div>
              )}
            </li>
          )
        })}
      </ul>
      {children}
    </div>
  )
}
