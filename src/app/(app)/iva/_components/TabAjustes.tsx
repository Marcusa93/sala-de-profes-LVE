'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { nombrePeriodo, periodoAnterior } from '@/lib/iva/reglas'
import type { PeriodoIva, Presentado } from '@/lib/iva/tipos'
import { aTexto, BOTON, enviarIva, INPUT, LABEL, leerPlata, pesos, TARJETA } from './formato'

// ---------------------------------------------------------------------------
// Lo que no sale de los comprobantes: saldos del mes anterior, retenciones y
// percepciones, contribuciones del F.931, lo que presentó el estudio y una
// nota. Se monta con key por mes y datos: al guardar vuelve a lo guardado.
// ---------------------------------------------------------------------------

type Campo = { k: string; label: string; ayuda: string }

const IMPORTES: Campo[] = [
  { k: 'retenciones', label: 'Retenciones y percepciones de IVA', ayuda: 'ARCA → Mis Retenciones: las de IVA del mes' },
  { k: 'restituciones', label: 'Restituciones de retenciones y percepciones', ayuda: 'Solo si hubo' },
  { k: 'contribuciones_ss', label: 'Contribuciones de seguridad social', ayuda: 'Anexo I Ley 27.541: sale del F.931 de los sueldos del mes' },
]

const PRESENTADO: { k: keyof Presentado; label: string }[] = [
  { k: 'debito', label: 'Total del débito fiscal' },
  { k: 'credito', label: 'Total del crédito fiscal' },
  { k: 'saldo_tecnico', label: 'Saldo técnico a favor' },
  { k: 'libre_final', label: 'Saldo de libre disponibilidad' },
  { k: 'a_pagar', label: 'Saldo a pagar' },
]

function Input({ label, ayuda, valor, onCambio, placeholder }: { label: string; ayuda?: string; valor: string; onCambio: (v: string) => void; placeholder?: string }) {
  const mal = valor.trim() !== '' && leerPlata(valor) == null
  return (
    <label className="block space-y-1">
      <span className={LABEL}>{label}</span>
      <input className={INPUT} inputMode="decimal" value={valor} onChange={(e) => onCambio(e.target.value)} placeholder={placeholder ?? '0'} aria-invalid={mal} />
      {mal ? <span className="block text-[11px] font-semibold text-[#c8312c]">No es un número válido</span> : ayuda && <span className="block text-[11px] leading-snug text-[#a39e97]">{ayuda}</span>}
    </label>
  )
}

export function TabAjustes({ p, onCambio }: { p: PeriodoIva; onCambio: (p: PeriodoIva) => void }) {
  const d = p.datos
  const [v, setV] = useState<Record<string, string>>(() => ({
    saldo_tecnico_anterior: aTexto(d.saldo_tecnico_anterior),
    saldo_libre_anterior: aTexto(d.saldo_libre_anterior),
    retenciones: d.retenciones ? aTexto(d.retenciones) : '',
    restituciones: d.restituciones ? aTexto(d.restituciones) : '',
    contribuciones_ss: d.contribuciones_ss ? aTexto(d.contribuciones_ss) : '',
    nota: d.nota ?? '',
    ...Object.fromEntries(PRESENTADO.map((x) => [`p_${x.k}`, aTexto(d.presentado?.[x.k] ?? null)])),
  }))
  const [guardando, setGuardando] = useState(false)
  const set = (k: string) => (x: string) => setV((o) => ({ ...o, [k]: x }))
  const anterior = nombrePeriodo(periodoAnterior(p.periodo))
  const hayError = Object.entries(v).some(([k, x]) => k !== 'nota' && x.trim() !== '' && leerPlata(x) == null)

  async function guardar() {
    if (hayError) return void toast.error('Hay un importe que no es un número')
    const num = (k: string) => (v[k].trim() ? leerPlata(v[k]) : null)
    const presentado = Object.fromEntries(PRESENTADO.map((x) => [x.k, num(`p_${x.k}`)]).filter(([, x]) => x != null))
    setGuardando(true)
    const r = await enviarIva<PeriodoIva>(`/api/iva/${p.periodo}`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        saldo_tecnico_anterior: num('saldo_tecnico_anterior'),
        saldo_libre_anterior: num('saldo_libre_anterior'),
        retenciones: num('retenciones') ?? 0,
        restituciones: num('restituciones') ?? 0,
        contribuciones_ss: num('contribuciones_ss') ?? 0,
        presentado: Object.keys(presentado).length ? presentado : null,
        nota: v.nota,
      }),
    })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    onCambio(r.data)
    toast.success('Guardado')
  }

  const delAnterior = (f: 'tecnico' | 'libre') => {
    const fuente = f === 'tecnico' ? p.anterior.fuente_tecnico : p.anterior.fuente_libre
    const valor = f === 'tecnico' ? p.anterior.saldo_tecnico : p.anterior.saldo_libre
    return fuente === 'mes_anterior' ? `Vacío = el que dio ${anterior} en la app: ${pesos(valor)}` : `Vacío = lo que dé ${anterior} cuando esté cargado en la app`
  }

  return (
    <div className="space-y-3">
      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Saldos a favor que vienen de {anterior}</p>
        <Input label="Saldo técnico a favor" valor={v.saldo_tecnico_anterior} onCambio={set('saldo_tecnico_anterior')} placeholder="del mes anterior" ayuda={delAnterior('tecnico')} />
        <Input label="Saldo de libre disponibilidad" valor={v.saldo_libre_anterior} onCambio={set('saldo_libre_anterior')} placeholder="del mes anterior" ayuda={delAnterior('libre')} />
      </section>

      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Del mes (no salen de los comprobantes)</p>
        {IMPORTES.map((c) => (
          <Input key={c.k} label={c.label} ayuda={c.ayuda} valor={v[c.k]} onCambio={set(c.k)} />
        ))}
      </section>

      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Lo que presentó el estudio (para comparar)</p>
        <p className="text-[11.5px] leading-snug text-[#7d6c64]">Del F.2051 presentado. Si lo cargás, arriba se ve si la app da igual.</p>
        <div className="grid grid-cols-2 gap-2">
          {PRESENTADO.map((x) => (
            <Input key={x.k} label={x.label} valor={v[`p_${x.k}`]} onCambio={set(`p_${x.k}`)} placeholder="" />
          ))}
        </div>
      </section>

      <section className={TARJETA}>
        <label className="block space-y-1">
          <span className={LABEL}>Nota del mes</span>
          <textarea className={INPUT} rows={3} value={v.nota} onChange={(e) => set('nota')(e.target.value)} placeholder="Algo para acordarse (ej.: falta el resumen de Macro)" />
        </label>
      </section>

      <button type="button" className={BOTON} disabled={guardando || hayError} onClick={() => void guardar()}>
        {guardando ? 'Guardando…' : 'Guardar'}
      </button>
    </div>
  )
}
