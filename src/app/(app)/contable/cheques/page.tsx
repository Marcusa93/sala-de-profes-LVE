'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import useSWR from 'swr'
import { toast } from 'sonner'
import { Banknote, ChevronDown } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/LoadingState'
import { CUENTAS_BANCO, DIAS_PARA_COBRAR, type Cheque, type ChequesRespuesta } from '@/lib/contable/cheques'
import { BOTON, BOTON_SUAVE, enviarIva, fechaCorta, fetcherIva, INPUT, LABEL, leerPlata, pesos, TARJETA } from '../../iva/_components/formato'

// ---------------------------------------------------------------------------
// Control de cheques emitidos (Joaquín, 10/12: «no importa la cantidad de
// emitidos, sino el control»). Cada cheque es un pago de la cuenta corriente
// del proveedor; acá se ve cuánta plata sale del banco y cuándo.
// ---------------------------------------------------------------------------

type Respuesta = ChequesRespuesta | { disponible: false; error: string }

const API = '/api/contable/cheques'
const CHIP = (activo: boolean) => cn('rounded-full px-3 py-1.5 text-[12px] font-bold', activo ? 'bg-[#006d5a] text-white' : 'bg-white text-[#3d2c24] ring-1 ring-[#ebe6df]')
const CHICO = 'shrink-0 rounded-xl bg-[#006d5a] px-3 text-[12.5px] font-bold text-white disabled:opacity-50'
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const diaSemana = (f: string) => new Date(`${f}T12:00:00Z`).toLocaleDateString('es-AR', { weekday: 'short', timeZone: 'UTC' }).replace('.', '')
const nombreCheque = (c: Cheque) => `${c.medio === 'echeq' ? 'E-cheq' : 'Cheque'} ${c.cuenta ?? ''} N° ${c.numero ?? 's/n'}`.replace(/\s+/g, ' ')

