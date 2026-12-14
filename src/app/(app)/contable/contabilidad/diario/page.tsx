'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { AlertTriangle, FileSpreadsheet, Loader2, Plus, Trash2, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  ORIGENES, totales,
  type Asiento, type DiarioRespuesta, type NoDisponible, type PlanRespuesta,
} from '@/lib/contable/plan'
import { BOTON, BOTON_SUAVE, INPUT, LABEL, TARJETA, enviarIva, fetcherIva, leerPlata, pesos } from '../../../iva/_components/formato'
import { explicarAsiento } from '@/lib/contable/automatico'
import { Ayuda, Encabezado, Estado, SELECT, etiquetaCuenta } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Libro diario y ajustes del contador
// ---------------------------------------------------------------------------
// Todos los asientos del período, con su origen (el módulo que lo generó) y
// quién lo cargó. El único asiento que se carga acá es el ajuste del contador.
// Arriba, lo que quedó sin imputar (falta decir a qué cuenta va).
// ---------------------------------------------------------------------------

const hoyAR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
const ultimoDia = (mes: string) => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).toISOString().slice(0, 10)
const fechaCorta = (f: string) => f.split('-').reverse().join('/')

type Renglon = { cuenta_id: string; centro_costo: string; lado: 'debe' | 'haber'; texto: string; detalle: string }

function FormAjuste({ plan, alTerminar }: { plan: PlanRespuesta; alTerminar: (ok: boolean) => void }) {
  const imputables = useMemo(() => plan.cuentas.filter((c) => c.imputable && c.activa), [plan])
  const vacio = (lado: 'debe' | 'haber'): Renglon => ({ cuenta_id: '', centro_costo: 'administracion', lado, texto: '', detalle: '' })
  const [fecha, setFecha] = useState(hoyAR())
  const [concepto, setConcepto] = useState('')
  const [comprobante, setComprobante] = useState('')
  const [renglones, setRenglones] = useState<Renglon[]>([vacio('debe'), vacio('haber')])
  const [guardando, setGuardando] = useState(false)

  const lineas = renglones.map((r) => {
    const n = leerPlata(r.texto) ?? 0
    return { ...r, debe: r.lado === 'debe' ? n : 0, haber: r.lado === 'haber' ? n : 0 }
  })
  const t = totales(lineas)
  const set = (i: number, x: Partial<Renglon>) => setRenglones(renglones.map((r, j) => (j === i ? { ...r, ...x } : r)))

  async function guardar() {
    if (lineas.some((l) => !l.cuenta_id && (l.debe || l.haber))) return void toast.error('Falta la cuenta de un renglón')
    setGuardando(true)
    const r = await enviarIva<{ ok: true }>('/api/contable/asientos', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accion: 'ajuste', fecha, descripcion: concepto, comprobante,
        lineas: lineas.filter((l) => l.cuenta_id && (l.debe || l.haber)).map((l) => ({ cuenta_id: l.cuenta_id, centro_costo: l.centro_costo, debe: l.debe, haber: l.haber, detalle: l.detalle })),
      }),
    })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success('Ajuste registrado')
    alTerminar(true)
  }

  return (
    <section className={TARJETA}>
      <div className="flex items-center gap-2">
        <p className="flex-1 text-[13px] font-bold text-[#3d2c24]">Ajuste contador</p>
        <button onClick={() => alTerminar(false)} aria-label="Cerrar"><X className="size-4 text-[#7d6c64]" /></button>
      </div>
      <p className="text-[11.5px] leading-snug text-[#7d6c64]">Amortizaciones, provisiones, Ganancias, reimputaciones. Queda marcado «ajuste contador» con tu nombre.</p>
      <div className="grid grid-cols-[140px_1fr] gap-2">
        <label className="space-y-1"><span className={LABEL}>Fecha</span><input type="date" className={INPUT} value={fecha} min={plan.config.fecha_arranque} onChange={(e) => setFecha(e.target.value)} /></label>
        <label className="space-y-1"><span className={LABEL}>Comprobante</span><input className={INPUT} value={comprobante} placeholder="Opcional" onChange={(e) => setComprobante(e.target.value)} /></label>
      </div>
      <label className="block space-y-1"><span className={LABEL}>Concepto</span><input className={INPUT} value={concepto} placeholder="Ej.: amortización de diciembre" onChange={(e) => setConcepto(e.target.value)} /></label>
      <ul className="space-y-2">
        {renglones.map((r, i) => (
          <li key={i} className="space-y-1.5 rounded-xl bg-[#faf8f5] p-2.5 ring-1 ring-[#ebe6df]">
            <div className="flex gap-2">
              <select className={cn(SELECT, 'flex-1')} value={r.cuenta_id} onChange={(e) => {
                const c = imputables.find((x) => x.id === e.target.value)
                set(i, { cuenta_id: e.target.value, centro_costo: c?.centros[0] ?? r.centro_costo })
              }}>
                <option value="">Cuenta…</option>
                {imputables.map((c) => <option key={c.id} value={c.id}>{etiquetaCuenta(c)}</option>)}
              </select>
              {renglones.length > 2 && <button onClick={() => setRenglones(renglones.filter((_, j) => j !== i))} aria-label="Sacar renglón"><Trash2 className="size-4 text-[#a39e97]" /></button>}
            </div>
            <div className="grid grid-cols-[90px_1fr_110px] gap-2">
              <select className={SELECT} value={r.lado} onChange={(e) => set(i, { lado: e.target.value as 'debe' | 'haber' })}>
                <option value="debe">Debe</option>
                <option value="haber">Haber</option>
              </select>
              <input className={cn(INPUT, 'py-2 text-right tabular-nums')} inputMode="decimal" placeholder="0" value={r.texto} onChange={(e) => set(i, { texto: e.target.value })} />
              <select className={SELECT} value={r.centro_costo} onChange={(e) => set(i, { centro_costo: e.target.value })}>
                {plan.centros.filter((c) => c.activo).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
              </select>
            </div>
            <input className={cn(INPUT, 'py-2 text-[12.5px]')} placeholder="Detalle del renglón (opcional)" value={r.detalle} onChange={(e) => set(i, { detalle: e.target.value })} />
          </li>
        ))}
      </ul>
      <button className={BOTON_SUAVE} onClick={() => setRenglones([...renglones, vacio(t.debe > t.haber ? 'haber' : 'debe')])}><Plus className="size-4" /> Otro renglón</button>
      <p className={cn('text-center text-[12px] tabular-nums', t.diferencia ? 'text-[#ea504c]' : 'text-[#006d5a]')}>
        Debe {pesos(t.debe)} · Haber {pesos(t.haber)}{t.diferencia ? ` · falta ${pesos(Math.abs(t.diferencia))}` : ' · balancea'}
      </p>
      <button className={BOTON} disabled={guardando || !!t.diferencia || !t.debe || !concepto.trim()} onClick={guardar}>{guardando ? <Loader2 className="size-4 animate-spin" /> : 'Registrar ajuste'}</button>
    </section>
  )
}

