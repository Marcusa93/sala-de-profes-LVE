'use client'

import Link from 'next/link'
import useSWR from 'swr'
import { ChevronRight, ClipboardCheck } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { TareaTurno } from '@/lib/turno/checklist'

// Resumen para Hoy: cómo va el checklist del turno y lo que hay para resolver.
// Al encargado (y a Joaquín y los socios) le muestra todo; al resto, lo que tiene asignado.
type Resumen = { disponible: boolean; fecha: string; turno: 'manana' | 'tarde'; yo: { id: string; puedeAsignar: boolean }; tareas: TareaTurno[] }
const fetcher = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null))
const abierta = (t: TareaTurno) => t.estado === 'pendiente' || t.estado === 'asignada'

export function ChecklistHoy() {
  const { data } = useSWR<Resumen | null>('/api/turno', fetcher, { refreshInterval: 120_000 })
  if (!data?.disponible) return null
  const ahora = Date.now()
  const atrasada = (t: TareaTurno) => abierta(t) && !!t.limite_at && Date.parse(t.limite_at) < ahora

  if (!data.yo.puedeAsignar) {
    const mias = data.tareas.filter(abierta)
    if (mias.length === 0) return null
    const tarde = mias.filter(atrasada).length
    return (
      <Tarjeta href="/turno" alerta={tarde > 0} titulo={`Tenés ${mias.length} tarea${mias.length > 1 ? 's' : ''} del checklist`}
        sub={tarde ? `${tarde} atrasada${tarde > 1 ? 's' : ''}` : mias.map((t) => t.titulo).slice(0, 2).join(' · ')} />
    )
  }

  const delTurno = data.tareas.filter((t) => t.origen === 'fija' && t.fecha === data.fecha && (t.turno === data.turno || t.turno === 'dia'))
  const cerradas = delTurno.filter((t) => !abierta(t)).length
  const resolver = data.tareas.filter((t) => t.origen !== 'fija' && abierta(t)).length
  const sinAsignar = delTurno.filter((t) => t.estado === 'pendiente').length
  const tarde = data.tareas.filter(atrasada).length
  if (delTurno.length === 0 && resolver === 0) return null
  return (
    <Tarjeta href="/turno" alerta={tarde > 0 || resolver > 0}
      titulo={`Checklist del turno: ${cerradas} de ${delTurno.length}`}
      sub={[tarde ? `${tarde} atrasada${tarde > 1 ? 's' : ''}` : null, resolver ? `${resolver} para resolver` : null, sinAsignar ? `${sinAsignar} sin asignar` : null].filter(Boolean).join(' · ') || 'Al día'} />
  )
}

function Tarjeta({ href, titulo, sub, alerta }: { href: string; titulo: string; sub: string; alerta: boolean }) {
  return (
    <Link href={href} className="flex items-center gap-3 rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-[#ebe6df]">
      <div className={cn('flex size-9 shrink-0 items-center justify-center rounded-full', alerta ? 'bg-[#fef2f2]' : 'bg-[#e8f5f1]')}>
        <ClipboardCheck className={cn('size-4', alerta ? 'text-[#ea504c]' : 'text-[#006d5a]')} />
      </div>
      <div className="min-w-0 flex-1">
        <p className="text-[13.5px] font-semibold text-[#3d2c24]">{titulo}</p>
        <p className={cn('truncate text-[12px]', alerta ? 'font-semibold text-[#ea504c]' : 'text-[#7d6c64]')}>{sub}</p>
      </div>
      <ChevronRight className="size-4 text-[#a39e97]" />
    </Link>
  )
}
