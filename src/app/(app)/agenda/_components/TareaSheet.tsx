'use client'

import { useState } from 'react'
import Link from 'next/link'
import { Check, Loader2, Trash2, Undo2 } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { DETALLES_ACEITE, iconoTarea, nombreTarea, type AgendaDetalle, type AgendaTarea } from '@/lib/agenda/agenda'
import { BOTON, BOTON_SUAVE, INPUT, LABEL, diaLargo, fmtLitros, primerNombre, type Persona } from './tipos'

// ---------------------------------------------------------------------------
// Una tarea de la agenda: marcarla hecha (con los litros si es aceite),
// desmarcarla, o —quien arma la agenda— cambiar la persona o sacarla.
// ---------------------------------------------------------------------------

type Props = {
  tarea: AgendaTarea
  hoy: string
  yo: string
  puedeArmar: boolean
  personas: Persona[]
  onClose: () => void
  onCambio: () => void
}

// El padre la monta con key={tarea.id}: cada tarea arranca con su propio estado.
export function TareaSheet({ tarea, hoy, yo, puedeArmar, personas, onClose, onCambio }: Props) {
  const [nuevos, setNuevos] = useState('')
  const [tirados, setTirados] = useState('')
  const [nota, setNota] = useState(tarea.nota ?? '')
  const [persona, setPersona] = useState(tarea.asignado_a ?? '')
  const [detalle, setDetalle] = useState<AgendaDetalle>(tarea.detalle ?? 'filtrado')
  const [enviando, setEnviando] = useState(false)

  const esAceite = tarea.tipo === 'aceite'
  const mia = tarea.asignado_a === yo
  const pendiente = tarea.estado === 'pendiente'
  const sePuedeMarcar = pendiente && (mia || puedeArmar) && tarea.fecha <= hoy
  const cambioPersonaODetalle = persona !== (tarea.asignado_a ?? '') || (esAceite && detalle !== tarea.detalle)

  async function llamar(metodo: 'PATCH' | 'DELETE', body?: Record<string, unknown>, ok?: string) {
    setEnviando(true)
    try {
      const r = await fetch(`/api/agenda/${tarea.id}`, {
        method: metodo,
        headers: body ? { 'Content-Type': 'application/json' } : undefined,
        body: body ? JSON.stringify(body) : undefined,
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? 'No se pudo guardar')
      if (ok) toast.success(ok)
      onCambio()
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar')
    } finally {
      setEnviando(false)
    }
  }

  return (
    <Sheet open onOpenChange={(v) => { if (!v) onClose() }}>
      <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto rounded-t-[1.6rem] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <SheetHeader className="p-0 text-left">
          <SheetTitle className="font-display text-lg leading-tight text-[#3d2c24]">
            {iconoTarea(tarea)} {nombreTarea(tarea)}
          </SheetTitle>
          <SheetDescription className="text-[12px] text-[#7d6c64]">
            <span className="capitalize">{diaLargo(tarea.fecha)}</span> · le toca a {tarea.asignado_nombre ?? 'nadie todavía'}
          </SheetDescription>
        </SheetHeader>

        <div className="mt-4 space-y-4">
          {/* Ya hecha */}
          {!pendiente && (
            <div className="rounded-2xl bg-[#e8f5f1] p-3.5">
              <p className="text-sm font-semibold text-[#006d5a]">
                ✅ Hecho{tarea.hecho_por_nombre ? ` por ${primerNombre(tarea.hecho_por_nombre)}` : ''}
                {tarea.hecho_at ? ` · ${new Date(tarea.hecho_at).toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit' })}` : ''}
              </p>
              {esAceite && tarea.litros_nuevos != null && (
                <p className="mt-1 text-[13px] text-[#3d2c24]">
                  Aceite nuevo: <b>{fmtLitros(tarea.litros_nuevos)}</b>
                  {tarea.litros_descartados != null && <> · se tiraron <b>{fmtLitros(tarea.litros_descartados)}</b></>}
                </p>
              )}
              {tarea.nota && <p className="mt-1 text-[13px] text-[#3d2c24]">«{tarea.nota}»</p>}
            </div>
          )}

          {/* Marcar hecha */}
          {sePuedeMarcar && (
            <div className="space-y-3 rounded-2xl bg-white p-3.5 ring-1 ring-[#ebe6df]">
              {tarea.tipo === 'control_stock' && (
                <Link href="/stock/conteo" className={BOTON_SUAVE}>📋 Ir al conteo guiado</Link>
              )}
              {esAceite && (
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <label className={LABEL}>Aceite nuevo (L)</label>
                    <input type="number" inputMode="decimal" min={0} value={nuevos} onChange={(e) => setNuevos(e.target.value)}
                      placeholder={tarea.detalle === 'cambio' ? 'ej. 22' : '0 si no agregaste'} className={`mt-1 ${INPUT} text-center font-bold`} />
                  </div>
                  <div>
                    <label className={LABEL}>Se tiraron (L)</label>
                    <input type="number" inputMode="decimal" min={0} value={tirados} onChange={(e) => setTirados(e.target.value)}
                      placeholder={tarea.detalle === 'cambio' ? 'el usado' : 'si se tiró algo'} className={`mt-1 ${INPUT} text-center font-bold`} />
                  </div>
                  <p className="col-span-2 text-[11px] leading-snug text-[#a39e97]">
                    {tarea.detalle === 'cambio'
                      ? 'Cuántos litros nuevos cargaste en la freidora y cuántos de aceite usado se tiraron.'
                      : 'Si después de filtrar completaste con aceite nuevo, cuántos litros. Si no agregaste nada, poné 0.'}
                  </p>
                </div>
              )}
              <div>
                <label className={LABEL}>Comentario (opcional)</label>
                <textarea value={nota} onChange={(e) => setNota(e.target.value)} rows={2} maxLength={500}
                  placeholder={esAceite ? 'ej. quedaron 8 L para la cocina' : 'ej. faltó pesar la cámara'} className={`mt-1 ${INPUT} resize-none`} />
              </div>
              <button
                disabled={enviando || (esAceite && nuevos.trim() === '')}
                onClick={() => llamar('PATCH', { accion: 'hecha', litros_nuevos: esAceite ? nuevos : undefined, litros_descartados: esAceite ? tirados : undefined, nota }, 'Listo, quedó marcado ✓')}
                className={BOTON}
              >
                {enviando ? <Loader2 className="size-4 animate-spin" /> : <Check className="size-4" />}
                Listo, lo hice
              </button>
            </div>
          )}

          {pendiente && mia && tarea.fecha > hoy && (
            <p className="rounded-2xl bg-[#fdf6ec] p-3 text-[13px] text-[#8b5e34]">
              Te toca este día. Ese día te llega un aviso a la mañana, y lo marcás acá cuando lo termines.
            </p>
          )}

          {/* Desmarcar */}
          {!pendiente && (puedeArmar || tarea.hecho_por === yo) && (
            <button disabled={enviando} onClick={() => llamar('PATCH', { accion: 'deshacer' }, 'Quedó sin marcar')} className={BOTON_SUAVE}>
              <Undo2 className="size-4" /> Desmarcar (me equivoqué)
            </button>
          )}

          {/* Cambiar persona / cambio-filtrado / sacar */}
          {puedeArmar && pendiente && (
            <div className="space-y-3 rounded-2xl bg-[#faf8f5] p-3.5">
              <p className={LABEL}>Cambiar este día</p>
              <select value={persona} onChange={(e) => setPersona(e.target.value)} className={INPUT}>
                <option value="">Sin anotar</option>
                {personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </select>
              {esAceite && (
                <div className="grid grid-cols-2 gap-2">
                  {(Object.keys(DETALLES_ACEITE) as AgendaDetalle[]).map((d) => (
                    <button key={d} onClick={() => setDetalle(d)}
                      className={`rounded-xl py-2 text-sm font-semibold ring-1 ${detalle === d ? 'bg-[#8b5e34] text-white ring-[#8b5e34]' : 'bg-white text-[#7d6c64] ring-[#ebe6df]'}`}>
                      {d === 'cambio' ? 'Cambio' : 'Filtrado'}
                    </button>
                  ))}
                </div>
              )}
              <button disabled={enviando || !cambioPersonaODetalle}
                onClick={() => llamar('PATCH', { accion: 'cambiar', asignado_a: persona || null, detalle: esAceite ? detalle : undefined }, 'Cambiado ✓')}
                className={BOTON}>
                Guardar cambio
              </button>
              <button disabled={enviando}
                onClick={() => { if (confirm('¿Sacar este día de la agenda?')) void llamar('DELETE', undefined, 'Sacado de la agenda') }}
                className="flex w-full items-center justify-center gap-1.5 py-1.5 text-[12px] font-semibold text-[#ea504c]">
                <Trash2 className="size-3.5" /> Sacar de la agenda
              </button>
            </div>
          )}
        </div>
      </SheetContent>
    </Sheet>
  )
}
