'use client'

import { useEffect, useState } from 'react'
import useSWR from 'swr'
import { Pencil, Plus, Star, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { apiFetcher } from '@/lib/swr/fetchers'
import { errorToast, successToast } from '@/lib/toast-helpers'
import { LoadingState } from '@/components/ui/LoadingState'
import { NOMBRE_MOV_ESTRELLITAS, type ConfigEstrellitas, type EgresadoStaff, type ItemKiosco, type PanelEstrellitas, type PlanId } from '@/lib/egresados/tipos'
import { Campo, INPUT, Interruptor, Seccion } from '../../tienda/_components/campos'
import { fmtFechaHora, postJson } from './util'
import { usePregunta } from './Pregunta'

// ---------------------------------------------------------------------------
// Gestión de las Estrellitas (puntos del Club) y El Kiosco.
// Socio: reglas y Kiosco. Socio y encargado: regalar estrellitas y anular.
// ---------------------------------------------------------------------------

const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`
const NOMBRE_PLAN: Record<PlanId, string> = { gratis: 'Recreo', premium: 'Cuadro de Honor', gold: 'Medalla de Oro' }
const MOTIVOS = [
  { texto: 'Trajo a un amigo que se sumó al Club', cantidad: 50 },
  { texto: 'Historia en Instagram etiquetando a LVE', cantidad: 20 },
]

export function Estrellitas({ lista, esSocio }: { lista: EgresadoStaff[]; esSocio: boolean }) {
  const { data, error, mutate } = useSWR<PanelEstrellitas>('/api/egresados/estrellitas', apiFetcher, { shouldRetryOnError: false })
  const { preguntar, ventana } = usePregunta()
  if (error) return <p className="rounded-2xl bg-[#fdf6ec] p-4 text-sm text-[#8a5410] ring-1 ring-[#f3dc9a]">{error.message}</p>
  if (!data) return <LoadingState />
  const t = data.totales

  return (
    <div className="space-y-3">
      {ventana}
      <div className="grid grid-cols-2 gap-2">
        <Dato titulo="Sin canjear" valor={t.vivas.toLocaleString('es-AR')} nota={`Se le deben a los socios: ${pesos(t.pasivo_carta)} de carta, unos ${pesos(t.pasivo_costo)} de costo`} destacado />
        <Dato titulo="Entregadas" valor={t.emitidas.toLocaleString('es-AR')} nota="Compras, bienvenidas y regalos" />
        <Dato titulo="Canjeadas" valor={t.canjeadas.toLocaleString('es-AR')} nota={`${pesos(t.canjeado_carta)} de carta en El Kiosco`} />
        <Dato titulo="Vencidas" valor={t.vencidas.toLocaleString('es-AR')} nota={`1 estrellita vale ~${pesos(t.valor_carta)} de carta`} />
      </div>

      <Reglas data={data} esSocio={esSocio} onCambio={() => void mutate()} />
      <Kiosco items={data.kiosco} esSocio={esSocio} preguntar={preguntar} onCambio={() => void mutate()} />
      <Regalar lista={lista} onCambio={() => void mutate()} />

      <section className="rounded-2xl bg-white p-3 ring-1 ring-[#ebe6df]">
        <p className="mb-1 text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">Últimos movimientos</p>
        {data.ultimos.length === 0 ? (
          <p className="py-2 text-xs text-[#7d6c64]">Todavía no hay movimientos.</p>
        ) : (
          <ul className="divide-y divide-[#f5f0ea] text-xs">
            {data.ultimos.map((m) => (
              <li key={m.id} className={cn('flex items-center gap-2 py-1.5', m.anulado && 'opacity-50')}>
                <span className="min-w-0 flex-1">
                  <span className="block text-[#3d2c24]">
                    <strong>{m.egresado}</strong> · {NOMBRE_MOV_ESTRELLITAS[m.tipo]}
                    {m.detalle ? ` · ${m.detalle}` : ''}
                    {m.anulado ? ' (anulado)' : ''}
                  </span>
                  <span className="block text-[11px] text-[#7d6c64]">
                    {fmtFechaHora(m.created_at)}
                    {m.registrado_por ? ` · ${m.registrado_por}` : ''}
                  </span>
                </span>
                <span className={cn('shrink-0 font-black', m.cantidad > 0 ? 'text-[#006d5a]' : 'text-[#8a5410]')}>
                  {m.cantidad > 0 ? `+${m.cantidad}` : m.cantidad}
                </span>
                {!m.anulado && ['compra', 'extra', 'bienvenida'].includes(m.tipo) && (
                  <button
                    type="button"
                    onClick={async () => {
                      const si = await preguntar({
                        titulo: `¿Anular estas ${m.cantidad} estrellitas de ${m.egresado}?`,
                        descripcion: m.tipo === 'compra' ? 'La venta queda libre para sumarla a quien corresponde. Si ya gastó parte, se le descuenta lo que le quede.' : 'Se le descuentan de su saldo.',
                        confirmar: 'Anular',
                        variante: 'peligro',
                      })
                      if (si === null) return
                      try {
                        await postJson('/api/egresados/estrellitas', { accion: 'anular', id: m.id })
                        successToast('Anulado')
                        void mutate()
                      } catch (e) {
                        errorToast('No se pudo anular', e)
                      }
                    }}
                    className="h-9 shrink-0 rounded-lg px-2 text-[11px] font-semibold text-[#c2413d]"
                  >
                    Anular
                  </button>
                )}
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function Dato({ titulo, valor, nota, destacado }: { titulo: string; valor: string; nota: string; destacado?: boolean }) {
  return (
    <div className={cn('rounded-2xl p-3 ring-1', destacado ? 'bg-[#fff8e1] ring-[#f3dc9a]' : 'bg-white ring-[#ebe6df]')}>
      <p className="text-[11px] font-semibold uppercase tracking-wider text-[#7d6c64]">{titulo}</p>
      <p className="flex items-center gap-1 text-xl font-black text-[#3d2c24]">
        <Star className="size-4 fill-[#f2b705] text-[#f2b705]" aria-hidden />
        {valor}
      </p>
      <p className="text-[11px] leading-snug text-[#7d6c64]">{nota}</p>
    </div>
  )
}

function Reglas({ data, esSocio, onCambio }: { data: PanelEstrellitas; esSocio: boolean; onCambio: () => void }) {
  const [c, setC] = useState<ConfigEstrellitas>(data.config)
  const [m, setM] = useState<Record<PlanId, string>>(() => ({
    gratis: String(data.multiplicadores.gratis).replace('.', ','),
    premium: String(data.multiplicadores.premium).replace('.', ','),
    gold: String(data.multiplicadores.gold).replace('.', ','),
  }))
  const [guardando, setGuardando] = useState(false)
  useEffect(() => setC(data.config), [data.config])
  const n = (v: string) => Number(v.replace(',', '.'))

  async function guardar() {
    setGuardando(true)
    try {
      await postJson('/api/egresados/estrellitas', {
        accion: 'config',
        ...c,
        multiplicadores: { gratis: n(m.gratis), premium: n(m.premium), gold: n(m.gold) },
      })
      successToast('Reglas guardadas')
      onCambio()
    } catch (e) {
      errorToast('No se pudo guardar', e)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Seccion
      titulo="Reglas de las estrellitas"
      resumen={`${c.activo ? '' : 'PAUSADAS · '}1 cada ${pesos(c.pesos_por_estrellita)} · ${c.bienvenida} de bienvenida · vencen a los ${c.vence_meses} meses`}
      alerta={!c.activo}
      que="Se ganan al pagar, eligiendo la venta de Fudo desde la caja. No suman PedidosYa, delivery ni lo pagado con Club LVE. El doble de fin de semana y el de cumpleaños no se suman entre sí."
    >
      <fieldset disabled={!esSocio} className="space-y-3">
        <Interruptor activo={c.activo} onChange={(v) => setC({ ...c, activo: v })} label="Estrellitas activas" descripcion="Pausadas: no se suman ni se canjean, y no se ven en la libreta." />
        <div className="grid grid-cols-3 gap-2">
          <Campo label="$ por estrellita">{(id) => <input id={id} inputMode="numeric" className={INPUT} value={c.pesos_por_estrellita} onChange={(e) => setC({ ...c, pesos_por_estrellita: Number(e.target.value.replace(/\D/g, '')) || 0 })} />}</Campo>
          <Campo label="Bienvenida">{(id) => <input id={id} inputMode="numeric" className={INPUT} value={c.bienvenida} onChange={(e) => setC({ ...c, bienvenida: Number(e.target.value.replace(/\D/g, '')) || 0 })} />}</Campo>
          <Campo label="Vencen (meses)">{(id) => <input id={id} inputMode="numeric" className={INPUT} value={c.vence_meses} onChange={(e) => setC({ ...c, vence_meses: Number(e.target.value.replace(/\D/g, '')) || 0 })} />}</Campo>
        </div>
        <div className="grid grid-cols-3 gap-2">
          {(['gratis', 'premium', 'gold'] as const).map((p) => (
            <Campo key={p} label={`x ${NOMBRE_PLAN[p]}`}>
              {(id) => <input id={id} inputMode="decimal" className={INPUT} value={m[p]} onChange={(e) => setM({ ...m, [p]: e.target.value.replace(/[^\d,.]/g, '') })} />}
            </Campo>
          ))}
        </div>
        <Interruptor activo={c.finde_doble} onChange={(v) => setC({ ...c, finde_doble: v })} label="Doble el fin de semana" descripcion="Sábados y domingos, los días con menos ventas." />
        <Interruptor activo={c.cumple_doble} onChange={(v) => setC({ ...c, cumple_doble: v })} label="Doble en el mes del cumpleaños" />
        {esSocio && (
          <button type="button" disabled={guardando} onClick={() => void guardar()} className="h-11 w-full rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-40">
            {guardando ? 'Guardando…' : 'Guardar reglas'}
          </button>
        )}
      </fieldset>
      {!esSocio && <p className="text-[11px] text-[#7d6c64]">Las reglas las cambia un socio.</p>}
    </Seccion>
  )
}

const VACIO: Omit<ItemKiosco, 'id'> & { id?: string } = { nombre: '', descripcion: '', estrellitas: 50, precio_ref: 0, orden: 0, activo: true }

function Kiosco({
  items, esSocio, preguntar, onCambio,
}: {
  items: ItemKiosco[]
  esSocio: boolean
  preguntar: ReturnType<typeof usePregunta>['preguntar']
  onCambio: () => void
}) {
  const [edit, setEdit] = useState<(Omit<ItemKiosco, 'id'> & { id?: string }) | null>(null)
  const [guardando, setGuardando] = useState(false)

  async function guardar() {
    if (!edit) return
    setGuardando(true)
    try {
      await postJson('/api/egresados/estrellitas', { accion: 'item', ...edit })
      successToast('Guardado en El Kiosco')
      setEdit(null)
      onCambio()
    } catch (e) {
      errorToast('No se pudo guardar', e)
    } finally {
      setGuardando(false)
    }
  }

  const activos = items.filter((i) => i.activo)
  return (
    <Seccion
      titulo="El Kiosco"
      resumen={`${activos.length} ${activos.length === 1 ? 'producto' : 'productos'} para canjear`}
      que="Conviene poner productos de costo bajo que suelen traer otra compra (el café trae la medialuna). El precio de carta sirve para medir cuánto cuesta el programa: apuntá a unos $50 de carta por estrellita."
    >
      <ul className="space-y-1.5">
        {items.map((it) => (
          <li key={it.id} className={cn('flex items-center gap-2 rounded-xl bg-[#faf8f5] px-3 py-2', !it.activo && 'opacity-50')}>
            <span className="min-w-0 flex-1">
              <span className="block text-sm font-bold text-[#3d2c24]">
                {it.nombre}
                {!it.activo && ' (oculto)'}
              </span>
              <span className="block text-[11px] text-[#7d6c64]">
                {it.estrellitas} estrellitas
                {it.precio_ref > 0 ? ` · carta ${pesos(it.precio_ref)} · ${pesos(it.precio_ref / it.estrellitas)} por estrellita` : ''}
              </span>
            </span>
            {esSocio && (
              <>
                <button type="button" aria-label={`Editar ${it.nombre}`} onClick={() => setEdit({ ...it })} className="flex size-10 items-center justify-center rounded-lg text-[#7d6c64]">
                  <Pencil className="size-4" aria-hidden />
                </button>
                <button
                  type="button"
                  aria-label={`Sacar ${it.nombre}`}
                  onClick={async () => {
                    const si = await preguntar({ titulo: `¿Sacar ${it.nombre} de El Kiosco?`, descripcion: 'Los canjes que ya se hicieron quedan registrados.', confirmar: 'Sacar', variante: 'peligro' })
                    if (si === null) return
                    try {
                      await postJson('/api/egresados/estrellitas', { accion: 'borrar_item', id: it.id })
                      onCambio()
                    } catch (e) {
                      errorToast('No se pudo sacar', e)
                    }
                  }}
                  className="flex size-10 items-center justify-center rounded-lg text-[#c2413d]"
                >
                  <Trash2 className="size-4" aria-hidden />
                </button>
              </>
            )}
          </li>
        ))}
      </ul>
      {esSocio && !edit && (
        <button type="button" onClick={() => setEdit({ ...VACIO, orden: items.length + 1 })} className="flex h-11 w-full items-center justify-center gap-1.5 rounded-xl text-sm font-semibold text-[#006d5a] ring-1 ring-[#ebe6df]">
          <Plus className="size-4" aria-hidden /> Agregar producto
        </button>
      )}
      {edit && (
        <div className="space-y-2 rounded-xl bg-white p-3 ring-1 ring-[#006d5a]/40">
          <Campo label="Nombre">{(id) => <input id={id} className={INPUT} value={edit.nombre} onChange={(e) => setEdit({ ...edit, nombre: e.target.value })} />}</Campo>
          <Campo label="Descripción">{(id) => <input id={id} className={INPUT} value={edit.descripcion} onChange={(e) => setEdit({ ...edit, descripcion: e.target.value })} />}</Campo>
          <div className="grid grid-cols-3 gap-2">
            <Campo label="Estrellitas">{(id) => <input id={id} inputMode="numeric" className={INPUT} value={edit.estrellitas || ''} onChange={(e) => setEdit({ ...edit, estrellitas: Number(e.target.value.replace(/\D/g, '')) || 0 })} />}</Campo>
            <Campo label="Precio carta">{(id) => <input id={id} inputMode="numeric" className={INPUT} value={edit.precio_ref || ''} onChange={(e) => setEdit({ ...edit, precio_ref: Number(e.target.value.replace(/\D/g, '')) || 0 })} />}</Campo>
            <Campo label="Orden">{(id) => <input id={id} inputMode="numeric" className={INPUT} value={edit.orden} onChange={(e) => setEdit({ ...edit, orden: Number(e.target.value.replace(/\D/g, '')) || 0 })} />}</Campo>
          </div>
          {edit.precio_ref > 0 && edit.estrellitas > 0 && (
            <p className="text-[11px] text-[#7d6c64]">
              {pesos(edit.precio_ref / edit.estrellitas)} de carta por estrellita
              {edit.precio_ref / edit.estrellitas > 70 ? ' · sale caro para el local' : edit.precio_ref / edit.estrellitas < 35 ? ' · sale caro para el socio' : ''}
            </p>
          )}
          <Interruptor activo={edit.activo} onChange={(v) => setEdit({ ...edit, activo: v })} label="Visible en El Kiosco" />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" onClick={() => setEdit(null)} className="h-11 rounded-xl text-sm font-semibold text-[#7d6c64] ring-1 ring-[#ebe6df]">
              Cancelar
            </button>
            <button type="button" disabled={guardando} onClick={() => void guardar()} className="h-11 rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-40">
              {guardando ? 'Guardando…' : 'Guardar'}
            </button>
          </div>
        </div>
      )}
    </Seccion>
  )
}

function Regalar({ lista, onCambio }: { lista: EgresadoStaff[]; onCambio: () => void }) {
  const socios = lista.filter((e) => e.tipo === 'egresado' && e.estado !== 'baja').sort((a, b) => a.nombre.localeCompare(b.nombre))
  const [quien, setQuien] = useState('')
  const [cantidad, setCantidad] = useState('')
  const [motivo, setMotivo] = useState('')
  const [guardando, setGuardando] = useState(false)

  async function dar() {
    setGuardando(true)
    try {
      await postJson('/api/egresados/estrellitas', { accion: 'dar', egresado_id: quien, cantidad: Number(cantidad.replace(/[^\d-]/g, '')), motivo })
      successToast('Listo', Number(cantidad) > 0 ? 'Le llega un aviso al celular si los tiene activados.' : undefined)
      setCantidad('')
      setMotivo('')
      onCambio()
    } catch (e) {
      errorToast('No se pudo', e)
    } finally {
      setGuardando(false)
    }
  }

  return (
    <Seccion titulo="Regalar estrellitas" resumen="Amigo que se suma, historia en Instagram o corrección" que="Para premiar algo que no es una compra. Con un número negativo se descuentan (corrección).">
      <Campo label="Socio">
        {(id) => (
          <select id={id} className={INPUT} value={quien} onChange={(e) => setQuien(e.target.value)}>
            <option value="">Elegí a quién</option>
            {socios.map((s) => (
              <option key={s.id} value={s.id}>
                {s.nombre}
              </option>
            ))}
          </select>
        )}
      </Campo>
      <div className="flex flex-wrap gap-2">
        {MOTIVOS.map((m) => (
          <button
            key={m.texto}
            type="button"
            onClick={() => {
              setMotivo(m.texto)
              setCantidad(String(m.cantidad))
            }}
            className={cn('h-10 rounded-xl px-3 text-xs font-semibold ring-1', motivo === m.texto ? 'bg-[#006d5a] text-white ring-[#006d5a]' : 'bg-white text-[#3d2c24] ring-[#ebe6df]')}
          >
            {m.texto} (+{m.cantidad})
          </button>
        ))}
      </div>
      <div className="grid grid-cols-[7rem_1fr] gap-2">
        <Campo label="Cantidad">{(id) => <input id={id} inputMode="numeric" className={INPUT} value={cantidad} onChange={(e) => setCantidad(e.target.value.replace(/[^\d-]/g, ''))} />}</Campo>
        <Campo label="Motivo">{(id) => <input id={id} className={INPUT} value={motivo} onChange={(e) => setMotivo(e.target.value)} />}</Campo>
      </div>
      <button
        type="button"
        disabled={!quien || !cantidad || !motivo.trim() || guardando}
        onClick={() => void dar()}
        className="h-11 w-full rounded-xl bg-[#006d5a] text-sm font-bold text-white disabled:opacity-40"
      >
        {guardando ? 'Guardando…' : 'Dar estrellitas'}
      </button>
    </Seccion>
  )
}
