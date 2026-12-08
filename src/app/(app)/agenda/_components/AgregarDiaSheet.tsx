'use client'

import { useState } from 'react'
import { Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { AGENDA_TIPOS, DETALLES_ACEITE, type AgendaDetalle, type AgendaTipo } from '@/lib/agenda/agenda'
import { BOTON, INPUT, LABEL, type Persona } from './tipos'

// ---------------------------------------------------------------------------
// Sumar un día suelto (un cambio de aceite que no estaba previsto, o anotar
// uno que ya se hizo). Si ese día ya tenía esa tarea pendiente, la reemplaza.
// ---------------------------------------------------------------------------

type Props = {
  fechaInicial: string
  personas: Persona[]
  onClose: () => void
  onGuardado: () => void
}

export function AgregarDiaSheet({ fechaInicial, personas, onClose, onGuardado }: Props) {
  const [fecha, setFecha] = useState(fechaInicial)
  const [tipo, setTipo] = useState<AgendaTipo>('control_stock')
  const [detalle, setDetalle] = useState<AgendaDetalle>('filtrado')
  const [persona, setPersona] = useState('')
  const [guardando, setGuardando] = useState(false)

  async function guardar() {
    setGuardando(true)
    try {
      const r = await fetch('/api/agenda', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tareas: [{ fecha, tipo, detalle: tipo === 'aceite' ? detalle : null, asignado_a: persona || null }] }),
      })
      const j = await r.json().catch(() => ({}))
      if (!r.ok) throw new Error(j.error ?? 'No se pudo guardar')
      toast.success(j.saltadas ? 'Ese día ya estaba hecho: no se cambió' : 'Agregado a la agenda ✓')
      onGuardado()
      onClose()
    } catch (e) {
      toast.error(e instanceof Error ? e.message : 'No se pudo guardar')
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Sheet open onOpenChange={(v) => { if (!v) onClose() }}>
      <SheetContent side="bottom" className="max-h-[90vh] overflow-y-auto rounded-t-[1.6rem] px-4 pb-[max(1rem,env(safe-area-inset-bottom))] pt-3">
        <SheetHeader className="p-0 text-left">
          <SheetTitle className="font-display text-lg leading-tight text-[#3d2c24]">Agregar un día</SheetTitle>
          <SheetDescription className="text-[12px] text-[#7d6c64]">Si ese día ya tenía esa tarea, se reemplaza.</SheetDescription>
        </SheetHeader>
        <div className="mt-4 space-y-3">
          <div>
            <label className={LABEL}>Día</label>
            <input type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} className={`mt-1 ${INPUT}`} />
          </div>
          <div>
            <label className={LABEL}>Qué</label>
            <div className="mt-1 grid grid-cols-2 gap-2">
              {(Object.keys(AGENDA_TIPOS) as AgendaTipo[]).map((t) => (
                <button key={t} onClick={() => setTipo(t)}
                  className={`rounded-xl py-2 text-[13px] font-semibold ring-1 ${tipo === t ? 'bg-[#8b5e34] text-white ring-[#8b5e34]' : 'bg-white text-[#7d6c64] ring-[#ebe6df]'}`}>
                  {AGENDA_TIPOS[t].icono} {t === 'control_stock' ? 'Control de stock' : 'Aceite'}
                </button>
              ))}
            </div>
            {tipo === 'aceite' && (
              <div className="mt-2 grid grid-cols-2 gap-2">
                {(Object.keys(DETALLES_ACEITE) as AgendaDetalle[]).map((d) => (
                  <button key={d} onClick={() => setDetalle(d)}
                    className={`rounded-xl py-2 text-[13px] font-semibold ring-1 ${detalle === d ? 'bg-[#d4943a] text-white ring-[#d4943a]' : 'bg-white text-[#7d6c64] ring-[#ebe6df]'}`}>
                    {d === 'cambio' ? 'Cambio' : 'Filtrado'}
                  </button>
                ))}
              </div>
            )}
          </div>
          <div>
            <label className={LABEL}>Le toca a</label>
            <select value={persona} onChange={(e) => setPersona(e.target.value)} className={`mt-1 ${INPUT}`}>
              <option value="">Sin anotar</option>
              {personas.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
            </select>
          </div>
          <button onClick={guardar} disabled={guardando || !fecha} className={BOTON}>
            {guardando && <Loader2 className="size-4 animate-spin" />}
            Agregar
          </button>
        </div>
      </SheetContent>
    </Sheet>
  )
}
