'use client'

import { useEffect, useState } from 'react'
import { Gift, Minus, Plus, RefreshCw, Star } from 'lucide-react'
import { toast } from 'sonner'
import { cn } from '@/lib/utils'
import { errorToast } from '@/lib/toast-helpers'
import type { Ficha, ItemKiosco, VentaParaSumar } from '@/lib/egresados/tipos'
import { fmtFechaHora, postJson } from './util'

// ---------------------------------------------------------------------------
// Caja: estrellitas del socio del Club. Sumar = elegir la venta de Fudo (no se
// tipean montos; cada venta suma una sola vez). Canjear = algo de El Kiosco.
// ---------------------------------------------------------------------------

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`

type Grupo = { nombre: string; min: number; max: number; opciones: { id: string; nombre: string }[] }

type Respuesta = { ficha: Ficha; saldo: number; sumadas?: number; doble?: 'finde' | 'cumple' | null; item?: ItemKiosco; stock?: { ok: boolean; mensaje: string } | null }

export function EstrellitasCaja({ ficha, onActualizar }: { ficha: Ficha; onActualizar: (f: Ficha) => void }) {
  const est = ficha.estrellitas
  const [modo, setModo] = useState<'nada' | 'sumar' | 'canjear'>('nada')
  const [ventas, setVentas] = useState<VentaParaSumar[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [enviando, setEnviando] = useState<string | null>(null)
  const [elegido, setElegido] = useState<ItemKiosco | null>(null)
  const [producto, setProducto] = useState<string | null>(null)
  // Combo (ej. el Clásico): grupos de opciones de Fudo y cuántas de cada una (clave "grupo|id")
  const [grupos, setGrupos] = useState<Grupo[] | null>(null)
  const [cuenta, setCuenta] = useState<Record<string, number>>({})
  const [errorOpciones, setErrorOpciones] = useState<string | null>(null)
  const prodElegido = elegido?.productos.find((p) => p.id === producto) ?? null
  useEffect(() => {
    setGrupos(null)
    setCuenta({})
    setErrorOpciones(null)
    if (!prodElegido) return
    let vivo = true
    postJson<{ grupos: Grupo[] }>('/api/egresados/escanear', { accion: 'opciones', producto: prodElegido.id, nombre: prodElegido.nombre })
      .then((r) => vivo && setGrupos(r.grupos))
      .catch((e) => vivo && setErrorOpciones(e instanceof Error ? e.message : 'No se pudieron leer las opciones de Fudo.'))
    return () => {
      vivo = false
    }
  }, [prodElegido?.id, prodElegido?.nombre]) // eslint-disable-line react-hooks/exhaustive-deps
  const totalGrupo = (i: number) => Object.entries(cuenta).filter(([k]) => k.startsWith(`${i}|`)).reduce((a, [, n]) => a + n, 0)
  const faltaGrupo = grupos?.findIndex((g, i) => totalGrupo(i) < g.min) ?? -1
  const opcionesListas = !prodElegido || (grupos !== null && faltaGrupo < 0)
  function tocar(i: number, id: string, delta: number) {
    const g = grupos?.[i]
    if (!g) return
    const k = `${i}|${id}`
    setCuenta((c) => {
      const n = { ...c }
      // Grupo de una sola opción: elegir otra reemplaza la anterior
      if (g.max === 1 && delta > 0) for (const key of Object.keys(n)) if (key.startsWith(`${i}|`)) delete n[key]
      const total = Object.entries(n).filter(([kk]) => kk.startsWith(`${i}|`)).reduce((a, [, v]) => a + v, 0)
      if (delta > 0 && total >= g.max) return c
      const v = Math.max(0, (n[k] ?? 0) + delta)
      if (v) n[k] = v
      else delete n[k]
      return n
    })
  }
  if (!est || !est.reglas.activo || !ficha.puede_consumir) return null

  async function traerVentas() {
    setModo('sumar')
    setCargando(true)
    try {
      const r = await postJson<{ ventas: VentaParaSumar[] }>('/api/egresados/escanear', { accion: 'ventas' })
      setVentas(r.ventas)
    } catch (e) {
      errorToast('No se pudieron traer las ventas de Fudo', e)
    } finally {
      setCargando(false)
    }
  }

  async function sumar(v: VentaParaSumar) {
    setEnviando(v.id)
    try {
      const r = await postJson<Respuesta>('/api/egresados/escanear', { accion: 'sumar', pase: ficha.pase, venta: { id: v.id, elegible: v.elegible, fecha: v.fecha } })
      onActualizar(r.ficha)
      toast.success(`Sumó ${r.sumadas} estrellitas`, {
        description: `${r.doble === 'finde' ? 'Doble de fin de semana. ' : r.doble === 'cumple' ? 'Doble de cumpleaños. ' : ''}Ahora tiene ${r.saldo}.`,
      })
      setModo('nada')
      setVentas(null)
    } catch (e) {
      errorToast('No se pudieron sumar', e)
    } finally {
      setEnviando(null)
    }
  }

  async function canjear(it: ItemKiosco) {
    setEnviando(it.id)
    try {
      const opciones = Object.entries(cuenta).map(([k, cantidad]) => {
        const [grupo, id] = k.split('|')
        return { grupo: Number(grupo), id, cantidad }
      })
      const r = await postJson<Respuesta>('/api/egresados/escanear', {
        accion: 'kiosco',
        pase: ficha.pase,
        item: it.id,
        producto,
        producto_nombre: prodElegido?.nombre ?? null,
        opciones,
      })
      onActualizar(r.ficha)
      toast.success(`Canjeó ${it.nombre}`, { description: `No lo cargues en Fudo: ya se descontó del stock. Le quedan ${r.saldo} estrellitas.`, duration: 8000 })
      if (r.stock && !r.stock.ok) toast.warning('Stock sin descontar', { description: `${r.stock.mensaje} Quedó en la auditoría.`, duration: 12000 })
      setModo('nada')
      setElegido(null)
      setProducto(null)
    } catch (e) {
      errorToast('No se pudo canjear', e)
    } finally {
      setEnviando(null)
    }
  }

  const mult = est.reglas.multiplicador
  return (
    <section aria-label="Estrellitas" className="space-y-3 rounded-2xl bg-[#fff8e1] p-3 ring-1 ring-[#f3dc9a]">
      <div className="flex items-center gap-3">
        <div className="flex size-12 shrink-0 items-center justify-center rounded-2xl bg-[#f2b705] text-white">
          <Star className="size-6 fill-white" aria-hidden />
        </div>
        <div className="min-w-0 flex-1">
          <p className="text-2xl font-black leading-none text-[#3d2c24]">
            {est.saldo} <span className="text-sm font-bold">estrellitas</span>
          </p>
          <p className="mt-0.5 text-[11px] text-[#7d6c64]">
            Suma 1 cada {pesos(est.reglas.pesos_por_estrellita)}
            {mult !== 1 ? ` · x${String(mult).replace('.', ',')} por su plan` : ''}
            {est.proximo_vence ? ` · vencen ${est.proximo_vence.cantidad} el ${est.proximo_vence.fecha.slice(8, 10)}/${est.proximo_vence.fecha.slice(5, 7)}` : ''}
          </p>
        </div>
      </div>

      <div className="grid grid-cols-2 gap-2">
        <button
          type="button"
          aria-pressed={modo === 'sumar'}
          onClick={() => (modo === 'sumar' ? setModo('nada') : void traerVentas())}
          className={cn('flex h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-bold ring-1', modo === 'sumar' ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}
        >
          <Star className="size-4" aria-hidden /> Sumar
        </button>
        <button
          type="button"
          aria-pressed={modo === 'canjear'}
          onClick={() => setModo(modo === 'canjear' ? 'nada' : 'canjear')}
          className={cn('flex h-11 items-center justify-center gap-1.5 rounded-xl text-sm font-bold ring-1', modo === 'canjear' ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}
        >
          <Gift className="size-4" aria-hidden /> Canjear
        </button>
      </div>

      {modo === 'sumar' && (
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Elegí su venta (cerrada en Fudo)</p>
            <button type="button" onClick={() => void traerVentas()} disabled={cargando} className="flex h-9 items-center gap-1 rounded-lg px-2 text-xs font-semibold text-[#006d5a]">
              <RefreshCw className={cn('size-3.5', cargando && 'animate-spin')} aria-hidden /> Actualizar
            </button>
          </div>
          {cargando && !ventas && <p className="text-xs text-[#7d6c64]">Trayendo ventas de Fudo…</p>}
          {ventas && ventas.length === 0 && <p className="text-xs text-[#7d6c64]">No hay ventas cerradas recientes. Cerrá la cuenta en Fudo y tocá Actualizar.</p>}
          <ul className="max-h-80 space-y-1.5 overflow-y-auto">
            {ventas?.map((v) => {
              const no = v.usada ? 'Ya sumó' : v.motivo
              return (
                <li key={v.id}>
                  <button
                    type="button"
                    disabled={!!no || !!enviando}
                    onClick={() => void sumar(v)}
                    className="flex w-full items-center gap-2 rounded-xl bg-white px-3 py-2 text-left ring-1 ring-[#ebe6df] disabled:opacity-50"
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-[#3d2c24]">
                        {pesos(v.total)} · {v.tipo}
                        {v.mesa ? ` · mesa ${v.mesa}` : ''}
                      </span>
                      <span className="block truncate text-[11px] text-[#7d6c64]">
                        {fmtFechaHora(v.fecha)} · venta {v.numero}
                        {v.cliente ? ` · ${v.cliente}` : ''}
                        {v.medios.length ? ` · ${v.medios.join(', ')}` : ''}
                      </span>
                    </span>
                    <span className={cn('shrink-0 text-xs font-bold', no ? 'text-[#7d6c64]' : 'text-[#8a5410]')}>
                      {enviando === v.id ? 'Sumando…' : no ?? (v.elegible < v.total ? `Suma ${pesos(v.elegible)}` : 'Sumar')}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          <p className="text-[11px] text-[#7d6c64]">No suman PedidosYa, delivery ni lo pagado con &quot;Club LVE&quot;. Cada venta suma una sola vez.</p>
        </div>
      )}

      {modo === 'canjear' && (
        <div className="space-y-2">
          {est.kiosco.length === 0 && <p className="text-xs text-[#7d6c64]">El Kiosco está vacío.</p>}
          <ul className="space-y-1.5">
            {est.kiosco.map((it) => {
              const alcanza = est.saldo >= it.estrellitas
              return (
                <li key={it.id}>
                  <button
                    type="button"
                    disabled={!alcanza || !!enviando}
                    aria-pressed={elegido?.id === it.id}
                    onClick={() => {
                      setElegido(it)
                      setProducto(it.productos.length === 1 ? it.productos[0].id : null)
                    }}
                    className={cn(
                      'flex w-full items-center gap-2 rounded-xl px-3 py-2 text-left ring-1 disabled:opacity-45',
                      elegido?.id === it.id ? 'bg-[#e8f5f1] ring-[#006d5a]' : 'bg-white ring-[#ebe6df]',
                    )}
                  >
                    <span className="min-w-0 flex-1">
                      <span className="block text-sm font-bold text-[#3d2c24]">{it.nombre}</span>
                      {it.descripcion && <span className="block truncate text-[11px] text-[#7d6c64]">{it.descripcion}</span>}
                    </span>
                    <span className="shrink-0 text-xs font-black text-[#8a5410]">
                      {it.estrellitas}
                      {!alcanza && <span className="block text-[10px] font-semibold text-[#7d6c64]">faltan {it.estrellitas - est.saldo}</span>}
                    </span>
                  </button>
                </li>
              )
            })}
          </ul>
          {elegido && elegido.productos.length > 1 && (
            <div className="space-y-1.5 rounded-xl bg-white p-2.5 ring-1 ring-[#ebe6df]">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">¿Qué se lleva?</p>
              <div className="flex flex-wrap gap-2">
                {elegido.productos.map((p) => (
                  <button
                    key={p.id}
                    type="button"
                    aria-pressed={producto === p.id}
                    onClick={() => setProducto(p.id)}
                    className={cn('h-10 rounded-xl px-3 text-xs font-semibold ring-1', producto === p.id ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}
                  >
                    {p.nombre}
                  </button>
                ))}
              </div>
            </div>
          )}
          {prodElegido && errorOpciones && <p className="text-xs font-semibold text-[#c2413d]">{errorOpciones}</p>}
          {prodElegido && grupos === null && !errorOpciones && <p className="text-xs text-[#7d6c64]">Leyendo las opciones en Fudo…</p>}
          {grupos?.map((g, i) => (
            <div key={`${g.nombre}-${i}`} className="space-y-1.5 rounded-xl bg-white p-2.5 ring-1 ring-[#ebe6df]">
              <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">
                {g.nombre} · {g.min === g.max ? `elegí ${g.min}` : g.min > 0 ? `de ${g.min} a ${g.max}` : `opcional, hasta ${g.max}`}
                {totalGrupo(i) < g.min && <span className="text-[#c2413d]"> · falta</span>}
              </p>
              <div className="flex flex-wrap gap-2">
                {g.opciones.map((o) => {
                  const n = cuenta[`${i}|${o.id}`] ?? 0
                  return g.max === 1 ? (
                    <button
                      key={o.id}
                      type="button"
                      aria-pressed={n > 0}
                      onClick={() => tocar(i, o.id, n > 0 ? -1 : 1)}
                      className={cn('h-10 rounded-xl px-3 text-xs font-semibold ring-1', n > 0 ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}
                    >
                      {o.nombre}
                    </button>
                  ) : (
                    <span key={o.id} className={cn('flex h-10 items-center rounded-xl ring-1', n > 0 ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}>
                      {n > 0 && (
                        <button type="button" aria-label={`Una ${o.nombre} menos`} onClick={() => tocar(i, o.id, -1)} className="flex size-10 items-center justify-center">
                          <Minus className="size-3.5" aria-hidden />
                        </button>
                      )}
                      <button type="button" onClick={() => tocar(i, o.id, 1)} className={cn('flex h-10 items-center gap-1 text-xs font-semibold', n > 0 ? 'pr-3' : 'px-3')}>
                        {n > 0 ? `${n} ${o.nombre}` : o.nombre}
                        {n === 0 && <Plus className="size-3.5" aria-hidden />}
                      </button>
                    </span>
                  )
                })}
              </div>
            </div>
          ))}
          {elegido && (
            <button
              type="button"
              disabled={!!enviando || (elegido.productos.length > 1 && !producto) || !opcionesListas}
              onClick={() => void canjear(elegido)}
              className="h-12 w-full rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-40"
            >
              {enviando ? 'Canjeando…' : elegido.productos.length > 1 && !producto ? 'Elegí qué se lleva' : grupos && faltaGrupo >= 0 ? `Elegí: ${grupos[faltaGrupo].nombre.toLowerCase()}` : `Canjear ${elegido.nombre.toLowerCase()} por ${elegido.estrellitas} estrellitas`}
            </button>
          )}
          <p className="text-[11px] text-[#7d6c64]">No se carga en Fudo: el sistema descuenta del stock de Fudo lo que se entrega.</p>
        </div>
      )}
    </section>
  )
}
