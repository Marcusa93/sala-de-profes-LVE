'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { CheckCircle2, Landmark, Loader2, RotateCcw, Sparkles, Trash2, Upload } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible, PlanRespuesta } from '@/lib/contable/plan'
import { BANCOS, ESTADO_LINEA, type BancoClave, type ExtractosRespuesta, type LineaExtracto } from '@/lib/contable/automatico'
import { BOTON, TARJETA, enviarIva, fetcherIva, pesos } from '../../../iva/_components/formato'
import { Ayuda, Encabezado, Estado, Pestanas, SELECT, etiquetaCuenta } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Bancos (conciliación)
// ---------------------------------------------------------------------------
// Se sube el extracto; lo que ya estaba asentado se concilia solo y lo demás
// viene con una propuesta (regla aprendida o IA). Una persona confirma y, si
// quiere, el sistema recuerda la palabra clave para el mes que viene.
// ---------------------------------------------------------------------------

const fechaCorta = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`
const claveConcepto = (c: string) =>
  c.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/[0-9/.\-:]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)

function Subir({ alSubir }: { alSubir: (id: string) => void }) {
  const [banco, setBanco] = useState<BancoClave>('banco_bbva')
  const [archivo, setArchivo] = useState<File | null>(null)
  const [subiendo, setSubiendo] = useState(false)
  async function subir() {
    if (!archivo) return void toast.error('Elegí el archivo')
    setSubiendo(true)
    const form = new FormData()
    form.set('banco', banco)
    form.set('archivo', archivo)
    const r = await enviarIva<{ ok: true; id: string; movimientos: number }>('/api/contable/bancos', { method: 'POST', body: form })
    setSubiendo(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success(`${r.data.movimientos} movimientos leídos`)
    setArchivo(null)
    alSubir(r.data.id)
  }
  return (
    <section className={TARJETA}>
      <p className="text-[13px] font-bold text-[#3d2c24]">Subir un extracto</p>
      <select className={SELECT} value={banco} onChange={(e) => setBanco(e.target.value as BancoClave)}>
        {(Object.keys(BANCOS) as BancoClave[]).map((b) => <option key={b} value={b}>{BANCOS[b]}</option>)}
      </select>
      <input type="file" accept=".pdf,.xlsx,.xls,.csv,.txt,image/*" className="block w-full text-[12px]" onChange={(e) => setArchivo(e.target.files?.[0] ?? null)} />
      <button className={BOTON} disabled={subiendo || !archivo} onClick={subir}>
        {subiendo ? <><Loader2 className="size-4 animate-spin" /> Leyendo el extracto…</> : <><Upload className="size-4" /> Leer y conciliar</>}
      </button>
      <p className="text-[11px] leading-snug text-[#a39e97]">PDF, Excel o CSV del home banking. Una foto también sirve, pero se lee peor.</p>
    </section>
  )
}

function Linea({ l, plan, recargar }: { l: LineaExtracto; plan: PlanRespuesta; recargar: () => void }) {
  const imputables = useMemo(() => plan.cuentas.filter((c) => c.imputable && c.activa), [plan])
  const [cuenta, setCuenta] = useState(l.propuesta?.cuenta_id ?? '')
  const [centro, setCentro] = useState(l.propuesta?.centro_costo ?? 'administracion')
  const [recordar, setRecordar] = useState(l.propuesta?.fuente !== 'regla')
  const [clave, setClave] = useState(claveConcepto(l.concepto))
  const [enviando, setEnviando] = useState(false)
  const accion = async (cuerpo: Record<string, unknown>) => {
    setEnviando(true)
    const r = await enviarIva('/api/contable/bancos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: l.id, ...cuerpo }) })
    setEnviando(false)
    if (!r.ok) return void toast.error(r.error)
    recargar()
  }
  const pendiente = l.estado === 'pendiente'
  return (
    <li className={cn('space-y-1.5 border-b border-[#f3efe9] pb-2.5 last:border-0', !pendiente && 'opacity-70')}>
      <div className="flex items-start gap-2">
        <span className="shrink-0 font-mono text-[10.5px] text-[#a39e97]">{fechaCorta(l.fecha)}</span>
        <span className="min-w-0 flex-1 text-[12px] leading-snug text-[#3d2c24]">{l.concepto}</span>
        <span className={cn('shrink-0 text-[12.5px] font-bold tabular-nums', l.importe > 0 ? 'text-[#006d5a]' : 'text-[#3d2c24]')}>{pesos(l.importe)}</span>
      </div>
      {!pendiente ? (
        <div className="flex items-center gap-2 text-[11px]">
          <CheckCircle2 className="size-3.5 text-[#006d5a]" />
          <span className="flex-1 text-[#7d6c64]">{ESTADO_LINEA[l.estado]}{l.propuesta?.asiento_texto ? ` · ${l.propuesta.asiento_texto}` : ''}</span>
          <button onClick={() => accion({ accion: 'reabrir' })} disabled={enviando} className="flex items-center gap-1 font-semibold text-[#7d6c64]"><RotateCcw className="size-3" /> Deshacer</button>
        </div>
      ) : (
        <>
          {l.propuesta && (
            <p className="rounded-lg bg-[#f0f7f5] px-2 py-1 text-[11px] leading-snug text-[#2f4f47]">
              {l.propuesta.fuente === 'ia' && <Sparkles className="mr-1 inline size-3" />}
              {l.propuesta.fuente === 'regla' ? 'Regla: ' : `IA (${l.propuesta.confianza}): `}{l.propuesta.motivo}
            </p>
          )}
          <div className="flex gap-2">
            <select className={cn(SELECT, 'flex-[3]')} value={cuenta} onChange={(e) => setCuenta(e.target.value)}>
              <option value="">Contrapartida…</option>
              {imputables.map((c) => <option key={c.id} value={c.id}>{etiquetaCuenta(c)}</option>)}
            </select>
            <select className={cn(SELECT, 'flex-[2]')} value={centro} onChange={(e) => setCentro(e.target.value)}>
              {plan.centros.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
            </select>
          </div>
          <label className="flex items-center gap-1.5 text-[11.5px] text-[#7d6c64]">
            <input type="checkbox" checked={recordar} onChange={(e) => setRecordar(e.target.checked)} /> Recordar cuando diga
            <input className="min-w-0 flex-1 rounded-md border border-[#ebe6df] bg-[#faf8f5] px-1.5 py-0.5 text-[11.5px]" value={clave} disabled={!recordar} onChange={(e) => setClave(e.target.value)} />
          </label>
          <div className="flex gap-2">
            <button disabled={enviando || !cuenta} onClick={() => accion({ accion: 'confirmar', cuenta_id: cuenta, centro_costo: centro, recordar: recordar ? clave : null })} className="flex-1 rounded-lg bg-[#006d5a] py-1.5 text-[12px] font-bold text-white disabled:opacity-50">Asentar</button>
            <button disabled={enviando} onClick={() => accion({ accion: 'ignorar' })} className="rounded-lg bg-[#f3efe9] px-3 py-1.5 text-[12px] font-semibold text-[#7d6c64]">Ignorar</button>
          </div>
        </>
      )}
    </li>
  )
}

export default function BancosPage() {
  const [id, setId] = useState<string | null>(null)
  const [ver, setVer] = useState<'pendientes' | 'todas'>('pendientes')
  const datos = useSWR<ExtractosRespuesta | NoDisponible>(`/api/contable/bancos${id ? `?id=${id}` : ''}`, fetcherIva, { revalidateOnFocus: false })
  const plan = useSWR<PlanRespuesta | NoDisponible>('/api/contable/plan', fetcherIva, { revalidateOnFocus: false })
  const encabezado = <Encabezado titulo="Bancos" subtitulo="Extractos y conciliación" icon={Landmark} />
  const d = datos.data?.disponible ? datos.data : null
  const p = plan.data?.disponible ? plan.data : null
  const noDisp = (datos.data && !datos.data.disponible ? datos.data.error : null) ?? (plan.data && !plan.data.disponible ? plan.data.error : null)
  if (!d || !p) return <Estado encabezado={encabezado} cargando={(datos.isLoading || plan.isLoading) && !noDisp} error={datos.error ?? plan.error} noDisponible={noDisp} />

  async function borrar(extractoId: string) {
    if (!confirm('¿Borrar el extracto? Los asientos que se hicieron desde él también se borran.')) return
    const r = await enviarIva('/api/contable/bancos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'borrar', extracto_id: extractoId }) })
    if (!r.ok) return void toast.error(r.error)
    setId(null)
    datos.mutate()
  }
  async function reproponer(extractoId: string) {
    const r = await enviarIva('/api/contable/bancos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'reproponer', extracto_id: extractoId }) })
    if (!r.ok) return void toast.error(r.error)
    toast.success('Propuestas actualizadas')
    datos.mutate()
  }

  const lineas = (d.lineas ?? []).filter((l) => ver === 'todas' || l.estado === 'pendiente')

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}
      <Ayuda leccion="bancos" />
      {!d.extracto && <Subir alSubir={(x) => setId(x)} />}

      {d.extracto ? (
        <section className={TARJETA}>
          <div className="flex items-start gap-2">
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-bold text-[#3d2c24]">{BANCOS[d.extracto.banco]} · {d.extracto.archivo}</span>
              <span className="block text-[11px] text-[#7d6c64]">{d.extracto.desde && d.extracto.hasta ? `${fechaCorta(d.extracto.desde)} al ${fechaCorta(d.extracto.hasta)} · ` : ''}{d.extracto.pendientes} para revisar de {d.extracto.total}</span>
            </span>
            <button aria-label="Borrar extracto" onClick={() => borrar(d.extracto!.id)} className="p-1 text-[#a39e97]"><Trash2 className="size-4" /></button>
          </div>
          <div className="flex gap-2">
            <button onClick={() => setId(null)} className="rounded-lg bg-[#f3efe9] px-3 py-1.5 text-[12px] font-semibold text-[#7d6c64]">← Extractos</button>
            <button onClick={() => reproponer(d.extracto!.id)} className="flex items-center gap-1 rounded-lg bg-[#006d5a]/10 px-3 py-1.5 text-[12px] font-bold text-[#006d5a]"><Sparkles className="size-3.5" /> Volver a buscar coincidencias</button>
          </div>
          <Pestanas valor={ver} alCambiar={setVer} opciones={[{ id: 'pendientes', titulo: 'Para revisar', marca: d.extracto.pendientes }, { id: 'todas', titulo: 'Todas' }]} />
          {!lineas.length ? (
            <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#006d5a]"><CheckCircle2 className="size-4" /> Nada para revisar: este extracto está conciliado.</p>
          ) : (
            <ul className="space-y-2.5">{lineas.map((l) => <Linea key={`${l.id}-${l.estado}`} l={l} plan={p} recargar={() => datos.mutate()} />)}</ul>
          )}
        </section>
      ) : (
        <section className={TARJETA}>
          <p className="text-[13px] font-bold text-[#3d2c24]">Extractos subidos</p>
          {!d.extractos.length ? (
            <p className="text-[12px] text-[#7d6c64]">Todavía ninguno.</p>
          ) : (
            <ul className="space-y-1.5">
              {d.extractos.map((e) => (
                <li key={e.id}>
                  <button onClick={() => setId(e.id)} className="flex w-full items-center gap-2 rounded-xl px-2 py-1.5 text-left active:bg-[#faf8f5]">
                    <span className="min-w-0 flex-1">
                      <span className="block text-[12.5px] font-bold text-[#3d2c24]">{BANCOS[e.banco]} · {e.desde && e.hasta ? `${fechaCorta(e.desde)} al ${fechaCorta(e.hasta)}` : e.archivo}</span>
                      <span className="block truncate text-[10.5px] text-[#a39e97]">{e.archivo}</span>
                    </span>
                    {e.pendientes ? <span className="rounded-full bg-[#fdf3e3] px-2 py-0.5 text-[10.5px] font-bold text-[#9a6418]">{e.pendientes} para revisar</span> : <CheckCircle2 className="size-4 text-[#006d5a]" />}
                  </button>
                </li>
              ))}
            </ul>
          )}
        </section>
      )}
    </div>
  )
}
