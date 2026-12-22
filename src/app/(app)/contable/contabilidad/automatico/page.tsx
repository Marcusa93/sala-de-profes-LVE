'use client'

import { useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { toast } from 'sonner'
import { AlertTriangle, CheckCircle2, Info, Loader2, Play, Sparkles, Trash2, Workflow } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible, PlanRespuesta } from '@/lib/contable/plan'
import {
  LECCION, ORIGEN_REGLA, TIPOS_REGLA, textoRegla,
  type EstadoAutomatico, type FaltaRegla, type Hallazgo, type Regla, type ResumenGeneracion, type Sugerencia, type TipoRegla,
} from '@/lib/contable/automatico'
import { BOTON, BOTON_SUAVE, TARJETA, enviarIva, fetcherIva, pesosRedondo } from '../../../iva/_components/formato'
import { Ayuda, Encabezado, Estado, Pestanas, SELECT, etiquetaCuenta, mesDeHoy, nombreMes } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Automático
// ---------------------------------------------------------------------------
// Estado: qué hizo el sistema anoche y qué encontró el control.
// Enseñar: lo que no sabe a qué cuenta va (con sugerencias de la IA) y todas
// las reglas que tiene, para revisarlas o cambiarlas.
// Generar: rehacer un mes a pedido (por ejemplo, después de enseñarle algo).
// ---------------------------------------------------------------------------

type Tab = 'estado' | 'ensenar' | 'generar'
const fechaHora = (iso: string) => new Date(iso).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })

function ResumenGen({ r, cuando }: { r: ResumenGeneracion; cuando?: string }) {
  return (
    <div className="space-y-1 text-[12px] leading-snug text-[#3d2c24]">
      <p className="font-bold">{nombreMes(r.periodo)}{cuando ? ` · ${fechaHora(cuando)}` : ''}</p>
      <p>{r.grabados} asientos nuevos o corregidos · {r.sinCambios} sin cambios · {r.sinImputar} sin imputar{r.borrados ? ` · ${r.borrados} borrados (ya no estaban en el origen)` : ''}</p>
      {r.saltados.map((s, i) => <p key={i} className="text-[#7d6c64]">{s}</p>)}
      {r.errores.map((e, i) => <p key={i} className="font-semibold text-[#ea504c]">{e}</p>)}
    </div>
  )
}

const ICONO: Record<Hallazgo['nivel'], { icon: typeof Info; color: string; fondo: string }> = {
  alerta: { icon: AlertTriangle, color: 'text-[#c2410c]', fondo: 'bg-[#fdeee6]' },
  atencion: { icon: AlertTriangle, color: 'text-[#9a6418]', fondo: 'bg-[#fdf3e3]' },
  info: { icon: Info, color: 'text-[#006d5a]', fondo: 'bg-[#f0f7f5]' },
}

function TabEstado({ d, recargar }: { d: EstadoAutomatico; recargar: () => void }) {
  const [corriendo, setCorriendo] = useState(false)
  async function control() {
    setCorriendo(true)
    const r = await enviarIva<{ ok: true }>('/api/contable/automatico', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'control' }) })
    setCorriendo(false)
    if (!r.ok) return void toast.error(r.error)
    recargar()
  }
  const g = d.ultimaGeneracion
  const c = d.ultimoControl
  return (
    <div className="space-y-3">
      <section className={TARJETA}>
        <p className="text-[11px] font-bold uppercase tracking-wider text-[#a39e97]">Última generación de asientos</p>
        {g ? <ResumenGen r={g.resultado as unknown as ResumenGeneracion} cuando={g.created_at} /> : <p className="text-[12px] text-[#7d6c64]">Todavía no corrió. Corre sola cada noche a las 4; también se puede generar un mes desde «Generar».</p>}
      </section>
      <section className={TARJETA}>
        <div className="flex items-center gap-2">
          <p className="flex-1 text-[11px] font-bold uppercase tracking-wider text-[#a39e97]">Control {c ? `· ${fechaHora(c.created_at)}` : ''}</p>
          <button onClick={control} disabled={corriendo} className="flex items-center gap-1 rounded-lg bg-[#f3efe9] px-2.5 py-1 text-[11.5px] font-bold text-[#3d2c24] disabled:opacity-50">
            {corriendo ? <Loader2 className="size-3.5 animate-spin" /> : <Play className="size-3.5" />} Correr ahora
          </button>
        </div>
        {!c ? (
          <p className="text-[12px] text-[#7d6c64]">Todavía no corrió.</p>
        ) : !c.hallazgos.length ? (
          <p className="flex items-center gap-1.5 text-[12.5px] font-semibold text-[#006d5a]"><CheckCircle2 className="size-4" /> Todo en orden.</p>
        ) : (
          <ul className="space-y-2">
            {c.hallazgos.map((h) => {
              const x = ICONO[h.nivel]
              return (
                <li key={h.id} className={cn('space-y-1 rounded-xl px-3 py-2', x.fondo)}>
                  <p className={cn('flex items-start gap-1.5 text-[12.5px] font-bold leading-snug', x.color)}><x.icon className="mt-0.5 size-3.5 shrink-0" />{h.titulo}</p>
                  <p className="text-[11.5px] leading-snug text-[#3d2c24]">{h.detalle}</p>
                  <div className="flex flex-wrap gap-3 text-[11.5px] font-bold">
                    {h.href && <Link href={h.href} className="text-[#006d5a] underline">Resolver</Link>}
                    {h.leccion && LECCION[h.leccion] && <Link href={`/contable/contabilidad/aprender?leccion=${h.leccion}`} className="text-[#7d6c64] underline">Cómo se hace</Link>}
                  </div>
                </li>
              )
            })}
          </ul>
        )}
      </section>
    </div>
  )
}

