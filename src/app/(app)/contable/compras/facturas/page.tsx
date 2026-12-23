'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { ChevronDown, ChevronLeft, ChevronRight, FileText, Search, Store } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/LoadingState'
import { NOMBRE_LOCAL, type LocalFudo } from '@/lib/contable/cruce'
import { agruparPorProveedor, filtrarFacturas, loQueFalta, sumarFacturas, type FacturaFudo, type FacturasMes, type FiltroFacturas, type ProveedorFacturas } from '@/lib/contable/facturas'
import { nombrePeriodo, periodoAnterior, periodoSiguiente } from '@/lib/iva/reglas'
import { INPUT, TARJETA, fechaCorta, fetcherIva, pesos } from '../../../iva/_components/formato'
import { Encabezado, Estado } from '../../contabilidad/_components/comun'

// ---------------------------------------------------------------------------
// Contable · Facturas de proveedores de los dos locales (Joaquín, 22 y 23/12)
// ---------------------------------------------------------------------------
// Un botón por local; adentro, los proveedores; adentro de cada uno, sus
// facturas. Sale del Fudo de Santa Fe y del de La 24. Es solo para mirar: se
// carga y se corrige en Fudo.
// ---------------------------------------------------------------------------

/** Al buscar, con pocas facturas se muestran directo, sin tocar cada proveedor */
const POCAS = 15
const mesDeHoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 7)
const LOCALES: LocalFudo[] = ['santa_fe', 'la_24']
const COLOR_LOCAL: Record<LocalFudo, string> = { santa_fe: 'bg-[#e8f4f0] text-[#006d5a]', la_24: 'bg-[#fdf3e3] text-[#9a6418]' }
const chip = (activo: boolean) => cn('shrink-0 rounded-full px-3 py-1.5 text-[12px] font-bold', activo ? 'bg-[#006d5a] text-white' : 'bg-white text-[#3d2c24] ring-1 ring-[#ebe6df]')
const cuantos = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`

const ENCABEZADO = <Encabezado titulo="Facturas de proveedores" subtitulo="Lo cargado en Fudo, de Santa Fe y La 24" icon={FileText} volver="/contable/compras" />

type Que = FiltroFacturas['que']

/** Con «Sin pagar» manda lo que se debe; si no, lo comprado y abajo la deuda */
function Importes({ total, debe, que, grande }: { total: number; debe: number; que: Que; grande?: boolean }) {
  const soloDeuda = que === 'debe'
  return (
    <span className="block shrink-0 text-right">
      <span className={cn('block font-bold tabular-nums', grande ? 'text-[16px]' : 'text-[13px]', soloDeuda ? 'text-[#c8312c]' : 'text-[#3d2c24]')}>{pesos(soloDeuda ? debe : total)}</span>
      {soloDeuda ? (
        total - debe > 0.01 && <span className="block text-[10.5px] tabular-nums text-[#a39e97]">de {pesos(total)}</span>
      ) : (
        <span className={cn('block text-[10.5px] tabular-nums', debe > 0 ? 'text-[#c8312c]' : 'text-[#a39e97]')}>{debe > 0 ? `Sin pagar ${pesos(debe)}` : 'Nada sin pagar'}</span>
      )}
    </span>
  )
}

function Factura({ f }: { f: FacturaFudo }) {
  return (
    <li className="flex items-start gap-2 py-2">
      <div className="min-w-0 flex-1">
        <p className="text-[12px] font-semibold text-[#3d2c24]">{[f.tipo ?? 'Sin comprobante', f.numero].filter(Boolean).join(' ')}</p>
        <p className="text-[10.5px] leading-snug text-[#7d6c64]">{[fechaCorta(f.fecha), f.categoria, `Fudo #${f.id}`].filter(Boolean).join(' · ')}</p>
      </div>
      <div className="shrink-0 text-right">
        <p className="text-[12px] font-bold tabular-nums text-[#3d2c24]">{pesos(f.total)}</p>
        <p className={cn('text-[10.5px] font-semibold', f.estado === 'pagada' ? 'text-[#006d5a]' : f.estado === 'debe' ? 'text-[#c8312c]' : 'text-[#7d6c64]')}>
          {f.estado === 'pagada' ? 'Pagada' : f.estado === 'debe' ? (f.pagado > 0.01 ? `Falta ${pesos(loQueFalta(f))}` : 'Sin pagar') : 'Sin pago cargado'}
        </p>
      </div>
    </li>
  )
}

