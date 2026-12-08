'use client'

import { useMemo, useState } from 'react'
import { ArrowUp, Loader2, X } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import {
  AGENDA_TIPOS, DIAS_SEMANA, armarRotacion, diaDeSemana, diasEntre, fechasDelMes, sumarDias,
  type AgendaDetalle, type AgendaTarea, type AgendaTipo,
} from '@/lib/agenda/agenda'
import { BOTON, INPUT, LABEL, diaCorto, nombreMes, primerNombre, type Persona, type Previa } from './tipos'

// ---------------------------------------------------------------------------
// Armar el mes: días de la semana + orden de las personas → la app llena el
// mes; después se puede tocar cada día antes de guardar. Aceite: cambio cada
// N semanas (lo puede hacer siempre la misma persona) y filtrado el resto.
// Solo arma desde hoy en adelante; lo que ya pasó o ya está hecho no se toca.
// ---------------------------------------------------------------------------

type Props = {
  tipo: AgendaTipo
  mes: string
  hoy: string
  personas: Persona[]
  previa: Previa | undefined
  tareasDelMes: AgendaTarea[]
  onClose: () => void
  onGuardado: () => void
}

const CADA_SEMANAS = [2, 3, 4, 5, 6]

/** Lo que ya está cargado en el mes (si se rearma) o cómo terminó el mes anterior. */
function valoresIniciales(tipo: AgendaTipo, mes: string, hoy: string, previa: Previa | undefined, tareas: AgendaTarea[]) {
  const delTipo = tareas.filter((t) => t.tipo === tipo).sort((a, b) => a.fecha.localeCompare(b.fecha))
  const dias = delTipo.length > 0
    ? [...new Set(delTipo.map((t) => diaDeSemana(t.fecha)))]
    : tipo === 'control_stock' ? [1, 4] : [1]
  const rotan = delTipo.filter((t) => !(tipo === 'aceite' && t.detalle === 'cambio'))
  const delMes = [...new Set(rotan.map((t) => t.asignado_a).filter((x): x is string => !!x))]
  const orden = delMes.length > 0 ? delMes : previa?.orden ?? []
  const desdeHoy = rotan.find((t) => t.fecha >= hoy)?.asignado_a
  let empezarPor = desdeHoy ?? ''
  if (!empezarPor && delMes.length === 0 && previa?.ultimo && orden.includes(previa.ultimo)) {
    empezarPor = orden[(orden.indexOf(previa.ultimo) + 1) % orden.length]
  }
  const cambio = delTipo.find((t) => t.detalle === 'cambio')
  const quienCambia = cambio?.asignado_a ?? previa?.quien_cambia ?? ''
  // Próximo cambio: el que ya está en el mes, o 4 semanas después del último
  let ancla = cambio?.fecha ?? previa?.ultimo_cambio ?? null
  if (ancla) while (ancla < `${mes}-01`) ancla = sumarDias(ancla, 28)
  return { dias, orden, empezarPor, quienCambia, ancla }
}