type Eleccion = { cuenta_id: string; ignorar: boolean; deIA: boolean }

function TabEnsenar({ d, plan, recargar }: { d: EstadoAutomatico; plan: PlanRespuesta; recargar: () => void }) {
  const imputables = useMemo(() => plan.cuentas.filter((c) => c.imputable && c.activa), [plan])
  const cuentaDe = useMemo(() => new Map(plan.cuentas.map((c) => [c.id, c])), [plan])
  const [eleccion, setEleccion] = useState<Record<string, Eleccion>>({})
  const [sugerencias, setSugerencias] = useState<Record<string, Sugerencia>>({})
  const [pensando, setPensando] = useState(false)
  const [guardando, setGuardando] = useState(false)
  const [filtro, setFiltro] = useState<TipoRegla | 'todas'>('todas')
  const [texto, setTexto] = useState('')
  const k = (f: Pick<FaltaRegla, 'tipo' | 'clave'>) => `${f.tipo}|${f.clave}`

  async function sugerir() {
    setPensando(true)
    const r = await enviarIva<{ ok: true; sugerencias: Record<string, Sugerencia> }>('/api/contable/automatico', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'sugerir' }) })
    setPensando(false)
    if (!r.ok) return void toast.error(r.error)
    setSugerencias(r.data.sugerencias)
    const nuevas: Record<string, Eleccion> = { ...eleccion }
    for (const [clave, s] of Object.entries(r.data.sugerencias)) if (!nuevas[clave]) nuevas[clave] = { cuenta_id: s.cuenta_id ?? '', ignorar: !!s.ignorar, deIA: true }
    setEleccion(nuevas)
    toast.success(`${Object.keys(r.data.sugerencias).length} sugerencias. Revisalas antes de guardar.`)
  }

  async function guardar() {
    const lista = d.faltan.filter((f) => {
      const e = eleccion[k(f)]
      return e && (e.ignorar || e.cuenta_id)
    })
    if (!lista.length) return void toast.error('Elegí la cuenta de al menos una')
    setGuardando(true)
    // Lo que se aceptó tal cual vino de la IA queda como «Aprendida»; lo elegido por una persona, «La cargó una persona»
    const grupos = [true, false].map((aprendida) => lista.filter((f) => {
      const e = eleccion[k(f)]
      const s = sugerencias[k(f)]
      return (e.deIA && !!s && (s.ignorar ? e.ignorar : e.cuenta_id === s.cuenta_id)) === aprendida
    }))
    for (const [i, grupo] of grupos.entries()) {
      if (!grupo.length) continue
      const r = await enviarIva('/api/contable/automatico', {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ accion: 'guardar_reglas', aprendida: i === 0, reglas: grupo.map((f) => ({ tipo: f.tipo, clave: f.clave, cuenta_id: eleccion[k(f)].cuenta_id || null, ignorar: eleccion[k(f)].ignorar })) }),
      })
      if (!r.ok) {
        setGuardando(false)
        return void toast.error(r.error)
      }
    }
    setGuardando(false)
    toast.success(`${lista.length} regla${lista.length === 1 ? '' : 's'} guardada${lista.length === 1 ? '' : 's'}. Generá el mes para que se asiente lo que esperaba.`)
    setEleccion({})
    recargar()
  }

  async function cambiar(r: Regla, cuenta_id: string | null, ignorar: boolean) {
    const x = await enviarIva('/api/contable/automatico', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'guardar_reglas', reglas: [{ tipo: r.tipo, clave: r.clave, cuenta_id, ignorar, centro_costo: r.centro_costo, nota: r.nota }] }) })
    if (!x.ok) return void toast.error(x.error)
    toast.success('Regla cambiada')
    recargar()
  }
  async function borrar(r: Regla) {
    if (!confirm(`¿Borrar la regla «${textoRegla(r)}»? Lo que la usaba va a quedar sin imputar.`)) return
    const x = await enviarIva('/api/contable/automatico', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'borrar_regla', tipo: r.tipo, clave: r.clave }) })
    if (!x.ok) return void toast.error(x.error)
    recargar()
  }

  const reglas = d.reglas.filter((r) => (filtro === 'todas' || r.tipo === filtro) && (!texto || `${r.clave} ${textoRegla(r)}`.toLowerCase().includes(texto.toLowerCase())))

  return (
    <div className="space-y-3">
      <section className={cn(TARJETA, d.faltan.length && 'ring-[#f0c987]')}>
        <div className="flex items-center gap-2">
          <p className="flex-1 text-[13px] font-bold text-[#3d2c24]">Falta enseñar: {d.faltan.length}</p>
          {d.faltan.length > 0 && (
            <button onClick={sugerir} disabled={pensando} className="flex items-center gap-1 rounded-lg bg-[#006d5a]/10 px-2.5 py-1 text-[11.5px] font-bold text-[#006d5a] disabled:opacity-50">
              {pensando ? <Loader2 className="size-3.5 animate-spin" /> : <Sparkles className="size-3.5" />} Sugerir con IA
            </button>
          )}
        </div>
        {!d.faltan.length ? (
          <p className="text-[12px] text-[#7d6c64]">Nada. Todo lo que apareció tiene su regla.</p>
        ) : (
          <>
            <ul className="space-y-2.5">
              {d.faltan.map((f) => {
                const e = eleccion[k(f)] ?? { cuenta_id: '', ignorar: false, deIA: false }
                const s = sugerencias[k(f)]
                return (
                  <li key={k(f)} className="space-y-1.5 border-b border-[#f3efe9] pb-2.5 last:border-0">
                    <p className="text-[12.5px] font-bold leading-snug text-[#3d2c24]">{f.texto}</p>
                    <p className="text-[10.5px] text-[#a39e97]">{TIPOS_REGLA[f.tipo].titulo} · {f.veces} vez{f.veces === 1 ? '' : 'es'} · {pesosRedondo(f.importe)}</p>
                    {s && <p className="rounded-lg bg-[#f0f7f5] px-2 py-1 text-[11px] leading-snug text-[#2f4f47]"><Sparkles className="mr-1 inline size-3" />IA ({s.confianza}): {s.ignorar ? 'ignorar' : etiquetaCuenta(cuentaDe.get(s.cuenta_id ?? '') ?? { codigo: '?', nombre: '?' })}. {s.motivo}</p>}
                    <div className="flex items-center gap-2">
                      <select className={cn(SELECT, 'flex-1')} disabled={e.ignorar} value={e.cuenta_id} onChange={(ev) => setEleccion({ ...eleccion, [k(f)]: { ...e, cuenta_id: ev.target.value, deIA: false } })}>
                        <option value="">Elegí la cuenta…</option>
                        {imputables.map((c) => <option key={c.id} value={c.id}>{etiquetaCuenta(c)}</option>)}
                      </select>
                      <label className="flex shrink-0 items-center gap-1 text-[11.5px] text-[#7d6c64]">
                        <input type="checkbox" checked={e.ignorar} onChange={(ev) => setEleccion({ ...eleccion, [k(f)]: { ...e, ignorar: ev.target.checked, deIA: false } })} /> Ignorar
                      </label>
                    </div>
                  </li>
                )
              })}
            </ul>
            <button className={BOTON} disabled={guardando} onClick={guardar}>{guardando && <Loader2 className="size-4 animate-spin" />} Guardar lo elegido</button>
          </>
        )}
      </section>

      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Lo que el sistema sabe ({d.reglas.length} reglas)</p>
        <p className="text-[11.5px] leading-snug text-[#7d6c64]">Las «Sugeridas al arrancar» conviene revisarlas con el contador. Cambiar una regla vale para lo próximo que se genere.</p>
        <div className="flex gap-2">
          <select className={cn(SELECT, 'flex-1')} value={filtro} onChange={(e) => setFiltro(e.target.value as TipoRegla | 'todas')}>
            <option value="todas">Todas</option>
            {(Object.keys(TIPOS_REGLA) as TipoRegla[]).map((t) => <option key={t} value={t}>{TIPOS_REGLA[t].titulo}</option>)}
          </select>
          <input className={cn(SELECT, 'flex-1')} placeholder="Buscar…" value={texto} onChange={(e) => setTexto(e.target.value)} />
        </div>
        {filtro !== 'todas' && <p className="text-[11px] text-[#7d6c64]">{TIPOS_REGLA[filtro].ayuda}</p>}
        <ul className="space-y-2">
          {reglas.map((r) => (
            <li key={`${r.tipo}|${r.clave}`} className="space-y-1 border-b border-[#f3efe9] pb-2 last:border-0">
              <div className="flex items-start gap-2">
                <span className="min-w-0 flex-1">
                  <span className="block text-[12.5px] font-bold text-[#3d2c24]">{textoRegla(r)}</span>
                  <span className="block text-[10.5px] text-[#a39e97]">{TIPOS_REGLA[r.tipo].titulo} · {ORIGEN_REGLA[r.origen]}{r.veces ? ` · usada ${r.veces} ${r.veces === 1 ? 'vez' : 'veces'}` : ''}{r.nota ? ` · ${r.nota}` : ''}</span>
                </span>
                <button aria-label="Borrar regla" onClick={() => borrar(r)} className="p-1 text-[#a39e97]"><Trash2 className="size-3.5" /></button>
              </div>
              <select
                className={SELECT}
                value={r.ignorar ? '__ignorar' : r.cuenta_id ?? ''}
                onChange={(e) => (e.target.value === '__ignorar' ? cambiar(r, null, true) : e.target.value && cambiar(r, e.target.value, false))}
              >
                <option value="__ignorar">Ignorar (no va a la contabilidad)</option>
                {imputables.map((c) => <option key={c.id} value={c.id}>{etiquetaCuenta(c)}</option>)}
              </select>
            </li>
          ))}
        </ul>
      </section>
    </div>
  )
}

