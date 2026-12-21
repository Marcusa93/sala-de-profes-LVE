'use client'

import { useState } from 'react'
import { useParams } from 'next/navigation'
import useSWR, { useSWRConfig } from 'swr'
import { toast } from 'sonner'
import { Loader2, Plus, Printer, ReceiptText, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible } from '@/lib/contable/plan'
import { CUENTAS_BANCO, ESTADOS_CHEQUE } from '@/lib/contable/cheques'
import { MEDIOS, type MedioPago } from '@/lib/contable/cuentas'
import { ESTADOS_ORDEN, aPagar, type LineaOrden, type Orden, type OrdenRespuesta, type PagoOrden } from '@/lib/contable/ordenes'
import { BOTON, BOTON_SUAVE, INPUT, LABEL, TARJETA, aTexto, enviarIva, fechaCorta, fetcherIva, leerPlata, pesos } from '../../../iva/_components/formato'
import { Encabezado, Estado } from '../../contabilidad/_components/comun'
import { COLOR_ESTADO } from '../_components/estado'

// ---------------------------------------------------------------------------
// Una orden de pago: sus facturas, quién la armó y la autorizó, autorizarla,
// cargar con qué se pagó (uno o más pagos), anularla o deshacer el pago, e
// imprimirla (o guardarla en PDF) para el proveedor.
// ---------------------------------------------------------------------------

const API = '/api/contable/ordenes'
const MEDIOS_ORDEN: MedioPago[] = ['transferencia', 'cheque', 'echeq', 'efectivo']
const hoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
const fechaLarga = (f: string) => f.slice(0, 10).split('-').reverse().join('/')
const horaAR = (iso: string) => new Date(iso).toLocaleString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23' })
/** Para el proveedor: el número de factura, sin el número interno de Fudo */
const paraProveedor = (l: LineaOrden) => (l.tipo !== 'fudo' ? l.detalle : l.detalle.match(/· factura (.+)$/)?.[1] ?? 'Compra (sin número de factura)')
const esCheque = (m: MedioPago) => m === 'cheque' || m === 'echeq'
const chip = (activo: boolean) => cn('rounded-full px-2.5 py-1 text-[11.5px] font-bold', activo ? 'bg-[#006d5a] text-white' : 'bg-[#f3efe9] text-[#7d6c64]')
const medioTexto = (p: Pick<PagoOrden, 'medio' | 'cuenta' | 'numero'>) => [p.medio ? MEDIOS[p.medio] : 'Pago', p.cuenta, p.numero ? `N° ${p.numero}` : null].filter(Boolean).join(' · ')

type PagoForm = { medio: MedioPago; cuenta: string; numero: string; fecha: string; cobro: string; importe: string }
const pagoVacio = (importe: number): PagoForm => ({ medio: 'transferencia', cuenta: '', numero: '', fecha: hoy(), cobro: '', importe: importe > 0 ? aTexto(importe) : '' })

/** Una orden que se paga toda con el anticipo a favor: solo se confirma el día */
function AplicarAnticipo({ o, alListo }: { o: Orden; alListo: () => Promise<void> }) {
  const [fecha, setFecha] = useState(hoy)
  const [guardando, setGuardando] = useState(false)
  async function guardar() {
    setGuardando(true)
    const r = await enviarIva(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'pagar', id: o.id, pagos: [], fecha_anticipo: fecha }) })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success('Anticipo aplicado: ya bajó la deuda de esas facturas')
    await alListo()
  }
  return (
    <section className={TARJETA}>
      <h2 className="text-[13px] font-bold text-[#3d2c24]">Aplicar el anticipo</h2>
      <p className="text-[12px] leading-snug text-[#7d6c64]">Esta orden se paga toda con el anticipo a favor ({pesos(o.anticipoAplicado)}): no sale plata. Al confirmarla, baja la deuda de esas facturas y baja el anticipo.</p>
      <label className="block space-y-1"><span className={LABEL}>Se aplica el</span><input type="date" className={cn(INPUT, 'px-2 text-[13px]')} max={hoy()} value={fecha} onChange={(e) => setFecha(e.target.value)} /></label>
      <button type="button" className={BOTON} disabled={!fecha || guardando} onClick={() => void guardar()}>{guardando ? <Loader2 className="size-4 animate-spin" /> : 'Confirmar: aplicar el anticipo'}</button>
    </section>
  )
}

