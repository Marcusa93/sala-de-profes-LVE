'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { AlertTriangle, Camera, FileText, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible, PlanRespuesta } from '@/lib/contable/plan'
import type { FacturaLeida } from '@/lib/contable/ia-tareas'
import { BOTON, BOTON_SUAVE, INPUT, LABEL, TARJETA, aTexto, enviarIva, fetcherIva, leerPlata } from '../../../iva/_components/formato'
import { Ayuda, Encabezado, SELECT, etiquetaCuenta } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Leer una factura (foto o PDF)
// ---------------------------------------------------------------------------
// La IA lee los datos; una persona los revisa y se guardan en IVA compras con
// la misma carga a mano de Impositivo (que valida el CUIT y el IVA). Opcional:
// a qué cuenta van las facturas de ese proveedor (para las que no están en Fudo).
// ---------------------------------------------------------------------------

type Campos = Record<'fecha' | 'tipo' | 'punto_venta' | 'numero' | 'cuit' | 'denominacion' | 'neto' | 'alicuota' | 'iva' | 'no_gravado' | 'exento' | 'total', string>

const aCampos = (f: FacturaLeida): Campos => ({
  fecha: f.fecha ?? '',
  tipo: f.tipo ? String(f.tipo) : '1',
  punto_venta: f.punto_venta ? String(f.punto_venta) : '',
  numero: f.numero ? String(f.numero) : '',
  cuit: f.cuit ?? '',
  denominacion: f.denominacion ?? '',
  neto: aTexto(f.neto),
  alicuota: f.alicuota != null ? String(f.alicuota) : '21',
  iva: aTexto(f.iva),
  no_gravado: aTexto(f.no_gravado),
  exento: aTexto(f.exento),
  total: aTexto(f.total),
})

const TIPOS = [[1, 'Factura A'], [2, 'Nota de débito A'], [3, 'Nota de crédito A'], [6, 'Factura B'], [8, 'Nota de crédito B'], [11, 'Factura C'], [51, 'Factura M']] as const