function TabGenerar({ recargar }: { recargar: () => void }) {
  const [mes, setMes] = useState(mesDeHoy())
  const [corriendo, setCorriendo] = useState(false)
  const [resultado, setResultado] = useState<ResumenGeneracion | null>(null)
  async function generar() {
    setCorriendo(true)
    setResultado(null)
    const r = await enviarIva<{ ok: true; resumen: ResumenGeneracion }>('/api/contable/automatico', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'generar', periodo: mes }) })
    setCorriendo(false)
    if (!r.ok) return void toast.error(r.error)
    setResultado(r.data.resumen)
    recargar()
  }
  return (
    <section className={TARJETA}>
      <p className="text-[12px] leading-snug text-[#7d6c64]">Cada noche se genera el mes en curso. Generá un mes a mano después de enseñarle una regla, de corregir algo en Fudo o para arrancar los meses anteriores. Lo que no cambió no se toca; los meses cerrados no se generan.</p>
      <input type="month" className={SELECT} value={mes} max={mesDeHoy()} onChange={(e) => e.target.value && setMes(e.target.value)} />
      <button className={BOTON} disabled={corriendo} onClick={generar}>
        {corriendo ? <><Loader2 className="size-4 animate-spin" /> Generando (puede tardar un par de minutos)…</> : <>Generar {nombreMes(mes)}</>}
      </button>
      {resultado && <ResumenGen r={resultado} />}
    </section>
  )
}