function Proveedor({ p, que, abierto, alTocar }: { p: ProveedorFacturas; que: Que; abierto: boolean; alTocar: () => void }) {
  return (
    <li>
      <button type="button" aria-expanded={abierto} onClick={alTocar} className={cn('flex w-full items-center gap-2 px-3.5 py-3 text-left active:bg-[#f3efe9]', abierto && 'bg-[#faf8f5]')}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-semibold text-[#3d2c24]">{p.nombre}</span>
          <span className="block text-[10.5px] text-[#a39e97]">{cuantos(p.cantidad, 'compra', 'compras')}</span>
        </span>
        <Importes total={p.total} debe={p.debe} que={que} />
        <ChevronDown className={cn('size-4 shrink-0 text-[#a39e97] transition-transform', abierto && 'rotate-180')} />
      </button>
      {abierto && (
        <ul className="divide-y divide-[#ebe6df] border-t border-[#ebe6df] bg-[#faf8f5] pl-6 pr-[38px]">
          {p.facturas.map((f) => <Factura key={f.id} f={f} />)}
        </ul>
      )}
    </li>
  )
}

export default function FacturasProveedoresPage() {
  const [mesActual] = useState(mesDeHoy)
  const [periodo, setPeriodo] = useState(mesActual)
  const [filtro, setFiltro] = useState<FiltroFacturas>({ que: 'todas', texto: '' })
  // Lo que se tocó: al buscar se abre solo, y tocarlo lo cierra
  const [tocados, setTocados] = useState<ReadonlySet<string>>(new Set())
  const { data, error, isLoading } = useSWR<FacturasMes>(`/api/contable/compras?periodo=${periodo}`, fetcherIva, { revalidateOnFocus: false })

  const buscando = !!filtro.texto.trim()
  const lista = useMemo(() => filtrarFacturas(data?.facturas ?? [], filtro), [data, filtro])
  const porLocal = useMemo(
    () => LOCALES.map((local) => {
      const suyas = lista.filter((f) => f.local === local)
      return { local, ...sumarFacturas(suyas), proveedores: agruparPorProveedor(suyas) }
    }),
    [lista],
  )
  const total = sumarFacturas(lista)

  const tocar = (clave: string) => {
    const nuevos = new Set(tocados)
    if (!nuevos.delete(clave)) nuevos.add(clave)
    setTocados(nuevos)
  }
  const estaAbierto = (clave: string, solo: boolean) => tocados.has(clave) !== solo
  const buscar = (texto: string) => {
    if (!!texto.trim() !== buscando) setTocados(new Set())
    setFiltro({ ...filtro, texto })
  }

  if (error && !data) return <Estado encabezado={ENCABEZADO} cargando={false} error={error} />

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {ENCABEZADO}

      <div className="flex items-center gap-2 rounded-2xl bg-white p-1.5 ring-1 ring-[#ebe6df]">
        <button type="button" aria-label="Mes anterior" className="rounded-xl p-2 text-[#3d2c24] active:bg-[#f3efe9]" onClick={() => setPeriodo(periodoAnterior(periodo))}>
          <ChevronLeft className="size-4" />
        </button>
        <p className="flex-1 text-center text-[14px] font-bold capitalize text-[#3d2c24]">{nombrePeriodo(periodo)}</p>
        <button type="button" aria-label="Mes siguiente" className="rounded-xl p-2 text-[#3d2c24] active:bg-[#f3efe9] disabled:opacity-30" disabled={periodo >= mesActual} onClick={() => setPeriodo(periodoSiguiente(periodo))}>
          <ChevronRight className="size-4" />
        </button>
      </div>

      {isLoading || !data ? (
        <LoadingState message="Leyendo los dos Fudo…" />
      ) : (
        <>
          {data.fudoError && <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[12px] font-semibold text-[#ea504c]">Falta un local: {data.fudoError}. Probá de nuevo en un rato.</p>}
          {data.faltaLa24 && <p className="rounded-xl bg-[#fdf3e3] px-3 py-2.5 text-[12px] font-semibold text-[#9a6418]">El Fudo de La 24 no está conectado en este servidor: se ven solo las de Santa Fe.</p>}

          <section className={TARJETA}>
            <div className="-mx-1 flex gap-1.5 overflow-x-auto px-1 py-0.5 [scrollbar-width:none]">
              {([['todas', 'Todo'], ['facturas', 'Solo facturas'], ['debe', 'Sin pagar']] as const).map(([v, t]) => (
                <button key={v} type="button" aria-pressed={filtro.que === v} className={chip(filtro.que === v)} onClick={() => setFiltro({ ...filtro, que: v })}>{t}</button>
              ))}
            </div>
            <label className="relative block">
              <Search className="pointer-events-none absolute left-3 top-1/2 size-3.5 -translate-y-1/2 text-[#a39e97]" />
              <input className={cn(INPUT, 'pl-8')} aria-label="Buscar" placeholder="Proveedor, número o categoría" value={filtro.texto} onChange={(e) => buscar(e.target.value)} />
            </label>
          </section>

          {porLocal.map((x) => {
            const abierto = x.cantidad > 0 && estaAbierto(x.local, buscando)
            return (
              <section key={x.local} className="overflow-hidden rounded-2xl bg-white ring-1 ring-[#ebe6df]">
                <button type="button" aria-expanded={abierto} disabled={!x.cantidad} onClick={() => tocar(x.local)} className="flex w-full items-center gap-3 px-3.5 py-4 text-left active:bg-[#faf8f5]">
                  <span className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', COLOR_LOCAL[x.local])}><Store className="size-5" /></span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] font-bold text-[#3d2c24]">{NOMBRE_LOCAL[x.local]}</span>
                    <span className="block text-[11px] leading-snug text-[#7d6c64]">
                      {x.cantidad ? (
                        <>
                          <span className="block">{cuantos(x.proveedores.length, 'proveedor', 'proveedores')}</span>
                          <span className="block">{cuantos(x.cantidad, 'compra', 'compras')}</span>
                        </>
                      ) : data.locales.includes(x.local) ? 'Nada con ese filtro' : 'No se pudo leer'}
                    </span>
                  </span>
                  {x.cantidad > 0 && <Importes total={x.total} debe={x.debe} que={filtro.que} grande />}
                  {x.cantidad > 0 && <ChevronDown className={cn('size-4 shrink-0 text-[#7d6c64] transition-transform', abierto && 'rotate-180')} />}
                </button>
                {abierto && (
                  <ul className="divide-y divide-[#f3efe9] border-t border-[#ebe6df]">
                    {x.proveedores.map((p) => (
                      <Proveedor key={p.clave} p={p} que={filtro.que} abierto={estaAbierto(p.clave, buscando && lista.length <= POCAS)} alTocar={() => tocar(p.clave)} />
                    ))}
                  </ul>
                )}
              </section>
            )
          })}

          <div className="flex items-center gap-2 px-3.5">
            <p className="flex-1 text-[12.5px] font-bold text-[#3d2c24]">Los dos locales</p>
            <Importes total={total.total} debe={total.debe} que={filtro.que} />
          </div>
          <p className="px-1 text-[11px] leading-snug text-[#a39e97]">Se cargan y se corrigen en Fudo. El control contra ARCA está en Impositivo › Cruce con Fudo.</p>
        </>
      )}
    </div>
  )
}