function TarjetaAsiento({ a, centros, puedeBorrar, alBorrar }: { a: Asiento; centros: Map<string, string>; puedeBorrar: boolean; alBorrar: () => void }) {
  const t = totales(a.lineas)
  const manual = a.origen === 'ajuste_contador' || a.origen === 'apertura'
  const [porQue, setPorQue] = useState(false)
  const explicacion = porQue ? explicarAsiento(a) : null
  async function borrar() {
    if (!confirm(`¿Borrar el asiento N° ${a.numero}?`)) return
    const r = await enviarIva<{ ok: true }>('/api/contable/asientos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'borrar', id: a.id }) })
    if (!r.ok) return void toast.error(r.error)
    toast.success('Asiento borrado')
    alBorrar()
  }
  return (
    <li className={TARJETA}>
      <div className="flex items-start gap-2">
        <span className="shrink-0 font-mono text-[11px] text-[#a39e97]">N° {a.numero}</span>
        <span className="min-w-0 flex-1">
          <span className="block text-[13px] font-bold leading-snug text-[#3d2c24]">{a.descripcion}</span>
          <span className="block text-[10.5px] text-[#a39e97]">
            {fechaCorta(a.fecha)} · {ORIGENES[a.origen] ?? a.origen}{a.comprobante ? ` · ${a.comprobante}` : ''}{a.usuario ? ` · ${a.usuario}` : ''}
          </span>
        </span>
        {a.origen === 'ajuste_contador' && <span className="shrink-0 rounded-full bg-[#fdf3e3] px-2 py-0.5 text-[10px] font-bold text-[#9a6418]">Ajuste contador</span>}
      </div>
      <table className="w-full text-[11.5px]">
        <tbody>
          {a.lineas.map((l, i) => (
            <tr key={i} className="align-top">
              <td className={cn('py-0.5 pr-2 text-[#3d2c24]', l.haber > 0 && 'pl-4')}>
                <span className="font-mono text-[10.5px] text-[#7d6c64]">{l.codigo}</span> {l.nombre}
                <span className="block text-[10px] text-[#a39e97]">{[centros.get(l.centro_costo) ?? l.centro_costo, l.subcuenta, l.detalle].filter(Boolean).join(' · ')}</span>
              </td>
              <td className="w-[92px] py-0.5 text-right tabular-nums text-[#3d2c24]">{l.debe ? pesos(l.debe) : ''}</td>
              <td className="w-[92px] py-0.5 text-right tabular-nums text-[#3d2c24]">{l.haber ? pesos(l.haber) : ''}</td>
            </tr>
          ))}
          <tr className="border-t border-[#f3efe9] font-bold">
            <td className="pt-1 text-[10.5px] uppercase text-[#a39e97]">Total</td>
            <td className="pt-1 text-right tabular-nums">{pesos(t.debe)}</td>
            <td className="pt-1 text-right tabular-nums">{pesos(t.haber)}</td>
          </tr>
        </tbody>
      </table>
      <button onClick={() => setPorQue(!porQue)} className="text-[11.5px] font-semibold text-[#006d5a]">{porQue ? 'Ocultar explicación' : '¿Por qué este asiento?'}</button>
      {explicacion && (
        <div className="space-y-1 rounded-xl bg-[#f0f7f5] px-3 py-2 text-[11.5px] leading-snug text-[#2f4f47]">
          <p>{explicacion.resumen}</p>
          <ul className="list-disc space-y-0.5 pl-4">{explicacion.renglones.map((x, i) => <li key={i}>{x}</li>)}</ul>
          <p className="text-[#7d6c64]">Debe = adónde fue la plata o qué se usó. Haber = de dónde salió. Siempre suman lo mismo.</p>
        </div>
      )}
      {puedeBorrar && manual && <button onClick={borrar} className="text-[11.5px] font-semibold text-[#ea504c]">Borrar asiento</button>}
    </li>
  )
}

export default function DiarioPage() {
  const [mes, setMes] = useState(hoyAR().slice(0, 7))
  const plan = useSWR<PlanRespuesta | NoDisponible>('/api/contable/plan', fetcherIva, { revalidateOnFocus: false })
  const desde = `${mes}-01`
  const hasta = ultimoDia(mes)
  const diario = useSWR<DiarioRespuesta | NoDisponible>(`/api/contable/asientos?desde=${desde}&hasta=${hasta}`, fetcherIva, { revalidateOnFocus: false })
  const [cargando, setCargando] = useState(false)

  const p = plan.data && plan.data.disponible ? plan.data : null
  const d = diario.data && diario.data.disponible ? diario.data : null
  const encabezado = <Encabezado titulo="Libro diario" subtitulo="Asientos, ajustes y lo que falta imputar" icon={FileSpreadsheet} />
  const noDisp = (plan.data && !plan.data.disponible ? plan.data.error : null) ?? (diario.data && !diario.data.disponible ? diario.data.error : null)
  if (!p || !d) return <Estado encabezado={encabezado} cargando={(plan.isLoading || diario.isLoading) && !noDisp} error={plan.error ?? diario.error} noDisponible={noDisp} />

  const centros = new Map(p.centros.map((c) => [c.id, c.nombre]))
  const t = totales(d.asientos.flatMap((a) => a.lineas))

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}
      <Ayuda leccion="leer-diario" />

      {d.sinImputar.length > 0 && (
        <section className="space-y-1.5 rounded-2xl bg-[#fdf3e3] p-3.5">
          <p className="flex items-center gap-1.5 text-[13px] font-bold text-[#9a6418]"><AlertTriangle className="size-4" /> Sin imputar: {d.sinImputar.length}</p>
          <ul className="space-y-1">
            {d.sinImputar.slice(0, 30).map((s) => (
              <li key={s.id} className="text-[11.5px] leading-snug text-[#9a6418]">{fechaCorta(s.fecha)} · {ORIGENES[s.origen] ?? s.origen} · {s.motivo}</li>
            ))}
          </ul>
          <a href="/contable/contabilidad/automatico?tab=ensenar" className="block text-[12px] font-bold text-[#9a6418] underline">Enseñarle al sistema a qué cuenta va →</a>
        </section>
      )}

      <div className="flex items-center gap-2">
        <input type="month" className={cn(INPUT, 'flex-1')} value={mes} onChange={(e) => e.target.value && setMes(e.target.value)} />
        {p.esContador && !cargando && <button className="shrink-0 rounded-xl bg-[#006d5a] px-3 py-2.5 text-[13px] font-bold text-white" onClick={() => setCargando(true)}><Plus className="inline size-4" /> Ajuste</button>}
      </div>

      {cargando && <FormAjuste plan={p} alTerminar={(ok) => { setCargando(false); if (ok) void diario.mutate() }} />}

      <section className={TARJETA}>
        <p className="text-[12px] text-[#3d2c24]"><b>{d.asientos.length}</b> asientos en el mes · Debe {pesos(t.debe)} · Haber {pesos(t.haber)}</p>
        {mes < p.config.fecha_arranque.slice(0, 7) && <p className="text-[11.5px] text-[#7d6c64]">La contabilidad arranca el {fechaCorta(p.config.fecha_arranque)}.</p>}
        {!d.asientos.length && <p className="text-[11.5px] leading-snug text-[#7d6c64]">Sin asientos en este mes. Los automáticos se generan cada noche; para un mes anterior, se generan desde «Automático».</p>}
      </section>

      <ul className="space-y-2">
        {d.asientos.map((a) => <TarjetaAsiento key={a.id} a={a} centros={centros} puedeBorrar={p.esContador} alBorrar={() => void diario.mutate()} />)}
      </ul>
    </div>
  )
}