export function ArmarMesSheet({ tipo, mes, hoy, personas, previa, tareasDelMes, onClose, onGuardado }: Props) {
  const [inicial] = useState(() => valoresIniciales(tipo, mes, hoy, previa, tareasDelMes))
  const [dias, setDias] = useState<number[]>(inicial.dias)
  const [orden, setOrden] = useState<string[]>(inicial.orden)
  const [empezarPor, setEmpezarPor] = useState(inicial.empezarPor)
  const [quienCambia, setQuienCambia] = useState(inicial.quienCambia)
  const [cambioCada, setCambioCada] = useState(4)
  const [primerCambio, setPrimerCambio] = useState<string | null>(null)
  const [ajustes, setAjustes] = useState<Record<string, { asignado_a?: string | null; detalle?: AgendaDetalle }>>({})
  const [guardando, setGuardando] = useState(false)

  const nombre = useMemo(() => new Map(personas.map((p) => [p.id, p.nombre])), [personas])
  const hechas = useMemo(() => new Set(tareasDelMes.filter((t) => t.tipo === tipo && t.estado === 'hecha').map((t) => t.fecha)), [tareasDelMes, tipo])
  const fechas = useMemo(() => fechasDelMes(mes, dias).filter((f) => f >= hoy && !hechas.has(f)), [mes, dias, hoy, hechas])

  // Fecha del cambio: la elegida, o la que sigue del último cambio
  const cambioElegido = primerCambio ?? (inicial.ancla
    ? fechas.find((f) => diasEntre(inicial.ancla!, f) >= 0 && diasEntre(inicial.ancla!, f) % (7 * cambioCada) === 0) ?? ''
    : '')

  const filas = useMemo(() => armarRotacion({
    tipo, fechas, personas: orden, empezarPor: empezarPor || null,
    primerCambio: cambioElegido || null, cambioCada, quienCambia: quienCambia || null,
  }).map((f) => ({ ...f, ...ajustes[f.fecha] })), [tipo, fechas, orden, empezarPor, cambioElegido, cambioCada, quienCambia, ajustes])

  const disponibles = personas.filter((p) => !orden.includes(p.id))

  function moverArriba(i: number) {
    if (i === 0) return
    setOrden((o) => { const n = [...o]; [n[i - 1], n[i]] = [n[i], n[i - 1]]; return n })
  }

  async function guardar() {
    setGuardando(true)
    try {
      const r = await fetch('/api/agenda', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          tareas: filas.map((f) => ({ fecha: f.fecha, tipo, detalle: f.detalle, asignado_a: f.asignado_a })),
          reemplazar: { mes, tipo },
        }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? 'No se pudo guardar')
      toast.success(`Listo: ${j.guardadas} días en la agenda${j.borradas ? ` (se sacaron ${j.borradas})` : ''}`)
      onGuardado()
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar')
    } finally {
      setGuardando(false)
    }
  }

  const titulo = `${AGENDA_TIPOS[tipo].icono} ${AGENDA_TIPOS[tipo].label}`

  return (
    <Sheet open onOpenChange={(v) => { if (!v) onClose() }}>
      <SheetContent side="bottom" className="max-h-[92vh] overflow-y-auto rounded-t-[1.6rem] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <SheetHeader className="p-0 text-left">
          <SheetTitle className="font-display text-lg leading-tight text-[#3d2c24]">Armar {nombreMes(mes)}</SheetTitle>
          <SheetDescription className="text-[12px] text-[#7d6c64]">
            {titulo}. Se arma desde hoy en adelante: lo que ya pasó o ya está hecho queda como está.
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-4">
          {/* Días */}
          <div>
            <p className={LABEL}>¿Qué días?</p>
            <div className="mt-1.5 flex gap-1.5">
              {DIAS_SEMANA.map((d) => {
                const on = dias.includes(d.n)
                return (
                  <button key={d.n} title={d.largo}
                    onClick={() => { setDias((x) => on ? x.filter((n) => n !== d.n) : [...x, d.n]); setAjustes({}) }}
                    className={`h-9 flex-1 rounded-xl text-[13px] font-bold ring-1 ${on ? 'bg-[#8b5e34] text-white ring-[#8b5e34]' : 'bg-white text-[#7d6c64] ring-[#ebe6df]'}`}>
                    {d.corto}
                  </button>
                )
              })}
            </div>
          </div>

          {/* Aceite: el cambio */}
          {tipo === 'aceite' && (
            <div className="space-y-2 rounded-2xl bg-[#faf8f5] p-3">
              <p className={LABEL}>Cambio de aceite</p>
              <div className="grid grid-cols-2 gap-2">
                <label className="text-[12px] text-[#7d6c64]">
                  Cada
                  <select value={cambioCada} onChange={(e) => { setCambioCada(Number(e.target.value)); setAjustes({}) }} className={`mt-1 ${INPUT}`}>
                    {CADA_SEMANAS.map((n) => <option key={n} value={n}>{n} semanas</option>)}
                  </select>
                </label>
                <label className="text-[12px] text-[#7d6c64]">
                  Este mes, el
                  <select value={cambioElegido} onChange={(e) => { setPrimerCambio(e.target.value); setAjustes({}) }} className={`mt-1 ${INPUT}`}>
                    <option value="">No hay cambio</option>
                    {fechas.map((f) => <option key={f} value={f}>{diaCorto(f)}</option>)}
                  </select>
                </label>
              </div>
              <label className="block text-[12px] text-[#7d6c64]">
                El cambio lo hace
                <select value={quienCambia} onChange={(e) => { setQuienCambia(e.target.value); setAjustes({}) }} className={`mt-1 ${INPUT}`}>
                  <option value="">El que sigue en la rotación</option>
                  {personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </select>
              </label>
            </div>
          )}

          {/* Orden de las personas */}
          <div>
            <p className={LABEL}>{tipo === 'aceite' ? 'Quiénes filtran, en orden' : 'Quiénes, en orden'}</p>
            <div className="mt-1.5 space-y-1.5">
              {orden.map((id, i) => (
                <div key={id} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-[#ebe6df]">
                  <span className="w-5 text-center text-[12px] font-bold text-[#a39e97]">{i + 1}</span>
                  <span className="flex-1 text-sm font-semibold text-[#3d2c24]">{nombre.get(id) ?? 'Sin nombre'}</span>
                  <button onClick={() => { moverArriba(i); setAjustes({}) }} disabled={i === 0} aria-label="Subir" className="rounded-lg p-1 text-[#7d6c64] disabled:opacity-30"><ArrowUp className="size-4" /></button>
                  <button onClick={() => { setOrden((o) => o.filter((x) => x !== id)); setAjustes({}) }} aria-label="Sacar" className="rounded-lg p-1 text-[#ea504c]"><X className="size-4" /></button>
                </div>
              ))}
              {disponibles.length > 0 && (
                <select value="" onChange={(e) => { if (e.target.value) { setOrden((o) => [...o, e.target.value]); setAjustes({}) } }} className={INPUT}>
                  <option value="">+ Sumar a alguien…</option>
                  {disponibles.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
                </select>
              )}
            </div>
            {orden.length > 1 && (
              <label className="mt-2 block text-[12px] text-[#7d6c64]">
                Arranca por
                <select value={orden.includes(empezarPor) ? empezarPor : orden[0]} onChange={(e) => { setEmpezarPor(e.target.value); setAjustes({}) }} className={`mt-1 ${INPUT}`}>
                  {orden.map((id) => <option key={id} value={id}>{nombre.get(id) ?? 'Sin nombre'}</option>)}
                </select>
              </label>
            )}
          </div>

          {/* Cómo queda */}
          <div>
            <p className={LABEL}>Cómo queda ({filas.length} {filas.length === 1 ? 'día' : 'días'})</p>
            {filas.length === 0 ? (
              <p className="mt-1.5 rounded-xl bg-[#faf8f5] p-3 text-[13px] text-[#a39e97]">Elegí los días de la semana. Solo se arman los días desde hoy.</p>
            ) : (
              <div className="mt-1.5 divide-y divide-[#ebe6df]/70 rounded-2xl bg-white ring-1 ring-[#ebe6df]">
                {filas.map((f) => (
                  <div key={f.fecha} className="flex items-center gap-2 px-3 py-2">
                    <span className="w-[92px] shrink-0 text-[13px] font-semibold capitalize text-[#3d2c24]">{diaCorto(f.fecha)}</span>
                    {tipo === 'aceite' && (
                      <select value={f.detalle ?? 'filtrado'}
                        onChange={(e) => setAjustes((a) => ({ ...a, [f.fecha]: { ...a[f.fecha], detalle: e.target.value as AgendaDetalle } }))}
                        className={`w-[92px] shrink-0 rounded-lg border px-1.5 py-1.5 text-[12px] font-semibold ${f.detalle === 'cambio' ? 'border-[#d4943a] bg-[#fdf6ec] text-[#8b5e34]' : 'border-[#ebe6df] bg-[#faf8f5] text-[#7d6c64]'}`}>
                        <option value="cambio">Cambio</option>
                        <option value="filtrado">Filtrado</option>
                      </select>
                    )}
                    <select value={f.asignado_a ?? ''}
                      onChange={(e) => setAjustes((a) => ({ ...a, [f.fecha]: { ...a[f.fecha], asignado_a: e.target.value || null } }))}
                      className="min-w-0 flex-1 rounded-lg border border-[#ebe6df] bg-[#faf8f5] px-1.5 py-1.5 text-[13px] text-[#3d2c24]">
                      <option value="">Sin anotar</option>
                      {personas.map((p) => <option key={p.id} value={p.id}>{primerNombre(p.nombre)} {p.nombre.split(' ')[1]?.[0] ?? ''}</option>)}
                    </select>
                  </div>
                ))}
              </div>
            )}
            {hechas.size > 0 && <p className="mt-1.5 text-[11px] text-[#a39e97]">Los días que ya están hechos no aparecen: quedan como están.</p>}
          </div>

          <button onClick={guardar} disabled={guardando || filas.length === 0} className={BOTON}>
            {guardando && <Loader2 className="size-4 animate-spin" />}
            Guardar {nombreMes(mes)}
          </button>
          <p className="-mt-2 text-center text-[11px] text-[#a39e97]">Reemplaza lo que había pendiente de esta tarea desde hoy hasta fin de mes.</p>
        </div>
      </SheetContent>
    </Sheet>
  )
}
