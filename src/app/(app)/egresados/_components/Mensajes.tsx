'use client'

import { useEffect, useMemo, useState } from 'react'
import useSWR from 'swr'
import { motion } from '@/components/ui/motion'
import { Bell, CalendarClock, CheckCheck, ChevronDown, Eye, Mail, MailX, Search, Send, Smartphone, Sparkles, Store, UserCheck, Users, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { LoadingState } from '@/components/ui/LoadingState'
import type { Canal, MensajeFila, PanelMensajes, Segmento, SocioLista } from '@/lib/egresados/mensajes'
import { INPUT } from '../../tienda/_components/campos'
import { fmtFechaHora, postJson } from './util'
import { usePregunta } from './Pregunta'

// ---------------------------------------------------------------------------
// Mensajes: el canal directo con los socios. Se escribe, se elige a quiénes y
// por dónde, se prueba por mail y se manda ahora o se programa. Abajo, cómo le
// fue a cada uno (a cuántos llegó, cuántos lo abrieron y cuántos vinieron al café después).
// ---------------------------------------------------------------------------

type TipoSeg = Segmento['tipo']
type Conteo = { total: number; con_avisos: number; con_mail: number; nombres: string[]; grupo: SocioLista[] }

const GRUPOS: { tipo: TipoSeg; texto: string; ayuda: string; dias?: number }[] = [
  { tipo: 'todos', texto: 'Todos', ayuda: 'Club y abanderados activos' },
  { tipo: 'club', texto: 'Todo el Club', ayuda: 'Los socios del Club LVE' },
  { tipo: 'personas', texto: 'Elegir a mano', ayuda: 'Tildás a quiénes, de la lista' },
  { tipo: 'plan', texto: 'Un plan', ayuda: 'Solo los de un plan' },
  { tipo: 'inactivos', texto: 'Hace rato no vienen', ayuda: 'Sin visitas hace X días', dias: 21 },
  { tipo: 'cerca_premio', texto: 'Cerca de un premio', ayuda: 'O que ya les alcanza para canjear' },
  { tipo: 'vencen', texto: 'Les vencen estrellitas', ayuda: 'En los próximos X días', dias: 30 },
  { tipo: 'cumple_mes', texto: 'Cumplen este mes', ayuda: 'Para saludarlos' },
  { tipo: 'nuevos', texto: 'Recién llegados', ayuda: 'Se sumaron hace X días o menos', dias: 7 },
  { tipo: 'sin_avisos', texto: 'Sin avisos', ayuda: 'Les llega por mail' },
  { tipo: 'abanderados', texto: 'Abanderados', ayuda: 'Solo abanderados' },
]

const CANALES: { id: Canal; texto: string; ayuda: string; icono: typeof Bell }[] = [
  { id: 'push', texto: 'Aviso al teléfono', ayuda: 'A quien no tenga los avisos activados le llega por mail.', icono: Smartphone },
  { id: 'ambos', texto: 'Aviso y mail', ayuda: 'Las dos cosas, a todos.', icono: Bell },
  { id: 'mail', texto: 'Solo mail', ayuda: 'Para algo más largo o con un enlace.', icono: Mail },
]

const PLANTILLAS: { nombre: string; titulo: string; cuerpo: string; boton?: string; grupo?: TipoSeg }[] = [
  { nombre: 'Finde de dobles', titulo: 'Este finde, estrellitas dobles ⭐', cuerpo: 'Sábado y domingo cada compra te suma el doble de estrellitas. Te esperamos en La Vieja Escuela.', grupo: 'club' },
  { nombre: 'Novedad en la carta', titulo: 'Hay algo nuevo en la carta ☕', cuerpo: 'Llegó [nombre del producto]. Vení a probarlo y sumá estrellitas.', grupo: 'todos' },
  { nombre: 'Te extrañamos', titulo: 'Hace rato que no te vemos', cuerpo: 'Tu mesa te espera. Pasá esta semana y te damos una sorpresa al mostrar tu QR.', grupo: 'inactivos' },
  { nombre: 'Te falta poco', titulo: 'Estás a un paso de tu premio', cuerpo: 'Con una visita más llegás a tu próximo premio de El Kiosco. Mirá en tu libreta cuánto te falta.', boton: 'Ver cuánto me falta', grupo: 'cerca_premio' },
  { nombre: 'Evento', titulo: 'Te invitamos: [nombre del evento]', cuerpo: '[Día] a las [hora] en La Vieja Escuela. Los lugares son pocos: anotate desde tu libreta.', boton: 'Anotarme', grupo: 'club' },
]

const ahoraLocal = (min = 60) => {
  const d = new Date(Date.now() + min * 60_000)
  d.setMinutes(Math.ceil(d.getMinutes() / 15) * 15, 0, 0)
  return new Date(d.getTime() - d.getTimezoneOffset() * 60_000).toISOString().slice(0, 16)
}

export function Mensajes() {
  const { data, error, mutate } = useSWR<PanelMensajes>('/api/egresados/mensajes', apiFetcher, {
    shouldRetryOnError: false,
    // Mientras un mensaje está saliendo, el historial se actualiza solo.
    refreshInterval: (d) => (d?.mensajes.some((m) => m.estado === 'enviando' || (m.estado === 'programado' && Date.parse(m.programado_at) <= Date.now())) ? 4000 : 0),
  })
  const { preguntar, ventana } = usePregunta()
  if (error) return <p className="rounded-2xl bg-[#fdf6ec] p-4 text-sm text-[#8a5410] ring-1 ring-[#f3dc9a]">{error.message}</p>
  if (!data) return <LoadingState />
  return (
    <div className="space-y-3">
      {ventana}
      <Alcance data={data} />
      <Redactor data={data} preguntar={preguntar} onEnviado={() => void mutate()} />
      <Historial mensajes={data.mensajes} planes={data.planes} preguntar={preguntar} onCambio={() => void mutate()} />
    </div>
  )
}

function Alcance({ data }: { data: PanelMensajes }) {
  const a = data.alcance
  const pct = a.activos ? Math.round((a.con_avisos / a.activos) * 100) : 0
  return (
    <section className="rounded-2xl bg-[#3d2c24] p-4 text-white">
      <p className="text-[11px] font-bold uppercase tracking-[0.16em] text-[#ffe27a]">A cuántos les llegás</p>
      <div className="mt-2 grid grid-cols-3 gap-2 text-center">
        <Cifra icono={Users} valor={a.activos} texto="socios activos" />
        <Cifra icono={Smartphone} valor={a.con_avisos} texto="con avisos" />
        <Cifra icono={Mail} valor={a.con_mail} texto="con mail" />
      </div>
      <div className="mt-3 h-2 overflow-hidden rounded-full bg-white/15" aria-hidden>
        <div className="h-full rounded-full bg-[#f7c325]" style={{ width: `${pct}%` }} />
      </div>
      <p className="mt-1.5 text-[11px] text-white/75">
        {pct}% tiene los avisos del teléfono. Al resto le llega por mail{a.mail_baja ? ` (${a.mail_baja} pidieron no recibir mails)` : ''}. La libreta les ofrece estrellitas por activarlos.
      </p>
    </section>
  )
}

function Cifra({ icono: I, valor, texto }: { icono: typeof Users; valor: number; texto: string }) {
  return (
    <div className="rounded-xl bg-white/10 px-2 py-2">
      <I className="mx-auto size-4 text-[#ffe27a]" aria-hidden />
      <p className="text-xl font-black tabular-nums">{valor}</p>
      <p className="text-[10px] leading-tight text-white/75">{texto}</p>
    </div>
  )
}

function Redactor({ data, preguntar, onEnviado }: { data: PanelMensajes; preguntar: ReturnType<typeof usePregunta>['preguntar']; onEnviado: () => void }) {
  const [titulo, setTitulo] = useState('')
  const [cuerpo, setCuerpo] = useState('')
  const [boton, setBoton] = useState('')
  const [url, setUrl] = useState('')
  const [canal, setCanal] = useState<Canal>('push')
  const [tipo, setTipo] = useState<TipoSeg>('club')
  const [plan, setPlan] = useState(data.planes[0]?.id ?? 'gratis')
  const [dias, setDias] = useState(21)
  const [programar, setProgramar] = useState(false)
  const [cuando, setCuando] = useState(ahoraLocal())
  const [conteo, setConteo] = useState<Conteo | null>(null)
  const [ocupado, setOcupado] = useState<'probar' | 'enviar' | null>(null)
  const [vista, setVista] = useState<'telefono' | 'mail'>('telefono')
  // Elegir a mano: los tildados. Cualquier otro grupo: los que se sacan de la lista.
  const [elegidos, setElegidos] = useState<Set<string>>(new Set())
  const [excluir, setExcluir] = useState<Set<string>>(new Set())
  useEffect(() => setExcluir(new Set()), [tipo, plan, dias])
  // Identifica este envío: si el pedido se corta y se toca "Mandar" de nuevo, no sale dos veces.
  const [idEnvio, setIdEnvio] = useState(() => crypto.randomUUID())

  const segmento = useMemo<Segmento>(() => {
    if (tipo === 'personas') return { tipo, ids: [...elegidos] }
    const fuera = excluir.size ? { excluir: [...excluir] } : {}
    if (tipo === 'plan') return { tipo, plan, ...fuera }
    if (tipo === 'inactivos' || tipo === 'nuevos' || tipo === 'vencen') return { tipo, dias, ...fuera }
    return { tipo, ...fuera } as Segmento
  }, [tipo, plan, dias, elegidos, excluir])

  useEffect(() => {
    let vivo = true
    if (tipo === 'personas' && !elegidos.size) {
      setConteo({ total: 0, con_avisos: 0, con_mail: 0, nombres: [], grupo: [] })
      return
    }
    const t = setTimeout(() => {
      postJson<Conteo>('/api/egresados/mensajes', { accion: 'contar', segmento, canal })
        .then((c) => vivo && setConteo(c))
        .catch(() => vivo && setConteo(null))
    }, 250)
    return () => {
      vivo = false
      clearTimeout(t)
    }
  }, [segmento, canal, tipo, elegidos.size])

  const grupo = GRUPOS.find((g) => g.tipo === tipo)
  const listo = titulo.trim().length >= 3 && cuerpo.trim().length >= 5
  const cuerpoMsg = () => ({ titulo, cuerpo, boton, url, canal, segmento, programado_at: programar ? new Date(cuando).toISOString() : null })

  function usarPlantilla(p: (typeof PLANTILLAS)[number]) {
    setTitulo(p.titulo)
    setCuerpo(p.cuerpo)
    setBoton(p.boton ?? '')
    if (p.grupo) {
      setTipo(p.grupo)
      const g = GRUPOS.find((x) => x.tipo === p.grupo)
      if (g?.dias) setDias(g.dias)
    }
  }

  async function probar() {
    setOcupado('probar')
    try {
      const r = await postJson<{ email: string }>('/api/egresados/mensajes', { accion: 'probar', ...cuerpoMsg() })
      successToast(`Te mandamos la prueba a ${r.email}`)
    } catch (e) {
      errorToast('No se pudo mandar la prueba', e)
    } finally {
      setOcupado(null)
    }
  }

  async function enviar() {
    if (!conteo?.total) return
    const cuandoTxt = programar ? `el ${new Date(cuando).toLocaleString('es-AR', { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' })}` : 'ahora'
    const ok = await preguntar({
      titulo: programar ? `¿Programar para ${conteo.total} socios?` : `¿Mandar a ${conteo.total} socios?`,
      descripcion: `Sale ${cuandoTxt}. ${conteo.con_avisos} lo reciben en el teléfono y ${conteo.con_mail} por mail. Una vez enviado no se puede borrar.`,
      confirmar: programar ? 'Programar' : 'Mandar ahora',
      variante: 'normal',
    })
    if (ok === null) return
    setOcupado('enviar')
    try {
      // El mismo id en cada reintento: si el primer pedido llegó, no se crea un segundo mensaje.
      const r = await postJson<{ mensaje: MensajeFila; ahora: boolean }>('/api/egresados/mensajes', { accion: 'crear', id: idEnvio, ...cuerpoMsg() })
      successToast(r.ahora ? `Saliendo a ${conteo.total} socios. En el historial ves cómo va.` : `Programado para el ${fmtFechaHora(r.mensaje.programado_at)}`)
      setIdEnvio(crypto.randomUUID())
      setTitulo('')
      setCuerpo('')
      setBoton('')
      setUrl('')
      setProgramar(false)
      setElegidos(new Set())
      setExcluir(new Set())
      onEnviado()
    } catch (e) {
      errorToast('No se pudo mandar', e)
    } finally {
      setOcupado(null)
    }
  }

  return (
    <section className="space-y-3 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-[#3d2c24]">Nuevo mensaje</h2>
        <Sparkles className="size-4 text-[#f2b705]" aria-hidden />
      </div>

      <div>
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Empezar de una idea</p>
        <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 pb-1">
          {PLANTILLAS.map((p) => (
            <button key={p.nombre} type="button" onClick={() => usarPlantilla(p)} className="h-9 shrink-0 rounded-full bg-[#f2efeb] px-3 text-xs font-semibold text-[#3d2c24] hover:bg-[#e8e2da]">
              {p.nombre}
            </button>
          ))}
        </div>
      </div>

      <label className="block">
        <span className="mb-1 flex justify-between text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">
          Título <span className={cn('normal-case tracking-normal', titulo.length > 60 && 'text-[#c2413d]')}>{titulo.length}/80</span>
        </span>
        <input className={INPUT} maxLength={80} value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Ej.: Este finde, estrellitas dobles" />
      </label>
      <label className="block">
        <span className="mb-1 flex justify-between text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">
          Mensaje <span className="normal-case tracking-normal">{cuerpo.length}/600</span>
        </span>
        <textarea className={cn(INPUT, 'h-28 py-2')} maxLength={600} value={cuerpo} onChange={(e) => setCuerpo(e.target.value)} placeholder="Corto y directo: en el teléfono se ven unas dos líneas." />
      </label>
      <details className="rounded-xl bg-[#f7f4ef] px-3 py-2 text-xs text-[#3d2c24]">
        <summary className="cursor-pointer font-semibold">Botón y enlace (opcional)</summary>
        <div className="mt-2 grid gap-2 sm:grid-cols-2">
          <input className={INPUT} maxLength={40} value={boton} onChange={(e) => setBoton(e.target.value)} placeholder="Texto del botón (Abrir mi libreta)" />
          <input className={INPUT} value={url} onChange={(e) => setUrl(e.target.value.trim())} placeholder="https://… (por defecto, su libreta)" />
        </div>
      </details>

      <fieldset>
        <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">A quiénes</legend>
        <div className="grid grid-cols-2 gap-1.5">
          {GRUPOS.map((g) => (
            <button
              key={g.tipo}
              type="button"
              aria-pressed={tipo === g.tipo}
              onClick={() => {
                setTipo(g.tipo)
                if (g.dias) setDias(g.dias)
              }}
              className={cn('rounded-xl px-2.5 py-2 text-left ring-1', tipo === g.tipo ? 'bg-[#e8f5f1] ring-[#006d5a]' : 'bg-white ring-[#ebe6df]')}
            >
              <span className="block text-xs font-bold text-[#3d2c24]">{g.texto}</span>
              <span className="block text-[10px] leading-tight text-[#7d6c64]">{g.ayuda}</span>
            </button>
          ))}
        </div>
        {tipo === 'plan' && (
          <select className={cn(INPUT, 'mt-2')} value={plan} onChange={(e) => setPlan(e.target.value)} aria-label="Plan">
            {data.planes.map((p) => (
              <option key={p.id} value={p.id}>{p.nombre}</option>
            ))}
          </select>
        )}
        {tipo === 'personas' ? (
          <ElegirAMano socios={data.socios} elegidos={elegidos} onCambio={setElegidos} />
        ) : (
          conteo && conteo.grupo.length > 0 && <QuienesReciben grupo={conteo.grupo} excluir={excluir} onCambio={setExcluir} />
        )}
        {grupo?.dias && (
          <label className="mt-2 flex items-center gap-2 text-xs text-[#3d2c24]">
            Días:
            <input inputMode="numeric" className={cn(INPUT, 'w-24')} value={dias} onChange={(e) => setDias(Number(e.target.value.replace(/\D/g, '')) || 0)} />
          </label>
        )}
      </fieldset>

      <fieldset>
        <legend className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Por dónde</legend>
        <div className="space-y-1.5">
          {CANALES.map((c) => (
            <button
              key={c.id}
              type="button"
              aria-pressed={canal === c.id}
              onClick={() => setCanal(c.id)}
              className={cn('flex w-full items-center gap-2.5 rounded-xl px-3 py-2 text-left ring-1', canal === c.id ? 'bg-[#e8f5f1] ring-[#006d5a]' : 'bg-white ring-[#ebe6df]')}
            >
              <c.icono className={cn('size-4 shrink-0', canal === c.id ? 'text-[#006d5a]' : 'text-[#7d6c64]')} aria-hidden />
              <span>
                <span className="block text-xs font-bold text-[#3d2c24]">{c.texto}</span>
                <span className="block text-[10px] text-[#7d6c64]">{c.ayuda}</span>
              </span>
            </button>
          ))}
        </div>
      </fieldset>

      <div className="rounded-xl bg-[#f7f4ef] p-3">
        <div className="mb-2 flex items-center justify-between">
          <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Así se ve</p>
          <div className="flex rounded-lg bg-white p-0.5 ring-1 ring-[#ebe6df]">
            {(['telefono', 'mail'] as const).map((v) => (
              <button key={v} type="button" onClick={() => setVista(v)} className={cn('h-7 rounded-md px-2.5 text-[11px] font-semibold', vista === v ? 'bg-[#006d5a] text-white' : 'text-[#7d6c64]')}>
                {v === 'telefono' ? 'Teléfono' : 'Mail'}
              </button>
            ))}
          </div>
        </div>
        {vista === 'telefono' ? (
          <motion.div key="t" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="rounded-2xl bg-white/90 p-3 shadow-sm ring-1 ring-black/5 backdrop-blur">
            <div className="flex items-start gap-2.5">
              <div className="flex size-9 shrink-0 items-center justify-center rounded-xl bg-[#005938] text-[10px] font-black text-white">LVE</div>
              <div className="min-w-0 flex-1">
                <p className="flex justify-between text-[11px] text-[#7d6c64]">
                  <span>Mi libreta</span>
                  <span>ahora</span>
                </p>
                <p className="truncate text-sm font-bold text-[#1e1a15]">{titulo || 'Título del mensaje'}</p>
                <p className="line-clamp-2 text-xs text-[#3d2c24]">{cuerpo || 'El texto aparece acá, en dos líneas.'}</p>
              </div>
            </div>
          </motion.div>
        ) : (
          <motion.div key="m" initial={{ opacity: 0, y: -6 }} animate={{ opacity: 1, y: 0 }} className="overflow-hidden rounded-xl bg-[#f4ede1] ring-1 ring-black/5">
            <p className="bg-[#005938] px-3 py-2 text-xs font-semibold text-white">La Vieja Escuela · Egresados LVE</p>
            <div className="space-y-2 p-3 text-xs text-[#1e1a15]">
              <p className="text-base font-bold">{titulo || 'Título del mensaje'}</p>
              <p>Hola Juan,</p>
              <p className="whitespace-pre-line leading-relaxed">{cuerpo || 'El texto del mensaje.'}</p>
              <span className="inline-block rounded-lg bg-[#005938] px-3 py-1.5 font-semibold text-white">{boton || 'Abrir mi libreta'}</span>
              <p className="text-[10px] text-[#5a5047]">Con enlace para dejar de recibir novedades.</p>
            </div>
          </motion.div>
        )}
      </div>

      <div className="rounded-xl bg-white ring-1 ring-[#ebe6df]">
        <label className="flex items-center gap-2 px-3 py-2.5 text-xs font-semibold text-[#3d2c24]">
          <input type="checkbox" checked={programar} onChange={(e) => setProgramar(e.target.checked)} className="size-4 accent-[#006d5a]" />
          <CalendarClock className="size-4 text-[#7d6c64]" aria-hidden />
          Programarlo para más tarde
        </label>
        {programar && (
          <div className="border-t border-[#f5f0ea] px-3 pb-3 pt-2">
            <input type="datetime-local" className={INPUT} value={cuando} min={ahoraLocal(5)} onChange={(e) => setCuando(e.target.value)} />
            <p className="mt-1 text-[10px] text-[#7d6c64]">Sale a esa hora (con hasta 10 minutos de diferencia). Lo podés cancelar antes desde el historial.</p>
          </div>
        )}
      </div>

      <p className="rounded-xl bg-[#e8f5f1] px-3 py-2 text-xs text-[#004d3f]" aria-live="polite">
        {conteo ? (
          conteo.total ? (
            <>
              Le llega a <b>{conteo.total}</b> {conteo.total === 1 ? 'socio' : 'socios'}
              {excluir.size && tipo !== 'personas' ? ` (sacaste a ${excluir.size})` : ''}: {conteo.con_avisos} en el teléfono y {conteo.con_mail} por mail. A todos les queda en Mensajes de su libreta.
            </>
          ) : (
            'Nadie está en ese grupo por ahora.'
          )
        ) : (
          'Contando…'
        )}
      </p>

      <div className="grid grid-cols-[auto_1fr] gap-2">
        <button type="button" disabled={!listo || !!ocupado} onClick={() => void probar()} className="flex h-12 items-center gap-1.5 rounded-xl px-3 text-sm font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df] disabled:opacity-40">
          <Mail className="size-4" aria-hidden />
          {ocupado === 'probar' ? 'Mandando…' : 'Probar'}
        </button>
        <button
          type="button"
          disabled={!listo || !conteo?.total || !!ocupado}
          onClick={() => void enviar()}
          className="flex h-12 items-center justify-center gap-2 rounded-xl bg-[#006d5a] text-sm font-bold text-white shadow-sm disabled:opacity-40"
        >
          {programar ? <CalendarClock className="size-4" aria-hidden /> : <Send className="size-4" aria-hidden />}
          {ocupado === 'enviar' ? 'Enviando…' : programar ? 'Programar' : `Mandar${conteo?.total ? ` a ${conteo.total}` : ''}`}
        </button>
      </div>
    </section>
  )
}

const ESTADO: Record<MensajeFila['estado'], { texto: string; clase: string }> = {
  programado: { texto: 'Programado', clase: 'bg-[#fdf6ec] text-[#8a5410]' },
  enviando: { texto: 'Enviando', clase: 'bg-[#eef4ff] text-[#2f4f8a]' },
  enviado: { texto: 'Enviado', clase: 'bg-[#e8f5f1] text-[#006d5a]' },
  cancelado: { texto: 'Cancelado', clase: 'bg-[#f2efeb] text-[#7d6c64]' },
}

const GRUPO_TXT = (s: Segmento, planes: PanelMensajes['planes']) => grupoBase(s, planes) + (s.excluir?.length ? ` · sin ${s.excluir.length}` : '')

const grupoBase = (s: Segmento, planes: PanelMensajes['planes']) => {
  const g = GRUPOS.find((x) => x.tipo === s.tipo)
  if (s.tipo === 'personas') return s.ids.length === 1 ? '1 persona elegida' : `${s.ids.length} personas elegidas`
  if (s.tipo === 'plan') return `Plan ${planes.find((p) => p.id === s.plan)?.nombre ?? s.plan}`
  if ('dias' in s) return `${g?.texto ?? s.tipo} (${s.dias} días)`
  return g?.texto ?? s.tipo
}

function Historial({ mensajes, planes, preguntar, onCambio }: { mensajes: MensajeFila[]; planes: PanelMensajes['planes']; preguntar: ReturnType<typeof usePregunta>['preguntar']; onCambio: () => void }) {
  async function cancelar(m: MensajeFila) {
    const ok = await preguntar({ titulo: '¿Cancelar este mensaje?', descripcion: `"${m.titulo}" no va a salir.`, confirmar: 'Cancelar el envío', variante: 'peligro' })
    if (ok === null) return
    try {
      await postJson('/api/egresados/mensajes', { accion: 'cancelar', id: m.id })
      successToast('Mensaje cancelado')
      onCambio()
    } catch (e) {
      errorToast('No se pudo cancelar', e)
    }
  }
  return (
    <section className="rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <p className="mb-2 text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Enviados y programados</p>
      {mensajes.length === 0 ? (
        <p className="py-3 text-center text-xs text-[#7d6c64]">Todavía no mandaste mensajes. Los avisos automáticos (cumpleaños, vencimientos, te extrañamos) salen solos.</p>
      ) : (
        <ul className="space-y-2">
          {mensajes.map((m) => {
            const llegaron = m.destinatarios
            const pct = llegaron ? Math.round((m.abiertos / llegaron) * 100) : 0
            return (
              <li key={m.id} className="rounded-xl bg-[#fbfaf8] p-3 ring-1 ring-[#f0ebe4]">
                <div className="flex items-start gap-2">
                  <div className="min-w-0 flex-1">
                    <p className="truncate text-sm font-bold text-[#3d2c24]">{m.titulo}</p>
                    <p className="line-clamp-2 text-xs text-[#7d6c64]">{m.cuerpo}</p>
                  </div>
                  <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold', ESTADO[m.estado].clase)}>{ESTADO[m.estado].texto}</span>
                </div>
                <p className="mt-1.5 text-[11px] text-[#7d6c64]">
                  {GRUPO_TXT(m.segmento, planes)} · {m.estado === 'enviado' && m.enviado_at ? fmtFechaHora(m.enviado_at) : fmtFechaHora(m.programado_at)}
                  {m.creado_por ? ` · ${m.creado_por}` : ''}
                </p>
                {m.estado === 'enviado' && (
                  <div className="mt-2 grid grid-cols-4 gap-1 text-center">
                    <Mini icono={Users} valor={llegaron} texto="destinatarios" />
                    <Mini icono={Smartphone} valor={m.push_ok} texto="aviso" />
                    <Mini icono={m.mail_ok ? Mail : MailX} valor={m.mail_ok} texto="mail" />
                    <Mini icono={m.abiertos ? CheckCheck : Eye} valor={`${pct}%`} texto="lo abrieron" destacado={pct >= 30} />
                  </div>
                )}
                {m.estado === 'enviado' && llegaron > 0 && (
                  <p className={cn('mt-1.5 flex items-start gap-1.5 rounded-lg px-2 py-1.5 text-[11px]', m.volvieron ? 'bg-[#e8f5f1] text-[#00513f]' : 'bg-white text-[#7d6c64] ring-1 ring-[#f0ebe4]')}>
                    <Store className="mt-px size-3.5 shrink-0" aria-hidden />
                    <span>
                      {m.volvieron
                        ? <><strong>{m.volvieron} de {llegaron}</strong> vinieron al café en los 7 días siguientes{m.gasto > 0 ? <> y gastaron <strong>{pesos(m.gasto)}</strong></> : null}.</>
                        : m.midiendo ? 'Todavía nadie vino al café desde el envío.' : 'Nadie vino al café en los 7 días siguientes.'}
                      {m.midiendo ? ' Se sigue midiendo hasta cumplir 7 días.' : ''}
                    </span>
                  </p>
                )}
                {m.estado === 'programado' && (
                  <button type="button" onClick={() => void cancelar(m)} className="mt-2 flex h-9 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[#c2413d] ring-1 ring-[#f3d0cf]">
                    <X className="size-3.5" aria-hidden /> Cancelar
                  </button>
                )}
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Mini({ icono: I, valor, texto, destacado }: { icono: typeof Users; valor: number | string; texto: string; destacado?: boolean }) {
  return (
    <div className={cn('rounded-lg px-1 py-1.5', destacado ? 'bg-[#e8f5f1]' : 'bg-white ring-1 ring-[#f0ebe4]')}>
      <I className={cn('mx-auto size-3.5', destacado ? 'text-[#006d5a]' : 'text-[#7d6c64]')} aria-hidden />
      <p className="text-sm font-black tabular-nums text-[#3d2c24]">{valor}</p>
      <p className="text-[9px] leading-tight text-[#7d6c64]">{texto}</p>
    </div>
  )
}

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`

const NOMBRE_PLAN: Record<string, string> = { gratis: 'Recreo', premium: 'Cuadro de Honor', gold: 'Medalla de Oro' }

function Fila({ s, tildado, onToggle }: { s: SocioLista; tildado: boolean; onToggle: () => void }) {
  return (
    <li>
      <label className={cn('flex min-h-11 cursor-pointer items-center gap-2.5 px-3 py-1.5', !tildado && 'opacity-60')}>
        <input type="checkbox" checked={tildado} onChange={onToggle} className="size-4 shrink-0 accent-[#006d5a]" />
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-xs font-semibold text-[#3d2c24]', !tildado && 'line-through')}>{s.nombre}</span>
          <span className="block text-[10px] text-[#7d6c64]">{s.tipo === 'abanderado' ? 'Abanderado' : NOMBRE_PLAN[s.plan ?? 'gratis'] ?? 'Club'}</span>
        </span>
        <span className="flex shrink-0 items-center gap-1" aria-label={s.avisos ? (s.mail ? 'Con avisos y mail' : 'Con avisos') : s.mail ? 'Solo mail' : 'Sin avisos ni mail'}>
          <Smartphone className={cn('size-3.5', s.avisos ? 'text-[#006d5a]' : 'text-[#d9d3cb]')} aria-hidden />
          <Mail className={cn('size-3.5', s.mail ? 'text-[#006d5a]' : 'text-[#d9d3cb]')} aria-hidden />
        </span>
      </label>
    </li>
  )
}

function useFiltro(lista: SocioLista[]) {
  const [q, setQ] = useState('')
  const norm = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
  const visibles = q.trim() ? lista.filter((s) => norm(s.nombre).includes(norm(q.trim()))) : lista
  const buscador = lista.length > 6 && (
    <label className="relative block border-b border-[#f0ebe4]">
      <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#a39e97]" aria-hidden />
      <input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Buscar por nombre" aria-label="Buscar por nombre" className="h-10 w-full bg-transparent pl-9 pr-3 text-xs text-[#3d2c24] focus:outline-none" />
    </label>
  )
  return { visibles, buscador }
}

/** Elegir a mano: todos los activos, se tilda a quiénes. */
function ElegirAMano({ socios, elegidos, onCambio }: { socios: SocioLista[]; elegidos: Set<string>; onCambio: (s: Set<string>) => void }) {
  const { visibles, buscador } = useFiltro(socios)
  const toggle = (id: string) => {
    const n = new Set(elegidos)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    onCambio(n)
  }
  return (
    <div className="mt-2 overflow-hidden rounded-xl ring-1 ring-[#ebe6df]">
      <div className="flex items-center justify-between gap-2 bg-[#f7f4ef] px-3 py-2">
        <p className="flex items-center gap-1.5 text-xs font-semibold text-[#3d2c24]">
          <UserCheck className="size-4 text-[#006d5a]" aria-hidden /> {elegidos.size} de {socios.length} socios activos
        </p>
        <div className="flex gap-2 text-[11px] font-semibold text-[#006d5a]">
          <button type="button" className="min-h-8" onClick={() => onCambio(new Set([...elegidos, ...visibles.map((s) => s.id)]))}>Tildar todos</button>
          <button type="button" className="min-h-8" onClick={() => onCambio(new Set())}>Ninguno</button>
        </div>
      </div>
      {buscador}
      <ul className="max-h-72 divide-y divide-[#f5f0ea] overflow-y-auto">
        {visibles.map((s) => (
          <Fila key={s.id} s={s} tildado={elegidos.has(s.id)} onToggle={() => toggle(s.id)} />
        ))}
        {!visibles.length && <li className="px-3 py-3 text-center text-xs text-[#7d6c64]">No hay nadie con ese nombre.</li>}
      </ul>
    </div>
  )
}

/** Cualquier grupo: ver quiénes lo reciben y destildar a los que no. */
function QuienesReciben({ grupo, excluir, onCambio }: { grupo: SocioLista[]; excluir: Set<string>; onCambio: (s: Set<string>) => void }) {
  const [abierto, setAbierto] = useState(false)
  const { visibles, buscador } = useFiltro(grupo)
  const reciben = grupo.length - grupo.filter((s) => excluir.has(s.id)).length
  const toggle = (id: string) => {
    const n = new Set(excluir)
    if (n.has(id)) n.delete(id)
    else n.add(id)
    onCambio(n)
  }
  return (
    <div className="mt-2 overflow-hidden rounded-xl ring-1 ring-[#ebe6df]">
      <button type="button" aria-expanded={abierto} onClick={() => setAbierto(!abierto)} className="flex min-h-11 w-full items-center justify-between gap-2 bg-[#f7f4ef] px-3 text-left text-xs font-semibold text-[#3d2c24]">
        <span className="flex items-center gap-1.5">
          <Users className="size-4 text-[#006d5a]" aria-hidden />
          Ver quiénes lo reciben ({reciben}{excluir.size ? ` de ${grupo.length}` : ''})
        </span>
        <ChevronDown className={cn('size-4 text-[#7d6c64] transition-transform', abierto && 'rotate-180')} aria-hidden />
      </button>
      {abierto && (
        <>
          <p className="border-b border-[#f0ebe4] px-3 py-1.5 text-[10px] text-[#7d6c64]">Destildá a quien no querés que le llegue.</p>
          {buscador}
          <ul className="max-h-72 divide-y divide-[#f5f0ea] overflow-y-auto">
            {visibles.map((s) => (
              <Fila key={s.id} s={s} tildado={!excluir.has(s.id)} onToggle={() => toggle(s.id)} />
            ))}
          </ul>
          {excluir.size > 0 && (
            <button type="button" onClick={() => onCambio(new Set())} className="min-h-10 w-full border-t border-[#f0ebe4] text-[11px] font-semibold text-[#006d5a]">
              Volver a incluir a todos
            </button>
          )}
        </>
      )}
    </div>
  )
}