function CargarPago({ o, alListo }: { o: Orden; alListo: () => Promise<void> }) {
  const total = aPagar(o)
  const [pagos, setPagos] = useState<PagoForm[]>(() => [pagoVacio(total)])
  const [guardando, setGuardando] = useState(false)
  const cambiar = (i: number, x: Partial<PagoForm>) => setPagos((ps) => ps.map((p, j) => (j === i ? { ...p, ...x } : p)))
  const suma = Math.round(pagos.reduce((s, p) => s + (leerPlata(p.importe) ?? 0), 0) * 100) / 100
  const falta = Math.round((total - suma) * 100) / 100
  const incompleto = pagos.some((p) => !(leerPlata(p.importe) ?? 0) || !p.fecha || (p.medio !== 'efectivo' && !p.cuenta) || (esCheque(p.medio) && !p.numero.trim()))
  const listo = !incompleto && Math.abs(falta) < 0.005

  async function guardar() {
    setGuardando(true)
    const r = await enviarIva(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accion: 'pagar', id: o.id,
        pagos: pagos.map((p) => ({ medio: p.medio, cuenta: p.medio === 'efectivo' ? null : p.cuenta, numero: p.numero, fecha: p.fecha, fecha_cobro: esCheque(p.medio) ? p.cobro || p.fecha : null, importe: leerPlata(p.importe) })),
      }),
    })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success('Pago cargado: ya bajó la cuenta corriente')
    await alListo()
  }

  return (
    <section className={TARJETA}>
      <h2 className="text-[13px] font-bold text-[#3d2c24]">Cargar con qué se pagó</h2>
      {o.anticipoAplicado > 0 && <p className="text-[11.5px] text-[#7d6c64]">Con plata va {pesos(total)}: el resto ({pesos(o.anticipoAplicado)}) lo paga el anticipo a favor, el día del último pago.</p>}
      {pagos.map((p, i) => (
        <div key={i} className="space-y-2 rounded-xl bg-[#faf8f5] p-2.5">
          <div className="flex items-center gap-1.5">
            <div className="flex min-w-0 flex-1 flex-wrap gap-1.5">
              {MEDIOS_ORDEN.map((m) => <button key={m} type="button" className={chip(p.medio === m)} onClick={() => cambiar(i, { medio: m })}>{MEDIOS[m]}</button>)}
            </div>
            {pagos.length > 1 && <button type="button" aria-label="Sacar este pago" className="shrink-0 p-1 text-[#a39e97]" onClick={() => setPagos((ps) => ps.filter((_, j) => j !== i))}><Trash2 className="size-4" /></button>}
          </div>
          {p.medio !== 'efectivo' && (
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[11px] text-[#7d6c64]">{esCheque(p.medio) ? 'Banco del cheque' : 'Sale de'}</span>
              {CUENTAS_BANCO.map((b) => <button key={b} type="button" className={chip(p.cuenta === b)} onClick={() => cambiar(i, { cuenta: b })}>{b}</button>)}
            </div>
          )}
          {p.medio === 'efectivo' && <p className="text-[11px] text-[#7d6c64]">Sale de la caja principal.</p>}
          <div className="grid grid-cols-2 gap-2">
            <label className="min-w-0 space-y-1"><span className={LABEL}>Importe</span><input inputMode="decimal" className={cn(INPUT, 'min-w-0 tabular-nums')} value={p.importe} onChange={(e) => cambiar(i, { importe: e.target.value })} /></label>
            <label className="min-w-0 space-y-1"><span className={LABEL}>{esCheque(p.medio) ? 'Se da el' : 'Fecha'}</span><input type="date" className={cn(INPUT, 'min-w-0 px-2 text-[13px]')} max={hoy()} value={p.fecha} onChange={(e) => cambiar(i, { fecha: e.target.value })} /></label>
          </div>
          {p.medio !== 'efectivo' && (
            <div className="grid grid-cols-2 gap-2">
              <label className="min-w-0 space-y-1"><span className={LABEL}>{esCheque(p.medio) ? 'N° de cheque' : 'N° de operación'}</span><input className={cn(INPUT, 'min-w-0')} placeholder={esCheque(p.medio) ? '' : 'Opcional'} value={p.numero} onChange={(e) => cambiar(i, { numero: e.target.value })} /></label>
              {esCheque(p.medio) && <label className="min-w-0 space-y-1"><span className={LABEL}>Se cobra desde</span><input type="date" className={cn(INPUT, 'min-w-0 px-2 text-[13px]')} min={p.fecha} value={p.cobro || p.fecha} onChange={(e) => cambiar(i, { cobro: e.target.value })} /></label>}
            </div>
          )}
        </div>
      ))}
      <button type="button" className="flex items-center gap-1 text-[12px] font-semibold text-[#006d5a]" onClick={() => setPagos((ps) => [...ps, pagoVacio(falta)])}><Plus className="size-4" /> Otro pago (por ejemplo, otro cheque)</button>
      <p className={cn('text-[12px] font-semibold tabular-nums', Math.abs(falta) < 0.005 ? 'text-[#006d5a]' : 'text-[#9a6418]')}>
        {Math.abs(falta) < 0.005 ? `Suma ${pesos(suma)}: justo lo que hay que pagar.` : falta > 0 ? `Faltan ${pesos(falta)} para llegar a ${pesos(total)}.` : `Se pasa por ${pesos(-falta)}: hay que pagar ${pesos(total)}.`}
      </p>
      <button type="button" className={BOTON} disabled={!listo || guardando} onClick={() => void guardar()}>{guardando ? <Loader2 className="size-4 animate-spin" /> : 'Guardar el pago'}</button>
      <p className="text-[11px] leading-snug text-[#7d6c64]">Baja la deuda del proveedor, los cheques pasan al control de cheques y el asiento se arma solo. Si en Fudo se cambia la «Cta. Cte.» por el pago, no se cuenta dos veces.</p>
    </section>
  )
}

