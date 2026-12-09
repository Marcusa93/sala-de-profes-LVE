'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import type { PeriodoIva } from '@/lib/iva/tipos'
import { aTexto, BOTON, BOTON_SUAVE, enviarIva, INPUT, LABEL, leerPlata, pesos } from './formato'

// ---------------------------------------------------------------------------
// Cargar a mano un comprobante de compra que no está en Mis Comprobantes
// (las notas de débito de los bancos). Suelen traer percepciones: el total es
// más que neto + IVA y esa diferencia no suma al IVA.
// ---------------------------------------------------------------------------

const BANCOS = [
  { label: 'BBVA', cuit: '30500003193', nombre: 'BANCO BBVA ARGENTINA S.A.' },
  { label: 'Macro', cuit: '30500010084', nombre: 'BANCO MACRO SOCIEDAD ANONIMA' },
]

const TIPOS = [
  { v: 2, label: 'Nota de Débito A' },
  { v: 1, label: 'Factura A' },
  { v: 3, label: 'Nota de Crédito A' },
]

const ultimoDia = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10)

export function NotaDebitoForm({ periodo, onListo, onCancelar }: { periodo: string; onListo: (p: PeriodoIva) => void; onCancelar: () => void }) {
  const [banco, setBanco] = useState<string>('BBVA')
  const [cuit, setCuit] = useState(BANCOS[0].cuit)
  const [nombre, setNombre] = useState(BANCOS[0].nombre)
  const [fecha, setFecha] = useState(ultimoDia(periodo))
  const [tipo, setTipo] = useState(2)
  const [pv, setPv] = useState('1')
  const [numero, setNumero] = useState('')
  const [neto, setNeto] = useState('')
  const [alicuota, setAlicuota] = useState(21)
  const [iva, setIva] = useState('')
  const [ivaTocado, setIvaTocado] = useState(false)
  const [total, setTotal] = useState('')
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)

  function elegirBanco(label: string) {
    setBanco(label)
    const b = BANCOS.find((x) => x.label === label)
    setCuit(b?.cuit ?? '')
    setNombre(b?.nombre ?? '')
  }

  function cambiarNeto(v: string, a = alicuota) {
    setNeto(v)
    const n = leerPlata(v)
    if (!ivaTocado && n != null) setIva(aTexto(Math.round(n * a) / 100))
  }

  const n = leerPlata(neto)
  const i = leerPlata(iva)
  const t = total.trim() ? leerPlata(total) : null
  const percepciones = n != null && i != null && t != null ? Math.round((t - n - i) * 100) / 100 : 0

  async function guardar() {
    if (n == null || i == null) return void toast.error('Completá el neto y el IVA')
    if (total.trim() && t == null) return void toast.error('El total no es un número válido')
    if (!numero.trim()) return void toast.error('Falta el número del comprobante')
    setGuardando(true)
    const r = await enviarIva<PeriodoIva>(`/api/iva/${periodo}/comprobantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ fecha, tipo, punto_venta: Number(pv), numero: Number(numero.replace(/\D/g, '')), cuit, denominacion: nombre, alicuota, neto: n, iva: i, total: t, nota }),
    })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success('Cargado')
    onListo(r.data)
  }

  return (
    <div className="space-y-2.5 rounded-xl bg-[#faf8f5] p-3">
      <div className="flex gap-1.5">
        {[...BANCOS.map((b) => b.label), 'Otro'].map((l) => (
          <button
            key={l}
            type="button"
            onClick={() => elegirBanco(l)}
            className={cn('flex-1 rounded-full py-1.5 text-[12px] font-bold', banco === l ? 'bg-[#006d5a] text-white' : 'bg-white text-[#3d2c24] ring-1 ring-[#ebe6df]')}
          >
            {l}
          </button>
        ))}
      </div>
      {banco === 'Otro' && (
        <div className="grid grid-cols-2 gap-2">
          <label className="space-y-1">
            <span className={LABEL}>CUIT</span>
            <input className={INPUT} inputMode="numeric" value={cuit} onChange={(e) => setCuit(e.target.value)} placeholder="30-12345678-9" />
          </label>
          <label className="space-y-1">
            <span className={LABEL}>Nombre</span>
            <input className={INPUT} value={nombre} onChange={(e) => setNombre(e.target.value)} />
          </label>
        </div>
      )}
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={LABEL}>Fecha</span>
          <input type="date" className={INPUT} value={fecha} max={ultimoDia(periodo)} onChange={(e) => setFecha(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Comprobante</span>
          <select className={INPUT} value={tipo} onChange={(e) => setTipo(Number(e.target.value))}>
            {TIPOS.map((x) => <option key={x.v} value={x.v}>{x.label}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Punto de venta</span>
          <input className={INPUT} inputMode="numeric" value={pv} onChange={(e) => setPv(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Número</span>
          <input className={INPUT} inputMode="numeric" value={numero} onChange={(e) => setNumero(e.target.value)} placeholder="Número" />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Neto gravado</span>
          <input className={INPUT} inputMode="decimal" value={neto} onChange={(e) => cambiarNeto(e.target.value)} placeholder="0,00" />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Alícuota</span>
          <select className={INPUT} value={alicuota} onChange={(e) => { const a = Number(e.target.value); setAlicuota(a); cambiarNeto(neto, a) }}>
            {[21, 10.5, 27].map((a) => <option key={a} value={a}>{String(a).replace('.', ',')}%</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className={LABEL}>IVA</span>
          <input className={INPUT} inputMode="decimal" value={iva} onChange={(e) => { setIva(e.target.value); setIvaTocado(true) }} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Total (opcional)</span>
          <input className={INPUT} inputMode="decimal" value={total} onChange={(e) => setTotal(e.target.value)} placeholder="opcional" />
        </label>
      </div>
      {percepciones > 0 ? (
        <p className="text-[11px] text-[#7d6c64]">Percepciones y otros: {pesos(percepciones)} (no suman al IVA)</p>
      ) : (
        <p className="text-[11px] text-[#a39e97]">Total: solo si es más que neto + IVA (percepciones).</p>
      )}
      {percepciones < 0 && <p className="text-[11px] font-semibold text-[#c8312c]">El total es menor que neto + IVA.</p>}
      <label className="block space-y-1">
        <span className={LABEL}>Nota (opcional)</span>
        <input className={INPUT} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Resumen BBVA cuenta corriente" />
      </label>
      <div className="flex gap-2">
        <button type="button" className={BOTON_SUAVE} onClick={onCancelar} disabled={guardando}>Cancelar</button>
        <button type="button" className={BOTON} onClick={() => void guardar()} disabled={guardando || percepciones < 0}>
          {guardando ? 'Guardando…' : 'Guardar'}
        </button>
      </div>
    </div>
  )
}
