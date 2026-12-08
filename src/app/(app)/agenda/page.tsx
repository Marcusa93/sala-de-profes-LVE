'use client'

// ---------------------------------------------------------------------------
// Agenda — la planificación del mes que Joaquín mandaba en un papel (01/12):
// quién hace el control de stock (lunes y jueves) y el cambio o filtrado del
// aceite de la freidora (los lunes). Todos la ven; a quien le toca le aparece
// en «Lo de hoy» y le llega un aviso. Socios, encargados y chef la arman.
// ---------------------------------------------------------------------------

import { useMemo, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { CalendarCheck, ChevronLeft, ChevronRight, Plus, Wand2 } from 'lucide-react'
import { useProfileContext } from '@/lib/hooks/use-profile'
import { LoadingState } from '@/components/ui/LoadingState'
import { FadeIn } from '@/components/ui/motion'
import { cn } from '@/lib/utils'
import { AGENDA_TIPOS, iconoTarea, moverMes, nombreTarea, type AgendaTarea, type AgendaTipo } from '@/lib/agenda/agenda'
import { TareaSheet } from './_components/TareaSheet'
import { ArmarMesSheet } from './_components/ArmarMesSheet'
import { AgregarDiaSheet } from './_components/AgregarDiaSheet'
import { diaCorto, fechaDe, fetcher, fmtLitros, fmtPesos, nombreMes, primerNombre, type AgendaMes } from './_components/tipos'

function Estado({ t, hoy }: { t: AgendaTarea; hoy: string }) {
  if (t.estado === 'hecha') {
    return (
      <span className="shrink-0 rounded-full bg-[#e8f5f1] px-2 py-0.5 text-[10.5px] font-bold text-[#006d5a]">
        ✓ {t.tipo === 'aceite' && t.litros_nuevos != null ? fmtLitros(t.litros_nuevos) : 'Hecho'}
      </span>
    )
  }
  if (t.fecha < hoy) return <span className="shrink-0 rounded-full bg-[#fdf3e3] px-2 py-0.5 text-[10.5px] font-bold text-[#9a6418]">Sin marcar</span>
  if (t.fecha === hoy) return <span className="shrink-0 rounded-full bg-[#fdf6ec] px-2 py-0.5 text-[10.5px] font-bold text-[#d4943a]">Hoy</span>
  return null
}

export default function AgendaPage() {
  const { profile, loading: cargandoPerfil } = useProfileContext()
  const [mes, setMes] = useState<string | null>(null)
  const { data, isLoading, mutate } = useSWR<AgendaMes | null>(profile ? `/api/agenda${mes ? `?mes=${mes}` : ''}` : null, fetcher)
  const [abierta, setAbierta] = useState<AgendaTarea | null>(null)
  const [armando, setArmando] = useState<AgendaTipo | null>(null)
  const [agregando, setAgregando] = useState(false)

  const porDia = useMemo(() => {
    const m = new Map<string, AgendaTarea[]>()
    for (const t of data?.tareas ?? []) m.set(t.fecha, [...(m.get(t.fecha) ?? []), t])
    return [...m.entries()].sort(([a], [b]) => a.localeCompare(b))
  }, [data?.tareas])

  // Resumen del aceite del mes (lo que se marcó hecho con litros)
  const aceite = useMemo(() => {
    const hechas = (data?.tareas ?? []).filter((t) => t.tipo === 'aceite' && t.estado === 'hecha')
    const nuevos = hechas.reduce((s, t) => s + (t.litros_nuevos ?? 0), 0)
    const tirados = hechas.reduce((s, t) => s + (t.litros_descartados ?? 0), 0)
    return {
      hechas: hechas.length,
      cambios: hechas.filter((t) => t.detalle === 'cambio').length,
      filtrados: hechas.filter((t) => t.detalle === 'filtrado').length,
      nuevos, tirados,
    }
  }, [data?.tareas])

  if (cargandoPerfil || (isLoading && !data)) return <LoadingState message="Cargando agenda..." />

  if (data && !data.disponible) {
    return (
      <div className="mx-auto max-w-lg p-4 text-center text-sm text-[#7d6c64]">
        La Agenda todavía no está lista en esta sucursal (falta crear su tabla en la base).
      </div>
    )
  }
  if (!data) return <div className="mx-auto max-w-lg p-4 text-center text-sm text-[#ea504c]">No se pudo cargar la agenda. Probá de nuevo en un rato.</div>

  const { hoy, yo, puedeArmar } = data
  const mesActual = data.mes
  const mias = data.tareas.filter((t) => t.asignado_a === yo && t.estado === 'pendiente')
  const meTocaYa = mias.filter((t) => t.fecha <= hoy)
  const miProxima = mias.find((t) => t.fecha > hoy)

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-28">
      <FadeIn>
        <div className="flex items-center gap-3">
          <div className="flex size-10 items-center justify-center rounded-2xl bg-[#8b5e34]/10">
            <CalendarCheck className="size-5 text-[#8b5e34]" />
          </div>
          <div>
            <h1 className="font-display text-xl font-semibold tracking-tight text-[#3d2c24]">Agenda</h1>
            <p className="text-xs text-[#a39e97]">Quién hace el control de stock y el aceite de la freidora cada día</p>
          </div>
        </div>
      </FadeIn>

      {/* Lo mío */}
      {(meTocaYa.length > 0 || miProxima) && (
        <FadeIn delay={0.03}>
          <div className="space-y-2">
            {meTocaYa.map((t) => (
              <button key={t.id} onClick={() => setAbierta(t)}
                className="flex w-full items-center gap-3 rounded-2xl bg-[#3d2c24] p-3.5 text-left active:scale-[0.99]">
                <span className="text-2xl">{iconoTarea(t)}</span>
                <div className="min-w-0 flex-1">
                  <p className="text-[11px] font-bold uppercase tracking-wider text-white/60">{t.fecha === hoy ? 'Hoy te toca' : `Te quedó sin marcar · ${diaCorto(t.fecha)}`}</p>
                  <p className="text-[15px] font-semibold text-white">{nombreTarea(t)}</p>
                </div>
                <span className="shrink-0 rounded-xl bg-white px-3 py-1.5 text-[12px] font-bold text-[#3d2c24]">Marcar</span>
              </button>
            ))}
            {miProxima && meTocaYa.length === 0 && (
              <div className="rounded-2xl bg-[#fdf6ec] px-4 py-3 text-[13px] text-[#8b5e34]">
                Tu próximo: <b className="capitalize">{diaCorto(miProxima.fecha)}</b> · {iconoTarea(miProxima)} {nombreTarea(miProxima)}
              </div>
            )}
          </div>
        </FadeIn>
      )}

      {/* Mes */}
      <FadeIn delay={0.05}>
        <div className="flex items-center justify-between rounded-2xl bg-white px-2 py-1.5 ring-1 ring-[#ebe6df]">
          <button onClick={() => setMes(moverMes(mesActual, -1))} aria-label="Mes anterior" className="rounded-xl p-2 text-[#7d6c64] active:bg-[#f3efe9]"><ChevronLeft className="size-5" /></button>
          <p className="text-sm font-bold capitalize text-[#3d2c24]">{nombreMes(mesActual)}</p>
          <button onClick={() => setMes(moverMes(mesActual, 1))} aria-label="Mes siguiente" className="rounded-xl p-2 text-[#7d6c64] active:bg-[#f3efe9]"><ChevronRight className="size-5" /></button>
        </div>
      </FadeIn>

      {puedeArmar && (
        <FadeIn delay={0.06}>
          <div className="grid grid-cols-3 gap-2">
            {(Object.keys(AGENDA_TIPOS) as AgendaTipo[]).map((t) => (
              <button key={t} onClick={() => setArmando(t)}
                className="flex flex-col items-center gap-1 rounded-2xl bg-white px-2 py-2.5 text-center ring-1 ring-[#ebe6df] active:scale-[0.98]">
                <Wand2 className="size-4 text-[#8b5e34]" />
                <span className="text-[11.5px] font-semibold leading-tight text-[#3d2c24]">Armar {t === 'control_stock' ? 'stock' : 'aceite'}</span>
              </button>
            ))}
            <button onClick={() => setAgregando(true)}
              className="flex flex-col items-center gap-1 rounded-2xl bg-white px-2 py-2.5 text-center ring-1 ring-[#ebe6df] active:scale-[0.98]">
              <Plus className="size-4 text-[#8b5e34]" />
              <span className="text-[11.5px] font-semibold leading-tight text-[#3d2c24]">Un día suelto</span>
            </button>
          </div>
        </FadeIn>
      )}

      {/* Los días */}
      <FadeIn delay={0.08}>
        {porDia.length === 0 ? (
          <div className="rounded-2xl bg-white p-6 text-center ring-1 ring-[#ebe6df]">
            <p className="text-sm font-semibold text-[#3d2c24]">No hay nada planificado para {nombreMes(mesActual)}</p>
            <p className="mt-1 text-xs text-[#a39e97]">{puedeArmar ? 'Tocá «Armar stock» o «Armar aceite» para llenar el mes.' : 'Cuando lo armen, lo vas a ver acá.'}</p>
          </div>
        ) : (
          <div className="overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]">
            {porDia.map(([fecha, tareas]) => {
              const esHoy = fecha === hoy
              const d = fechaDe(fecha)
              return (
                <div key={fecha} className={cn('flex gap-3 border-b border-[#ebe6df]/70 px-3 py-2.5 last:border-b-0', esHoy && 'bg-[#fdf6ec]', fecha < hoy && 'opacity-80')}>
                  <div className={cn('flex w-11 shrink-0 flex-col items-center justify-center rounded-xl py-1', esHoy ? 'bg-[#d4943a] text-white' : 'bg-[#f3efe9] text-[#7d6c64]')}>
                    <span className="text-[10px] font-bold uppercase">{d.toLocaleDateString('es-AR', { weekday: 'short' }).replace('.', '')}</span>
                    <span className="text-[17px] font-bold leading-none">{d.getDate()}</span>
                  </div>
                  <div className="min-w-0 flex-1 space-y-1">
                    {tareas.map((t) => (
                      <button key={t.id} onClick={() => setAbierta(t)} className="flex w-full items-center gap-2 rounded-lg py-0.5 text-left active:bg-[#f3efe9]">
                        <span className="text-base">{iconoTarea(t)}</span>
                        <span className="min-w-0 flex-1 truncate text-[13.5px] text-[#3d2c24]">
                          <span className="font-semibold">{nombreTarea(t)}</span>
                          <span className={cn('text-[#7d6c64]', t.asignado_a === yo && 'font-bold text-[#8b5e34]')}> · {t.asignado_a === yo ? 'vos' : primerNombre(t.asignado_nombre)}</span>
                        </span>
                        <Estado t={t} hoy={hoy} />
                      </button>
                    ))}
                  </div>
                </div>
              )
            })}
          </div>
        )}
      </FadeIn>

      {/* Aceite del mes */}
      {aceite.hechas > 0 && (
        <FadeIn delay={0.1}>
          <div className="rounded-2xl bg-white p-4 ring-1 ring-[#ebe6df]">
            <p className="text-[10px] font-bold uppercase tracking-wider text-[#a39e97]">🛢️ Aceite en {nombreMes(mesActual)}</p>
            <div className="mt-2 grid grid-cols-2 gap-2">
              <div className="rounded-xl bg-[#fdf6ec] p-2.5 text-center">
                <p className="font-display text-xl font-bold text-[#8b5e34]">{fmtLitros(aceite.nuevos)}</p>
                <p className="text-[11px] text-[#8b5e34]">nuevos en la freidora</p>
              </div>
              <div className="rounded-xl bg-[#f3efe9] p-2.5 text-center">
                <p className="font-display text-xl font-bold text-[#7d6c64]">{fmtLitros(aceite.tirados)}</p>
                <p className="text-[11px] text-[#7d6c64]">usados que se tiraron</p>
              </div>
            </div>
            <p className="mt-2 text-[12px] text-[#7d6c64]">
              {aceite.cambios} {aceite.cambios === 1 ? 'cambio' : 'cambios'} y {aceite.filtrados} {aceite.filtrados === 1 ? 'filtrado' : 'filtrados'} marcados
              {data.precioLitro != null && aceite.nuevos > 0 && <> · aceite nuevo ≈ <b>{fmtPesos(aceite.nuevos * data.precioLitro)}</b> ({fmtPesos(data.precioLitro)} el litro)</>}
            </p>
          </div>
        </FadeIn>
      )}

      <p className="px-2 text-center text-[11px] text-[#a39e97]">
        El día que te toca te llega un aviso a las 9. Si a las 22:30 no está marcado, avisa al encargado.
        {' '}Para el control de stock usá el <Link href="/stock/conteo" className="font-semibold text-[#8b5e34] underline">conteo guiado</Link>.
      </p>

      {abierta && (
        <TareaSheet key={abierta.id} tarea={abierta} hoy={hoy} yo={yo} puedeArmar={puedeArmar} personas={data.personas ?? []}
          onClose={() => setAbierta(null)} onCambio={() => void mutate()} />
      )}
      {armando && (
        <ArmarMesSheet key={`${armando}-${mesActual}`} tipo={armando} mes={mesActual} hoy={hoy} personas={data.personas ?? []}
          previa={data.previas?.[armando]} tareasDelMes={data.tareas}
          onClose={() => setArmando(null)} onGuardado={() => void mutate()} />
      )}
      {agregando && (
        <AgregarDiaSheet fechaInicial={hoy.slice(0, 7) === mesActual ? hoy : `${mesActual}-01`} personas={data.personas ?? []}
          onClose={() => setAgregando(false)} onGuardado={() => void mutate()} />
      )}
    </div>
  )
}
