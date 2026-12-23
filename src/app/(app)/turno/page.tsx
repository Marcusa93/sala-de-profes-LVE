'use client'

import { Suspense, useEffect, useMemo, useState, type ReactNode } from 'react'
import Link from 'next/link'
import { useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import { toast } from 'sonner'
import { AlertTriangle, CalendarClock, Check, ChevronDown, ClipboardCheck, ExternalLink, Eye, Loader2, Plus, RotateCcw, Settings2, Tag, UserPlus, X } from 'lucide-react'
import { cn } from '@/lib/utils'
import { errorToast } from '@/lib/toast-helpers'
import { LoadingState } from '@/components/ui/LoadingState'
import type { Definicion, TareaTurno, Turno } from '@/lib/turno/checklist'

// ---------------------------------------------------------------------------
// Checklist del turno: lo que el encargado tiene que dejar hecho en cada turno,
// lo que la app encontró para resolver y los vencimientos. El encargado asigna
// cada tarea a alguien del turno; quien la tiene la marca hecha (con el dato o
// la explicación) o «no se pudo» con el motivo.
// ---------------------------------------------------------------------------

type Persona = { id: string; nombre: string; role: string; presente: boolean }
type Vencimiento = { id: string; producto: string; cantidad: number | null; unidad: string | null; vence_el: string; estado: string; nota: string | null }
type Datos = {
  disponible: boolean
  fecha: string
  hoy: string
  turno: Exclude<Turno, 'dia'>
  yo: { id: string; puedeAsignar: boolean; puedeControlar: boolean; editarLista: boolean }
  tareas: TareaTurno[]
  nombres: Record<string, string>
  personal: Persona[]
  vencimientos: Vencimiento[]
  lista: Definicion[]
  semana: { fecha: string; total: number; hechas: number }[]
  vistaPrevia: 'encargado' | 'persona' | null
  puedeVerComo: boolean
  inicio: string | null
  enEspera: number
}

const fetcher = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : Promise.reject(new Error('No pudimos cargar el checklist'))))
const ABIERTA = (t: TareaTurno) => t.estado === 'pendiente' || t.estado === 'asignada'
const MOMENTOS = [
  { id: 'apertura', texto: 'Apertura' },
  { id: 'turno', texto: 'Durante el turno' },
  { id: 'cierre', texto: 'Cierre' },
] as const
const DIAS = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb']
const TURNOS: { id: Turno | 'ambos'; texto: string }[] = [
  { id: 'manana', texto: 'Mañana' },
  { id: 'tarde', texto: 'Tarde' },
  { id: 'ambos', texto: 'Los dos turnos' },
  { id: 'dia', texto: 'Una vez por día' },
]

