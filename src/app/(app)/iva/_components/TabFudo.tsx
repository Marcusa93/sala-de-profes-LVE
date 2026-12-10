'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { ArrowLeftRight, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/LoadingState'
import { MOTIVO_ES_DE_LA_24, NOMBRE_LOCAL, leerNumeroFudo, type CompraArca, type CruceMes, type Cruzada, type GastoFudo, type Nivel } from '@/lib/contable/cruce'
import type { PeriodoIva } from '@/lib/iva/tipos'
import { aTexto, BOTON, BOTON_SUAVE, enviarIva, fechaCorta, fetcherIva, INPUT, LABEL, leerPlata, nroComprobante, pesos, TARJETA } from './formato'

// ---------------------------------------------------------------------------
// Cruce de las compras del mes: ARCA (Mis Comprobantes Recibidos) ↔ Fudo
// ---------------------------------------------------------------------------
// Pedido de Joaquín (09/12). Lo seguro se une solo (lib/contable/cruce); acá
// se ve lo que falta en Fudo, las facturas A de Fudo que ARCA no muestra (se
// suman al IVA a mano) y lo que tiene que confirmar una persona. Por ahora
// solo el Fudo de Santa Fe: las compras de la 24 salen como «faltan en Fudo».
// ---------------------------------------------------------------------------

type Respuesta = CruceMes | { disponible: false; error: string }

const CHICO = 'rounded-full bg-[#f3efe9] px-3 py-1.5 text-[11.5px] font-bold text-[#3d2c24] active:scale-[0.97] disabled:opacity-50'
const CHICO_VERDE = 'rounded-full bg-[#006d5a] px-3 py-1.5 text-[11.5px] font-bold text-white active:scale-[0.97] disabled:opacity-50'

const COMO: Record<Nivel, string> = {
  numero: 'Mismo número y total',
  numero_monto: 'Mismo número, otro total',
  proveedor: 'Mismo proveedor y total',
  suma: 'Suma de varios gastos',
  monto: 'Mismo total y fecha cercana',
  manual: 'Unida a mano',
}

const ultimoDia = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10)
const suma = (xs: { total: number }[]) => xs.reduce((s, x) => s + x.total, 0)
const claveProv = (g: GastoFudo) => (g.proveedorId ? `${g.local}:${g.proveedorId}` : '')

