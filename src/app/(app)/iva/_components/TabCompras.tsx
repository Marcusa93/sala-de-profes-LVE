'use client'

import { useMemo, useState } from 'react'
import { toast } from 'sonner'
import { Plus, Search, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { daCredito, esNotaCredito } from '@/lib/iva/reglas'
import type { Comprobante, PeriodoIva } from '@/lib/iva/tipos'
import { BOTON_SUAVE, enviarIva, fechaCorta, nroComprobante, pesos, TARJETA } from './formato'
import { NotaDebitoForm } from './NotaDebitoForm'

// ---------------------------------------------------------------------------
// Compras del mes: lo que hay que revisar, los pares anulados, lo cargado a
// mano y la lista completa (con sacar / volver al libro)
// ---------------------------------------------------------------------------

type Filtro = 'todas' | 'credito' | 'sin_credito' | 'fuera'
const FILTROS: { v: Filtro; label: string }[] = [
  { v: 'todas', label: 'Todas' },
  { v: 'credito', label: 'Con crédito' },
  { v: 'sin_credito', label: 'Sin crédito' },
  { v: 'fuera', label: 'Fuera del libro' },
]

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function Etiquetas({ c }: { c: Comprobante }) {
  const e: { t: string; cls: string }[] = []
  if (c.excluido === 'par') e.push({ t: 'Anulada con NC', cls: 'bg-[#f3efe9] text-[#7d6c64]' })
  if (c.excluido === 'cero') e.push({ t: 'En $0', cls: 'bg-[#f3efe9] text-[#7d6c64]' })
  if (c.excluido === 'manual') e.push({ t: 'Sacada a mano', cls: 'bg-[#fdf3e3] text-[#9a6418]' })
  if (!c.excluido && !daCredito(c.tipo, c.tipo_desc)) e.push({ t: 'Sin crédito', cls: 'bg-[#f3efe9] text-[#7d6c64]' })
  if (c.origen === 'manual') e.push({ t: 'A mano', cls: 'bg-[#e8f4f0] text-[#006d5a]' })
  return (
    <>
      {e.map((x) => (
        <span key={x.t} className={cn('rounded-full px-1.5 py-px text-[9.5px] font-bold', x.cls)}>{x.t}</span>
      ))}
    </>
  )
}

function Fila({ c, abierto, onAbrir, acciones }: { c: Comprobante; abierto: boolean; onAbrir: () => void; acciones?: React.ReactNode }) {
  return (
    <li className={cn('rounded-xl px-2.5 py-2', c.excluido ? 'bg-[#faf8f5]' : 'bg-white ring-1 ring-[#f3efe9]')}>
      <button type="button" onClick={onAbrir} className="flex w-full items-start gap-2 text-left">
        <span className="w-10 shrink-0 pt-px text-[11px] tabular-nums text-[#a39e97]">{fechaCorta(c.fecha)}</span>
        <span className="min-w-0 flex-1">
          <span className={cn('block truncate text-[12.5px] font-semibold', c.excluido ? 'text-[#a39e97] line-through' : 'text-[#3d2c24]')}>{c.denominacion ?? c.doc_nro}</span>
          <span className="flex flex-wrap items-center gap-1 text-[10.5px] text-[#7d6c64]">
            {c.tipo_desc} {nroComprobante(c)} <Etiquetas c={c} />
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className="block text-[12px] font-semibold tabular-nums text-[#3d2c24]">{pesos(c.total)}</span>
          <span className="block text-[10.5px] tabular-nums text-[#a39e97]">IVA {pesos(c.iva)}</span>
        </span>
      </button>
      {abierto && acciones && <div className="mt-2 flex flex-wrap gap-1.5 border-t border-[#f3efe9] pt-2">{acciones}</div>}
    </li>
  )
}

const CHICO = 'rounded-full bg-[#f3efe9] px-3 py-1.5 text-[11.5px] font-bold text-[#3d2c24] active:scale-[0.97] disabled:opacity-50'

export function TabCompras({ p, onCambio }: { p: PeriodoIva; onCambio: (p: PeriodoIva) => void }) {
  const [filtro, setFiltro] = useState<Filtro>('todas')
  const [buscar, setBuscar] = useState('')
  const [abierto, setAbierto] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)
  const [nueva, setNueva] = useState(false)
  const porId = useMemo(() => new Map(p.compras.map((c) => [c.id, c])), [p.compras])

  async function accion(id: string, body: Record<string, unknown>, ok: string) {
    setOcupado(true)
    const r = await enviarIva<PeriodoIva>(`/api/iva/comprobantes/${id}`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    setOcupado(false)
    if (!r.ok) return void toast.error(r.error)
    onCambio(r.data)
    toast.success(ok)
  }

  async function borrar(c: Comprobante) {
    if (!window.confirm(`¿Borrar ${c.tipo_desc} ${nroComprobante(c)} de ${c.denominacion}? Se puede volver a cargar.`)) return
    setOcupado(true)
    const r = await enviarIva<PeriodoIva>(`/api/iva/comprobantes/${c.id}`, { method: 'DELETE' })
    setOcupado(false)
    if (!r.ok) return void toast.error(r.error)
    onCambio(r.data)
    toast.success('Borrado')
  }

  const manuales = p.compras.filter((c) => c.origen === 'manual')
  const pares = p.compras.filter((c) => c.excluido === 'par' && c.par_id && esNotaCredito(c.tipo, c.tipo_desc)).map((nc) => ({ nc, f: porId.get(nc.par_id!) })).filter((x) => x.f)

  const lista = useMemo(() => {
    const q = norm(buscar.trim())
    return p.compras.filter((c) => {
      if (filtro === 'credito' && (c.excluido || !daCredito(c.tipo, c.tipo_desc))) return false
      if (filtro === 'sin_credito' && (c.excluido || daCredito(c.tipo, c.tipo_desc))) return false
      if (filtro === 'fuera' && !c.excluido) return false
      if (!q) return true
      return norm(`${c.denominacion ?? ''} ${c.doc_nro} ${c.numero} ${c.tipo_desc}`).includes(q)
    })
  }, [p.compras, filtro, buscar])

  const accionesDe = (c: Comprobante) => (
    <>
      {!c.excluido && (
        <button type="button" className={CHICO} disabled={ocupado} onClick={() => void accion(c.id, { accion: 'excluir' }, 'Sacado del libro')}>
          Sacar del libro
        </button>
      )}
      {(c.excluido === 'manual' || c.excluido === 'cero') && (
        <button type="button" className={CHICO} disabled={ocupado} onClick={() => void accion(c.id, { accion: 'incluir' }, 'Volvió al libro')}>
          Volver al libro
        </button>
      )}
      {c.excluido === 'par' && (
        <button type="button" className={CHICO} disabled={ocupado} onClick={() => void accion(c.id, { accion: 'incluir' }, 'Los dos volvieron al libro')}>
          No es un par
        </button>
      )}
      {c.fijado && c.origen === 'arca' && (
        <button type="button" className={CHICO} disabled={ocupado} onClick={() => void accion(c.id, { accion: 'automatico' }, 'Lo decide la app')}>
          Que lo decida la app
        </button>
      )}
      {c.origen === 'manual' && (
        <button type="button" className={cn(CHICO, 'text-[#c8312c]')} disabled={ocupado} onClick={() => void borrar(c)}>
          Borrar
        </button>
      )}
      {c.cae && <span className="self-center text-[10.5px] text-[#a39e97]">CUIT {c.doc_nro} · CAE {c.cae}</span>}
    </>
  )

  if (!p.compras.length && !nueva) {
    return (
      <section className={TARJETA}>
        <p className="text-[12.5px] text-[#7d6c64]">Todavía no hay compras. Subí Mis Comprobantes Recibidos de ARCA arriba.</p>
        <button type="button" className={BOTON_SUAVE} onClick={() => setNueva(true)}>
          <Plus className="size-4" /> Cargar una nota de débito del banco
        </button>
      </section>
    )
  }

  return (
    <div className="space-y-3">
      {p.posibles.length > 0 && (
        <section className={cn(TARJETA, 'ring-[#f0d9b5]')}>
          <p className="text-[13px] font-bold text-[#3d2c24]">Para revisar</p>
          <p className="text-[11.5px] leading-snug text-[#7d6c64]">
            Notas de crédito casi iguales a una factura del mismo proveedor (diferencia de centavos). Si la NC anula la factura, salen las dos del libro; si es un descuento o una devolución parcial, la NC queda.
          </p>
          <ul className="space-y-2">
            {p.posibles.map((x) => {
              const nc = porId.get(x.nc_id)
              const f = porId.get(x.factura_id)
              if (!nc || !f) return null
              return (
                <li key={x.nc_id} className="space-y-1.5 rounded-xl bg-[#fdf6ea] px-2.5 py-2">
                  <p className="text-[12.5px] font-semibold text-[#3d2c24]">{nc.denominacion}</p>
                  <p className="text-[11.5px] leading-snug text-[#7d6c64]">
                    NC {nroComprobante(nc)} del {fechaCorta(nc.fecha)} por {pesos(nc.total)} · Factura {nroComprobante(f)} del {fechaCorta(f.fecha)} por {pesos(f.total)} · diferencia {pesos(Math.abs(x.diferencia))}
                  </p>
                  <div className="flex flex-wrap gap-1.5">
                    <button type="button" className={cn(CHICO, 'bg-[#006d5a] text-white')} disabled={ocupado} onClick={() => void accion(nc.id, { accion: 'emparejar', con: f.id }, 'Salieron las dos del libro')}>
                      Se anulan: sacar las dos
                    </button>
                    <button type="button" className={CHICO} disabled={ocupado} onClick={() => void accion(nc.id, { accion: 'incluir' }, 'La NC queda en el libro')}>
                      La NC queda
                    </button>
                  </div>
                </li>
              )
            })}
          </ul>
        </section>
      )}

      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Cargadas a mano</p>
        <p className="text-[11.5px] leading-snug text-[#7d6c64]">Las notas de débito de los bancos no están en Mis Comprobantes: salen del resumen bancario (BBVA y Macro, a fin de mes).</p>
        {manuales.length > 0 && (
          <ul className="space-y-1.5">
            {manuales.map((c) => (
              <li key={c.id} className="flex items-center gap-2 rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#f3efe9]">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold text-[#3d2c24]">{c.denominacion}</span>
                  <span className="block text-[10.5px] text-[#7d6c64]">{fechaCorta(c.fecha)} · {c.tipo_desc} {nroComprobante(c)}{c.nota ? ` · ${c.nota}` : ''}</span>
                </span>
                <span className="shrink-0 text-right">
                  <span className="block text-[12px] font-semibold tabular-nums">IVA {pesos(c.iva)}</span>
                  <span className="block text-[10.5px] tabular-nums text-[#a39e97]">total {pesos(c.total)}</span>
                </span>
                <button type="button" aria-label="Borrar" className="shrink-0 rounded-full p-1.5 text-[#c8312c] active:bg-[#fef2f2]" disabled={ocupado} onClick={() => void borrar(c)}>
                  <Trash2 className="size-4" />
                </button>
              </li>
            ))}
            <li className="px-1 text-right text-[11.5px] font-semibold text-[#3d2c24]">IVA cargado a mano: {pesos(manuales.filter((c) => !c.excluido).reduce((s, c) => s + c.iva, 0))}</li>
          </ul>
        )}
        {nueva ? (
          <NotaDebitoForm periodo={p.periodo} onListo={(np) => { onCambio(np); setNueva(false) }} onCancelar={() => setNueva(false)} />
        ) : (
          <button type="button" className={BOTON_SUAVE} onClick={() => setNueva(true)}>
            <Plus className="size-4" /> Cargar una nota de débito del banco
          </button>
        )}
      </section>

      {pares.length > 0 && (
        <details className={TARJETA}>
          <summary className="cursor-pointer text-[13px] font-bold text-[#3d2c24]">
            Anuladas entre sí · {pares.length} {pares.length === 1 ? 'par' : 'pares'} (no entran al libro)
          </summary>
          <p className="text-[11.5px] leading-snug text-[#7d6c64]">Factura y nota de crédito del mismo proveedor por el mismo total. Si alguno no corresponde, «No es un par» los vuelve al libro.</p>
          <ul className="space-y-1.5">
            {pares.map(({ nc, f }) => (
              <li key={nc.id} className="flex items-center gap-2 rounded-xl bg-[#faf8f5] px-2.5 py-2">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold text-[#3d2c24]">{nc.denominacion}</span>
                  <span className="block text-[10.5px] text-[#7d6c64]">
                    Factura {nroComprobante(f!)} ({fechaCorta(f!.fecha)}) ↔ NC {nroComprobante(nc)} ({fechaCorta(nc.fecha)}){nc.fijado ? ' · marcado a mano' : ''}
                  </span>
                </span>
                <span className="shrink-0 text-[12px] font-semibold tabular-nums">{pesos(nc.total)}</span>
                <button type="button" className={CHICO} disabled={ocupado} onClick={() => void accion(nc.id, { accion: 'incluir' }, 'Los dos volvieron al libro')}>
                  No es un par
                </button>
              </li>
            ))}
          </ul>
        </details>
      )}

      <section className={TARJETA}>
        <p className="text-[13px] font-bold text-[#3d2c24]">Todas las compras · {p.compras.length}</p>
        <label className="flex items-center gap-2 rounded-xl border border-[#ebe6df] bg-[#faf8f5] px-3 py-2">
          <Search className="size-4 text-[#a39e97]" />
          <input value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Proveedor, CUIT o número" className="w-full bg-transparent text-sm text-[#3d2c24] outline-none" />
        </label>
        <div className="flex gap-1.5 overflow-x-auto [scrollbar-width:none]">
          {FILTROS.map((f) => (
            <button
              key={f.v}
              type="button"
              onClick={() => setFiltro(f.v)}
              className={cn('shrink-0 rounded-full px-3 py-1.5 text-[11.5px] font-bold', filtro === f.v ? 'bg-[#006d5a] text-white' : 'bg-white text-[#3d2c24] ring-1 ring-[#ebe6df]')}
            >
              {f.label}
            </button>
          ))}
        </div>
        {lista.length === 0 ? (
          <p className="py-2 text-center text-[12px] text-[#a39e97]">No hay compras con ese filtro.</p>
        ) : (
          <ul className="space-y-1.5">
            {lista.map((c) => (
              <Fila key={c.id} c={c} abierto={abierto === c.id} onAbrir={() => setAbierto(abierto === c.id ? null : c.id)} acciones={accionesDe(c)} />
            ))}
          </ul>
        )}
        <p className="text-[10.5px] text-[#a39e97]">Tocá una compra para sacarla del libro o volverla.</p>
      </section>
      {ocupado && <p className="sr-only" aria-live="polite">Guardando…</p>}
    </div>
  )
}
