'use client'

import { useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { BellRing, Check, Loader2, Pencil, Plus, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible } from '@/lib/contable/plan'
import { TIPOS_VENCIMIENTO, type ProximoVencimiento, type TipoVencimiento, type Vencimiento } from '@/lib/contable/automatico'
import { BOTON, BOTON_SUAVE, INPUT, LABEL, TARJETA, aTexto, enviarIva, fetcherIva, leerPlata, pesosRedondo } from '../../../iva/_components/formato'
import { Ayuda, Encabezado, Estado, SELECT } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Vencimientos
// ---------------------------------------------------------------------------

type Respuesta = { disponible: true; vencimientos: Vencimiento[]; proximos: ProximoVencimiento[] }
const fecha = (f: string) => f.split('-').reverse().join('/')
const cuando = (d: number) => (d < 0 ? `vencido hace ${-d} día${d === -1 ? '' : 's'}` : d === 0 ? 'hoy' : d === 1 ? 'mañana' : `en ${d} días`)

function Form({ v, alTerminar }: { v: Partial<Vencimiento> | null; alTerminar: (ok: boolean) => void }) {
  const [titulo, setTitulo] = useState(v?.titulo ?? '')
  const [tipo, setTipo] = useState<TipoVencimiento>((v?.tipo as TipoVencimiento) ?? 'impuesto')
  const [mensual, setMensual] = useState(v ? !!v.dia_mes : true)
  const [dia, setDia] = useState(v?.dia_mes ? String(v.dia_mes) : '')
  const [f, setF] = useState(v?.fecha ?? '')
  const [monto, setMonto] = useState(aTexto(v?.monto ?? null))
  const [aviso, setAviso] = useState(String(v?.aviso_dias ?? 3))
  const [nota, setNota] = useState(v?.nota ?? '')
  const [guardando, setGuardando] = useState(false)
  async function guardar() {
    setGuardando(true)
    const r = await enviarIva('/api/contable/vencimientos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ accion: 'guardar', id: v?.id, titulo, tipo, dia_mes: mensual ? dia : null, fecha: mensual ? null : f, monto: monto ? leerPlata(monto) : null, aviso_dias: aviso, nota }),
    })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    alTerminar(true)
  }
  return (
    <section className={TARJETA}>
      <label className="block space-y-1"><span className={LABEL}>Qué vence</span><input className={INPUT} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="IVA, alquiler, cuota del préstamo ICBC…" /></label>
      <div className="grid grid-cols-2 gap-2">
        <label className="block space-y-1"><span className={LABEL}>Tipo</span>
          <select className={SELECT} value={tipo} onChange={(e) => setTipo(e.target.value as TipoVencimiento)}>
            {(Object.keys(TIPOS_VENCIMIENTO) as TipoVencimiento[]).map((t) => <option key={t} value={t}>{TIPOS_VENCIMIENTO[t]}</option>)}
          </select>
        </label>
        <label className="block space-y-1"><span className={LABEL}>Se repite</span>
          <select className={SELECT} value={mensual ? 'm' : 'u'} onChange={(e) => setMensual(e.target.value === 'm')}>
            <option value="m">Todos los meses</option><option value="u">Una sola vez</option>
          </select>
        </label>
        {mensual
          ? <label className="block space-y-1"><span className={LABEL}>Día del mes</span><input className={INPUT} inputMode="numeric" value={dia} onChange={(e) => setDia(e.target.value)} /></label>
          : <label className="block space-y-1"><span className={LABEL}>Fecha</span><input type="date" className={INPUT} value={f} onChange={(e) => setF(e.target.value)} /></label>}
        <label className="block space-y-1"><span className={LABEL}>Monto (opcional)</span><input className={INPUT} inputMode="decimal" value={monto} onChange={(e) => setMonto(e.target.value)} /></label>
        <label className="block space-y-1"><span className={LABEL}>Avisar días antes</span><input className={INPUT} inputMode="numeric" value={aviso} onChange={(e) => setAviso(e.target.value)} /></label>
      </div>
      <label className="block space-y-1"><span className={LABEL}>Nota</span><input className={INPUT} value={nota} onChange={(e) => setNota(e.target.value)} /></label>
      <button className={BOTON} disabled={guardando} onClick={guardar}>{guardando && <Loader2 className="size-4 animate-spin" />} Guardar</button>
      <button className={BOTON_SUAVE} onClick={() => alTerminar(false)}>Cancelar</button>
    </section>
  )
}

