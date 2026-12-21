'use client'

import { useState } from 'react'
import Link from 'next/link'
import { useParams } from 'next/navigation'
import useSWR, { useSWRConfig } from 'swr'
import { toast } from 'sonner'
import { ArrowLeft, Trash2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/LoadingState'
import { NOMBRE_LOCAL } from '@/lib/contable/cruce'
import { CUENTAS_BANCO } from '@/lib/contable/cheques'
import { MEDIOS, type DetalleCuenta, type DetalleRespuesta, type MedioPago, type Movimiento } from '@/lib/contable/cuentas'
import { aTexto, BOTON, BOTON_SUAVE, enviarIva, fechaCorta, fetcherIva, INPUT, LABEL, leerPlata, pesos, TARJETA } from '../../../iva/_components/formato'
import { textoSaldo } from '../_components/saldo'

// ---------------------------------------------------------------------------
// La cuenta corriente de un proveedor: saldo al 30/11 (desglosado gasto por
// gasto si sale de Fudo), movimientos (compras de Fudo o facturas de ARCA,
// pagos de Fudo y de la app), pagos que no pasan por Fudo, el control contra
// Fudo y ARCA, y los proveedores de Fudo que son este CUIT
// ---------------------------------------------------------------------------

type Respuesta = DetalleRespuesta | { disponible: false; error: string }

const CHICO = 'rounded-full bg-[#f3efe9] px-3 py-1.5 text-[11.5px] font-bold text-[#3d2c24] active:scale-[0.97] disabled:opacity-50'
const hoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
const ORIGEN: Record<Movimiento['origen'], string> = { arca: 'ARCA', fudo: 'Fudo', app: 'Cargado acá' }

/** "-1.234,50" → -1234.5 (los saldos pueden ser a favor) */
function leerConSigno(txt: string): number | null {
  const t = txt.trim()
  const neg = t.startsWith('-')
  const n = leerPlata(neg ? t.slice(1) : t)
  return n == null ? null : neg ? -n : n
}

function SaldoInicial({ c, editable, onGuardar }: { c: DetalleCuenta; editable: boolean; onGuardar: (body: Record<string, unknown>) => Promise<boolean> }) {
  const cargado = c.saldoInicialOrigen === 'cargado' ? c.saldoInicial : null
  const [saldo, setSaldo] = useState(cargado == null ? '' : aTexto(cargado))
  const [al, setAl] = useState(c.saldoAl)
  const [guardando, setGuardando] = useState(false)
  const cambio = saldo !== (cargado == null ? '' : aTexto(cargado)) || al !== c.saldoAl

  async function guardar() {
    const n = saldo.trim() ? leerConSigno(saldo) : null
    if (saldo.trim() && n == null) return void toast.error('El saldo no es un número válido')
    setGuardando(true)
    await onGuardar({ accion: 'guardar', saldo_inicial: n, saldo_al: al, en_cuenta_corriente: true })
    setGuardando(false)
  }

  return (
    <section className={TARJETA}>
      <h2 className="text-[13px] font-bold text-[#3d2c24]">Saldo inicial</h2>
      <p className="text-[11.5px] leading-snug text-[#7d6c64]">
        Lo que se le debía ese día, conciliado con el proveedor. Si es a favor nuestro, con un «-» adelante. Todo lo de antes de esa fecha ya está adentro del saldo.
        {c.saldoInicialFudo != null && ` Si lo dejás vacío se usa el de Fudo: ${pesos(c.saldoInicialFudo)}.`}
      </p>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={LABEL}>Saldo</span>
          <input className={INPUT} inputMode="decimal" value={saldo} onChange={(e) => setSaldo(e.target.value)} placeholder="Sin cargar" disabled={!editable} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Al día</span>
          <input type="date" className={INPUT} value={al} max={hoy()} onChange={(e) => setAl(e.target.value)} disabled={!editable} />
        </label>
      </div>
      {editable && cambio && <button type="button" className={BOTON} disabled={guardando} onClick={() => void guardar()}>{guardando ? 'Guardando…' : 'Guardar saldo'}</button>}
    </section>
  )
}

function CargarMovimiento({ c, onListo, onCancelar }: { c: DetalleCuenta; onListo: () => void; onCancelar: () => void }) {
  const [tipo, setTipo] = useState<'pago' | 'ajuste'>('pago')
  const [fecha, setFecha] = useState(hoy())
  const [importe, setImporte] = useState('')
  const [sube, setSube] = useState(false)
  const [medio, setMedio] = useState<MedioPago>('transferencia')
  const [cuenta, setCuenta] = useState('ICBC')
  const [numero, setNumero] = useState('')
  const [cobro, setCobro] = useState('')
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)
  const esCheque = medio === 'cheque' || medio === 'echeq'

  async function guardar() {
    const n = leerPlata(importe)
    if (!n) return void toast.error('Poné el importe')
    if (tipo === 'ajuste' && !nota.trim()) return void toast.error('Contá en la nota por qué es el ajuste')
    if (tipo === 'pago' && esCheque && !numero.trim()) return void toast.error('Poné el número del cheque')
    setGuardando(true)
    const r = await enviarIva<{ ok: true; aviso?: string | null }>('/api/contable/cuentas', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accion: 'movimiento', cuit: c.cuit, nombre: c.nombre, tipo, fecha,
        importe: tipo === 'ajuste' && !sube ? -n : n,
        medio: tipo === 'pago' ? medio : null,
        cuenta: tipo === 'pago' && medio !== 'efectivo' ? cuenta : null,
        numero: tipo === 'pago' ? numero : null,
        fecha_cobro: tipo === 'pago' && esCheque ? cobro || fecha : null,
        nota,
      }),
    })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    if (r.data.aviso) toast.info(r.data.aviso, { duration: 8000 })
    else toast.success(tipo === 'pago' ? (esCheque ? 'Cheque cargado: también está en Cheques' : 'Pago cargado') : 'Ajuste cargado')
    onListo()
  }

  const chip = (activo: boolean) => cn('rounded-full px-3 py-1.5 text-[12px] font-bold', activo ? 'bg-[#006d5a] text-white' : 'bg-white text-[#3d2c24] ring-1 ring-[#ebe6df]')

  return (
    <section className="space-y-2.5 rounded-2xl bg-[#faf8f5] p-3.5 ring-1 ring-[#ebe6df]">
      <div className="flex gap-1.5">
        <button type="button" className={chip(tipo === 'pago')} onClick={() => setTipo('pago')}>Pago que no pasó por Fudo</button>
        <button type="button" className={chip(tipo === 'ajuste')} onClick={() => setTipo('ajuste')}>Ajuste</button>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={LABEL}>Fecha</span>
          <input type="date" className={INPUT} value={fecha} max={hoy()} onChange={(e) => setFecha(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Importe</span>
          <input className={INPUT} inputMode="decimal" value={importe} onChange={(e) => setImporte(e.target.value)} placeholder="0,00" />
        </label>
      </div>
      {tipo === 'pago' ? (
        <>
          <div className="flex flex-wrap gap-1.5">
            {(Object.keys(MEDIOS) as MedioPago[]).map((m) => <button key={m} type="button" className={chip(medio === m)} onClick={() => setMedio(m)}>{MEDIOS[m]}</button>)}
          </div>
          {medio !== 'efectivo' && (
            <div className="flex flex-wrap gap-1.5">
              {CUENTAS_BANCO.map((x) => <button key={x} type="button" className={chip(cuenta === x)} onClick={() => setCuenta(x)}>{x}</button>)}
            </div>
          )}
          <div className="grid grid-cols-2 gap-2">
            <label className="space-y-1">
              <span className={LABEL}>{esCheque ? 'N° de cheque' : 'N° de operación'}</span>
              <input className={INPUT} value={numero} onChange={(e) => setNumero(e.target.value)} placeholder={esCheque ? '' : 'Opcional'} />
            </label>
            {esCheque && (
              <label className="space-y-1">
                <span className={LABEL}>Se cobra desde</span>
                <input type="date" className={INPUT} value={cobro || fecha} min={fecha} onChange={(e) => setCobro(e.target.value)} />
              </label>
            )}
          </div>
        </>
      ) : (
        <div className="flex gap-1.5">
          <button type="button" className={chip(!sube)} onClick={() => setSube(false)}>Baja la deuda</button>
          <button type="button" className={chip(sube)} onClick={() => setSube(true)}>Sube la deuda</button>
        </div>
      )}
      <label className="block space-y-1">
        <span className={LABEL}>Nota{tipo === 'ajuste' ? '' : ' (opcional)'}</span>
        <input className={INPUT} value={nota} onChange={(e) => setNota(e.target.value)} placeholder={tipo === 'ajuste' ? 'Por qué: descuento, diferencia conciliada…' : 'Ej. facturas de noviembre'} />
      </label>
      <div className="flex gap-2">
        <button type="button" className={BOTON_SUAVE} onClick={onCancelar} disabled={guardando}>Cancelar</button>
        <button type="button" className={BOTON} onClick={() => void guardar()} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </section>
  )
}

export default function CuentaProveedorPage() {
  const { cuit } = useParams<{ cuit: string }>()
  const { mutate: mutateGlobal } = useSWRConfig()
  const { data, error, isLoading, mutate } = useSWR<Respuesta>(`/api/contable/cuentas/${cuit}`, fetcherIva, { revalidateOnFocus: false })
  const [cargando, setCargando] = useState(false)
  const [ocupado, setOcupado] = useState(false)
  const [vincular, setVincular] = useState('')

  async function enviar(body: Record<string, unknown>, mensaje: string): Promise<boolean> {
    if (!data || !data.disponible) return false
    setOcupado(true)
    const r = await enviarIva('/api/contable/cuentas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ cuit, nombre: data.cuenta.nombre, ...body }) })
    if (r.ok) await Promise.all([mutate(), mutateGlobal('/api/contable/cuentas')])
    setOcupado(false)
    if (!r.ok) {
      toast.error(r.error)
      return false
    }
    toast.success(mensaje)
    return true
  }

  const volver = (
    <Link href="/contable/cuentas" className="inline-flex items-center gap-1 text-[12.5px] font-semibold text-[#7d6c64]">
      <ArrowLeft className="size-4" /> Cuentas corrientes
    </Link>
  )

  if (isLoading && !data) return <div className="mx-auto max-w-lg space-y-4 pb-32">{volver}<LoadingState message="Juntando ARCA y Fudo…" /></div>
  if (error && !data) return <div className="mx-auto max-w-lg space-y-4 pb-32">{volver}<p className="py-6 text-center text-sm text-[#7d6c64]">{(error as Error).message}</p></div>
  if (!data) return null
  if (!data.disponible) return <div className="mx-auto max-w-lg space-y-4 pb-32">{volver}<p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[12px] font-semibold text-[#ea504c]">{data.error}</p></div>
  const c = data.cuenta
  const editable = !data.sinTabla
  const s = textoSaldo(c.saldo)
  const parecidos = c.fudoParaVincular.filter((x) => x.parecido)
  const restoFudo = c.fudoParaVincular.filter((x) => !x.parecido)

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {volver}
      <div>
        <h1 className="font-display text-xl font-bold tracking-tight text-[#3d2c24]">{c.nombre}</h1>
        <p className="text-[12px] text-[#7d6c64]">CUIT {c.cuit}</p>
      </div>

      {data.sinTabla && <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[11.5px] font-semibold text-[#ea504c]">Se puede mirar, pero para cargar falta correr la migración 20261221_contable_cuentas_corrientes.sql.</p>}
      {data.fudoError && <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[11.5px] font-semibold text-[#ea504c]">Fudo no respondió ({data.fudoError}): faltan sus pagos.</p>}

      <section className={TARJETA}>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#a39e97]">{s.titulo}</p>
        <p className={cn('font-display text-2xl font-bold tabular-nums', s.cls)}>{s.txt}</p>
        <div className="space-y-0.5 text-[12px] tabular-nums text-[#7d6c64]">
          <p className="flex justify-between gap-2">
            <span>Saldo al {fechaCorta(c.saldoAl)} {c.saldoInicialOrigen === 'cargado' ? '(conciliado)' : c.saldoInicialOrigen === 'fudo' ? '(según Fudo, ver abajo)' : ''}</span>
            <span>{c.saldoInicial == null ? 'sin cargar' : pesos(c.saldoInicial)}</span>
          </p>
          <p className="flex justify-between gap-2"><span>+ {c.fuenteCompras === 'fudo' ? 'Compras cargadas en Fudo' : 'Facturas y notas de débito de ARCA'}</span><span>{pesos(c.debe)}</span></p>
          <p className="flex justify-between gap-2"><span>− Pagos y notas de crédito</span><span>{pesos(c.haber)}</span></p>
          <p className="flex justify-between gap-2 border-t border-[#ebe6df] pt-0.5 font-bold text-[#3d2c24]"><span>= {c.saldo > 0.009 ? 'Le debemos' : c.saldo < -0.009 ? 'A favor nuestro' : 'Al día'}</span><span>{pesos(Math.abs(c.saldo))}</span></p>
        </div>
        {c.fuenteCompras === 'fudo' && (
          Math.abs(c.saldo - c.sinPagarFudo.total) <= 1 ? (
            <p className="rounded-xl bg-[#e8f5f1] px-3 py-2 text-[11.5px] text-[#006d5a]">Coincide con Fudo: {c.sinPagarFudo.cantidad} {c.sinPagarFudo.cantidad === 1 ? 'compra' : 'compras'} en cuenta corriente sin pagar por {pesos(c.sinPagarFudo.total)}.</p>
          ) : (
            <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] text-[#9a6418]">
              Fudo dice que le debemos {pesos(c.sinPagarFudo.total)} (diferencia de {pesos(Math.abs(c.saldo - c.sinPagarFudo.total))}).
              {c.saldoInicialOrigen === 'cargado' && c.saldoInicialFudo != null && Math.abs(c.saldoInicial! - c.saldoInicialFudo) > 1
                ? ` El saldo al ${fechaCorta(c.saldoAl)} conciliado (${pesos(c.saldoInicial!)}) no es el de Fudo (${pesos(c.saldoInicialFudo)}).`
                : ' Revisá los pagos cargados acá y los ajustes.'}
            </p>
          )
        )}
        {c.saldoInicialOrigen === 'falta' && <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] text-[#9a6418]">Falta el saldo al {fechaCorta(c.saldoAl)}: hasta que se cargue, el saldo no es real.</p>}
        {c.pagadasConOrden.cantidad > 0 && (
          <p className="rounded-xl bg-[#f3efe9] px-3 py-2 text-[11.5px] text-[#7d6c64]">
            {c.pagadasConOrden.cantidad === 1 ? 'Una compra pagada' : `${c.pagadasConOrden.cantidad} compras pagadas`} con orden de pago ({pesos(c.pagadasConOrden.total)}) {c.pagadasConOrden.cantidad === 1 ? 'sigue' : 'siguen'} en cuenta corriente en Fudo. No se cuentan como deuda; conviene cambiarlas en Fudo por el pago real.
          </p>
        )}
        {data.arcaHasta && <p className="text-[11px] text-[#a39e97]">Facturas de ARCA cargadas en IVA hasta el {fechaCorta(data.arcaHasta)}.</p>}
        {editable && c.saldo > 0.009 && (
          <Link href={`/contable/ordenes/nueva?cuit=${c.cuit}`} className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] py-2.5 text-sm font-bold text-white active:scale-[0.98]">
            Armar una orden de pago
          </Link>
        )}
        {!c.enCuentaCorriente && editable && (
          <button type="button" className={BOTON} disabled={ocupado} onClick={() => void enviar({ accion: 'guardar', en_cuenta_corriente: true }, 'Agregado a cuentas corrientes')}>
            Llevar cuenta corriente de este proveedor
          </button>
        )}
      </section>

      {c.pendientesAlCorte.length > 0 && (
        <section className={TARJETA}>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[13px] font-bold text-[#3d2c24]">Saldo al {fechaCorta(c.saldoAl)} según Fudo</h2>
            <span className="whitespace-nowrap text-[12.5px] font-bold tabular-nums text-[#3d2c24]">{pesos(c.saldoInicialFudo ?? 0)}</span>
          </div>
          <p className="text-[11.5px] leading-snug text-[#7d6c64]">Compras de Fudo hechas hasta el {fechaCorta(c.saldoAl)} que ese día seguían sin pagar.{c.saldoInicialOrigen === 'cargado' ? ' Como hay un saldo conciliado cargado, se usa ese; esto queda para comparar.' : ''}</p>
          <ul className="space-y-1">
            {c.pendientesAlCorte.map((g) => (
              <li key={`${g.local}:${g.id}`} className="flex items-center gap-2 text-[12px]">
                <span className="w-10 shrink-0 tabular-nums text-[#a39e97]">{fechaCorta(g.fecha)}</span>
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[#3d2c24]">Fudo {NOMBRE_LOCAL[g.local]} #{g.id}{g.numero ? ` · ${g.numero}` : ''}</span>
                  <span className="block text-[10.5px] text-[#a39e97]">
                    {g.pagado > 0 ? `de ${pesos(g.total)}, ya pagado ${pesos(g.pagado)} · ` : ''}
                    {g.pagadoDespues ? `pagado el ${fechaCorta(g.pagadoDespues)}` : 'sigue sin pagar'}
                  </span>
                </span>
                <span className="shrink-0 whitespace-nowrap tabular-nums text-[#3d2c24]">{pesos(g.pendiente)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <SaldoInicial key={`${c.saldoInicialOrigen}:${c.saldoInicial}:${c.saldoAl}`} c={c} editable={editable} onGuardar={(b) => enviar(b, 'Saldo guardado')} />

      {editable && (cargando ? (
        <CargarMovimiento c={c} onCancelar={() => setCargando(false)} onListo={() => { setCargando(false); void mutate(); void mutateGlobal('/api/contable/cuentas') }} />
      ) : (
        <button type="button" className={BOTON_SUAVE} onClick={() => setCargando(true)}>Cargar un pago que no pasó por Fudo, o un ajuste</button>
      ))}

      <section className={TARJETA}>
        <h2 className="text-[13px] font-bold text-[#3d2c24]">Movimientos desde el {fechaCorta(c.saldoAl)}</h2>
        {c.movimientos.length === 0 ? (
          <p className="text-[12px] text-[#7d6c64]">Todavía no hay compras ni pagos después del saldo inicial.</p>
        ) : (
          <ul className="space-y-1.5">
            {[...c.movimientos].reverse().map((m) => (
              <li key={m.clave} className="rounded-xl bg-[#faf8f5] px-2.5 py-2">
                <div className="flex items-start gap-2">
                  <span className="w-10 shrink-0 pt-px text-[11px] tabular-nums text-[#a39e97]">{fechaCorta(m.fecha)}</span>
                  <span className="min-w-0 flex-1">
                    <span className="block text-[12px] font-semibold leading-snug text-[#3d2c24]">{m.detalle}</span>
                    <span className="block text-[10.5px] text-[#a39e97]">{ORIGEN[m.origen]} · saldo {pesos(m.saldo)}</span>
                  </span>
                  <span className={cn('shrink-0 whitespace-nowrap text-[12.5px] font-bold tabular-nums', m.importeAnulado != null ? 'text-[#a39e97] line-through' : m.debe ? 'text-[#3d2c24]' : 'text-[#006d5a]')}>
                    {m.importeAnulado != null ? pesos(m.importeAnulado) : m.debe ? `+${pesos(m.debe)}` : `−${pesos(m.haber)}`}
                  </span>
                  {m.movimientoId && !m.deOrden && editable && (
                    <button
                      type="button"
                      aria-label="Borrar"
                      className="shrink-0 rounded-lg p-1 text-[#a39e97] active:bg-[#f3efe9] disabled:opacity-50"
                      disabled={ocupado}
                      onClick={() => {
                        if (!window.confirm(`¿Borrar ${m.detalle} del ${fechaCorta(m.fecha)}?`)) return
                        void enviar({ accion: 'borrar_movimiento', id: m.movimientoId }, 'Borrado')
                      }}
                    >
                      <Trash2 className="size-4" />
                    </button>
                  )}
                </div>
              </li>
            ))}
          </ul>
        )}
      </section>

      {c.arcaSinFudo.length > 0 && (
        <section className={TARJETA}>
          <h2 className="text-[13px] font-bold text-[#9a6418]">En ARCA pero no en Fudo</h2>
          <p className="text-[11.5px] leading-snug text-[#7d6c64]">Facturas de este CUIT que no se encontraron cargadas en Fudo. No suman al saldo: si son reales, hay que cargarlas en Fudo.</p>
          <ul className="space-y-1">
            {c.arcaSinFudo.map((a, i) => (
              <li key={i} className="flex items-center gap-2 text-[12px]">
                <span className="w-10 shrink-0 tabular-nums text-[#a39e97]">{fechaCorta(a.fecha)}</span>
                <span className="min-w-0 flex-1 truncate text-[#3d2c24]">{a.detalle}</span>
                <span className="shrink-0 whitespace-nowrap tabular-nums text-[#3d2c24]">{pesos(a.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {c.gastosSinPagar.length > 0 && (
        <section className={TARJETA}>
          <div className="flex items-baseline justify-between gap-2">
            <h2 className="text-[13px] font-bold text-[#3d2c24]">Sin pagar en Fudo</h2>
            <span className="whitespace-nowrap text-[12.5px] font-bold tabular-nums text-[#3d2c24]">{pesos(c.sinPagarFudo.total)}</span>
          </div>
          <p className="text-[11.5px] leading-snug text-[#7d6c64]">Lo que Fudo tiene en cuenta corriente sin pagar, factura por factura. Es contra lo que se compara el saldo.</p>
          <ul className="space-y-1">
            {c.gastosSinPagar.map((g) => (
              <li key={`${g.local}:${g.id}`} className="flex items-center gap-2 text-[12px]">
                <span className="w-10 shrink-0 tabular-nums text-[#a39e97]">{fechaCorta(g.fecha)}</span>
                <span className="min-w-0 flex-1 truncate text-[#3d2c24]">Fudo {NOMBRE_LOCAL[g.local]} #{g.id}{g.numero ? ` · ${g.numero}` : ''}{g.orden ? ` · orden N° ${g.orden.numero} (${g.orden.estado === 'armada' ? 'para autorizar' : 'para pagar'})` : ''}{g.debe != null && Math.abs(g.debe - g.total) > 0.009 ? ` · de ${pesos(g.total)}` : ''}</span>
                <span className="shrink-0 whitespace-nowrap tabular-nums text-[#3d2c24]">{pesos(g.debe ?? g.total)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      <section className={TARJETA}>
        <h2 className="text-[13px] font-bold text-[#3d2c24]">En Fudo es</h2>
        <p className="text-[11.5px] leading-snug text-[#7d6c64]">Fudo no guarda el CUIT. Estos son los proveedores de Fudo que la app tomó como este; sus pagos se descuentan acá.</p>
        {c.fudo.length === 0 ? (
          <p className="text-[12px] font-semibold text-[#9a6418]">Ninguno todavía: los pagos de Fudo no se descuentan. Unilo abajo.</p>
        ) : (
          <ul className="space-y-1">
            {c.fudo.map((f) => (
              <li key={f.clave} className="flex items-center gap-2 rounded-xl bg-[#faf8f5] px-2.5 py-1.5">
                <span className="min-w-0 flex-1">
                  <span className="block truncate text-[12.5px] font-semibold text-[#3d2c24]">{f.nombre ?? `Proveedor #${f.clave.split(':')[1]}`}</span>
                  <span className="block text-[10.5px] text-[#a39e97]">Fudo {NOMBRE_LOCAL[f.local]} · {f.origen === 'manual' ? 'unido a mano' : 'lo encontró la app'}</span>
                </span>
                {editable && <button type="button" className={CHICO} disabled={ocupado} onClick={() => void enviar({ accion: 'desvincular', clave: f.clave }, 'Separado')}>No es este</button>}
              </li>
            ))}
          </ul>
        )}
        {editable && c.fudoParaVincular.length > 0 && (
          <div className="flex gap-2">
            <select className={INPUT} value={vincular} onChange={(e) => setVincular(e.target.value)}>
              <option value="">Unir otro proveedor de Fudo…</option>
              {parecidos.length > 0 && (
                <optgroup label="Parecidos">
                  {parecidos.map((x) => <option key={x.clave} value={x.clave}>{x.nombre} ({NOMBRE_LOCAL[x.local]})</option>)}
                </optgroup>
              )}
              <optgroup label="Todos">
                {restoFudo.map((x) => <option key={x.clave} value={x.clave}>{x.nombre} ({NOMBRE_LOCAL[x.local]})</option>)}
              </optgroup>
            </select>
            <button
              type="button"
              className="shrink-0 rounded-xl bg-[#006d5a] px-4 text-sm font-bold text-white disabled:opacity-50"
              disabled={!vincular || ocupado}
              onClick={() => void enviar({ accion: 'vincular', clave: vincular }, 'Unido').then((ok) => ok && setVincular(''))}
            >
              Unir
            </button>
          </div>
        )}
      </section>

      {c.enCuentaCorriente && editable && (
        <button
          type="button"
          className="w-full py-2 text-[12px] font-semibold text-[#7d6c64] underline underline-offset-2 disabled:opacity-50"
          disabled={ocupado}
          onClick={() => {
            if (!window.confirm(`¿Sacar a ${c.nombre} de cuentas corrientes? El saldo y los pagos cargados quedan guardados.`)) return
            void enviar({ accion: 'guardar', en_cuenta_corriente: false }, 'Sacado de cuentas corrientes')
          }}
        >
          Ya no se le paga a plazo: sacar de cuentas corrientes
        </button>
      )}
    </div>
  )
}
