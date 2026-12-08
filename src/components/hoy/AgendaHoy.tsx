'use client'

import Link from 'next/link'
import useSWR from 'swr'
import { format } from 'date-fns'
import { es } from 'date-fns/locale/es'
import { CalendarCheck, ChevronRight } from 'lucide-react'
import { cn } from '@/lib/utils'
import { iconoTarea, nombreTarea, type AgendaTarea } from '@/lib/agenda/agenda'

// ---------------------------------------------------------------------------
// Hoy → la Agenda: si hoy te toca el control de stock o el aceite, arriba y
// bien visible. A quien arma la agenda le muestra lo de hoy y a quién le toca.
// Sin nada hoy, el próximo tuyo de la semana. Si no hay nada, no aparece.
// ---------------------------------------------------------------------------

type Resp = { disponible: boolean; hoy: string; yo: string; puedeArmar: boolean; tareas: AgendaTarea[] }
const fetcher = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null))

export function AgendaHoy() {
  const { data } = useSWR<Resp | null>('/api/agenda?vista=hoy', fetcher, { refreshInterval: 300_000 })
  if (!data?.disponible) return null
  const { hoy, yo, puedeArmar } = data
  const deHoy = data.tareas.filter((t) => t.fecha === hoy)
  const miasHoy = deHoy.filter((t) => t.asignado_a === yo && t.estado === 'pendiente')
  const visibles = puedeArmar ? deHoy : deHoy.filter((t) => t.asignado_a === yo)
  const proxima = data.tareas.find((t) => t.fecha > hoy && t.asignado_a === yo && t.estado === 'pendiente')
  if (visibles.length === 0 && !proxima) return null

  const urgente = miasHoy.length > 0
  return (
    <Link href="/agenda" className={cn('block rounded-2xl p-3.5 shadow-sm ring-1 active:scale-[0.99]', urgente ? 'bg-[#fdf6ec] ring-[#f1dfba]' : 'bg-white ring-[#ebe6df]')}>
      <div className="flex items-center gap-3">
        <div className={cn('flex size-9 shrink-0 items-center justify-center rounded-full', urgente ? 'bg-[#d4943a]' : 'bg-[#fdf6ec]')}>
          <CalendarCheck className={cn('size-4', urgente ? 'text-white' : 'text-[#d4943a]')} />
        </div>
        <div className="min-w-0 flex-1">
          {visibles.length > 0 ? (
            <>
              <p className="text-[13.5px] font-semibold text-[#3d2c24]">{urgente ? 'Hoy te toca' : 'Agenda de hoy'}</p>
              {visibles.map((t) => (
                <p key={t.id} className="truncate text-[12.5px] text-[#7d6c64]">
                  {iconoTarea(t)} {nombreTarea(t)}
                  {t.asignado_a !== yo && <> · {(t.asignado_nombre ?? 'sin anotar').split(' ')[0]}</>}
                  {t.estado === 'hecha' ? <span className="font-semibold text-[#006d5a]"> · ✓ hecho</span> : t.asignado_a === yo ? <span className="font-semibold text-[#d4943a]"> · marcalo al terminar</span> : null}
                </p>
              ))}
            </>
          ) : proxima && (
            <>
              <p className="text-[13.5px] font-semibold text-[#3d2c24]">Tu próximo en la Agenda</p>
              <p className="truncate text-[12.5px] text-[#7d6c64]">
                <span className="capitalize">{format(new Date(`${proxima.fecha}T12:00:00`), 'EEEE d/M', { locale: es })}</span> · {iconoTarea(proxima)} {nombreTarea(proxima)}
              </p>
            </>
          )}
        </div>
        <ChevronRight className="size-4 shrink-0 text-[#a39e97]" />
      </div>
    </Link>
  )
}
