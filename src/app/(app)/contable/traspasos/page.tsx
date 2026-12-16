'use client'

import { useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { toast } from 'sonner'
import { ArrowRight, ArrowRightLeft, ChevronRight, Loader2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { ClaveCuenta, NoDisponible } from '@/lib/contable/plan'
import type { CargarTraspasoRespuesta, CuentaPlata, Traspaso, TraspasosRespuesta } from '@/lib/contable/traspasos'
import { BOTON, BOTON_SUAVE, INPUT, LABEL, TARJETA, enviarIva, fetcherIva, leerPlata, pesos } from '../../iva/_components/formato'
import { Ayuda, Encabezado, Estado, SELECT, mesDeHoy, nombreMes } from '../contabilidad/_components/comun'
import { Avisos, consulta } from '../contabilidad/_components/Filtros'

// ---------------------------------------------------------------------------
// Contable · Movimientos entre cuentas (Matías, 16/12; etapa 2 de Joaquín)
// ---------------------------------------------------------------------------
// Cuánta plata hay en cada caja y banco, y lo que pasa de una a otra: el
// efectivo de un local a la caja principal, un depósito, una transferencia
// entre bancos. Cada movimiento graba su asiento solo.
// ---------------------------------------------------------------------------

const API = '/api/contable/traspasos'
const fechaAR = (f: string) => f.split('-').reverse().join('/')
const post = <T,>(body: Record<string, unknown>) => enviarIva<T>(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })

/** Los movimientos de todos los días, de un toque */
const ATAJOS: { titulo: string; desde: ClaveCuenta; hasta?: ClaveCuenta }[] = [
  { titulo: 'Retiro de Santa Fe', desde: 'caja_santa_fe', hasta: 'caja_principal' },
  { titulo: 'Retiro de la 24', desde: 'caja_la_24', hasta: 'caja_principal' },
  { titulo: 'Depósito en el banco', desde: 'caja_principal' },
]

function Saldos({ cuentas, hoy }: { cuentas: CuentaPlata[]; hoy: string }) {
  return (
    <section className="space-y-2">
      <h2 className="px-1 text-[13px] font-bold text-[#3d2c24]">Cuánto hay en cada cuenta</h2>
      <ul className="divide-y divide-[#f3efe9] overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]">
        {cuentas.map((c) => (
          <li key={c.id}>
            <Link href={`/contable/contabilidad/mayor?${consulta({ cuenta: c.id, desde: `${hoy.slice(0, 7)}-01`, hasta: hoy })}`} className="flex items-center gap-2 px-3.5 py-2.5 active:bg-[#faf8f5]">
              <span className="min-w-0 flex-1 text-[12.5px] font-semibold leading-snug text-[#3d2c24]">{c.nombre}</span>
              <span className={cn('shrink-0 text-[13px] font-bold tabular-nums', c.alReves ? 'text-[#c2410c]' : c.saldo ? 'text-[#3d2c24]' : 'text-[#a39e97]')}>{c.alReves && '−'}{pesos(Math.abs(c.saldo))}</span>
              <ChevronRight className="size-4 shrink-0 text-[#a39e97]" />
            </Link>
          </li>
        ))}
      </ul>
      {cuentas.some((c) => c.alReves) && <p className="px-1 text-[11px] leading-snug text-[#c2410c]">En rojo: según lo cargado salió más plata de la que entró. Falta asentar algo.</p>}
    </section>
  )
}

function Cargar({ d, alGuardar }: { d: TraspasosRespuesta; alGuardar: (fecha: string) => void }) {
  const [id, setId] = useState<string | null>(null)
  const [desde, setDesde] = useState('')
  const [hasta, setHasta] = useState('')
  const [importe, setImporte] = useState('')
  const [fecha, setFecha] = useState(d.hoy)
  const [comprobante, setComprobante] = useState('')
  const [nota, setNota] = useState('')
  const [parecido, setParecido] = useState<string | null>(null)
  const [guardando, setGuardando] = useState(false)

  const nombre = (x: string) => d.cuentas.find((c) => c.id === x)?.nombre ?? ''
  const n = leerPlata(importe)
  const listo = !!desde && !!hasta && desde !== hasta && !!n && !!fecha
  /** Si cambia algo, el aviso de «ya hay uno igual» deja de valer */
  const cambiar = (f: () => void) => {
    setParecido(null)
    f()
  }

  async function guardar() {
    if (!listo) return
    // El mismo id hasta que se guarda: si se corta la conexión y se reintenta, no se duplica
    const este = id ?? crypto.randomUUID()
    setId(este)
    setGuardando(true)
    const r = await post<CargarTraspasoRespuesta>({ accion: 'cargar', id: este, desde, hasta, importe: n, fecha, comprobante, nota, confirmar: !!parecido })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    if (r.data.parecido) return void setParecido(r.data.parecido)
    toast.success('Movimiento guardado')
    setId(null)
    setImporte('')
    setComprobante('')
    setNota('')
    setParecido(null)
    alGuardar(fecha)
  }

  return (
    <section className={TARJETA}>
      <h2 className="text-[13px] font-bold text-[#3d2c24]">Cargar un movimiento</h2>
      <div className="flex flex-wrap gap-1.5">
        {ATAJOS.filter((a) => d.claves[a.desde] && (!a.hasta || d.claves[a.hasta])).map((a) => {
          const elegido = desde === d.claves[a.desde] && (!a.hasta || hasta === d.claves[a.hasta])
          return (
            <button key={a.titulo} type="button" onClick={() => cambiar(() => { setDesde(d.claves[a.desde]!); setHasta(a.hasta ? d.claves[a.hasta]! : '') })} className={cn('rounded-full px-3 py-1.5 text-[11.5px] font-bold', elegido ? 'bg-[#006d5a] text-white' : 'bg-[#f3efe9] text-[#7d6c64]')}>
              {a.titulo}
            </button>
          )
        })}
      </div>
      <label className="block space-y-1">
        <span className={LABEL}>Sale de</span>
        <select className={SELECT} value={desde} onChange={(e) => cambiar(() => { setDesde(e.target.value); if (e.target.value === hasta) setHasta('') })}>
          <option value="">Elegí la cuenta…</option>
          {d.cuentas.map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </label>
      <label className="block space-y-1">
        <span className={LABEL}>Va a</span>
        <select className={SELECT} value={hasta} onChange={(e) => cambiar(() => setHasta(e.target.value))}>
          <option value="">Elegí la cuenta…</option>
          {d.cuentas.filter((c) => c.id !== desde).map((c) => <option key={c.id} value={c.id}>{c.nombre}</option>)}
        </select>
      </label>
      <div className="grid grid-cols-2 gap-2">
        <label className="min-w-0 space-y-1"><span className={LABEL}>Importe</span><input className={cn(INPUT, 'min-w-0 tabular-nums')} inputMode="decimal" placeholder="0" value={importe} onChange={(e) => cambiar(() => setImporte(e.target.value))} /></label>
        <label className="min-w-0 space-y-1"><span className={LABEL}>Fecha</span><input type="date" className={cn(INPUT, 'min-w-0 px-2 text-[13px]')} value={fecha} min={d.fechaArranque} max={d.hoy} onChange={(e) => cambiar(() => setFecha(e.target.value))} /></label>
      </div>
      <label className="block space-y-1"><span className={LABEL}>Comprobante</span><input className={INPUT} placeholder="N° de depósito (opcional)" value={comprobante} onChange={(e) => setComprobante(e.target.value)} /></label>
      <label className="block space-y-1"><span className={LABEL}>Nota</span><input className={INPUT} placeholder="Ej.: quién lo llevó (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} /></label>
      {listo && !parecido && (
        <p className="rounded-xl bg-[#f0f7f5] px-3 py-2 text-[12px] leading-snug text-[#2f4f47]">Salen <b className="tabular-nums">{pesos(n)}</b> de <b>{nombre(desde)}</b> y entran en <b>{nombre(hasta)}</b>.</p>
      )}
      {parecido && <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[12px] font-semibold leading-snug text-[#9a6418]">{parecido}. Si es otro movimiento, guardalo igual.</p>}
      <button type="button" className={BOTON} disabled={!listo || guardando} onClick={() => void guardar()}>{guardando ? <Loader2 className="size-4 animate-spin" /> : parecido ? 'Es otro: guardar igual' : 'Guardar movimiento'}</button>
      <p className="text-[11px] leading-snug text-[#7d6c64]">Acá va solo la plata que cambia de lugar. Los gastos y los pagos a proveedores se siguen cargando en Fudo o en Cuentas corrientes.</p>
    </section>
  )
}

function FilaTraspaso({ t, alAnular }: { t: Traspaso; alAnular: () => void }) {
  const [anulando, setAnulando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const [enviando, setEnviando] = useState(false)
  async function anular() {
    setEnviando(true)
    const r = await post<{ ok: true }>({ accion: 'anular', id: t.id, motivo })
    setEnviando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success('Movimiento anulado')
    alAnular()
  }
  return (
    <li className="space-y-1.5 px-3.5 py-2.5">
      <div className={cn('flex items-start gap-2', t.anulado && 'opacity-60')}>
        <div className="min-w-0 flex-1">
          <p className={cn('text-[12.5px] font-semibold leading-snug text-[#3d2c24]', t.anulado && 'line-through')}>{t.desde} <ArrowRight className="inline size-3.5 text-[#a39e97]" aria-label="a" /> {t.hasta}</p>
          <p className="text-[10.5px] leading-snug text-[#a39e97]">{[fechaAR(t.fecha), t.asiento ? `Asiento N° ${t.asiento}` : null, t.comprobante, t.quien ? `Lo cargó ${t.quien}` : null].filter(Boolean).join(' · ')}</p>
          {t.nota && <p className="text-[11.5px] leading-snug text-[#7d6c64]">{t.nota}</p>}
        </div>
        <span className={cn('shrink-0 text-[13px] font-bold tabular-nums text-[#3d2c24]', t.anulado && 'line-through')}>{pesos(t.importe)}</span>
      </div>
      {t.anulado && <p className="text-[11px] font-semibold text-[#c2410c]">Anulado{t.anulado.quien ? ` por ${t.anulado.quien}` : ''}{t.anulado.motivo ? `: ${t.anulado.motivo}` : ''}</p>}
      {t.puedeAnular && !anulando && <button type="button" className="text-[11.5px] font-semibold text-[#ea504c]" onClick={() => setAnulando(true)}>Anular</button>}
      {anulando && (
        <div className="space-y-2 rounded-xl bg-[#faf8f5] p-2.5">
          <input className={INPUT} placeholder="Por qué se anula (opcional)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={BOTON_SUAVE} onClick={() => setAnulando(false)}>Dejarlo</button>
            <button type="button" className={cn(BOTON, 'bg-[#ea504c]')} disabled={enviando} onClick={() => void anular()}>{enviando ? <Loader2 className="size-4 animate-spin" /> : 'Anular'}</button>
          </div>
        </div>
      )}
    </li>
  )
}

const ENCABEZADO = <Encabezado titulo="Movimientos entre cuentas" subtitulo="Cajas, bancos y la plata que pasa de una a otra" icon={ArrowRightLeft} volver="/contable/finanzas" />

export default function TraspasosPage() {
  const [mes, setMes] = useState(mesDeHoy)
  const { data, error, isLoading, mutate } = useSWR<TraspasosRespuesta | NoDisponible>(`${API}?mes=${mes}`, fetcherIva, { revalidateOnFocus: false, keepPreviousData: true })
  const d = data?.disponible ? data : null
  if (!d) return <Estado encabezado={ENCABEZADO} cargando={isLoading && !data} error={error} noDisponible={data && !data.disponible ? data.error : null} />

  const total = d.traspasos.reduce((s, t) => s + (t.anulado ? 0 : t.importe), 0)
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {ENCABEZADO}
      <Ayuda leccion="movimientos-cuentas" />
      <Avisos a={d.avisos} />
      <Cargar d={d} alGuardar={(f) => { setMes(f.slice(0, 7)); void mutate() }} />
      <Saldos cuentas={d.cuentas} hoy={d.hoy} />
      <section className="space-y-2">
        <h2 className="px-1 text-[13px] font-bold text-[#3d2c24]">Movimientos cargados</h2>
        <input type="month" aria-label="Mes" className={INPUT} value={mes} max={d.hoy.slice(0, 7)} onChange={(e) => e.target.value && setMes(e.target.value)} />
        {d.mes !== mes ? (
          <p className="py-4 text-center text-[12px] text-[#a39e97]">{error ? 'No se pudo leer ese mes. Probá de nuevo en un rato.' : 'Cargando…'}</p>
        ) : !d.traspasos.length ? (
          <p className={cn(TARJETA, 'text-[12px] text-[#7d6c64]')}>Todavía no se cargó ninguno en {nombreMes(mes)}.</p>
        ) : (
          <>
            <ul className="divide-y divide-[#f3efe9] overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]">
              {d.traspasos.map((t) => <FilaTraspaso key={t.id} t={t} alAnular={() => void mutate()} />)}
            </ul>
            <p className="px-1 text-[11px] text-[#a39e97]">Total movido en el mes: {pesos(total)}</p>
          </>
        )}
      </section>
    </div>
  )
}