function LineaCompra({ c, chica }: { c: CompraArca; chica?: boolean }) {
  return (
    <div className="flex items-start gap-2">
      <span className="w-10 shrink-0 pt-px text-[11px] tabular-nums text-[#a39e97]">{fechaCorta(c.fecha)}</span>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate font-semibold text-[#3d2c24]', chica ? 'text-[12px]' : 'text-[12.5px]')}>{c.denominacion ?? c.doc_nro}</span>
        <span className="block text-[10.5px] text-[#7d6c64]">ARCA · {c.tipo_desc} {nroComprobante(c)}</span>
      </span>
      <span className="shrink-0 whitespace-nowrap text-[12px] font-semibold tabular-nums text-[#3d2c24]">{pesos(c.total)}</span>
    </div>
  )
}

function LineaGasto({ g, chica }: { g: GastoFudo; chica?: boolean }) {
  return (
    <div className="flex items-start gap-2">
      <span className="w-10 shrink-0 pt-px text-[11px] tabular-nums text-[#a39e97]">{fechaCorta(g.fecha)}</span>
      <span className="min-w-0 flex-1">
        <span className={cn('block truncate font-semibold text-[#3d2c24]', chica ? 'text-[12px]' : 'text-[12.5px]')}>{g.proveedor ?? 'Sin proveedor'}</span>
        <span className="block truncate text-[10.5px] text-[#7d6c64]">
          Fudo {NOMBRE_LOCAL[g.local]} #{g.id} · {g.tipo ?? 'Sin comprobante'}{g.numero ? ` ${g.numero}` : ''}{g.categoria ? ` · ${g.categoria}` : ''}
        </span>
      </span>
      <span className="shrink-0 whitespace-nowrap text-[12px] font-semibold tabular-nums text-[#3d2c24]">{pesos(g.total)}</span>
    </div>
  )
}

function Seccion({ titulo, cantidad, total, ayuda, abierta, tono, children }: {
  titulo: string
  cantidad: number
  total?: number
  ayuda?: string
  abierta?: boolean
  tono?: 'alerta' | 'ok'
  children: React.ReactNode
}) {
  return (
    <details open={abierta} className={cn(TARJETA, 'group')}>
      <summary className="flex cursor-pointer list-none items-center gap-2">
        <span className={cn('flex h-6 min-w-6 items-center justify-center rounded-full px-1.5 text-[11px] font-bold', cantidad === 0 ? 'bg-[#f3efe9] text-[#a39e97]' : tono === 'alerta' ? 'bg-[#d4943a] text-white' : tono === 'ok' ? 'bg-[#e8f4f0] text-[#006d5a]' : 'bg-[#f3efe9] text-[#3d2c24]')}>
          {cantidad}
        </span>
        <span className="min-w-0 flex-1 text-[13px] font-bold text-[#3d2c24]">{titulo}</span>
        {total != null && cantidad > 0 && <span className="shrink-0 whitespace-nowrap text-[11.5px] font-semibold tabular-nums text-[#7d6c64]">{pesos(total)}</span>}
        <ChevronDown className="size-4 shrink-0 text-[#a39e97] transition-transform group-open:rotate-180" />
      </summary>
      {ayuda && <p className="text-[11.5px] leading-snug text-[#7d6c64]">{ayuda}</p>}
      {cantidad > 0 && children}
    </details>
  )
}

/** Sumar al IVA una factura A cargada en Fudo que ARCA no muestra */
function SumarAlIva({ g, periodo, sugerido, onListo, onCancelar }: {
  g: GastoFudo
  periodo: string
  sugerido: { cuit: string; denominacion: string | null } | undefined
  onListo: (p: PeriodoIva) => void
  onCancelar: () => void
}) {
  const n = leerNumeroFudo(g.numero)
  const [cuit, setCuit] = useState(sugerido?.cuit ?? '')
  const [nombre, setNombre] = useState(sugerido?.denominacion ?? g.proveedor ?? '')
  const [fecha, setFecha] = useState(g.fecha > ultimoDia(periodo) ? ultimoDia(periodo) : g.fecha)
  const [pv, setPv] = useState(String(n.pv ?? ''))
  const [numero, setNumero] = useState(String(n.numero ?? ''))
  const [alicuota, setAlicuota] = useState(21)
  const netoDe = (a: number) => Math.round((g.total / (1 + a / 100)) * 100) / 100
  const [neto, setNeto] = useState(aTexto(netoDe(21)))
  const [iva, setIva] = useState(aTexto(Math.round((g.total - netoDe(21)) * 100) / 100))
  const [guardando, setGuardando] = useState(false)

  function cambiarAlicuota(a: number) {
    setAlicuota(a)
    const nn = netoDe(a)
    setNeto(aTexto(nn))
    setIva(aTexto(Math.round((g.total - nn) * 100) / 100))
  }

  async function guardar() {
    const ne = leerPlata(neto)
    const iv = leerPlata(iva)
    if (ne == null || iv == null) return void toast.error('Completá el neto y el IVA')
    if (cuit.replace(/\D/g, '').length !== 11) return void toast.error('El CUIT tiene que tener 11 números (está en la factura)')
    if (!pv || !numero) return void toast.error('Falta el punto de venta o el número de la factura')
    setGuardando(true)
    const r = await enviarIva<PeriodoIva>(`/api/iva/${periodo}/comprobantes`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        fecha, tipo: 1, punto_venta: Number(pv), numero: Number(numero), cuit, denominacion: nombre, alicuota, neto: ne, iva: iv,
        total: g.total, nota: `Factura A cargada en Fudo (gasto #${g.id}) que no figura en Mis Comprobantes`,
        fudo: { local: g.local, id: g.id },
      }),
    })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success('Sumada al IVA')
    onListo(r.data)
  }

  return (
    <div className="mt-2 space-y-2.5 rounded-xl bg-[#faf8f5] p-3">
      <p className="text-[11.5px] leading-snug text-[#7d6c64]">Revisá con la factura en la mano: el CUIT, el número y el IVA. La app propone el IVA al {String(alicuota).replace('.', ',')}% del total de Fudo.</p>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={LABEL}>CUIT</span>
          <input className={INPUT} inputMode="numeric" value={cuit} onChange={(e) => setCuit(e.target.value)} placeholder="30-12345678-9" />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Nombre</span>
          <input className={INPUT} value={nombre} onChange={(e) => setNombre(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Fecha</span>
          <input type="date" className={INPUT} value={fecha} max={ultimoDia(periodo)} onChange={(e) => setFecha(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Alícuota</span>
          <select className={INPUT} value={alicuota} onChange={(e) => cambiarAlicuota(Number(e.target.value))}>
            {[21, 10.5, 27].map((a) => <option key={a} value={a}>{String(a).replace('.', ',')}%</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Punto de venta</span>
          <input className={INPUT} inputMode="numeric" value={pv} onChange={(e) => setPv(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Número</span>
          <input className={INPUT} inputMode="numeric" value={numero} onChange={(e) => setNumero(e.target.value.replace(/\D/g, ''))} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Neto gravado</span>
          <input className={INPUT} inputMode="decimal" value={neto} onChange={(e) => setNeto(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>IVA</span>
          <input className={INPUT} inputMode="decimal" value={iva} onChange={(e) => setIva(e.target.value)} />
        </label>
      </div>
      <p className="text-[11px] text-[#a39e97]">Total de Fudo: {pesos(g.total)}. Si la factura tiene percepciones, el resto va como «otros».</p>
      <div className="flex gap-2">
        <button type="button" className={BOTON_SUAVE} onClick={onCancelar} disabled={guardando}>Cancelar</button>
        <button type="button" className={BOTON} onClick={() => void guardar()} disabled={guardando}>{guardando ? 'Guardando…' : 'Sumar al IVA'}</button>
      </div>
    </div>
  )
}

export function TabFudo({ periodo, onCambioIva }: { periodo: string; onCambioIva: (p: PeriodoIva) => void }) {
  const { data, error, isLoading, mutate } = useSWR<Respuesta>(`/api/contable/cruce/${periodo}`, fetcherIva, { revalidateOnFocus: false })
  const [abierto, setAbierto] = useState<string | null>(null)
  const [grupo, setGrupo] = useState<string | null>(null)
  const [sumando, setSumando] = useState<string | null>(null)
  const [ocupado, setOcupado] = useState(false)

  const ok = data && data.disponible ? data : null
  const editable = !!ok && !ok.sinTabla

  // Lo que falta en Fudo, por proveedor (de lo que más plata suma a lo que menos)
  const faltanPorProveedor = useMemo(() => {
    const m = new Map<string, { cuit: string; nombre: string; compras: CompraArca[] }>()
    for (const c of ok?.faltanEnFudo ?? []) {
      const x = m.get(c.doc_nro) ?? { cuit: c.doc_nro, nombre: c.denominacion ?? c.doc_nro, compras: [] }
      x.compras.push(c)
      m.set(c.doc_nro, x)
    }
    return [...m.values()].sort((a, b) => suma(b.compras) - suma(a.compras))
  }, [ok?.faltanEnFudo])

  const otrosPorCategoria = useMemo(() => {
    const m = new Map<string, GastoFudo[]>()
    for (const g of ok?.otrosGastos ?? []) m.set(g.categoria ?? 'Sin categoría', [...(m.get(g.categoria ?? 'Sin categoría') ?? []), g])
    return [...m].sort((a, b) => suma(b[1]) - suma(a[1]))
  }, [ok?.otrosGastos])

  async function decidir(body: Record<string, unknown>, mensaje: string) {
    setOcupado(true)
    const r = await enviarIva<{ ok: true }>('/api/contable/cruce', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
    if (r.ok) await mutate()
    setOcupado(false)
    if (!r.ok) return void toast.error(r.error)
    setAbierto(null)
    toast.success(mensaje)
  }
  const gastosDe = (x: Cruzada) => x.gastos.map((g) => ({ local: g.local, id: g.id }))

  if (isLoading && !data) return <LoadingState />
  if (error && !data) return <p className="py-6 text-center text-sm text-[#7d6c64]">{(error as Error).message}</p>
  if (!data) return null
  if (!data.disponible) return <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[12px] font-semibold text-[#ea504c]">{data.error}</p>
  const d = data

  const distintas = d.cruzadas.filter((x) => Math.abs(x.diferencia) > 1)
  const soloSantaFe = !d.locales.includes('la_24')

  return (
    <div className="space-y-3">
      <section className={TARJETA}>
        <div className="flex items-center gap-2">
          <ArrowLeftRight className="size-4 text-[#006d5a]" />
          <h2 className="text-[14px] font-bold text-[#3d2c24]">Compras de ARCA y gastos de Fudo</h2>
        </div>
        <p className="text-[12px] leading-snug text-[#7d6c64]">
          {d.comprasDelMes} comprobantes de ARCA y {d.gastosDelMes} gastos de Fudo
          {' ('}{(Object.entries(d.gastosPorLocal) as [keyof typeof NOMBRE_LOCAL, number][]).map(([l, n]) => `${NOMBRE_LOCAL[l]} ${n}`).join(', ')}{')'}. <b className="text-[#006d5a]">{d.cruzadas.length} cruzan</b>
          {d.posibles.length > 0 && <>, <b className="text-[#9a6418]">{d.posibles.length} para confirmar</b></>}.
        </p>
        {soloSantaFe && (
          <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] leading-snug text-[#9a6418]">
            Todavía no está el Fudo de la 24: sus compras salen en «Faltan en Fudo». Cuando esté, se cruzan solas.
          </p>
        )}
        {d.fudoError && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-[11.5px] font-semibold text-[#ea504c]">Fudo no respondió: {d.fudoError}. Probá de nuevo en un rato.</p>}
        {d.sinTabla && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-[11.5px] font-semibold text-[#ea504c]">Se puede mirar, pero para marcar falta correr la migración 20261220_contable_cruce_fudo.sql.</p>}
        {d.comprasDelMes === 0 && <p className="text-[12px] text-[#7d6c64]">Subí el archivo de Mis Comprobantes Recibidos del mes para cruzarlo.</p>}
      </section>

      {d.posibles.length > 0 && (
        <Seccion titulo="Para confirmar" cantidad={d.posibles.length} tono="alerta" abierta ayuda="La app cree que son la misma compra, pero no está segura. Mirá si es así.">
          <ul className="space-y-2">
            {d.posibles.map((x) => (
              <li key={x.compra.id} className="space-y-1.5 rounded-xl bg-[#faf8f5] p-2.5">
                <LineaCompra c={x.compra} />
                {x.gastos.map((g) => <LineaGasto key={g.id} g={g} chica />)}
                <p className="text-[10.5px] font-semibold text-[#9a6418]">{COMO[x.nivel]}{Math.abs(x.diferencia) > 0.009 ? ` · diferencia de ${pesos(Math.abs(x.diferencia))}` : ''}</p>
                {editable && (
                  <div className="flex gap-1.5">
                    <button type="button" className={CHICO_VERDE} disabled={ocupado} onClick={() => void decidir({ accion: 'unir', comprobante_id: x.compra.id, gastos: gastosDe(x) }, 'Unidas')}>Sí, es esa</button>
                    <button type="button" className={CHICO} disabled={ocupado} onClick={() => void decidir({ accion: 'no_unir', comprobante_id: x.compra.id, gastos: gastosDe(x) }, 'Listo, no se sugiere más')}>No</button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        </Seccion>
      )}

      <Seccion
        titulo="Facturas A en Fudo que no están en ARCA"
        cantidad={d.facturasSinArca.length}
        total={suma(d.facturasSinArca)}
        tono="alerta"
        abierta={d.facturasSinArca.length > 0}
        ayuda="Si de verdad es una factura A de este mes, su IVA se puede computar: sumala al IVA con los datos de la factura. Si no, marcala como revisada."
      >
        <ul className="space-y-1.5">
          {d.facturasSinArca.map((g) => {
            const k = `f:${g.local}:${g.id}`
            return (
              <li key={k} className="rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#f3efe9]">
                <button type="button" className="w-full text-left" onClick={() => setAbierto(abierto === k ? null : k)}>
                  <LineaGasto g={g} />
                </button>
                {abierto === k && sumando !== k && editable && (
                  <div className="mt-2 flex flex-wrap gap-1.5 border-t border-[#f3efe9] pt-2">
                    <button type="button" className={CHICO_VERDE} onClick={() => setSumando(k)}>Sumar al IVA</button>
                    <button type="button" className={CHICO} disabled={ocupado} onClick={() => void decidir({ accion: 'revisado', local: g.local, gasto_id: g.id, motivo: 'No es factura A' }, 'Revisado')}>No es factura A</button>
                    <button type="button" className={CHICO} disabled={ocupado} onClick={() => void decidir({ accion: 'revisado', local: g.local, gasto_id: g.id, motivo: 'Es de otro mes' }, 'Revisado')}>Es de otro mes</button>
                  </div>
                )}
                {sumando === k && (
                  <SumarAlIva
                    g={g}
                    periodo={periodo}
                    sugerido={d.proveedores[claveProv(g)]}
                    onCancelar={() => setSumando(null)}
                    onListo={(p) => { setSumando(null); setAbierto(null); onCambioIva(p); void mutate() }}
                  />
                )}
              </li>
            )
          })}
        </ul>
      </Seccion>

      <Seccion
        titulo="Están en ARCA y faltan en Fudo"
        cantidad={d.faltanEnFudo.length}
        total={suma(d.faltanEnFudo)}
        tono="alerta"
        abierta={d.faltanEnFudo.length > 0 && d.faltanEnFudo.length <= 30}
        ayuda="Facturas a nombre de la empresa que no encontré en Fudo. Tocá una para unirla con un gasto o marcar que no va en Fudo."
      >
        <ul className="space-y-2">
          {faltanPorProveedor.map((p) => (
            <li key={p.cuit} className="rounded-xl bg-[#faf8f5] p-2">
              <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setGrupo(grupo === p.cuit ? null : p.cuit)}>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-bold text-[#3d2c24]">{p.nombre}</span>
                  <span className="block text-[10.5px] text-[#a39e97]">CUIT {p.cuit} · {p.compras.length} {p.compras.length === 1 ? 'comprobante' : 'comprobantes'}</span>
                </span>
                <span className="shrink-0 whitespace-nowrap text-[12px] font-semibold tabular-nums text-[#3d2c24]">{pesos(suma(p.compras))}</span>
                <ChevronDown className={cn('size-4 shrink-0 text-[#a39e97] transition-transform', grupo === p.cuit && 'rotate-180')} />
              </button>
              {grupo === p.cuit && (
                <div className="mt-2 space-y-1.5">
                  {p.compras.map((c) => {
                    const k = `c:${c.id}`
                    const cand = (d.candidatos[c.id] ?? []).map((k) => d.sueltos[k]).filter(Boolean)
                    return (
                      <div key={c.id} className="rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#f3efe9]">
                        <button type="button" className="w-full text-left" onClick={() => setAbierto(abierto === k ? null : k)}>
                          <LineaCompra c={c} chica />
                        </button>
                        {abierto === k && editable && (
                          <div className="mt-2 space-y-2 border-t border-[#f3efe9] pt-2">
                            {cand.length > 0 && (
                              <div className="space-y-1.5">
                                <p className={LABEL}>¿Es alguno de estos gastos de Fudo?</p>
                                {cand.map((g) => (
                                  <div key={g.id} className="space-y-1.5 rounded-lg bg-[#faf8f5] p-2">
                                    <LineaGasto g={g} chica />
                                    <div className="flex justify-end">
                                      <button type="button" className={CHICO_VERDE} disabled={ocupado} onClick={() => void decidir({ accion: 'unir', comprobante_id: c.id, gastos: [{ local: g.local, id: g.id }] }, 'Unidas')}>Es este</button>
                                    </div>
                                  </div>
                                ))}
                              </div>
                            )}
                            <div className="flex flex-wrap gap-1.5">
                              {soloSantaFe && <button type="button" className={CHICO} disabled={ocupado} onClick={() => void decidir({ accion: 'sin_fudo', comprobante_id: c.id, motivo: MOTIVO_ES_DE_LA_24 }, 'Marcada')}>Es de la 24</button>}
                              <button type="button" className={CHICO} disabled={ocupado} onClick={() => void decidir({ accion: 'sin_fudo', comprobante_id: c.id, motivo: 'No se carga en Fudo' }, 'Marcada')}>No va en Fudo</button>
                            </div>
                          </div>
                        )}
                      </div>
                    )
                  })}
                  {editable && (
                    <button
                      type="button"
                      className="w-full rounded-xl py-1.5 text-[11.5px] font-semibold text-[#7d6c64] underline underline-offset-2 disabled:opacity-50"
                      disabled={ocupado}
                      onClick={() => {
                        const motivo = window.prompt(`¿Por qué lo de ${p.nombre} nunca se carga en Fudo? (ej. alquiler, seguro)`, '')
                        if (motivo === null) return
                        void decidir({ accion: 'proveedor_sin_fudo', cuit: p.cuit, motivo: motivo.trim() || 'No se carga en Fudo' }, 'Listo: este proveedor no va en Fudo')
                      }}
                    >
                      Lo de este proveedor nunca se carga en Fudo
                    </button>
                  )}
                </div>
              )}
            </li>
          ))}
        </ul>
      </Seccion>

      {distintas.length > 0 && (
        <Seccion titulo="Cruzan, pero con otro monto" cantidad={distintas.length} ayuda="Es la misma factura, pero en Fudo se cargó otro total. Conviene corregirlo en Fudo.">
          <ul className="space-y-2">
            {distintas.map((x) => (
              <li key={x.compra.id} className="space-y-1.5 rounded-xl bg-[#faf8f5] p-2.5">
                <LineaCompra c={x.compra} />
                {x.gastos.map((g) => <LineaGasto key={g.id} g={g} chica />)}
                <div className="flex items-center gap-2">
                  <p className="flex-1 text-[10.5px] font-semibold text-[#9a6418]">ARCA tiene {pesos(Math.abs(x.diferencia))} {x.diferencia > 0 ? 'más' : 'menos'} que Fudo</p>
                  {editable && <button type="button" className={CHICO} disabled={ocupado} onClick={() => void decidir({ accion: 'no_unir', comprobante_id: x.compra.id, gastos: gastosDe(x) }, 'Separadas')}>No es esa</button>}
                </div>
              </li>
            ))}
          </ul>
        </Seccion>
      )}

      <Seccion titulo="Cruzan bien" cantidad={d.cruzadas.length - distintas.length} total={suma(d.cruzadas.filter((x) => Math.abs(x.diferencia) <= 1).map((x) => x.compra))} tono="ok">
        <ul className="space-y-1.5">
          {d.cruzadas.filter((x) => Math.abs(x.diferencia) <= 1).map((x) => {
            const k = `ok:${x.compra.id}`
            return (
              <li key={x.compra.id} className="rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#f3efe9]">
                <button type="button" className="w-full text-left" onClick={() => setAbierto(abierto === k ? null : k)}>
                  <LineaCompra c={x.compra} chica />
                  <p className="pl-12 text-[10.5px] text-[#006d5a]">✓ {COMO[x.nivel]} · {x.gastos.map((g) => `Fudo ${NOMBRE_LOCAL[g.local]} #${g.id}${g.proveedor ? ` (${g.proveedor})` : ''}`).join(' + ')}</p>
                </button>
                {abierto === k && editable && (
                  <div className="mt-2 border-t border-[#f3efe9] pt-2">
                    <button type="button" className={CHICO} disabled={ocupado} onClick={() => void decidir({ accion: 'no_unir', comprobante_id: x.compra.id, gastos: gastosDe(x) }, 'Separadas')}>No es esa</button>
                  </div>
                )}
              </li>
            )
          })}
        </ul>
      </Seccion>

      <Seccion titulo="En ARCA, pero no van en Fudo" cantidad={d.noVanEnFudo.length} total={suma(d.noVanEnFudo.map((x) => x.compra))} ayuda="Bancos, Payway, PeYa, notas de crédito y lo que se marcó a mano.">
        <ul className="space-y-1.5">
          {d.noVanEnFudo.map((x) => (
            <li key={x.compra.id} className="rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#f3efe9]">
              <LineaCompra c={x.compra} chica />
              <div className="flex items-center gap-2 pl-12">
                <p className="flex-1 text-[10.5px] text-[#7d6c64]">{x.motivo}{x.porProveedor ? ' (todo el proveedor)' : ''}</p>
                {x.decisionId && editable && (
                  <button
                    type="button"
                    className="text-[10.5px] font-semibold text-[#7d6c64] underline underline-offset-2"
                    disabled={ocupado}
                    onClick={() => void decidir({ accion: 'deshacer', id: x.decisionId }, 'Deshecho')}
                  >
                    {x.porProveedor ? 'Deshacer para todo el proveedor' : 'Deshacer'}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      </Seccion>

      <Seccion
        titulo="Gastos de Fudo sin factura en ARCA"
        cantidad={d.otrosGastos.length}
        total={suma(d.otrosGastos)}
        ayuda="Tickets, remitos, sueldos y gastos sin comprobante. No dan crédito de IVA. Si alguno es una factura A cargada sin tipo, se puede sumar al IVA."
      >
        <ul className="space-y-1.5">
          {otrosPorCategoria.map(([cat, gs]) => (
            <li key={cat} className="rounded-xl bg-[#faf8f5] p-2">
              <button type="button" className="flex w-full items-center gap-2 text-left" onClick={() => setGrupo(grupo === `cat:${cat}` ? null : `cat:${cat}`)}>
                <span className="min-w-0 flex-1 truncate text-[12.5px] font-semibold text-[#3d2c24]">{cat} <span className="font-normal text-[#a39e97]">· {gs.length}</span></span>
                <span className="shrink-0 whitespace-nowrap text-[12px] tabular-nums text-[#3d2c24]">{pesos(suma(gs))}</span>
                <ChevronDown className={cn('size-4 shrink-0 text-[#a39e97] transition-transform', grupo === `cat:${cat}` && 'rotate-180')} />
              </button>
              {grupo === `cat:${cat}` && (
                <div className="mt-2 space-y-1.5">
                  {gs.map((g) => {
                    const k = `o:${g.local}:${g.id}`
                    return (
                      <div key={k} className="rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#f3efe9]">
                        <button type="button" className="w-full text-left" onClick={() => setAbierto(abierto === k ? null : k)}>
                          <LineaGasto g={g} chica />
                        </button>
                        {abierto === k && sumando !== k && editable && (
                          <div className="mt-2 border-t border-[#f3efe9] pt-2">
                            <button type="button" className={CHICO} onClick={() => setSumando(k)}>Es factura A: sumar al IVA</button>
                          </div>
                        )}
                        {sumando === k && (
                          <SumarAlIva
                            g={g}
                            periodo={periodo}
                            sugerido={d.proveedores[claveProv(g)]}
                            onCancelar={() => setSumando(null)}
                            onListo={(p) => { setSumando(null); setAbierto(null); onCambioIva(p); void mutate() }}
                          />
                        )}
                      </div>
                    )
                  })}
                </div>
              )}
            </li>
          ))}
        </ul>
      </Seccion>

      {d.gastosRevisados.length > 0 && (
        <Seccion titulo="Gastos de Fudo ya revisados" cantidad={d.gastosRevisados.length} total={suma(d.gastosRevisados.map((x) => x.gasto))}>
          <ul className="space-y-1.5">
            {d.gastosRevisados.map((x) => (
              <li key={x.decisionId} className="rounded-xl bg-white px-2.5 py-2 ring-1 ring-[#f3efe9]">
                <LineaGasto g={x.gasto} chica />
                <div className="flex items-center gap-2 pl-12">
                  <p className="flex-1 text-[10.5px] text-[#7d6c64]">{x.motivo}</p>
                  {editable && (
                    <button type="button" className="text-[10.5px] font-semibold text-[#7d6c64] underline underline-offset-2" disabled={ocupado} onClick={() => void decidir({ accion: 'deshacer', id: x.decisionId }, 'Deshecho')}>
                      Deshacer
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        </Seccion>
      )}
    </div>
  )
}