export default function AutomaticoPage() {
  const [tab, setTab] = useState<Tab>('estado')
  useEffect(() => {
    const t = new URLSearchParams(window.location.search).get('tab')
    if (t === 'ensenar' || t === 'generar') setTab(t)
  }, [])
  const estado = useSWR<EstadoAutomatico | NoDisponible>('/api/contable/automatico', fetcherIva, { revalidateOnFocus: false })
  const plan = useSWR<PlanRespuesta | NoDisponible>('/api/contable/plan', fetcherIva, { revalidateOnFocus: false })
  const encabezado = <Encabezado titulo="Automático" subtitulo="Lo que corre solo y lo que se le enseña" icon={Workflow} />
  const d = estado.data?.disponible ? estado.data : null
  const p = plan.data?.disponible ? plan.data : null
  const noDisp = (estado.data && !estado.data.disponible ? estado.data.error : null) ?? (plan.data && !plan.data.disponible ? plan.data.error : null)
  if (!d || !p) return <Estado encabezado={encabezado} cargando={(estado.isLoading || plan.isLoading) && !noDisp} error={estado.error ?? plan.error} noDisponible={noDisp} />

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}
      <Ayuda leccion={tab === 'ensenar' ? 'sin-imputar' : 'como-funciona'} />
      <Pestanas<Tab> valor={tab} alCambiar={setTab} opciones={[{ id: 'estado', titulo: 'Estado' }, { id: 'ensenar', titulo: 'Enseñar', marca: d.faltan.length }, { id: 'generar', titulo: 'Generar' }]} />
      {tab === 'estado' && <TabEstado d={d} recargar={() => estado.mutate()} />}
      {tab === 'ensenar' && <TabEnsenar d={d} plan={p} recargar={() => estado.mutate()} />}
      {tab === 'generar' && <TabGenerar recargar={() => estado.mutate()} />}
      {tab !== 'generar' && <button className={BOTON_SUAVE} onClick={() => setTab('generar')}>Generar un mes</button>}
    </div>
  )
}