async function enviar(body: Record<string, unknown>): Promise<boolean> {
  const r = await fetch('/api/turno', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
  if (r.ok) return true
  const j = await r.json().catch(() => ({}))
  errorToast('No se pudo', j.error ?? 'Probá de nuevo')
  return false
}

function hora(iso: string | null): string {
  if (!iso) return ''
  return new Date(iso).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit' })
}
function diaMes(f: string) {
  return `${f.slice(8, 10)}/${f.slice(5, 7)}`
}

export default function TurnoPage() {
  return (
    <Suspense fallback={<LoadingState />}>
      <Checklist />
    </Suspense>
  )
}

function Checklist() {
  const cierre = useSearchParams().get('cierre') === '1'
  const [fecha, setFecha] = useState<string | null>(null)
  const [como, setComo] = useState('')
  const qs = new URLSearchParams({ ...(fecha ? { fecha } : {}), ...(como ? { como } : {}) }).toString()
  const { data, error, mutate, isLoading } = useSWR<Datos>(`/api/turno${qs ? `?${qs}` : ''}`, fetcher, { refreshInterval: 30_000, keepPreviousData: true })
  const [turno, setTurno] = useState<Exclude<Turno, 'dia'> | null>(null)
  const turnoVisto = turno ?? data?.turno ?? 'manana'

  useEffect(() => {
    if (data && window.location.hash === '#vencimientos') document.getElementById('vencimientos')?.scrollIntoView({ behavior: 'smooth' })
  }, [data])

  if (isLoading && !data) return <LoadingState />
  if (error || !data) return <p className="p-6 text-sm text-[#7d6c64]">No pudimos cargar el checklist. Probá de nuevo en un rato.</p>
  if (!data.disponible) return <p className="p-6 text-sm text-[#7d6c64]">El checklist todavía no está habilitado.</p>

  const { yo } = data
  const esHoy = data.fecha === data.hoy
  const resolver = data.tareas.filter((t) => t.origen !== 'fija' && (ABIERTA(t) || t.fecha === data.fecha))
  const fijas = data.tareas.filter((t) => t.origen === 'fija' && t.fecha === data.fecha)
  const delTurno = fijas.filter((t) => t.turno === turnoVisto || t.turno === 'dia')
  const hechas = delTurno.filter((t) => !ABIERTA(t)).length
  const abiertasResolver = resolver.filter(ABIERTA)

  return (
    <div className="mx-auto max-w-2xl space-y-4 px-1 pb-28">
      <header className="flex items-start gap-3">
        <div className="flex size-11 shrink-0 items-center justify-center rounded-2xl bg-[#3d2c24] text-white">
          <ClipboardCheck className="size-5" />
        </div>
        <div className="min-w-0 flex-1">
          <h1 className="text-xl font-black text-[#3d2c24]">Checklist del turno</h1>
          <p className="text-[13px] text-[#7d6c64]">
            {yo.puedeAsignar
              ? 'Asigná cada tarea a alguien del turno. Nada queda sin dueño: hecha o con el motivo de por qué no se pudo.'
              : 'Lo que te asignaron. Marcalo cuando lo termines.'}
          </p>
        </div>
        {yo.puedeControlar && (
          <input
            type="date"
            value={fecha ?? data.hoy}
            max={data.hoy}
            onChange={(e) => setFecha(e.target.value === data.hoy ? null : e.target.value)}
            className="h-9 rounded-lg border border-[#ebe6df] bg-white px-2 text-xs text-[#3d2c24]"
            aria-label="Día"
          />
        )}
      </header>

      {data.puedeVerComo && (
        <div className={cn('flex flex-wrap items-center gap-2 rounded-2xl p-3 ring-1', data.vistaPrevia ? 'bg-[#eef2ff] ring-[#d5dcf7]' : 'bg-white ring-[#ebe6df]')}>
          <Eye className="size-4 text-[#3b4bb0]" />
          <label htmlFor="ver-como" className="text-[13px] font-semibold text-[#3d2c24]">Ver como</label>
          <select id="ver-como" value={como} onChange={(e) => setComo(e.target.value)}
            className="h-9 min-w-0 flex-1 rounded-lg border border-[#ebe6df] bg-white px-2 text-sm text-[#3d2c24]">
            <option value="">Yo (todo, con el control)</option>
            <option value="encargado">El encargado de turno</option>
            {data.personal.length > 0 && (
              <optgroup label="Una persona del turno de hoy">
                {data.personal.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
              </optgroup>
            )}
          </select>
          {data.vistaPrevia && (
            <p className="w-full text-[12px] text-[#3b4bb0]">
              {data.vistaPrevia === 'encargado'
                ? 'Así lo ve el encargado de turno. Es solo para mirar: los botones no hacen nada.'
                : `Así lo ve ${data.personal.find((p) => p.id === como)?.nombre ?? 'esa persona'}: solo lo que tiene asignado. Es solo para mirar.`}
            </p>
          )}
        </div>
      )}

      {data.inicio && data.hoy < data.inicio && (
        <div className="flex items-start gap-2 rounded-2xl bg-[#fff8e6] p-3 text-sm text-[#7a5a12] ring-1 ring-[#f1e2b8]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <p>El checklist arranca el {data.inicio.slice(8, 10)}/{data.inicio.slice(5, 7)}. Hasta entonces se puede mirar y probar, pero no se manda ningún aviso.</p>
        </div>
      )}

      {cierre && (
        <div className="flex items-start gap-2 rounded-2xl bg-[#fef2f2] p-3 text-sm text-[#9b2c2a] ring-1 ring-[#f3d0cf]">
          <AlertTriangle className="mt-0.5 size-4 shrink-0" />
          <p>Para fichar la salida, cerrá las tareas de tu turno: hechas o «No se pudo» con el motivo. Después volvé a Mi turno.</p>
        </div>
      )}

      {yo.puedeAsignar && (
        <div className="flex gap-1 rounded-xl bg-[#f5f1ec] p-1">
          {(['manana', 'tarde'] as const).map((t) => (
            <button key={t} type="button" onClick={() => setTurno(t)}
              className={cn('h-9 flex-1 rounded-lg text-sm font-semibold', turnoVisto === t ? 'bg-white text-[#3d2c24] shadow-sm' : 'text-[#7d6c64]')}>
              Turno {t === 'manana' ? 'mañana' : 'tarde'}{data.turno === t && esHoy ? ' · ahora' : ''}
            </button>
          ))}
        </div>
      )}

      {yo.puedeAsignar && delTurno.length > 0 && (
        <div className="rounded-2xl bg-white p-3.5 shadow-sm ring-1 ring-[#ebe6df]">
          <div className="flex items-baseline justify-between">
            <p className="text-sm font-bold text-[#3d2c24]">{hechas} de {delTurno.length} cerradas</p>
            <p className="text-xs text-[#7d6c64]">{diaMes(data.fecha)}</p>
          </div>
          <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#f0ebe4]">
            <div className="h-full rounded-full bg-[#006d5a] transition-all" style={{ width: `${Math.round((hechas / delTurno.length) * 100)}%` }} />
          </div>
        </div>
      )}

      {(abiertasResolver.length > 0 || yo.puedeAsignar) && (
        <Seccion titulo="Para resolver" ayuda="Lo que encontró el sistema o pidieron Joaquín y los socios. Se resuelve acá, sin esperar a que pregunten." cantidad={abiertasResolver.length} destacado>
          {resolver.length === 0 ? <Vacio texto="Nada para resolver. Bien." /> : resolver.map((t) => <Fila key={t.id} t={t} d={data} onCambio={() => mutate()} />)}
          {data.enEspera > 0 && (
            <p className="px-1 pt-1 text-[12px] text-[#8a8178]">
              {data.enEspera === 1 ? 'Hay 1 más en espera' : `Hay ${data.enEspera} más en espera`}: aparecen a medida que resolvés estas.
            </p>
          )}
          {yo.puedeAsignar && esHoy && !data.vistaPrevia && <NuevaTarea personal={data.personal} onCambio={() => mutate()} />}
        </Seccion>
      )}

      {yo.puedeAsignar
        ? MOMENTOS.map((m) => {
            const lista = delTurno.filter((t) => t.momento === m.id)
            if (!lista.length) return null
            return (
              <Seccion key={m.id} titulo={m.texto} cantidad={lista.filter(ABIERTA).length}>
                {lista.map((t) => <Fila key={t.id} t={t} d={data} onCambio={() => mutate()} />)}
              </Seccion>
            )
          })
        : (
          <Seccion titulo="Tus tareas" cantidad={fijas.filter(ABIERTA).length}>
            {fijas.length === 0 ? <Vacio texto="No tenés tareas del checklist asignadas hoy." /> : fijas.map((t) => <Fila key={t.id} t={t} d={data} onCambio={() => mutate()} />)}
          </Seccion>
        )}

      <Vencimientos lista={data.vencimientos} onCambio={() => mutate()} soloVer={!!data.vistaPrevia} />

      {yo.puedeControlar && data.semana.length > 0 && <Semana semana={data.semana} />}
      {yo.editarLista && <ListaFija lista={data.lista} onCambio={() => mutate()} />}
    </div>
  )
}

function Seccion({ titulo, ayuda, cantidad, destacado, children }: { titulo: string; ayuda?: string; cantidad?: number; destacado?: boolean; children: ReactNode }) {
  return (
    <section className={cn('space-y-2 rounded-2xl p-3', destacado ? 'bg-[#fdf6ec] ring-1 ring-[#f1e2c8]' : 'bg-white shadow-sm ring-1 ring-[#ebe6df]')}>
      <div className="flex items-center gap-2 px-0.5">
        <h2 className="text-[15px] font-black text-[#3d2c24]">{titulo}</h2>
        {!!cantidad && <span className="rounded-full bg-[#ea504c] px-2 py-0.5 text-[11px] font-bold text-white">{cantidad}</span>}
      </div>
      {ayuda && <p className="px-0.5 text-[12px] text-[#7d6c64]">{ayuda}</p>}
      <div className="space-y-2">{children}</div>
    </section>
  )
}

function Vacio({ texto }: { texto: string }) {
  return <p className="rounded-xl bg-white/70 px-3 py-2.5 text-[13px] text-[#7d6c64]">{texto}</p>
}

function Fila({ t, d, onCambio }: { t: TareaTurno; d: Datos; onCambio: () => void }) {
  const abierta = ABIERTA(t)
  const soloVer = !!d.vistaPrevia
  const puede = (d.yo.puedeAsignar || t.asignado_a === d.yo.id) && !soloVer
  const [abierto, setAbierto] = useState(false)
  const [modo, setModo] = useState<'hecha' | 'no'>('hecha')
  const [dato, setDato] = useState('')
  const [nota, setNota] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const vencida = abierta && t.limite_at && Date.parse(t.limite_at) < Date.now()
  const esVence = t.tipo === 'vence' && t.pide === 'nota'

  const accion = async (body: Record<string, unknown>, ok: string) => {
    setOcupado(true)
    const bien = await enviar({ id: t.id, ...body })
    setOcupado(false)
    if (bien) {
      toast.success(ok)
      setAbierto(false)
      setNota('')
      setDato('')
      onCambio()
    }
  }

  const estado = t.estado === 'hecha' ? { txt: 'Hecha', cls: 'bg-[#e8f5f1] text-[#006d5a]' }
    : t.estado === 'resuelta' ? { txt: 'Se corrigió', cls: 'bg-[#e8f5f1] text-[#006d5a]' }
    : t.estado === 'no_se_pudo' ? { txt: 'No se pudo', cls: 'bg-[#fef2f2] text-[#c2413d]' }
    : vencida ? { txt: 'Atrasada', cls: 'bg-[#fef2f2] text-[#c2413d]' }
    : t.estado === 'asignada' ? { txt: 'Asignada', cls: 'bg-[#eef2ff] text-[#3b4bb0]' }
    : { txt: 'Sin asignar', cls: 'bg-[#fdf6ec] text-[#b07425]' }

  return (
    <div className={cn('rounded-xl bg-white p-3 ring-1', vencida ? 'ring-[#f3d0cf]' : 'ring-[#f0ebe4]', !abierta && 'opacity-80')}>
      <div className="flex items-start gap-2">
        <div className="min-w-0 flex-1">
          <p className={cn('text-[14px] font-bold text-[#3d2c24]', !abierta && 'line-through decoration-[#a39e97]/60')}>{t.titulo}</p>
          {t.detalle && abierta && <p className="mt-0.5 whitespace-pre-line text-[12.5px] leading-snug text-[#7d6c64]">{t.detalle.trim()}</p>}
          <p className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11.5px] text-[#7d6c64]">
            {t.limite_at && abierta && <span className="flex items-center gap-1"><CalendarClock className="size-3" />hasta las {hora(t.limite_at)}{t.fecha !== d.fecha ? ` del ${diaMes(t.fecha)}` : ''}</span>}
            {t.asignado_a && <span>· {abierta ? 'La tiene' : 'Asignada a'} {d.nombres[t.asignado_a]?.split(' ')[0] ?? 'alguien'}</span>}
            {!abierta && t.hecho_at && <span>· {t.estado === 'resuelta' ? 'resuelta' : t.hecho_por ? `por ${d.nombres[t.hecho_por]?.split(' ')[0] ?? 'alguien'}` : 'la comprobó el sistema'} a las {hora(t.hecho_at)}</span>}
          </p>
          {!abierta && (t.dato || t.nota) && (
            <p className="mt-1 rounded-lg bg-[#f8f6f3] px-2 py-1 text-[12.5px] text-[#3d2c24]">{[t.dato, t.nota].filter(Boolean).join(' — ')}</p>
          )}
        </div>
        <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10.5px] font-bold', estado.cls)}>{estado.txt}</span>
      </div>

      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        {t.enlace_url && (
          <Link href={t.enlace_url} className="flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df]">
            <ExternalLink className="size-3.5" /> Ir
          </Link>
        )}
        {abierta && d.yo.puedeAsignar && d.personal.length > 0 && (
          <label className="flex h-8 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df]">
            <UserPlus className="size-3.5" />
            <select
              value={t.asignado_a ?? ''}
              disabled={ocupado || soloVer}
              onChange={(e) => e.target.value && void accion({ accion: 'asignar', user_id: e.target.value }, 'Asignada')}
              className="max-w-[9.5rem] bg-transparent text-xs outline-none"
              aria-label="Asignar a"
            >
              <option value="">{t.asignado_a ? 'Cambiar' : 'Asignar a…'}</option>
              {d.personal.map((p) => <option key={p.id} value={p.id}>{p.nombre}{p.id === d.yo.id ? ' (yo)' : ''}{p.presente ? '' : ' · sin fichar'}</option>)}
            </select>
          </label>
        )}
        {abierta && puede && !abierto && (
          <>
            <button type="button" onClick={() => { setModo('hecha'); setAbierto(true) }}
              className="flex h-8 items-center gap-1 rounded-lg bg-[#006d5a] px-3 text-xs font-bold text-white">
              {esVence ? <><Tag className="size-3.5" /> Proponer promo</> : <><Check className="size-3.5" /> Hecha</>}
            </button>
            <button type="button" onClick={() => { setModo('no'); setAbierto(true) }}
              className="flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[#c2413d] ring-1 ring-[#f3d0cf]">
              <X className="size-3.5" /> No se pudo
            </button>
          </>
        )}
        {!abierta && d.yo.puedeAsignar && !soloVer && (t.estado === 'hecha' || t.estado === 'no_se_pudo') && t.fecha === d.hoy && (
          <button type="button" disabled={ocupado} onClick={() => void accion({ accion: 'reabrir' }, 'Reabierta')}
            className="flex h-8 items-center gap-1 rounded-lg px-2.5 text-xs font-semibold text-[#7d6c64] ring-1 ring-[#ebe6df]">
            <RotateCcw className="size-3.5" /> Reabrir
          </button>
        )}
      </div>

      {abierto && (
        <div className="mt-2 space-y-2 rounded-lg bg-[#f8f6f3] p-2.5">
          {modo === 'hecha' && t.pide === 'dato' && (
            <input value={dato} onChange={(e) => setDato(e.target.value)} placeholder={t.pide_etiqueta ?? 'Dato'} className="h-10 w-full rounded-lg border border-[#ebe6df] bg-white px-3 text-sm" />
          )}
          {(modo === 'no' || t.pide === 'nota' || modo === 'hecha') && (
            <textarea
              value={nota}
              onChange={(e) => setNota(e.target.value)}
              rows={2}
              placeholder={modo === 'no' ? '¿Por qué no se pudo? (obligatorio)' : esVence ? 'Qué proponés (promo, box, menú). Les llega a Joaquín y a los socios.' : t.pide === 'nota' ? `${t.pide_etiqueta ?? 'Explicación'} (obligatorio)` : 'Comentario (opcional)'}
              className="w-full rounded-lg border border-[#ebe6df] bg-white px-3 py-2 text-sm"
            />
          )}
          <div className="flex gap-2">
            <button type="button" disabled={ocupado}
              onClick={() => void accion(modo === 'no' ? { accion: 'no_se_pudo', nota } : { accion: 'hecha', nota, dato }, modo === 'no' ? 'Quedó con el motivo' : esVence ? 'Propuesta enviada' : 'Hecha')}
              className={cn('flex h-9 flex-1 items-center justify-center gap-1 rounded-lg text-sm font-bold text-white', modo === 'no' ? 'bg-[#c2413d]' : 'bg-[#006d5a]')}>
              {ocupado ? <Loader2 className="size-4 animate-spin" /> : modo === 'no' ? 'Guardar motivo' : esVence ? 'Avisar a Joaquín y socios' : 'Confirmar'}
            </button>
            <button type="button" onClick={() => setAbierto(false)} className="h-9 rounded-lg px-3 text-sm font-semibold text-[#7d6c64] ring-1 ring-[#ebe6df]">Cancelar</button>
          </div>
        </div>
      )}
    </div>
  )
}

function NuevaTarea({ personal, onCambio }: { personal: Persona[]; onCambio: () => void }) {
  const [abierto, setAbierto] = useState(false)
  const [titulo, setTitulo] = useState('')
  const [detalle, setDetalle] = useState('')
  const [persona, setPersona] = useState('')
  const [horaLim, setHoraLim] = useState('')
  const [pide, setPide] = useState<'check' | 'nota'>('check')
  const [ocupado, setOcupado] = useState(false)
  if (!abierto) {
    return (
      <button type="button" onClick={() => setAbierto(true)} className="flex h-9 w-full items-center justify-center gap-1 rounded-xl border border-dashed border-[#d9cfc4] text-sm font-semibold text-[#7d6c64]">
        <Plus className="size-4" /> Agregar una tarea para hoy
      </button>
    )
  }
  return (
    <div className="space-y-2 rounded-xl bg-white p-3 ring-1 ring-[#ebe6df]">
      <input value={titulo} onChange={(e) => setTitulo(e.target.value)} placeholder="Qué hay que hacer" className="h-10 w-full rounded-lg border border-[#ebe6df] px-3 text-sm" />
      <textarea value={detalle} onChange={(e) => setDetalle(e.target.value)} rows={2} placeholder="Detalle (opcional)" className="w-full rounded-lg border border-[#ebe6df] px-3 py-2 text-sm" />
      <div className="grid grid-cols-2 gap-2">
        <select value={persona} onChange={(e) => setPersona(e.target.value)} className="h-10 rounded-lg border border-[#ebe6df] bg-white px-2 text-sm" aria-label="Para quién">
          <option value="">Sin asignar</option>
          {personal.map((p) => <option key={p.id} value={p.id}>{p.nombre}</option>)}
        </select>
        <input type="time" value={horaLim} onChange={(e) => setHoraLim(e.target.value)} className="h-10 rounded-lg border border-[#ebe6df] px-2 text-sm" aria-label="Hasta qué hora" />
      </div>
      <label className="flex items-center gap-2 text-[13px] text-[#3d2c24]">
        <input type="checkbox" checked={pide === 'nota'} onChange={(e) => setPide(e.target.checked ? 'nota' : 'check')} /> Que explique qué hizo al cerrarla
      </label>
      <div className="flex gap-2">
        <button type="button" disabled={ocupado} onClick={async () => {
          setOcupado(true)
          const ok = await enviar({ accion: 'nueva', titulo, detalle, user_id: persona || null, hora: horaLim || null, pide })
          setOcupado(false)
          if (ok) { toast.success('Tarea agregada'); setTitulo(''); setDetalle(''); setPersona(''); setHoraLim(''); setAbierto(false); onCambio() }
        }} className="h-9 flex-1 rounded-lg bg-[#3d2c24] text-sm font-bold text-white">{ocupado ? 'Guardando…' : 'Agregar'}</button>
        <button type="button" onClick={() => setAbierto(false)} className="h-9 rounded-lg px-3 text-sm font-semibold text-[#7d6c64] ring-1 ring-[#ebe6df]">Cancelar</button>
      </div>
    </div>
  )
}

function Vencimientos({ lista, onCambio, soloVer }: { lista: Vencimiento[]; onCambio: () => void; soloVer: boolean }) {
  const [producto, setProducto] = useState('')
  const [cantidad, setCantidad] = useState('')
  const [unidad, setUnidad] = useState('')
  const [vence, setVence] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const hoy = new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
  return (
    <section id="vencimientos" className="scroll-mt-4 space-y-2 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-[#ebe6df]">
      <h2 className="text-[15px] font-black text-[#3d2c24]">Vencimientos</h2>
      <p className="text-[12px] text-[#7d6c64]">Cargá la fecha de lo que llega con vencimiento (yogur, budines, lácteos). Dos días antes sale la tarea de proponer una promo.</p>
      <div className="grid grid-cols-6 gap-2">
        <input value={producto} onChange={(e) => setProducto(e.target.value)} placeholder="Producto" className="col-span-6 h-10 rounded-lg border border-[#ebe6df] px-3 text-sm" />
        <input value={cantidad} onChange={(e) => setCantidad(e.target.value)} inputMode="decimal" placeholder="Cantidad" className="col-span-2 h-10 rounded-lg border border-[#ebe6df] px-2 text-sm" />
        <input value={unidad} onChange={(e) => setUnidad(e.target.value)} placeholder="Unidad" className="col-span-2 h-10 rounded-lg border border-[#ebe6df] px-2 text-sm" />
        <input type="date" value={vence} min={hoy} onChange={(e) => setVence(e.target.value)} className="col-span-2 h-10 rounded-lg border border-[#ebe6df] px-1 text-sm" aria-label="Vence el" />
      </div>
      <button type="button" disabled={ocupado || soloVer} onClick={async () => {
        setOcupado(true)
        const ok = await enviar({ accion: 'vencimiento', producto, cantidad: cantidad.replace(',', '.'), unidad, vence_el: vence })
        setOcupado(false)
        if (ok) { toast.success('Vencimiento cargado'); setProducto(''); setCantidad(''); setUnidad(''); setVence(''); onCambio() }
      }} className="h-9 w-full rounded-lg bg-[#3d2c24] text-sm font-bold text-white">{ocupado ? 'Guardando…' : 'Cargar vencimiento'}</button>
      {lista.length > 0 && (
        <ul className="divide-y divide-[#f0ebe4]">
          {lista.map((v) => {
            const pronto = v.vence_el <= new Date(Date.now() + 2 * 86_400_000).toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })
            return (
              <li key={v.id} className="flex items-center gap-2 py-2">
                <div className="min-w-0 flex-1">
                  <p className="truncate text-[13.5px] font-semibold text-[#3d2c24]">{v.producto}{v.cantidad ? ` · ${v.cantidad} ${v.unidad ?? ''}` : ''}</p>
                  <p className={cn('text-[11.5px]', pronto ? 'font-bold text-[#c2413d]' : 'text-[#7d6c64]')}>
                    Vence el {diaMes(v.vence_el)}{v.estado === 'promo_avisada' ? ' · promo avisada' : ''}
                  </p>
                </div>
                <button type="button" disabled={soloVer} onClick={async () => { if (await enviar({ accion: 'vencimiento_estado', id: v.id, estado: 'vendido' })) onCambio() }} className="h-8 rounded-lg px-2 text-[11.5px] font-semibold text-[#006d5a] ring-1 ring-[#cfe7df]">Se vendió</button>
                <button type="button" disabled={soloVer} onClick={async () => { if (await enviar({ accion: 'vencimiento_estado', id: v.id, estado: 'descartado' })) onCambio() }} className="h-8 rounded-lg px-2 text-[11.5px] font-semibold text-[#c2413d] ring-1 ring-[#f3d0cf]">Se tiró</button>
              </li>
            )
          })}
        </ul>
      )}
    </section>
  )
}