/** Lo que sale en el papel: hoja A4, sin la app alrededor */
function Imprimible({ o }: { o: Orden }) {
  return (
    <div id="orden-imprimir" className="hidden bg-white p-8 text-[12px] text-black print:block">
      <style>{'@media print { body * { visibility: hidden !important; } #orden-imprimir, #orden-imprimir * { visibility: visible !important; } #orden-imprimir { position: absolute; left: 0; top: 0; width: 100%; } @page { margin: 14mm; } }'}</style>
      <div className="flex items-start justify-between border-b border-black pb-3">
        <div>
          <p className="text-[18px] font-bold">La Vieja Escuela</p>
          <p>Santa Fe</p>
        </div>
        <div className="text-right">
          <p className="text-[16px] font-bold">ORDEN DE PAGO N° {String(o.numero).padStart(6, '0')}</p>
          <p>Fecha: {fechaLarga(o.fecha)}</p>
          {o.estado === 'anulada' && <p className="font-bold">ANULADA</p>}
        </div>
      </div>
      <div className="py-3">
        <p><b>Proveedor:</b> {o.proveedor}</p>
        <p><b>CUIT:</b> {o.cuit}</p>
      </div>
      <table className="w-full border-collapse">
        <thead><tr className="border-b border-black text-left"><th className="py-1">Fecha</th><th className="py-1">Comprobante</th><th className="py-1 text-right">Importe</th></tr></thead>
        <tbody>
          {o.lineas.map((l, i) => (
            <tr key={i} className="border-b border-gray-300"><td className="py-1">{l.fecha ? fechaLarga(l.fecha) : ''}</td><td className="py-1">{paraProveedor(l)}</td><td className="py-1 text-right">{pesos(l.importe)}</td></tr>
          ))}
          <tr><td /><td className="py-1 text-right font-bold">Total</td><td className="py-1 text-right font-bold">{pesos(o.total)}</td></tr>
          {o.anticipoAplicado > 0 && (
            <>
              <tr><td /><td className="py-1 text-right">Anticipo aplicado</td><td className="py-1 text-right">−{pesos(o.anticipoAplicado)}</td></tr>
              <tr><td /><td className="py-1 text-right font-bold">Neto a pagar</td><td className="py-1 text-right font-bold">{pesos(aPagar(o))}</td></tr>
            </>
          )}
        </tbody>
      </table>
      <div className="pt-4">
        <p className="font-bold">Forma de pago</p>
        {o.pagos.length ? (
          o.pagos.map((p) => <p key={p.id}>{medioTexto(p)} · {fechaLarga(p.fecha)}{p.fechaCobro && p.fechaCobro !== p.fecha ? ` (se cobra desde el ${fechaLarga(p.fechaCobro)})` : ''} · {pesos(p.importe)}</p>)
        ) : <p>{o.anticipoAplicado > 0 && aPagar(o) <= 0 ? 'Con el anticipo a favor' : 'A definir'}</p>}
        {o.nota && <p className="pt-1">Nota: {o.nota}</p>}
      </div>
      <div className="grid grid-cols-3 gap-6 pt-16 text-center">
        <div className="border-t border-black pt-1">Armó<br />{o.armo.nombre ?? ''}</div>
        <div className="border-t border-black pt-1">Autorizó<br />{o.autorizo?.nombre ?? ''}</div>
        <div className="border-t border-black pt-1">Recibí conforme<br />Firma, aclaración y DNI</div>
      </div>
    </div>
  )
}