async function post(url: string, body: Record<string, unknown>) {
  return enviarIva<{ ok: true; aviso?: string | null }>(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
}

function CargarCheque({ d, onListo, onCancelar }: { d: ChequesRespuesta; onListo: () => void; onCancelar: () => void }) {
  const [buscar, setBuscar] = useState('')
  const [prov, setProv] = useState<{ cuit: string; nombre: string } | null>(null)
  const [nombreNuevo, setNombreNuevo] = useState('')
  const [medio, setMedio] = useState<'cheque' | 'echeq'>('echeq')
  const [cuenta, setCuenta] = useState<string>('ICBC')
  const [numero, setNumero] = useState('')
  const [importe, setImporte] = useState('')
  const [emitido, setEmitido] = useState(d.hoy)
  const [cobro, setCobro] = useState('')
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)

  const q = norm(buscar.trim())
  const cuitBuscado = buscar.replace(/\D/g, '')
  const encontrados = useMemo(() => {
    if (!q) return []
    const digitos = q.replace(/\D/g, '')
    return d.proveedores.filter((p) => norm(p.nombre).includes(q) || (digitos.length >= 3 && p.cuit.includes(digitos))).slice(0, 8)
  }, [d.proveedores, q])
  const nuevo = !prov && cuitBuscado.length === 11 && !d.proveedores.some((p) => p.cuit === cuitBuscado)

  async function guardar() {
    const elegido = prov ?? (nuevo && nombreNuevo.trim() ? { cuit: cuitBuscado, nombre: nombreNuevo.trim() } : null)
    if (!elegido) return void toast.error('Elegí a qué proveedor se le dio')
    const n = leerPlata(importe)
    if (!n) return void toast.error('Poné el importe')
    if (!numero.trim()) return void toast.error('Poné el número del cheque')
    setGuardando(true)
    const r = await post('/api/contable/cuentas', {
      accion: 'movimiento', tipo: 'pago', cuit: elegido.cuit, nombre: elegido.nombre,
      fecha: emitido, importe: n, medio, cuenta, numero: numero.trim(), fecha_cobro: cobro || emitido, nota,
    })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    if (r.data.aviso) toast.info(r.data.aviso, { duration: 8000 })
    else toast.success('Cheque cargado')
    onListo()
  }

  return (
    <section className="space-y-2.5 rounded-2xl bg-[#faf8f5] p-3.5 ring-1 ring-[#ebe6df]">
      <h2 className="text-[13px] font-bold text-[#3d2c24]">Cargar un cheque</h2>
      {prov ? (
        <div className="flex items-center gap-2 rounded-xl bg-white px-3 py-2 ring-1 ring-[#ebe6df]">
          <span className="min-w-0 flex-1">
            <span className="block truncate text-[12.5px] font-bold text-[#3d2c24]">{prov.nombre}</span>
            <span className="block text-[10.5px] text-[#a39e97]">CUIT {prov.cuit}</span>
          </span>
          <button type="button" className="text-[12px] font-semibold text-[#7d6c64] underline" onClick={() => setProv(null)}>Cambiar</button>
        </div>
      ) : (
        <div className="space-y-1.5">
          <label className="block space-y-1">
            <span className={LABEL}>A quién se le dio</span>
            <input className={INPUT} value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre o CUIT del proveedor" />
          </label>
          {encontrados.map((p) => (
            <button key={p.cuit} type="button" className="block w-full rounded-xl bg-white px-3 py-2 text-left ring-1 ring-[#ebe6df] active:bg-[#f3efe9]" onClick={() => setProv(p)}>
              <span className="block truncate text-[12.5px] font-semibold text-[#3d2c24]">{p.nombre}</span>
              <span className="block text-[10.5px] text-[#a39e97]">CUIT {p.cuit}</span>
            </button>
          ))}
          {q && !encontrados.length && !nuevo && <p className="px-1 text-[11.5px] text-[#a39e97]">No está en las facturas de ARCA. Si tenés el CUIT, escribilo (11 números).</p>}
          {nuevo && <input className={INPUT} value={nombreNuevo} onChange={(e) => setNombreNuevo(e.target.value)} placeholder="Nombre del proveedor" />}
        </div>
      )}
      <div className="flex flex-wrap gap-1.5">
        <button type="button" className={CHIP(medio === 'echeq')} onClick={() => setMedio('echeq')}>E-cheq</button>
        <button type="button" className={CHIP(medio === 'cheque')} onClick={() => setMedio('cheque')}>Cheque de papel</button>
      </div>
      <div className="flex flex-wrap gap-1.5">
        {CUENTAS_BANCO.map((x) => <button key={x} type="button" className={CHIP(cuenta === x)} onClick={() => setCuenta(x)}>{x}</button>)}
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={LABEL}>N° de cheque</span>
          <input className={INPUT} inputMode="numeric" value={numero} onChange={(e) => setNumero(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Importe</span>
          <input className={INPUT} inputMode="decimal" value={importe} onChange={(e) => setImporte(e.target.value)} placeholder="0,00" />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Se dio el</span>
          <input type="date" className={INPUT} value={emitido} max={d.hoy} onChange={(e) => setEmitido(e.target.value)} />
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Se cobra desde</span>
          <input type="date" className={INPUT} value={cobro || emitido} min={emitido} onChange={(e) => setCobro(e.target.value)} />
        </label>
      </div>
      <p className="text-[11px] leading-snug text-[#a39e97]">Si es al día, la misma fecha. Los cheques de antes del 30/11 se cargan igual: ya están en el saldo del proveedor y solo cuentan para este control.</p>
      <label className="block space-y-1">
        <span className={LABEL}>Nota (opcional)</span>
        <input className={INPUT} value={nota} onChange={(e) => setNota(e.target.value)} placeholder="Ej. facturas de noviembre" />
      </label>
      <div className="flex gap-2">
        <button type="button" className={BOTON_SUAVE} onClick={onCancelar} disabled={guardando}>Cancelar</button>
        <button type="button" className={BOTON} onClick={() => void guardar()} disabled={guardando}>{guardando ? 'Guardando…' : 'Guardar'}</button>
      </div>
    </section>
  )
}

function FilaCheque({ c, hoy, editable, onCambio }: { c: Cheque; hoy: string; editable: boolean; onCambio: () => Promise<unknown> }) {
  const [abierto, setAbierto] = useState(false)
  const [debitado, setDebitado] = useState(c.cobro <= hoy ? c.cobro : hoy)
  const [motivo, setMotivo] = useState('')
  const [ocupado, setOcupado] = useState(false)
  const vencido = c.estado === 'pendiente' && sumarDias(c.cobro, DIAS_PARA_COBRAR) < hoy

  async function enviar(url: string, body: Record<string, unknown>, ok: string) {
    setOcupado(true)
    const r = await post(url, body)
    if (r.ok) await onCambio()
    setOcupado(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success(ok)
    setAbierto(false)
  }

  return (
    <li className={cn('rounded-xl bg-white ring-1 ring-[#f3efe9]', c.estado === 'anulado' && 'opacity-70')}>
      <button type="button" className="flex w-full items-start gap-2 px-3 py-2.5 text-left" onClick={() => setAbierto((x) => !x)}>
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-bold text-[#3d2c24]">{c.proveedor}</span>
          <span className="block text-[11px] text-[#7d6c64]">{nombreCheque(c)} · dado el {fechaCorta(c.emitido)}</span>
          {c.estado === 'debitado' && c.debitadoEl && <span className="block text-[11px] font-semibold text-[#006d5a]">Debitado el {fechaCorta(c.debitadoEl)}</span>}
          {c.estado === 'anulado' && <span className="block text-[11px] font-semibold text-[#ea504c]">Anulado: {c.motivo}</span>}
          {vencido && <span className="mt-0.5 inline-block rounded-full bg-[#fdf3e3] px-1.5 py-px text-[10.5px] font-bold text-[#9a6418]">Pasaron más de {DIAS_PARA_COBRAR} días: fijate si salió</span>}
        </span>
        <span className={cn('shrink-0 whitespace-nowrap text-[13px] font-bold tabular-nums text-[#3d2c24]', c.estado === 'anulado' && 'line-through')}>{pesos(c.importe)}</span>
        <ChevronDown className={cn('mt-0.5 size-4 shrink-0 text-[#a39e97] transition-transform', abierto && 'rotate-180')} />
      </button>
      {abierto && (
        <div className="space-y-2 border-t border-[#f3efe9] px-3 py-2.5">
          {c.nota && <p className="text-[11.5px] text-[#7d6c64]">{c.nota}</p>}
          {c.dentroDelSaldo && <p className="text-[11px] text-[#a39e97]">Es de antes del saldo inicial del proveedor: no suma en su cuenta corriente.</p>}
          {editable && c.estado === 'pendiente' && (
            <>
              <div className="flex gap-2">
                <input type="date" className={INPUT} value={debitado} min={c.emitido} max={hoy} onChange={(e) => setDebitado(e.target.value)} aria-label="Día del débito" />
                <button type="button" className={CHICO} disabled={ocupado} onClick={() => void enviar(API, { accion: 'estado', id: c.id, estado: 'debitado', debitado_el: debitado }, 'Marcado como debitado')}>Se debitó</button>
              </div>
              <div className="flex gap-2">
                <input className={INPUT} value={motivo} onChange={(e) => setMotivo(e.target.value)} placeholder="Qué pasó: se anuló, lo rechazó el banco…" />
                <button
                  type="button"
                  className={cn(CHICO, 'bg-[#ea504c]')}
                  disabled={ocupado || !motivo.trim()}
                  onClick={() => {
                    if (!window.confirm('Un cheque anulado o rechazado no cuenta como pago: la deuda con el proveedor vuelve. ¿Seguro?')) return
                    void enviar(API, { accion: 'estado', id: c.id, estado: 'anulado', motivo }, 'Marcado como anulado')
                  }}
                >
                  Anular
                </button>
              </div>
            </>
          )}
          {editable && c.estado !== 'pendiente' && (
            <button type="button" className={BOTON_SUAVE} disabled={ocupado} onClick={() => void enviar(API, { accion: 'estado', id: c.id, estado: 'pendiente' }, 'Vuelve a por debitar')}>
              Volver a «por debitar»
            </button>
          )}
          <div className="flex items-center justify-between gap-2 pt-0.5">
            <Link href={`/contable/cuentas/${c.cuit}`} className="text-[12px] font-semibold text-[#006d5a] underline underline-offset-2">Cuenta del proveedor</Link>
            {editable && (
              <button
                type="button"
                className="text-[12px] font-semibold text-[#a39e97] underline underline-offset-2 disabled:opacity-50"
                disabled={ocupado}
                onClick={() => {
                  if (!window.confirm(`¿Borrar el ${nombreCheque(c)}? Es solo para lo cargado por error; si se anuló, usá «Anular».`)) return
                  void enviar('/api/contable/cuentas', { accion: 'borrar_movimiento', id: c.id }, 'Borrado')
                }}
              >
                Borrar (cargado por error)
              </button>
            )}
          </div>
        </div>
      )}
    </li>
  )
}

export default function ChequesPage() {
  const { data, error, isLoading, mutate } = useSWR<Respuesta>(API, fetcherIva, { revalidateOnFocus: false })
  const [cargando, setCargando] = useState(false)

  const encabezado = (
    <div className="flex items-center gap-2.5">
      <div className="flex size-9 items-center justify-center rounded-xl bg-[#006d5a]/10">
        <Banknote className="size-4 text-[#006d5a]" strokeWidth={1.75} />
      </div>
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-[#3d2c24]">Cheques</h1>
        <p className="text-[12px] text-[#7d6c64]">Emitidos · cuánto sale del banco y cuándo</p>
      </div>
    </div>
  )

  if (isLoading && !data) return <div className="mx-auto max-w-lg space-y-4 pb-32">{encabezado}<LoadingState /></div>
  if (error && !data) {
    const status = (error as { status?: number }).status
    return (
      <div className="mx-auto max-w-lg space-y-4 pb-32">
        {encabezado}
        <p className="py-6 text-center text-sm text-[#7d6c64]">{status === 403 ? 'Los cheques los ven solo los socios y el Jefe de Operaciones.' : (error as Error).message}</p>
      </div>
    )
  }
  if (!data) return null
  if (!data.disponible) return <div className="mx-auto max-w-lg space-y-4 pb-32">{encabezado}<p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[12px] font-semibold text-[#ea504c]">{data.error}</p></div>
  const d = data
  const hoy = d.hoy
  const editable = !d.sinTabla && !d.sinCheques

  const pendientes = d.cheques.filter((c) => c.estado === 'pendiente')
  const debitados = d.cheques.filter((c) => c.estado === 'debitado').sort((a, b) => (b.debitadoEl ?? '').localeCompare(a.debitadoEl ?? ''))
  const anulados = d.cheques.filter((c) => c.estado === 'anulado').sort((a, b) => b.emitido.localeCompare(a.emitido))
  const total = pendientes.reduce((s, c) => s + c.importe, 0)
  const porBanco = new Map<string, number>()
  for (const c of pendientes) porBanco.set(c.cuenta ?? 'Sin banco', (porBanco.get(c.cuenta ?? 'Sin banco') ?? 0) + c.importe)

  // Por debitar, por día: lo que ya se puede cobrar va junto arriba; el acumulado
  // es la plata que tiene que haber en el banco hasta ese día
  const grupos: { clave: string; titulo: string; cheques: Cheque[]; total: number; acumulado: number }[] = []
  let acumulado = 0
  const yaCobrables = pendientes.filter((c) => c.cobro <= hoy)
  if (yaCobrables.length) {
    const t = yaCobrables.reduce((s, c) => s + c.importe, 0)
    acumulado += t
    grupos.push({ clave: 'ya', titulo: 'Ya se pueden cobrar', cheques: yaCobrables, total: t, acumulado })
  }
  for (const c of pendientes.filter((x) => x.cobro > hoy)) {
    const ultimo = grupos.at(-1)
    acumulado += c.importe
    if (ultimo && ultimo.clave === c.cobro) {
      ultimo.cheques.push(c)
      ultimo.total += c.importe
      ultimo.acumulado = acumulado
    } else {
      grupos.push({ clave: c.cobro, titulo: `${diaSemana(c.cobro)} ${fechaCorta(c.cobro)}`, cheques: [c], total: c.importe, acumulado })
    }
  }
  const recientes = debitados.filter((c) => (c.debitadoEl ?? '') >= sumarDias(hoy, -60))

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}

      <section className={TARJETA}>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#a39e97]">Por debitar</p>
        <p className="font-display text-2xl font-bold tabular-nums text-[#3d2c24]">{pesos(total)}</p>
        <p className="text-[12px] text-[#7d6c64]">{pendientes.length === 1 ? '1 cheque entregado que todavía no salió del banco' : `${pendientes.length} cheques entregados que todavía no salieron del banco`}</p>
        {porBanco.size > 0 && (
          <div className="space-y-0.5 text-[12px] tabular-nums text-[#7d6c64]">
            {[...porBanco].map(([banco, t]) => <p key={banco} className="flex justify-between"><span>{banco}</span><span>{pesos(t)}</span></p>)}
          </div>
        )}
        {d.sinTabla && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-[11.5px] font-semibold text-[#ea504c]">Falta correr la migración 20261221_contable_cuentas_corrientes.sql.</p>}
        {!d.sinTabla && d.sinCheques && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-[11.5px] font-semibold text-[#ea504c]">Se puede mirar, pero para cargar y marcar cheques falta correr la migración 20261222_contable_cheques.sql.</p>}
      </section>

      {editable && (cargando ? (
        <CargarCheque d={d} onCancelar={() => setCargando(false)} onListo={() => { setCargando(false); void mutate() }} />
      ) : (
        <button type="button" className={BOTON} onClick={() => setCargando(true)}>Cargar un cheque</button>
      ))}

      <section className="space-y-3">
        {grupos.length === 0 ? (
          <p className="rounded-2xl bg-white p-3.5 text-[12px] leading-snug text-[#7d6c64] ring-1 ring-[#ebe6df]">No hay cheques por debitar. Cargá los que ya están entregados, aunque sean de antes del 30/11.</p>
        ) : (
          grupos.map((g) => (
            <div key={g.clave} className="space-y-1.5">
              <div className="flex items-baseline justify-between gap-2 px-1">
                <h2 className={cn('text-[13px] font-bold', g.clave === 'ya' ? 'text-[#9a6418]' : 'capitalize text-[#3d2c24]')}>{g.titulo}</h2>
                <span className="text-right text-[11px] tabular-nums text-[#7d6c64]">
                  <b className="text-[12.5px] text-[#3d2c24]">{pesos(g.total)}</b>
                  {g.acumulado !== g.total && <span className="block">hasta acá {pesos(g.acumulado)}</span>}
                </span>
              </div>
              {g.clave === 'ya' && <p className="px-1 text-[11px] leading-snug text-[#a39e97]">El proveedor los puede depositar cualquier día: esta plata ya tiene que estar en el banco.</p>}
              <ul className="space-y-1.5">{g.cheques.map((c) => <FilaCheque key={c.id} c={c} hoy={hoy} editable={editable} onCambio={() => mutate()} />)}</ul>
            </div>
          ))
        )}
      </section>

      {recientes.length > 0 && (
        <details className="rounded-2xl bg-white p-3.5 ring-1 ring-[#ebe6df]">
          <summary className="cursor-pointer text-[13px] font-bold text-[#3d2c24]">Debitados en los últimos 60 días ({recientes.length})</summary>
          <ul className="mt-2 space-y-1.5">{recientes.map((c) => <FilaCheque key={c.id} c={c} hoy={hoy} editable={editable} onCambio={() => mutate()} />)}</ul>
        </details>
      )}
      {anulados.length > 0 && (
        <details className="rounded-2xl bg-white p-3.5 ring-1 ring-[#ebe6df]">
          <summary className="cursor-pointer text-[13px] font-bold text-[#3d2c24]">Anulados o rechazados ({anulados.length})</summary>
          <ul className="mt-2 space-y-1.5">{anulados.map((c) => <FilaCheque key={c.id} c={c} hoy={hoy} editable={editable} onCambio={() => mutate()} />)}</ul>
        </details>
      )}

      <details className="rounded-2xl bg-white p-3.5 text-[12px] text-[#7d6c64] ring-1 ring-[#ebe6df]">
        <summary className="cursor-pointer text-[13px] font-bold text-[#3d2c24]">Cómo se usa</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-4 leading-snug">
          <li><b>Cargá cada cheque cuando se entrega</b>: a quién, banco, número, importe y desde cuándo se puede cobrar. Es un pago: baja la deuda en la cuenta corriente del proveedor.</li>
          <li><b>Los que ya estaban entregados</b> antes del 30/11 también se cargan: quedan solo para este control, porque ya están en el saldo del proveedor.</li>
          <li><b>Cuando sale del banco</b>, tocá el cheque y «Se debitó». Más adelante esto se va a hacer solo con el extracto.</li>
          <li><b>Si se anula o lo rechaza el banco</b>, «Anular»: deja de contar como pago y la deuda con el proveedor vuelve.</li>
        </ol>
      </details>
    </div>
  )
}