export default function VencimientosPage() {
  const { data, error, isLoading, mutate } = useSWR<Respuesta | NoDisponible>('/api/contable/vencimientos', fetcherIva, { revalidateOnFocus: false })
  const [editando, setEditando] = useState<Partial<Vencimiento> | null | undefined>(undefined)
  const encabezado = <Encabezado titulo="Vencimientos" subtitulo="Impuestos, préstamos, servicios y cheques" icon={BellRing} />
  const d = data?.disponible ? data : null
  if (!d) return <Estado encabezado={encabezado} cargando={isLoading} error={error} noDisponible={data && !data.disponible ? data.error : null} />

  const post = async (cuerpo: Record<string, unknown>, ok: string) => {
    const r = await enviarIva('/api/contable/vencimientos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(cuerpo) })
    if (!r.ok) return void toast.error(r.error)
    toast.success(ok)
    mutate()
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}
      <Ayuda leccion="vencimientos" />

      {editando !== undefined ? (
        <Form v={editando} alTerminar={(ok) => { setEditando(undefined); if (ok) mutate() }} />
      ) : (
        <div className="flex gap-2">
          <button className={BOTON} onClick={() => setEditando(null)}><Plus className="size-4" /> Agregar</button>
          {!d.vencimientos.length && <button className={BOTON_SUAVE} onClick={() => post({ accion: 'sugeridos' }, 'Cargados los de siempre: confirmá los días con el contador')}>Cargar los de siempre</button>}
        </div>
      )}

      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Próximos 60 días</p>
        {!d.proximos.length ? <p className="text-[12px] text-[#7d6c64]">Nada por vencer.</p> : (
          <ul className="space-y-2">
            {d.proximos.map((p) => (
              <li key={`${p.id}-${p.fecha}`} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-bold text-[#3d2c24]">{p.titulo}</span>
                  <span className={cn('block text-[11px]', p.dias < 0 ? 'font-bold text-[#c2410c]' : p.dias <= 3 ? 'font-semibold text-[#9a6418]' : 'text-[#7d6c64]')}>{fecha(p.fecha)} · {cuando(p.dias)}{p.monto ? ` · ${pesosRedondo(p.monto)}` : ''}{p.tipo === 'cheque' ? ' · se marca debitado en Cheques' : ''}</span>
                </span>
                {p.editable && <button onClick={() => post({ accion: 'hecho', id: p.id }, 'Marcado como hecho')} className="flex items-center gap-1 rounded-lg bg-[#006d5a]/10 px-2.5 py-1 text-[11.5px] font-bold text-[#006d5a]"><Check className="size-3.5" /> Hecho</button>}
              </li>
            ))}
          </ul>
        )}
      </section>

      {d.vencimientos.length > 0 && (
        <section className={TARJETA}>
          <p className="text-[13px] font-bold text-[#3d2c24]">Cargados</p>
          <ul className="space-y-1.5">
            {d.vencimientos.map((v) => (
              <li key={v.id} className="flex items-center gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] text-[#3d2c24]">{v.titulo}</span>
                  <span className="block text-[10.5px] text-[#a39e97]">{TIPOS_VENCIMIENTO[v.tipo]} · {v.dia_mes ? `día ${v.dia_mes} de cada mes` : v.fecha ? fecha(v.fecha) : ''} · aviso {v.aviso_dias} días antes{v.nota ? ` · ${v.nota}` : ''}</span>
                </span>
                <button aria-label="Editar" onClick={() => setEditando(v)} className="p-1 text-[#7d6c64]"><Pencil className="size-3.5" /></button>
                <button aria-label="Borrar" onClick={() => confirm(`¿Borrar «${v.titulo}»?`) && post({ accion: 'borrar', id: v.id }, 'Borrado')} className="p-1 text-[#a39e97]"><Trash2 className="size-3.5" /></button>
              </li>
            ))}
          </ul>
        </section>
      )}
    </div>
  )
}