function Semana({ semana }: { semana: Datos['semana'] }) {
  return (
    <section className="space-y-2 rounded-2xl bg-white p-3 shadow-sm ring-1 ring-[#ebe6df]">
      <h2 className="text-[15px] font-black text-[#3d2c24]">Cumplimiento de la semana</h2>
      <div className="grid grid-cols-7 gap-1.5">
        {semana.map((d) => {
          const pct = d.total ? Math.round((d.hechas / d.total) * 100) : 0
          const dia = DIAS[new Date(`${d.fecha}T12:00:00-03:00`).getUTCDay()]
          return (
            <div key={d.fecha} className="text-center">
              <div className="flex h-20 items-end overflow-hidden rounded-lg bg-[#f5f1ec]">
                <div className={cn('w-full rounded-lg', pct >= 90 ? 'bg-[#006d5a]' : pct >= 70 ? 'bg-[#d4943a]' : 'bg-[#ea504c]')} style={{ height: `${Math.max(pct, 4)}%` }} />
              </div>
              <p className="mt-1 text-[11px] font-bold tabular-nums text-[#3d2c24]">{pct}%</p>
              <p className="text-[10px] text-[#7d6c64]">{dia} {d.fecha.slice(8, 10)}</p>
            </div>
          )
        })}
      </div>
    </section>
  )
}