export default function OrdenPage() {
  const { id } = useParams<{ id: string }>()
  const { mutate: mutateGlobal } = useSWRConfig()
  const { data, error, isLoading, mutate } = useSWR<OrdenRespuesta | NoDisponible>(`${API}?id=${id}`, fetcherIva, { revalidateOnFocus: true })
  const [ocupado, setOcupado] = useState(false)
  const [anulando, setAnulando] = useState(false)
  const [motivo, setMotivo] = useState('')
  const encabezado = <Encabezado titulo={data?.disponible ? `Orden de pago N° ${data.orden.numero}` : 'Orden de pago'} subtitulo={data?.disponible ? data.orden.proveedor : 'Cargando…'} icon={ReceiptText} volver="/contable/ordenes" />
  const d = data?.disponible ? data : null
  if (!d) return <Estado encabezado={encabezado} cargando={isLoading && !data} error={error} noDisponible={data && !data.disponible ? data.error : null} />
  const o = d.orden
  const p = o.permisos

  const recargar = async () => {
    await Promise.all([mutate(), mutateGlobal(API)])
  }
  async function accion(body: Record<string, unknown>, mensaje: string) {
    setOcupado(true)
    const r = await enviarIva(API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: o.id, ...body }) })
    setOcupado(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success(mensaje)
    setAnulando(false)
    await recargar()
  }

  const pasos = [
    { titulo: 'Armó', quien: o.armo.nombre, at: o.armo.at },
    o.autorizo && { titulo: 'Autorizó', quien: o.autorizo.nombre, at: o.autorizo.at },
    o.pago && { titulo: 'Cargó el pago', quien: o.pago.nombre, at: o.pago.at },
    o.anulo && { titulo: 'Anuló', quien: o.anulo.nombre, at: o.anulo.at, extra: o.anulo.motivo },
  ].filter(Boolean) as { titulo: string; quien: string | null; at: string; extra?: string | null }[]

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}
      <Imprimible o={o} />

      <section className={TARJETA}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[11px] text-[#a39e97]">CUIT {o.cuit} · {fechaLarga(o.fecha)}</p>
            <p className={cn('font-display text-2xl font-bold tabular-nums text-[#3d2c24]', o.estado === 'anulada' && 'line-through opacity-60')}>{pesos(aPagar(o))}</p>
            {o.anticipoAplicado > 0 && <p className="text-[11px] text-[#7d6c64]">Facturas {pesos(o.total)} − anticipo a favor {pesos(o.anticipoAplicado)}</p>}
          </div>
          <span className={cn('shrink-0 rounded-full px-2.5 py-1 text-[11px] font-bold', COLOR_ESTADO[o.estado])}>{ESTADOS_ORDEN[o.estado]}</span>
        </div>
        <ul className="space-y-1">
          {o.lineas.map((l, i) => (
            <li key={i} className="flex items-center gap-2 text-[12px]">
              <span className="w-10 shrink-0 tabular-nums text-[#a39e97]">{l.fecha ? fechaCorta(l.fecha) : ''}</span>
              <span className="min-w-0 flex-1 truncate text-[#3d2c24]">{l.detalle}{l.total != null && Math.abs(l.total - l.importe) > 0.009 ? ` (de ${pesos(l.total)})` : ''}</span>
              <span className="shrink-0 whitespace-nowrap tabular-nums text-[#3d2c24]">{pesos(l.importe)}</span>
            </li>
          ))}
        </ul>
        {o.anticipoAplicado > 0 && (
          <div className="flex items-center gap-2 text-[12px]">
            <span className="w-10 shrink-0 tabular-nums text-[#a39e97]">{o.anticipoAplicadoEl ? fechaCorta(o.anticipoAplicadoEl) : ''}</span>
            <span className="min-w-0 flex-1 text-[#3d2c24]">Se paga con el anticipo a favor</span>
            <span className="shrink-0 whitespace-nowrap tabular-nums text-[#3d2c24]">−{pesos(o.anticipoAplicado)}</span>
          </div>
        )}
        {o.nota && <p className="text-[12px] text-[#7d6c64]">{o.nota}</p>}
        <ul className="space-y-0.5 border-t border-[#f3efe9] pt-2 text-[11.5px] text-[#7d6c64]">
          {pasos.map((x) => <li key={x.titulo}><b className="text-[#3d2c24]">{x.titulo}</b> {x.quien ?? 'alguien'} · {horaAR(x.at)}{x.extra ? `: ${x.extra}` : ''}</li>)}
        </ul>
      </section>

      {d.fudoYaPagadas.length > 0 && (
        <p className="rounded-xl bg-[#fdf3e3] px-3 py-2.5 text-[12px] leading-snug text-[#9a6418]">
          Fudo ya muestra pagado después de armar la orden: {d.fudoYaPagadas.join(', ')}. Si es este mismo pago, cargalo acá igual (no se cuenta dos veces). Si se pagó por otro lado, anulá la orden.
        </p>
      )}

      {o.pagos.length > 0 && (
        <section className={TARJETA}>
          <h2 className="text-[13px] font-bold text-[#3d2c24]">Cómo se pagó</h2>
          <ul className="space-y-1">
            {o.pagos.map((x) => (
              <li key={x.id} className="flex items-start gap-2 text-[12px]">
                <span className="w-10 shrink-0 tabular-nums text-[#a39e97]">{fechaCorta(x.fecha)}</span>
                <span className="min-w-0 flex-1 text-[#3d2c24]">
                  {medioTexto(x)}
                  {x.chequeEstado && <span className="block text-[10.5px] text-[#a39e97]">{ESTADOS_CHEQUE[x.chequeEstado]}{x.fechaCobro ? ` · se cobra desde el ${fechaCorta(x.fechaCobro)}` : ''}</span>}
                </span>
                <span className="shrink-0 whitespace-nowrap tabular-nums text-[#3d2c24]">{pesos(x.importe)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {o.estado === 'armada' && !p.autorizar && <p className="rounded-xl bg-[#f3efe9] px-3 py-2.5 text-[12px] text-[#7d6c64]">Espera que la autorice un socio que no sea quien la armó.</p>}
      {p.autorizar && <button type="button" className={BOTON} disabled={ocupado} onClick={() => void accion({ accion: 'autorizar' }, 'Orden autorizada')}>{aPagar(o) > 0 ? `Autorizar el pago de ${pesos(aPagar(o))}` : 'Autorizar (se paga con el anticipo)'}</button>}
      {p.pagar && (aPagar(o) > 0 ? <CargarPago o={o} alListo={recargar} /> : <AplicarAnticipo o={o} alListo={recargar} />)}

      <button type="button" className={BOTON_SUAVE} onClick={() => window.print()}><Printer className="size-4" /> Imprimir o guardar en PDF</button>

      {p.anular && !anulando && <button type="button" className="w-full text-center text-[12px] font-semibold text-[#ea504c]" onClick={() => setAnulando(true)}>Anular la orden</button>}
      {anulando && (
        <section className={TARJETA}>
          <input className={INPUT} placeholder="Por qué se anula (opcional)" value={motivo} onChange={(e) => setMotivo(e.target.value)} />
          <div className="grid grid-cols-2 gap-2">
            <button type="button" className={BOTON_SUAVE} onClick={() => setAnulando(false)}>Dejarla</button>
            <button type="button" className={cn(BOTON, 'bg-[#ea504c]')} disabled={ocupado} onClick={() => void accion({ accion: 'anular', motivo }, 'Orden anulada')}>Anular</button>
          </div>
        </section>
      )}
      {p.deshacer && (
        <button
          type="button"
          className="w-full text-center text-[12px] font-semibold text-[#7d6c64]"
          disabled={ocupado}
          onClick={() => {
            if (window.confirm('¿Deshacer el pago? Se borran sus pagos y la orden vuelve a estar para pagar.')) void accion({ accion: 'deshacer' }, 'Pago deshecho')
          }}
        >
          Deshacer el pago (se cargó mal)
        </button>
      )}
    </div>
  )
}
