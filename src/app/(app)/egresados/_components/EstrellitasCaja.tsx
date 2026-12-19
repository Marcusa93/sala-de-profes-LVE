'use client'

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { AlertTriangle, Check, ChevronDown, Gift, Heart, Minus, PackageCheck, Pencil, Plus, RefreshCw, Search, Sparkles, Star, X } from 'lucide-react'
import { AnimatePresence, AnimatedNumber, motion } from '@/components/ui/motion'
import { cn } from '@/lib/utils'
import { errorToast } from '@/lib/toast-helpers'
import { LECHES_CLUB, type Estrellitas, type Ficha, type GustosClub, type ItemKiosco, type SugerenciaKiosco, type VentaParaSumar } from '@/lib/egresados/tipos'
import { fmtFechaHora, postJson } from './util'

// ---------------------------------------------------------------------------
// Caja: estrellitas del socio del Club.
//  · Sumar: se elige la venta cerrada en Fudo (nunca se tipea un monto) y se ve
//    antes cuánto suma; un segundo toque confirma. Cada venta suma una sola vez.
//    Con "Sumar" abierto, las ventas se refrescan solas.
//  · Canjear: El Kiosco en tarjetas; si es un combo se eligen sus opciones de Fudo
//    paso a paso. Al confirmar queda en pantalla el comprobante de qué entregar.
// ---------------------------------------------------------------------------

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`
const multTexto = (m: number) => `x${String(m).replace('.', ',')}`
const NOMBRE_PLAN: Record<string, string> = { gratis: 'Recreo', premium: 'Cuadro de Honor', gold: 'Medalla de Oro' }

type Grupo = { nombre: string; min: number; max: number; opciones: { id: string; nombre: string }[] }
type Stock = { ok: boolean; mensaje: string; producto?: string | null }
type Respuesta = { ficha: Ficha; saldo: number; sumadas?: number; doble?: 'finde' | 'cumple' | null; sorpresa?: number; item?: ItemKiosco; stock?: Stock | null }
type Hecho =
  | { tipo: 'suma'; cantidad: number; saldo: number; doble: 'finde' | 'cumple' | null; monto: number; sorpresa: number }
  | { tipo: 'canje'; entregar: string; opciones: string[]; costo: number; saldo: number; stock: Stock | null }

/** Fecha (AAAA-MM-DD) en Argentina: el día de la venta decide el doble de fin de semana. */
const fechaAr = (iso: string) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }).format(new Date(iso))

/** Mismo cálculo que el servidor (calcularEstrellitas): sirve para mostrar antes cuánto suma. */
function cuantoSuma(est: Estrellitas, monto: number, fechaIso: string) {
  const r = est.reglas
  const base = Math.floor(Math.max(0, monto) / r.pesos_por_estrellita)
  const f = fechaAr(fechaIso)
  const dia = new Date(`${f}T12:00:00Z`).getUTCDay()
  const doble: 'finde' | 'cumple' | null = r.finde_doble && (dia === 0 || dia === 6) ? 'finde' : r.cumple_doble && est.cumple_mes === f.slice(5, 7) ? 'cumple' : null
  return { base, total: Math.floor(base * r.multiplicador * (doble ? 2 : 1)), doble }
}

const normal = (t: string) => t.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().trim()

/**
 * Combo: deja marcadas de entrada las opciones de siempre (su café, su leche, sus
 * medialunas), según lo que más pide y lo que contó. La caja solo confirma o cambia.
 */
function preseleccion(grupos: Grupo[], est: Estrellitas | null): Record<string, number> {
  const favs = (est?.favoritos ?? []).map((f) => normal(f.nombre))
  const leche = est?.gustos?.leche ? normal(est.gustos.leche) : null
  const cuenta: Record<string, number> = {}
  grupos.forEach((g, i) => {
    const esLeche = /leche/i.test(g.nombre)
    let op: { id: string } | undefined
    if (esLeche) op = leche ? g.opciones.find((o) => normal(o.nombre).includes(leche)) : undefined
    else if (g.min > 0) {
      for (const f of favs) {
        op = g.opciones.find((o) => normal(o.nombre) === f || normal(o.nombre).startsWith(f))
        if (op) break
      }
    }
    if (op) cuenta[`${i}|${op.id}`] = esLeche ? 1 : Math.max(1, g.min)
  })
  return cuenta
}

function hace(iso: string, ahora: number) {
  const min = Math.max(0, Math.round((ahora - Date.parse(iso)) / 60_000))
  if (min < 1) return 'recién'
  if (min < 60) return `hace ${min} min`
  const h = Math.floor(min / 60)
  return h < 24 ? `hace ${h} h${min % 60 ? ` ${min % 60} min` : ''}` : fmtFechaHora(iso)
}

function vibrar(p: number | number[]) {
  try {
    navigator.vibrate?.(p)
  } catch {
    /* sin vibración */
  }
}

export function EstrellitasCaja({ ficha, onActualizar, onRegistrado }: { ficha: Ficha; onActualizar: (f: Ficha) => void; onRegistrado?: () => void }) {
  const est = ficha.estrellitas
  const [modo, setModo] = useState<'nada' | 'sumar' | 'canjear'>('nada')
  const [hecho, setHecho] = useState<Hecho | null>(null)
  const [ahora, setAhora] = useState(() => Date.now())

  // --- Sumar ---
  const [ventas, setVentas] = useState<VentaParaSumar[] | null>(null)
  const [cargando, setCargando] = useState(false)
  const [traidasAt, setTraidasAt] = useState<number | null>(null)
  const [venta, setVenta] = useState<VentaParaSumar | null>(null)
  const [verNoSuman, setVerNoSuman] = useState(false)
  const [enviando, setEnviando] = useState(false)

  // --- Canjear ---
  const [elegido, setElegido] = useState<ItemKiosco | null>(null)
  const [producto, setProducto] = useState<string | null>(null)
  const [grupos, setGrupos] = useState<Grupo[] | null>(null)
  const [cuenta, setCuenta] = useState<Record<string, number>>({})
  const [errorOpciones, setErrorOpciones] = useState<string | null>(null)
  const prodElegido = elegido?.productos.find((p) => p.id === producto) ?? null
  // Lo que se nombra en la caja: el producto elegido si había varios; si no, el nombre del premio.
  const nombreEntrega = elegido ? (elegido.productos.length > 1 && prodElegido ? prodElegido.nombre : elegido.nombre) : ''
  const arriba = useRef<HTMLElement>(null)
  const pasos = useRef<HTMLDivElement>(null)

  const traerVentas = useCallback(async (silencioso = false) => {
    if (!silencioso) setCargando(true)
    try {
      const r = await postJson<{ ventas: VentaParaSumar[] }>('/api/egresados/escanear', { accion: 'ventas' })
      setVentas(r.ventas)
      setTraidasAt(Date.now())
      // Si la venta elegida ya sumó (desde otra caja), se suelta.
      setVenta((v) => (v ? (r.ventas.find((x) => x.id === v.id && !x.usada && !x.motivo) ?? null) : null))
    } catch (e) {
      if (!silencioso) errorToast('No se pudieron traer las ventas de Fudo', e)
    } finally {
      if (!silencioso) setCargando(false)
    }
  }, [])

  // Con "Sumar" abierto, las ventas se refrescan solas: la cuenta recién cerrada aparece sin tocar nada.
  useEffect(() => {
    if (modo !== 'sumar') return
    void traerVentas()
    const t = setInterval(() => {
      if (document.visibilityState === 'visible') void traerVentas(true)
    }, 20_000)
    return () => clearInterval(t)
  }, [modo, traerVentas])

  // El comprobante tiene que verse: si la caja quedó scrolleada abajo, se sube.
  useEffect(() => {
    if (hecho) arriba.current?.scrollIntoView({ behavior: 'smooth', block: 'start' })
  }, [hecho])

  // Al elegir un premio, la pantalla baja sola a lo que hay que completar.
  useEffect(() => {
    if (!elegido) return
    const t = setTimeout(() => pasos.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }), 350)
    return () => clearTimeout(t)
  }, [elegido?.id, grupos]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    const t = setInterval(() => setAhora(Date.now()), 30_000)
    return () => clearInterval(t)
  }, [])

  useEffect(() => {
    setGrupos(null)
    setCuenta({})
    setErrorOpciones(null)
    if (!prodElegido) return
    let vivo = true
    postJson<{ grupos: Grupo[] }>('/api/egresados/escanear', { accion: 'opciones', producto: prodElegido.id, nombre: prodElegido.nombre })
      .then((r) => {
        if (!vivo) return
        setGrupos(r.grupos)
        setCuenta(preseleccion(r.grupos, est ?? null))
      })
      .catch((e) => vivo && setErrorOpciones(e instanceof Error ? e.message : 'No se pudieron leer las opciones de Fudo.'))
    return () => {
      vivo = false
    }
  }, [prodElegido?.id, prodElegido?.nombre]) // eslint-disable-line react-hooks/exhaustive-deps

  const opcionesTexto = useMemo(() => {
    if (!grupos) return [] as string[]
    return Object.entries(cuenta).map(([k, n]) => {
      const [gi, id] = k.split('|')
      const nombre = grupos[Number(gi)]?.opciones.find((o) => o.id === id)?.nombre ?? ''
      return n > 1 ? `${n} ${nombre}` : nombre
    })
  }, [cuenta, grupos])

  if (!est || !est.reglas.activo || !ficha.puede_consumir) return null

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

  function elegirItem(it: ItemKiosco) {
    if (elegido?.id === it.id) return
    setElegido(it)
    setProducto(it.productos.length === 1 ? it.productos[0].id : null)
  }

  /** Desde una sugerencia: abre Canjear con el premio y su producto ya elegidos. */
  function ofrecer(sug: SugerenciaKiosco) {
    const it = est?.kiosco.find((k) => k.id === sug.item_id)
    if (!it) return
    setHecho(null)
    setVenta(null)
    setModo('canjear')
    setElegido(it)
    setProducto(sug.producto_id && it.productos.some((p) => p.id === sug.producto_id) ? sug.producto_id : it.productos.length === 1 ? it.productos[0].id : null)
  }

  function cambiarModo(m: 'sumar' | 'canjear') {
    setHecho(null)
    setModo((x) => (x === m ? 'nada' : m))
    setVenta(null)
    setElegido(null)
    setProducto(null)
  }

  async function sumar(v: VentaParaSumar) {
    setEnviando(true)
    try {
      const r = await postJson<Respuesta>('/api/egresados/escanear', { accion: 'sumar', pase: ficha.pase, venta: { id: v.id, elegible: v.elegible, fecha: v.fecha } })
      onActualizar(r.ficha)
      vibrar([30, 40, 60])
      setHecho({ tipo: 'suma', cantidad: r.sumadas ?? 0, saldo: r.saldo, doble: r.doble ?? null, monto: v.elegible, sorpresa: r.sorpresa ?? 0 })
      setModo('nada')
      setVenta(null)
      setVentas(null)
    } catch (e) {
      errorToast('No se pudieron sumar', e)
      void traerVentas(true)
    } finally {
      setEnviando(false)
    }
  }

  async function canjear(it: ItemKiosco) {
    setEnviando(true)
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
      onRegistrado?.() // el canje aparece ya en Consumos
      vibrar(r.stock && !r.stock.ok ? [80, 60, 80] : [30, 40, 60])
      setHecho({ tipo: 'canje', entregar: nombreEntrega || it.nombre, opciones: opcionesTexto, costo: it.estrellitas, saldo: r.saldo, stock: r.stock ?? null })
      setModo('nada')
      setElegido(null)
      setProducto(null)
    } catch (e) {
      errorToast('No se pudo canjear', e)
    } finally {
      setEnviando(false)
    }
  }

  const reglas = est.reglas
  const hoy = cuantoSuma(est, reglas.pesos_por_estrellita, new Date().toISOString())
  const alcanzan = est.kiosco.filter((k) => k.estrellitas <= est.saldo)
  const proximo = [...est.kiosco].filter((k) => k.estrellitas > est.saldo).sort((a, b) => a.estrellitas - b.estrellitas)[0] ?? null
  const suman = (ventas ?? []).filter((v) => !v.usada && !v.motivo).sort((a, b) => Date.parse(b.fecha) - Date.parse(a.fecha))
  const noSuman = (ventas ?? []).filter((v) => v.usada || v.motivo)
  const ultimaQueSuma = suman[0]?.id ?? null
  const previa = venta ? cuantoSuma(est, venta.elegible, venta.fecha) : null
  // Cuánto tendría que gastar hoy para llegar al próximo premio (mismo redondeo que el servidor).
  const factorHoy = reglas.multiplicador * (hoy.doble ? 2 : 1)
  const gastarParaProximo = (() => {
    if (!proximo) return 0
    const faltan = proximo.estrellitas - est.saldo
    let base = Math.max(1, Math.ceil(faltan / factorHoy))
    while (Math.floor(base * factorHoy) < faltan) base++
    return base * reglas.pesos_por_estrellita
  })()
  const primerNombre = ficha.nombre.split(' ')[0]

  return (
    <section ref={arriba} aria-label="Estrellitas" className="overflow-hidden rounded-3xl bg-white shadow-[0_8px_30px_-12px_rgba(61,44,36,0.35)] ring-1 ring-[#f3dc9a]">
      {/* --- Tarjeta de saldo --- */}
      <div className="relative overflow-hidden bg-gradient-to-br from-[#ffe27a] via-[#f7c325] to-[#e9a400] px-4 pb-4 pt-3.5 text-[#3d2c24]">
        <Constelacion />
        <div className="relative flex items-start justify-between gap-2">
          <p className="text-[11px] font-black uppercase tracking-[0.18em] text-[#5c4208]">Estrellitas</p>
          <span className="rounded-full bg-[#3d2c24] px-2.5 py-1 text-[10px] font-bold text-[#ffe27a]">
            {NOMBRE_PLAN[reglas.plan] ?? reglas.plan}
            {reglas.multiplicador !== 1 ? ` · ${multTexto(reglas.multiplicador)}` : ''}
          </span>
        </div>
        <div className="relative mt-1 flex items-end gap-2">
          <motion.div key={est.saldo} initial={{ rotate: -30, scale: 0.6 }} animate={{ rotate: 0, scale: 1 }} transition={{ type: 'spring', stiffness: 260, damping: 14 }}>
            <Star className="mb-1.5 size-9 fill-white text-white drop-shadow-[0_2px_6px_rgba(138,84,16,0.45)]" aria-hidden />
          </motion.div>
          <p className="text-[44px] font-black leading-none tracking-tight tabular-nums" aria-live="polite">
            <AnimatedNumber value={est.saldo} />
          </p>
          <p className="mb-1.5 text-xs font-bold text-[#5c4208]">disponibles</p>
        </div>

        {proximo ? (
          <div className="relative mt-3">
            <div className="flex items-baseline justify-between gap-2 text-[11px] font-semibold text-[#5c4208]">
              <span>
                Le faltan <b className="text-[#3d2c24]">{proximo.estrellitas - est.saldo}</b> para {proximo.nombre.toLowerCase()}
              </span>
              <span className="tabular-nums">
                {est.saldo}/{proximo.estrellitas}
              </span>
            </div>
            <div className="mt-1 h-2 overflow-hidden rounded-full bg-[#3d2c24]/15">
              <motion.div
                className="h-full rounded-full bg-[#3d2c24]"
                initial={{ width: 0 }}
                animate={{ width: `${Math.min(100, (est.saldo / proximo.estrellitas) * 100)}%` }}
                transition={{ duration: 0.9, ease: [0.25, 0.46, 0.45, 0.94] }}
              />
            </div>
            <p className="mt-1 text-[10.5px] text-[#5c4208]">
              Con una compra de {pesos(gastarParaProximo)} hoy, llega.
            </p>
          </div>
        ) : est.kiosco.length > 0 ? (
          <p className="relative mt-2 text-[11px] font-semibold text-[#5c4208]">Le alcanza para cualquier premio de El Kiosco.</p>
        ) : null}

        <div className="relative mt-2.5 flex flex-wrap gap-1.5">
          {hoy.doble && (
            <span className="flex items-center gap-1 rounded-full bg-[#c2413d] px-2.5 py-1 text-[10.5px] font-black uppercase tracking-wide text-white shadow-sm">
              <Sparkles className="size-3" aria-hidden /> Hoy suma doble {hoy.doble === 'finde' ? '(finde)' : '(cumple)'}
            </span>
          )}
          {alcanzan.length > 0 && (
            <span className="rounded-full bg-white/70 px-2.5 py-1 text-[10.5px] font-bold text-[#3d2c24]">
              Puede canjear {alcanzan.length === 1 ? alcanzan[0].nombre.toLowerCase() : `${alcanzan.length} premios`}
            </span>
          )}
          {est.proximo_vence && (
            <span className="rounded-full bg-white/70 px-2.5 py-1 text-[10.5px] font-bold text-[#8a3b10]">
              Vencen {est.proximo_vence.cantidad} el {est.proximo_vence.fecha.slice(8, 10)}/{est.proximo_vence.fecha.slice(5, 7)}
            </span>
          )}
        </div>
      </div>

      <div className="space-y-3 bg-[#fffcf3] p-3">
        {/* --- Lo que acaba de pasar: queda a la vista hasta que se toca Listo --- */}
        <AnimatePresence mode="wait">
          {hecho && <Comprobante key={`${hecho.tipo}-${hecho.saldo}`} hecho={hecho} nombre={primerNombre} onListo={() => setHecho(null)} />}
        </AnimatePresence>

        {/* --- Lo que le gusta y qué ofrecerle --- */}
        {!hecho && modo === 'nada' && <Ofrecele est={est} nombre={primerNombre} pase={ficha.pase} onOfrecer={ofrecer} onActualizar={onActualizar} />}

        {/* --- Sumar / Canjear --- */}
        <div className="grid grid-cols-2 gap-2" role="tablist" aria-label="Qué hacer con las estrellitas">
          <BotonModo activo={modo === 'sumar'} onClick={() => cambiarModo('sumar')} icono={<Star className="size-5" aria-hidden />} titulo="Sumar" sub="De su cuenta en Fudo" />
          <BotonModo
            activo={modo === 'canjear'}
            onClick={() => cambiarModo('canjear')}
            icono={<Gift className="size-5" aria-hidden />}
            titulo="Canjear"
            sub={alcanzan.length ? `${alcanzan.length} disponible${alcanzan.length === 1 ? '' : 's'}` : 'El Kiosco'}
            aviso={alcanzan.length > 0}
          />
        </div>

        <AnimatePresence mode="wait" initial={false}>
          {modo === 'sumar' && (
            <motion.div key="sumar" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }} className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-[11px] font-bold uppercase tracking-wider text-[#7d6c64]">¿Cuál es su cuenta?</p>
                <button type="button" onClick={() => void traerVentas()} disabled={cargando} className="flex h-9 items-center gap-1.5 rounded-lg px-2 text-[11px] font-semibold text-[#006d5a]">
                  <RefreshCw className={cn('size-3.5', cargando && 'animate-spin')} aria-hidden />
                  {traidasAt ? `Al día · ${hace(new Date(traidasAt).toISOString(), ahora)}` : 'Actualizar'}
                </button>
              </div>

              {cargando && !ventas && (
                <div className="space-y-1.5" aria-label="Trayendo ventas de Fudo">
                  {[0, 1, 2].map((i) => (
                    <div key={i} className="h-[62px] animate-pulse rounded-2xl bg-[#f3eee6]" />
                  ))}
                </div>
              )}
              {ventas && suman.length === 0 && (
                <div className="rounded-2xl border-2 border-dashed border-[#ebe6df] px-3 py-4 text-center">
                  <p className="text-sm font-bold text-[#3d2c24]">Todavía no hay cuentas cerradas para sumar</p>
                  <p className="mt-0.5 text-xs text-[#7d6c64]">Cerrá la cuenta en Fudo: aparece sola en unos segundos.</p>
                </div>
              )}

              <ul className="max-h-[22rem] space-y-1.5 overflow-y-auto pr-0.5">
                {suman.map((v) => {
                  const c = cuantoSuma(est, v.elegible, v.fecha)
                  const sel = venta?.id === v.id
                  return (
                    <li key={v.id}>
                      <button
                        type="button"
                        disabled={enviando || c.total <= 0}
                        aria-pressed={sel}
                        onClick={() => setVenta(sel ? null : v)}
                        className={cn(
                          'flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left ring-1 transition-all active:scale-[0.99] disabled:opacity-50',
                          sel ? 'bg-[#3d2c24] text-white shadow-lg ring-[#3d2c24]' : 'bg-white ring-[#ebe6df] hover:ring-[#d9cfc2]',
                        )}
                      >
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <span className={cn('text-base font-black tabular-nums', sel ? 'text-white' : 'text-[#3d2c24]')}>{pesos(v.total)}</span>
                            {v.id === ultimaQueSuma && (
                              <span className={cn('rounded-full px-1.5 py-0.5 text-[9.5px] font-black uppercase', sel ? 'bg-white/20 text-white' : 'bg-[#e8f5f1] text-[#005938]')}>Última</span>
                            )}
                          </span>
                          <span className={cn('block truncate text-[11px]', sel ? 'text-white/75' : 'text-[#7d6c64]')}>
                            {hace(v.fecha, ahora)} · {v.tipo}
                            {v.mesa ? ` · mesa ${v.mesa}` : ''}
                            {v.cliente ? ` · ${v.cliente}` : ''}
                            {v.medios.length ? ` · ${v.medios.join(', ')}` : ''}
                          </span>
                          {v.elegible < v.total && <span className={cn('block text-[10.5px] font-semibold', sel ? 'text-[#ffe27a]' : 'text-[#8a5410]')}>Suma sobre {pesos(v.elegible)}</span>}
                        </span>
                        <span className={cn('flex shrink-0 flex-col items-end rounded-xl px-2.5 py-1', sel ? 'bg-[#f7c325] text-[#3d2c24]' : 'bg-[#fff3c4] text-[#8a5410]')}>
                          <span className="flex items-center gap-0.5 text-base font-black tabular-nums">
                            +{c.total}
                            <Star className="size-3.5 fill-current" aria-hidden />
                          </span>
                          {c.doble && <span className="text-[9px] font-black uppercase">doble</span>}
                        </span>
                      </button>
                    </li>
                  )
                })}
              </ul>

              {noSuman.length > 0 && (
                <div>
                  <button type="button" onClick={() => setVerNoSuman(!verNoSuman)} aria-expanded={verNoSuman} className="flex h-9 items-center gap-1 text-[11px] font-semibold text-[#7d6c64]">
                    <ChevronDown className={cn('size-3.5 transition-transform', verNoSuman && 'rotate-180')} aria-hidden />
                    {noSuman.length} {noSuman.length === 1 ? 'venta que no suma' : 'ventas que no suman'}
                  </button>
                  {verNoSuman && (
                    <ul className="space-y-1">
                      {noSuman.map((v) => (
                        <li key={v.id} className="flex items-center justify-between gap-2 rounded-xl bg-[#f6f3ee] px-3 py-1.5 text-[11px] text-[#7d6c64]">
                          <span className="truncate">
                            {pesos(v.total)} · {hace(v.fecha, ahora)} · {v.tipo}
                          </span>
                          <span className="shrink-0 font-semibold">{v.usada ? 'Ya sumó' : v.motivo}</span>
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              <AnimatePresence>
                {venta && previa && (
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    className="sticky bottom-2 z-10 space-y-1.5 rounded-2xl bg-white p-2 shadow-[0_10px_30px_-8px_rgba(0,0,0,0.3)] ring-1 ring-[#ebe6df]"
                  >
                    <p className="px-1 text-[11px] text-[#7d6c64]">
                      {pesos(venta.elegible)} → {previa.base} estrellita{previa.base === 1 ? '' : 's'}
                      {reglas.multiplicador !== 1 ? `, ${multTexto(reglas.multiplicador)} por su plan` : ''}
                      {previa.doble ? `, x2 por ${previa.doble === 'finde' ? 'fin de semana' : 'su cumpleaños'}` : ''}
                    </p>
                    <button
                      type="button"
                      disabled={enviando}
                      onClick={() => void sumar(venta)}
                      className="flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#006d5a] text-base font-black text-white shadow-md transition active:scale-[0.98] disabled:opacity-50"
                    >
                      {enviando ? (
                        'Sumando…'
                      ) : (
                        <>
                          <Star className="size-5 fill-[#ffe27a] text-[#ffe27a]" aria-hidden />
                          Sumar +{previa.total} a {primerNombre}
                        </>
                      )}
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <p className="text-[10.5px] leading-snug text-[#a39e97]">
                Suma 1 cada {pesos(reglas.pesos_por_estrellita)}. No suman PedidosYa, delivery ni lo pagado con &quot;Club LVE&quot;. Cada venta suma una sola vez y se verifica en Fudo.
              </p>
            </motion.div>
          )}

          {modo === 'canjear' && (
            <motion.div key="canjear" initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} exit={{ opacity: 0, y: -6 }} transition={{ duration: 0.2 }} className="space-y-3">
              {est.kiosco.length === 0 && <p className="text-xs text-[#7d6c64]">El Kiosco está vacío.</p>}
              <ul className="grid grid-cols-2 gap-2">
                {[...est.kiosco]
                  .sort((a, b) => Number(b.estrellitas <= est.saldo) - Number(a.estrellitas <= est.saldo) || a.estrellitas - b.estrellitas)
                  .map((it) => {
                    const alcanza = est.saldo >= it.estrellitas
                    const sel = elegido?.id === it.id
                    return (
                      <li key={it.id}>
                        <button
                          type="button"
                          disabled={!alcanza || enviando}
                          aria-pressed={sel}
                          onClick={() => elegirItem(it)}
                          className={cn(
                            'relative flex h-full min-h-[104px] w-full flex-col justify-between rounded-2xl p-3 text-left ring-1 transition-all active:scale-[0.98]',
                            sel ? 'bg-[#3d2c24] text-white shadow-lg ring-[#3d2c24]' : alcanza ? 'bg-white ring-[#ebe6df] hover:ring-[#f2b705]' : 'bg-[#f6f3ee] ring-transparent',
                          )}
                        >
                          {sel && (
                            <span className="absolute right-2 top-2 flex size-5 items-center justify-center rounded-full bg-[#f7c325]">
                              <Check className="size-3.5 text-[#3d2c24]" strokeWidth={3} aria-hidden />
                            </span>
                          )}
                          <span className="pr-5">
                            <span className={cn('block text-sm font-black leading-tight', sel ? 'text-white' : alcanza ? 'text-[#3d2c24]' : 'text-[#a39e97]')}>{it.nombre}</span>
                            {it.descripcion && <span className={cn('mt-0.5 line-clamp-2 block text-[10.5px] leading-snug', sel ? 'text-white/70' : 'text-[#7d6c64]')}>{it.descripcion}</span>}
                          </span>
                          <span className="mt-2 block">
                            <span className={cn('flex items-center gap-1 text-sm font-black tabular-nums', sel ? 'text-[#ffe27a]' : alcanza ? 'text-[#8a5410]' : 'text-[#a39e97]')}>
                              <Star className="size-3.5 fill-current" aria-hidden /> {it.estrellitas}
                            </span>
                            {!alcanza && (
                              <>
                                <span className="mt-1 block h-1.5 overflow-hidden rounded-full bg-[#e6dfd4]">
                                  <span className="block h-full rounded-full bg-[#f2b705]" style={{ width: `${Math.min(100, (est.saldo / it.estrellitas) * 100)}%` }} />
                                </span>
                                <span className="mt-0.5 block text-[10px] font-semibold text-[#a39e97]">faltan {it.estrellitas - est.saldo}</span>
                              </>
                            )}
                          </span>
                        </button>
                      </li>
                    )
                  })}
              </ul>

              <div ref={pasos} aria-hidden className="h-0 scroll-mt-3" />
              {elegido && elegido.productos.length === 0 && (
                <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#c2413d]">Este premio no tiene productos de la carta: no va a descontar stock. Avisale a un socio.</p>
              )}

              {elegido && elegido.productos.length > 1 && (
                <Paso n={1} titulo="¿Qué se lleva?" listo={!!producto}>
                  <div className="flex flex-wrap gap-2">
                    {elegido.productos.map((p) => (
                      <Opcion key={p.id} activo={producto === p.id} onClick={() => setProducto(p.id)}>
                        {p.nombre}
                      </Opcion>
                    ))}
                  </div>
                </Paso>
              )}

              {prodElegido && errorOpciones && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#c2413d]">{errorOpciones}</p>}
              {prodElegido && grupos === null && !errorOpciones && <div className="h-20 animate-pulse rounded-2xl bg-[#f3eee6]" aria-label="Leyendo las opciones en Fudo" />}
              {grupos?.map((g, i) => (
                <Paso
                  key={`${g.nombre}-${i}`}
                  n={(elegido && elegido.productos.length > 1 ? 2 : 1) + i}
                  titulo={g.nombre}
                  ayuda={g.min === g.max ? `Elegí ${g.min}` : g.min > 0 ? `De ${g.min} a ${g.max}` : `Opcional · hasta ${g.max}`}
                  listo={totalGrupo(i) >= g.min && (g.min > 0 || totalGrupo(i) > 0)}
                  falta={totalGrupo(i) < g.min}
                >
                  <div className="flex flex-wrap gap-2">
                    {g.opciones.map((o) => {
                      const n = cuenta[`${i}|${o.id}`] ?? 0
                      return g.max === 1 ? (
                        <Opcion key={o.id} activo={n > 0} onClick={() => tocar(i, o.id, n > 0 ? -1 : 1)}>
                          {o.nombre}
                        </Opcion>
                      ) : (
                        <span key={o.id} className={cn('flex h-11 items-center rounded-xl ring-1 transition-colors', n > 0 ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}>
                          {n > 0 && (
                            <button type="button" aria-label={`Una ${o.nombre} menos`} onClick={() => tocar(i, o.id, -1)} className="flex size-11 items-center justify-center">
                              <Minus className="size-4" aria-hidden />
                            </button>
                          )}
                          <button type="button" onClick={() => tocar(i, o.id, 1)} className={cn('flex h-11 items-center gap-1.5 text-xs font-bold', n > 0 ? 'pr-3' : 'px-3')}>
                            {n > 0 && <span className="flex size-5 items-center justify-center rounded-full bg-[#f7c325] text-[11px] font-black text-[#3d2c24]">{n}</span>}
                            {o.nombre}
                            {n === 0 && <Plus className="size-3.5" aria-hidden />}
                          </button>
                        </span>
                      )
                    })}
                  </div>
                </Paso>
              ))}

              <AnimatePresence>
                {elegido && (
                  <motion.div
                    initial={{ opacity: 0, y: 12 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: 12 }}
                    className="sticky bottom-2 z-10 space-y-1.5 rounded-2xl bg-white p-2 shadow-[0_10px_30px_-8px_rgba(0,0,0,0.3)] ring-1 ring-[#ebe6df]"
                  >
                    <div className="flex items-center justify-between gap-2 px-1 text-[11px] text-[#7d6c64]">
                      <span className="min-w-0 truncate">
                        <b className="text-[#3d2c24]">{nombreEntrega}</b>
                        {opcionesTexto.length ? ` · ${opcionesTexto.join(', ')}` : ''}
                      </span>
                      <span className="shrink-0 tabular-nums">
                        {est.saldo} → <b className="text-[#3d2c24]">{est.saldo - elegido.estrellitas}</b>
                      </span>
                    </div>
                    <button
                      type="button"
                      disabled={enviando || (elegido.productos.length > 1 && !producto) || !opcionesListas}
                      onClick={() => void canjear(elegido)}
                      className="flex h-14 w-full items-center justify-center gap-2 rounded-xl bg-[#006d5a] text-base font-black text-white shadow-md transition active:scale-[0.98] disabled:bg-[#b9c9c3] disabled:shadow-none"
                    >
                      {enviando ? (
                        'Canjeando…'
                      ) : elegido.productos.length > 1 && !producto ? (
                        'Elegí qué se lleva'
                      ) : grupos && faltaGrupo >= 0 ? (
                        `Falta ${grupos[faltaGrupo].min - totalGrupo(faltaGrupo)} en ${grupos[faltaGrupo].nombre.toLowerCase()}`
                      ) : prodElegido && grupos === null && !errorOpciones ? (
                        'Leyendo opciones…'
                      ) : (
                        <>
                          <Gift className="size-5" aria-hidden />
                          Canjear por {elegido.estrellitas}
                          <Star className="size-4 fill-[#ffe27a] text-[#ffe27a]" aria-hidden />
                        </>
                      )}
                    </button>
                  </motion.div>
                )}
              </AnimatePresence>

              <p className="text-[10.5px] leading-snug text-[#a39e97]">No se carga en Fudo: el sistema descuenta del stock de Fudo lo que se entrega, opción por opción.</p>
            </motion.div>
          )}
        </AnimatePresence>
      </div>
    </section>
  )
}

// --- Piezas -----------------------------------------------------------------------------

function BotonModo({ activo, onClick, icono, titulo, sub, aviso }: { activo: boolean; onClick: () => void; icono: ReactNode; titulo: string; sub: string; aviso?: boolean }) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={activo}
      onClick={onClick}
      className={cn(
        'relative flex h-16 items-center gap-2.5 rounded-2xl px-3 text-left ring-1 transition-all active:scale-[0.98]',
        activo ? 'bg-[#3d2c24] text-white shadow-lg ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df] hover:ring-[#d9cfc2]',
      )}
    >
      <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', activo ? 'bg-[#f7c325] text-[#3d2c24]' : 'bg-[#fff3c4] text-[#8a5410]')}>{icono}</span>
      <span className="min-w-0">
        <span className="block text-sm font-black">{titulo}</span>
        <span className={cn('block truncate text-[10.5px]', activo ? 'text-white/70' : 'text-[#7d6c64]')}>{sub}</span>
      </span>
      {aviso && !activo && <span className="absolute right-2 top-2 size-2 animate-pulse rounded-full bg-[#c2413d]" aria-hidden />}
    </button>
  )
}

function Opcion({ activo, onClick, children }: { activo: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button
      type="button"
      aria-pressed={activo}
      onClick={onClick}
      className={cn(
        'h-11 rounded-xl px-3.5 text-xs font-bold ring-1 transition-all active:scale-[0.97]',
        activo ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df] hover:ring-[#d9cfc2]',
      )}
    >
      {children}
    </button>
  )
}

function Paso({ n, titulo, ayuda, listo, falta, children }: { n: number; titulo: string; ayuda?: string; listo: boolean; falta?: boolean; children: ReactNode }) {
  return (
    <div className={cn('space-y-2 rounded-2xl bg-white p-3 ring-1 transition-colors', falta ? 'ring-[#f3dc9a]' : 'ring-[#ebe6df]')}>
      <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
        <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-full text-[10.5px] font-black', listo ? 'bg-[#006d5a] text-white' : 'bg-[#f3eee6] text-[#7d6c64]')}>
          {listo ? <Check className="size-3" strokeWidth={3} aria-hidden /> : n}
        </span>
        <span className="text-xs font-black text-[#3d2c24]">{titulo}</span>
        {ayuda && <span className={cn('text-[10.5px] font-semibold', falta ? 'text-[#c2413d]' : 'text-[#a39e97]')}>· {ayuda}</span>}
      </p>
      {children}
    </div>
  )
}

/** Lo que se acaba de hacer, grande: en la caja, con ruido, un toast se pierde. */
function Comprobante({ hecho, nombre, onListo }: { hecho: Hecho; nombre: string; onListo: () => void }) {
  if (hecho.tipo === 'suma') {
    return (
      <motion.div
        initial={{ opacity: 0, scale: 0.94 }}
        animate={{ opacity: 1, scale: 1 }}
        exit={{ opacity: 0, scale: 0.96 }}
        transition={{ type: 'spring', stiffness: 300, damping: 22 }}
        className="relative overflow-hidden rounded-2xl bg-[#3d2c24] p-4 text-center text-white"
        role="status"
      >
        <Lluvia />
        <p className="relative text-[11px] font-bold uppercase tracking-[0.18em] text-[#ffe27a]">{hecho.doble ? `¡Doble ${hecho.doble === 'finde' ? 'de finde' : 'de cumple'}!` : 'Sumadas'}</p>
        <motion.p
          initial={{ scale: 0.4 }}
          animate={{ scale: 1 }}
          transition={{ type: 'spring', stiffness: 260, damping: 12, delay: 0.05 }}
          className="relative mt-1 flex items-center justify-center gap-1.5 text-5xl font-black tabular-nums"
        >
          +{hecho.cantidad}
          <Star className="size-9 fill-[#f7c325] text-[#f7c325]" aria-hidden />
        </motion.p>
        <p className="relative mt-1 text-sm">
          {nombre} sumó por {pesos(hecho.monto)}. Ahora tiene <b className="text-[#ffe27a]">{hecho.saldo}</b>.
        </p>
        {hecho.sorpresa > 0 && (
          <motion.p
            initial={{ opacity: 0, y: 8, rotate: -2 }}
            animate={{ opacity: 1, y: 0, rotate: -2 }}
            transition={{ delay: 0.5, type: 'spring', stiffness: 240, damping: 14 }}
            className="relative mx-auto mt-3 w-fit rounded-xl bg-[#f7c325] px-3 py-1.5 text-sm font-black text-[#3d2c24] shadow"
          >
            ¡Sorpresa! +{hecho.sorpresa} de regalo. Contáselo a {nombre} 🎁
          </motion.p>
        )}
        <button type="button" onClick={onListo} className="relative mt-3 h-11 w-full rounded-xl bg-white/10 text-sm font-bold text-white ring-1 ring-white/20">
          Listo
        </button>
      </motion.div>
    )
  }
  const mal = hecho.stock && !hecho.stock.ok
  return (
    <motion.div
      initial={{ opacity: 0, y: -8, scale: 0.96 }}
      animate={{ opacity: 1, y: 0, scale: 1 }}
      exit={{ opacity: 0, scale: 0.96 }}
      transition={{ type: 'spring', stiffness: 300, damping: 22 }}
      className="overflow-hidden rounded-2xl bg-white shadow-lg ring-2 ring-[#006d5a]"
      role="status"
    >
      <div className="flex items-center gap-2 bg-[#006d5a] px-3 py-2 text-white">
        <PackageCheck className="size-5 shrink-0" aria-hidden />
        <p className="text-xs font-black uppercase tracking-wider">Entregar a {nombre}</p>
        <span className="ml-auto flex items-center gap-0.5 text-xs font-bold tabular-nums">
          −{hecho.costo} <Star className="size-3 fill-current" aria-hidden />
        </span>
      </div>
      <div className="border-b-2 border-dashed border-[#ebe6df] px-4 py-3">
        <p className="text-xl font-black leading-tight text-[#3d2c24]">{hecho.entregar}</p>
        {hecho.opciones.length > 0 && (
          <ul className="mt-1.5 space-y-0.5">
            {hecho.opciones.map((o) => (
              <li key={o} className="flex items-center gap-1.5 text-sm font-semibold text-[#3d2c24]">
                <span className="size-1.5 rounded-full bg-[#f2b705]" aria-hidden /> {o}
              </li>
            ))}
          </ul>
        )}
      </div>
      <div className="space-y-2 px-4 py-3">
        {mal ? (
          <p className="flex gap-1.5 rounded-xl bg-[#fef2f2] px-2.5 py-2 text-xs font-semibold text-[#c2413d]">
            <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
            <span>{hecho.stock?.mensaje} Quedó en la auditoría.</span>
          </p>
        ) : (
          <p className="flex items-center gap-1.5 text-xs font-semibold text-[#005938]">
            <Check className="size-3.5" strokeWidth={3} aria-hidden /> Ya se descontó del stock de Fudo. No lo cargues en Fudo.
          </p>
        )}
        <p className="text-xs text-[#7d6c64]">
          Le quedan <b className="text-[#3d2c24]">{hecho.saldo}</b> estrellitas.
        </p>
        <button type="button" onClick={onListo} className="h-12 w-full rounded-xl bg-[#3d2c24] text-sm font-black text-white transition active:scale-[0.98]">
          Entregado
        </button>
      </div>
    </motion.div>
  )
}

/** Estrellas de fondo de la tarjeta. */
function Constelacion() {
  const puntos = [
    [82, 18, 14, 0.35],
    [92, 58, 9, 0.3],
    [70, 72, 6, 0.25],
    [60, 10, 7, 0.2],
    [96, 86, 12, 0.22],
  ] as const
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {puntos.map(([x, y, s, o], i) => (
        <motion.span
          key={i}
          className="absolute"
          style={{ left: `${x}%`, top: `${y}%`, opacity: o }}
          animate={{ rotate: [0, 12, 0], scale: [1, 1.12, 1] }}
          transition={{ duration: 4 + i, repeat: Infinity, ease: 'easeInOut' }}
        >
          <Star className="fill-white text-white" style={{ width: s * 2, height: s * 2 }} />
        </motion.span>
      ))}
    </div>
  )
}

/** Estrellitas que caen al sumar. */
function Lluvia() {
  return (
    <div className="pointer-events-none absolute inset-0" aria-hidden>
      {Array.from({ length: 12 }, (_, i) => (
        <motion.span
          key={i}
          className="absolute"
          style={{ left: `${(i * 37) % 100}%`, top: -16 }}
          initial={{ y: 0, opacity: 0, rotate: 0 }}
          animate={{ y: 220, opacity: [0, 1, 1, 0], rotate: 180 }}
          transition={{ duration: 1.4 + (i % 4) * 0.2, delay: (i % 6) * 0.08, ease: 'easeIn' }}
        >
          <Star className="size-3 fill-[#f7c325] text-[#f7c325]" />
        </motion.span>
      ))}
    </div>
  )
}

/**
 * Lo que le gusta (lo que más pide en Fudo y lo que contó) y las ofertas de El Kiosco
 * armadas con eso: la caja se lo ofrece sin tener que preguntar.
 */
function Ofrecele({
  est, nombre, pase, onOfrecer, onActualizar,
}: {
  est: Estrellitas
  nombre: string
  pase: string
  onOfrecer: (s: SugerenciaKiosco) => void
  onActualizar: (f: Ficha) => void
}) {
  const [editando, setEditando] = useState(false)
  const sugerencias = est.sugerencias ?? []
  const favoritos = est.favoritos ?? []
  const g = est.gustos
  const conGustos = !!g && (g.favoritos.length > 0 || !!g.leche || !!g.dulce_salado || !!g.nota)
  if (!sugerencias.length && !favoritos.length && !g) return null
  return (
    <div className="space-y-2">
      {sugerencias.length > 0 && (
        <div className="space-y-1.5">
          <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-[#7d6c64]">
            <Sparkles className="size-3.5 text-[#e9a400]" aria-hidden /> Ofrecele a {nombre}
          </p>
          {sugerencias.map((sg) => {
            const puede = sg.faltan <= 0
            return (
              <motion.button
                key={sg.item_id}
                type="button"
                initial={{ opacity: 0, x: -6 }}
                animate={{ opacity: 1, x: 0 }}
                onClick={() => puede && onOfrecer(sg)}
                disabled={!puede}
                className={cn(
                  'flex w-full items-center gap-3 rounded-2xl px-3 py-2.5 text-left ring-1 transition active:scale-[0.99]',
                  puede ? 'bg-[#e8f5f1] ring-[#b7dccf] hover:ring-[#006d5a]' : 'cursor-default bg-white ring-[#ebe6df]',
                )}
              >
                <span className={cn('flex size-9 shrink-0 items-center justify-center rounded-xl', puede ? 'bg-[#006d5a] text-white' : 'bg-[#fff3c4] text-[#8a5410]')}>
                  {puede ? <Gift className="size-4" aria-hidden /> : <Star className="size-4 fill-current" aria-hidden />}
                </span>
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-bold leading-snug text-[#3d2c24]">{sg.texto.replace(/\btu\b/, 'su').replace(/^Te faltan/, 'Le faltan').replace(/^Ya podés/, 'Ya puede')}</span>
                  <span className="block text-[11px] text-[#7d6c64]">
                    {[
                      sg.motivo ? sg.motivo.replace('pediste', 'pidió').replace('tus gustos', 'sus gustos') : null,
                      sg.producto ? sg.item : null,
                      puede ? null : 'ofrecéselo con su próxima compra',
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                  </span>
                </span>
                {puede && <span className="shrink-0 rounded-lg bg-[#006d5a] px-2.5 py-1.5 text-[11px] font-black text-white">Canjear</span>}
                {!puede && (
                  <span className="shrink-0 text-right text-[11px] font-black tabular-nums text-[#8a5410]">
                    {est.saldo}/{sg.estrellitas}
                  </span>
                )}
              </motion.button>
            )
          })}
        </div>
      )}

      <div className="flex items-start gap-2 rounded-2xl bg-white px-3 py-2 ring-1 ring-[#ebe6df]">
        <Heart className="mt-0.5 size-4 shrink-0 fill-[#f5c2c0] text-[#c2413d]" aria-hidden />
        <div className="min-w-0 flex-1 text-[11.5px] leading-snug text-[#3d2c24]">
          {favoritos.length > 0 ? (
            <p>
              <span className="font-bold">Suele pedir:</span> {favoritos.slice(0, 4).map((f) => (f.veces > 1 && !f.elegido ? `${f.nombre} (${f.veces})` : f.nombre)).join(' · ')}
            </p>
          ) : (
            <p className="text-[#7d6c64]">Todavía no sabemos qué le gusta.</p>
          )}
          {g && (g.leche || g.dulce_salado) && (
            <p className="text-[#7d6c64]">
              {g.leche ? `Leche ${g.leche.toLowerCase()}` : ''}
              {g.leche && g.dulce_salado ? ' · ' : ''}
              {g.dulce_salado ? `Prefiere ${g.dulce_salado === 'los dos' ? 'dulce y salado' : g.dulce_salado}` : ''}
            </p>
          )}
          {g?.nota && <p className="italic text-[#7d6c64]">“{g.nota}”</p>}
        </div>
        <button type="button" onClick={() => setEditando(!editando)} className="flex h-8 shrink-0 items-center gap-1 rounded-lg px-2 text-[11px] font-bold text-[#006d5a]">
          <Pencil className="size-3" aria-hidden /> {conGustos ? 'Gustos' : 'Anotar'}
        </button>
      </div>

      <AnimatePresence>
        {editando && (
          <EditorGustos
            inicial={g ?? null}
            pase={pase}
            onCerrar={() => setEditando(false)}
            onGuardado={(f) => {
              onActualizar(f)
              setEditando(false)
            }}
          />
        )}
      </AnimatePresence>
    </div>
  )
}

/** Lo que cuenta el socio en el mostrador: favoritos de la carta, leche, dulce o salado, nota. */
function EditorGustos({ inicial, pase, onCerrar, onGuardado }: { inicial: GustosClub | null; pase: string; onCerrar: () => void; onGuardado: (f: Ficha) => void }) {
  const [carta, setCarta] = useState<{ id: string; nombre: string; categoria: string }[] | null>(null)
  const [q, setQ] = useState('')
  const [favs, setFavs] = useState<{ id: string; nombre: string }[]>(inicial?.favoritos ?? [])
  const [leche, setLeche] = useState<GustosClub['leche']>(inicial?.leche ?? null)
  const [ds, setDs] = useState<GustosClub['dulce_salado']>(inicial?.dulce_salado ?? null)
  const [nota, setNota] = useState(inicial?.nota ?? '')
  const [guardando, setGuardando] = useState(false)

  useEffect(() => {
    postJson<{ carta: { id: string; nombre: string; categoria: string }[] }>('/api/egresados/escanear', { accion: 'carta_gustos' })
      .then((r) => setCarta(r.carta))
      .catch((e) => errorToast('No se pudo leer la carta', e))
  }, [])

  const norm = (t: string) => t.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
  const resultados = q.trim().length >= 2 && carta ? carta.filter((c) => norm(c.nombre).includes(norm(q.trim())) && !favs.some((f) => f.id === c.id)).slice(0, 8) : []

  async function guardar() {
    setGuardando(true)
    try {
      const r = await postJson<{ ficha: Ficha }>('/api/egresados/escanear', { accion: 'gustos', pase, favoritos: favs.map((f) => f.id), leche, dulce_salado: ds, nota })
      onGuardado(r.ficha)
    } catch (e) {
      errorToast('No se pudieron guardar los gustos', e)
    } finally {
      setGuardando(false)
    }
  }

  const chip = (activo: boolean) =>
    cn('h-9 rounded-xl px-3 text-[11.5px] font-bold ring-1 transition active:scale-[0.97]', activo ? 'bg-[#3d2c24] text-white ring-[#3d2c24]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')

  return (
    <motion.div initial={{ opacity: 0, height: 0 }} animate={{ opacity: 1, height: 'auto' }} exit={{ opacity: 0, height: 0 }} className="overflow-hidden">
      <div className="space-y-3 rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#7d6c64]">Lo que le gusta de la carta</p>
          <div className="flex flex-wrap gap-1.5">
            {favs.map((f) => (
              <span key={f.id} className="flex h-9 items-center gap-1 rounded-xl bg-[#3d2c24] pl-3 text-[11.5px] font-bold text-white">
                {f.nombre}
                <button type="button" aria-label={`Quitar ${f.nombre}`} onClick={() => setFavs(favs.filter((x) => x.id !== f.id))} className="flex size-9 items-center justify-center">
                  <X className="size-3.5" aria-hidden />
                </button>
              </span>
            ))}
          </div>
          <label className="relative mt-1.5 block">
            <span className="sr-only">Buscar en la carta</span>
            <Search className="pointer-events-none absolute left-3 top-3 size-4 text-[#a39e97]" aria-hidden />
            <input
              value={q}
              onChange={(e) => setQ(e.target.value)}
              placeholder={carta ? 'Buscar en la carta (ej. cortado, tostado)' : 'Cargando la carta…'}
              className="h-10 w-full rounded-xl bg-[#faf8f5] pl-9 pr-3 text-sm text-[#3d2c24] ring-1 ring-[#ebe6df] outline-none focus:ring-[#006d5a]"
            />
          </label>
          {resultados.length > 0 && (
            <ul className="mt-1 max-h-44 overflow-y-auto rounded-xl ring-1 ring-[#ebe6df]">
              {resultados.map((r) => (
                <li key={r.id}>
                  <button
                    type="button"
                    onClick={() => {
                      if (favs.length < 12) setFavs([...favs, { id: r.id, nombre: r.nombre }])
                      setQ('')
                    }}
                    className="flex min-h-10 w-full items-center justify-between gap-2 px-3 text-left text-xs hover:bg-[#faf8f5]"
                  >
                    <span className="font-semibold text-[#3d2c24]">{r.nombre}</span>
                    <span className="text-[10px] text-[#a39e97]">{r.categoria}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#7d6c64]">Leche</p>
          <div className="flex flex-wrap gap-1.5">
            {LECHES_CLUB.map((l) => (
              <button key={l} type="button" aria-pressed={leche === l} onClick={() => setLeche(leche === l ? null : l)} className={chip(leche === l)}>
                {l}
              </button>
            ))}
          </div>
        </div>
        <div>
          <p className="mb-1.5 text-[11px] font-bold uppercase tracking-wider text-[#7d6c64]">¿Dulce o salado?</p>
          <div className="flex flex-wrap gap-1.5">
            {(['dulce', 'salado', 'los dos'] as const).map((d) => (
              <button key={d} type="button" aria-pressed={ds === d} onClick={() => setDs(ds === d ? null : d)} className={chip(ds === d)}>
                {d === 'los dos' ? 'Los dos' : d[0].toUpperCase() + d.slice(1)}
              </button>
            ))}
          </div>
        </div>
        <label className="block">
          <span className="mb-1.5 block text-[11px] font-bold uppercase tracking-wider text-[#7d6c64]">Nota</span>
          <input
            value={nota}
            onChange={(e) => setNota(e.target.value.slice(0, 240))}
            placeholder="Ej. el cortado bien caliente, sin azúcar"
            className="h-10 w-full rounded-xl bg-[#faf8f5] px-3 text-sm text-[#3d2c24] ring-1 ring-[#ebe6df] outline-none focus:ring-[#006d5a]"
          />
        </label>
        <div className="grid grid-cols-2 gap-2">
          <button type="button" onClick={onCerrar} className="h-11 rounded-xl text-sm font-bold text-[#7d6c64] ring-1 ring-[#ebe6df]">
            Cancelar
          </button>
          <button type="button" disabled={guardando} onClick={() => void guardar()} className="h-11 rounded-xl bg-[#006d5a] text-sm font-black text-white disabled:opacity-50">
            {guardando ? 'Guardando…' : 'Guardar gustos'}
          </button>
        </div>
      </div>
    </motion.div>
  )
}