const DEF_VACIA = { id: '', titulo: '', detalle: '', momento: 'turno', turno: 'ambos', dias: [] as number[], hora: '', pide: 'check', pide_etiqueta: '', enlace_url: '', activo: true }

function ListaFija({ lista, onCambio }: { lista: Definicion[]; onCambio: () => void }) {
  const [abierta, setAbierta] = useState(false)
  const [editando, setEditando] = useState<typeof DEF_VACIA | null>(null)
  const grupos = useMemo(() => MOMENTOS.map((m) => ({ ...m, items: lista.filter((d) => d.momento === m.id) })), [lista])
  const turnoTxt = (t: string) => TURNOS.find((x) => x.id === t)?.texto ?? t
  return (
    <section className="rounded-2xl bg-white p-3 shadow-sm ring-1 ring-[#ebe6df]">
      <button type="button" onClick={() => setAbierta(!abierta)} className="flex w-full items-center gap-2 text-left">
        <Settings2 className="size-4 text-[#7d6c64]" />
        <span className="flex-1 text-[15px] font-black text-[#3d2c24]">Lista fija</span>
        <span className="text-xs text-[#7d6c64]">{lista.filter((d) => d.activo).length} activas</span>
        <ChevronDown className={cn('size-4 text-[#7d6c64] transition-transform', abierta && 'rotate-180')} />
      </button>
      {abierta && (
        <div className="mt-3 space-y-3">
          <p className="text-[12px] text-[#7d6c64]">Lo que sale todos los días (o los días que elijas). Los cambios rigen desde hoy para lo que todavía no se hizo.</p>
          {editando ? (
            <EditorDef d={editando} onCancelar={() => setEditando(null)} onGuardado={() => { setEditando(null); onCambio() }} />
          ) : (
            <button type="button" onClick={() => setEditando({ ...DEF_VACIA })} className="flex h-9 w-full items-center justify-center gap-1 rounded-xl border border-dashed border-[#d9cfc4] text-sm font-semibold text-[#7d6c64]">
              <Plus className="size-4" /> Agregar a la lista
            </button>
          )}
          {grupos.map((g) => g.items.length > 0 && (
            <div key={g.id}>
              <p className="mb-1 text-[11px] font-bold uppercase tracking-wide text-[#a39e97]">{g.texto}</p>
              <ul className="divide-y divide-[#f0ebe4]">
                {g.items.map((d) => (
                  <li key={d.id} className={cn('flex items-center gap-2 py-2', !d.activo && 'opacity-50')}>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-[13.5px] font-semibold text-[#3d2c24]">{d.titulo}</p>
                      <p className="text-[11.5px] text-[#7d6c64]">
                        {turnoTxt(d.turno)}{d.dias?.length ? ` · ${d.dias.map((x) => DIAS[x]).join(', ')}` : ''}{d.hora ? ` · hasta ${d.hora}` : ''}{d.pide !== 'check' ? ` · pide ${d.pide === 'dato' ? 'un dato' : 'explicación'}` : ''}
                      </p>
                    </div>
                    <button type="button" onClick={() => setEditando({ id: d.id, titulo: d.titulo, detalle: d.detalle ?? '', momento: d.momento, turno: d.turno, dias: d.dias ?? [], hora: d.hora ?? '', pide: d.pide, pide_etiqueta: d.pide_etiqueta ?? '', enlace_url: d.enlace_url ?? '', activo: d.activo })}
                      className="h-8 rounded-lg px-2.5 text-xs font-semibold text-[#3d2c24] ring-1 ring-[#ebe6df]">Editar</button>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </div>
      )}
    </section>
  )
}

function EditorDef({ d, onCancelar, onGuardado }: { d: typeof DEF_VACIA; onCancelar: () => void; onGuardado: () => void }) {
  const [f, setF] = useState(d)
  const [ocupado, setOcupado] = useState(false)
  const set = (k: keyof typeof DEF_VACIA, v: unknown) => setF((x) => ({ ...x, [k]: v }))
  const guardar = async (extra: Partial<typeof DEF_VACIA> = {}) => {
    setOcupado(true)
    const ok = await enviar({ accion: 'lista_guardar', ...f, ...extra, id: f.id || null })
    setOcupado(false)
    if (ok) { toast.success('Lista actualizada'); onGuardado() }
  }
  return (
    <div className="space-y-2 rounded-xl bg-[#f8f6f3] p-3">
      <input value={f.titulo} onChange={(e) => set('titulo', e.target.value)} placeholder="Tarea" className="h-10 w-full rounded-lg border border-[#ebe6df] bg-white px-3 text-sm" />
      <textarea value={f.detalle} onChange={(e) => set('detalle', e.target.value)} rows={2} placeholder="Cómo se hace / qué se controla" className="w-full rounded-lg border border-[#ebe6df] bg-white px-3 py-2 text-sm" />
      <div className="grid grid-cols-2 gap-2">
        <select value={f.momento} onChange={(e) => set('momento', e.target.value)} className="h-10 rounded-lg border border-[#ebe6df] bg-white px-2 text-sm" aria-label="Momento">
          {MOMENTOS.map((m) => <option key={m.id} value={m.id}>{m.texto}</option>)}
        </select>
        <select value={f.turno} onChange={(e) => set('turno', e.target.value)} className="h-10 rounded-lg border border-[#ebe6df] bg-white px-2 text-sm" aria-label="Turno">
          {TURNOS.map((t) => <option key={t.id} value={t.id}>{t.texto}</option>)}
        </select>
        <input type="time" value={f.hora} onChange={(e) => set('hora', e.target.value)} className="h-10 rounded-lg border border-[#ebe6df] bg-white px-2 text-sm" aria-label="Hasta qué hora (opcional)" />
        <select value={f.pide} onChange={(e) => set('pide', e.target.value)} className="h-10 rounded-lg border border-[#ebe6df] bg-white px-2 text-sm" aria-label="Qué pide">
          <option value="check">Solo marcar hecha</option>
          <option value="dato">Pide un dato</option>
          <option value="nota">Pide explicación</option>
        </select>
      </div>
      {f.pide !== 'check' && <input value={f.pide_etiqueta} onChange={(e) => set('pide_etiqueta', e.target.value)} placeholder="Qué dato o explicación (ej. Pan contado)" className="h-10 w-full rounded-lg border border-[#ebe6df] bg-white px-3 text-sm" />}
      <div className="flex flex-wrap gap-1">
        {DIAS.map((n, i) => (
          <button key={n} type="button" onClick={() => set('dias', f.dias.includes(i) ? f.dias.filter((x) => x !== i) : [...f.dias, i])}
            className={cn('h-8 rounded-lg px-2.5 text-xs font-semibold ring-1', f.dias.includes(i) ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#7d6c64] ring-[#ebe6df]')}>{n}</button>
        ))}
        <span className="self-center text-[11px] text-[#a39e97]">{f.dias.length ? '' : 'Todos los días'}</span>
      </div>
      <input value={f.enlace_url} onChange={(e) => set('enlace_url', e.target.value)} placeholder="Pantalla de la app (opcional, ej. /stock)" className="h-10 w-full rounded-lg border border-[#ebe6df] bg-white px-3 text-sm" />
      <div className="flex flex-wrap gap-2">
        <button type="button" disabled={ocupado} onClick={() => void guardar()} className="h-9 flex-1 rounded-lg bg-[#3d2c24] text-sm font-bold text-white">{ocupado ? 'Guardando…' : 'Guardar'}</button>
        {f.id && (
          <button type="button" disabled={ocupado} onClick={() => void guardar({ activo: !f.activo })} className="h-9 rounded-lg px-3 text-sm font-semibold text-[#7d6c64] ring-1 ring-[#ebe6df]">
            {f.activo ? 'Desactivar' : 'Activar'}
          </button>
        )}
        <button type="button" onClick={onCancelar} className="h-9 rounded-lg px-3 text-sm font-semibold text-[#7d6c64] ring-1 ring-[#ebe6df]">Cancelar</button>
      </div>
    </div>
  )
}