export default function FacturasPage() {
  const plan = useSWR<PlanRespuesta | NoDisponible>('/api/contable/plan', fetcherIva, { revalidateOnFocus: false })
  const imputables = useMemo(() => (plan.data?.disponible ? plan.data.cuentas.filter((c) => c.imputable && c.activa) : []), [plan.data])
  const [leyendo, setLeyendo] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [campos, setCampos] = useState<Campos | null>(null)
  const [dudas, setDudas] = useState<string[]>([])
  const [cuenta, setCuenta] = useState('')

  async function leer(archivo: File | undefined) {
    if (!archivo) return
    setLeyendo(true)
    setCampos(null)
    const form = new FormData()
    form.set('archivo', archivo)
    const r = await enviarIva<{ ok: true; factura: FacturaLeida }>('/api/contable/facturas', { method: 'POST', body: form })
    setLeyendo(false)
    if (!r.ok) return void toast.error(r.error)
    setCampos(aCampos(r.data.factura))
    setDudas(r.data.factura.dudas)
  }

  async function guardar() {
    if (!campos) return
    if (!/^\d{4}-\d{2}-\d{2}$/.test(campos.fecha)) return void toast.error('Revisá la fecha')
    const periodo = campos.fecha.slice(0, 7)
    setGuardando(true)
    const r = await enviarIva(`/api/iva/${periodo}/comprobantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fecha: campos.fecha,
        tipo: Number(campos.tipo),
        punto_venta: Number(campos.punto_venta),
        numero: Number(campos.numero),
        cuit: campos.cuit,
        denominacion: campos.denominacion,
        alicuota: Number(campos.alicuota),
        neto: leerPlata(campos.neto) ?? 0,
        iva: leerPlata(campos.iva) ?? 0,
        no_gravado: leerPlata(campos.no_gravado) ?? 0,
        exento: leerPlata(campos.exento) ?? 0,
        total: campos.total ? leerPlata(campos.total) : null,
        nota: 'Leída con foto en Contabilidad',
      }),
    })
    if (!r.ok) {
      setGuardando(false)
      return void toast.error(r.error)
    }
    if (cuenta) {
      const x = await enviarIva('/api/contable/automatico', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'guardar_reglas', reglas: [{ tipo: 'cuit_proveedor', clave: campos.cuit.replace(/\D/g, ''), cuenta_id: cuenta, ignorar: false, nota: campos.denominacion }] }) })
      if (!x.ok) toast.error(`La factura se guardó, pero no la regla: ${x.error}`)
    }
    setGuardando(false)
    toast.success(`Guardada en IVA compras de ${periodo.slice(5, 7)}/${periodo.slice(0, 4)}`)
    setCampos(null)
    setCuenta('')
  }

  const campo = (k: keyof Campos, titulo: string, props: React.InputHTMLAttributes<HTMLInputElement> = {}) => (
    <label className="block space-y-1">
      <span className={LABEL}>{titulo}</span>
      <input className={INPUT} value={campos![k]} onChange={(e) => setCampos({ ...campos!, [k]: e.target.value })} {...props} />
    </label>
  )

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      <Encabezado titulo="Leer una factura" subtitulo="Foto o PDF → IVA compras" icon={FileText} />
      <Ayuda leccion="facturas" />

      <section className={TARJETA}>
        <label className={cn(BOTON, 'cursor-pointer')}>
          {leyendo ? <><Loader2 className="size-4 animate-spin" /> Leyendo…</> : <><Camera className="size-4" /> Sacar foto o elegir archivo</>}
          <input type="file" accept="image/*,.pdf" capture="environment" className="hidden" disabled={leyendo} onChange={(e) => leer(e.target.files?.[0])} />
        </label>
      </section>

      {campos && (
        <section className={TARJETA}>
          <p className="text-[13px] font-bold text-[#3d2c24]">Revisá lo leído</p>
          {dudas.length > 0 && (
            <ul className="space-y-0.5 rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] text-[#9a6418]">
              {dudas.map((d, i) => <li key={i} className="flex gap-1.5"><AlertTriangle className="mt-0.5 size-3 shrink-0" />{d}</li>)}
            </ul>
          )}
          <div className="grid grid-cols-2 gap-2">
            {campo('fecha', 'Fecha', { type: 'date' })}
            <label className="block space-y-1">
              <span className={LABEL}>Tipo</span>
              <select className={SELECT} value={campos.tipo} onChange={(e) => setCampos({ ...campos, tipo: e.target.value })}>
                {TIPOS.map(([n, t]) => <option key={n} value={n}>{t}</option>)}
              </select>
            </label>
            {campo('punto_venta', 'Punto de venta', { inputMode: 'numeric' })}
            {campo('numero', 'Número', { inputMode: 'numeric' })}
            {campo('cuit', 'CUIT del emisor', { inputMode: 'numeric' })}
            {campo('denominacion', 'Emisor')}
            {campo('neto', 'Neto gravado', { inputMode: 'decimal' })}
            <label className="block space-y-1">
              <span className={LABEL}>Alícuota</span>
              <select className={SELECT} value={campos.alicuota} onChange={(e) => setCampos({ ...campos, alicuota: e.target.value })}>
                {['0', '2.5', '5', '10.5', '21', '27'].map((a) => <option key={a} value={a}>{a.replace('.', ',')} %</option>)}
              </select>
            </label>
            {campo('iva', 'IVA', { inputMode: 'decimal' })}
            {campo('no_gravado', 'No gravado', { inputMode: 'decimal' })}
            {campo('exento', 'Exento', { inputMode: 'decimal' })}
            {campo('total', 'Total (con percepciones)', { inputMode: 'decimal' })}
          </div>
          <label className="block space-y-1">
            <span className={LABEL}>Si no está en Fudo: a qué cuenta van las facturas de este proveedor (opcional)</span>
            <select className={SELECT} value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
              <option value="">No cambiar</option>
              {imputables.map((c) => <option key={c.id} value={c.id}>{etiquetaCuenta(c)}</option>)}
            </select>
          </label>
          <button className={BOTON} disabled={guardando} onClick={guardar}>{guardando && <Loader2 className="size-4 animate-spin" />} Guardar en IVA compras</button>
          <button className={BOTON_SUAVE} onClick={() => setCampos(null)}>Descartar</button>
        </section>
      )}
    </div>
  )
}
