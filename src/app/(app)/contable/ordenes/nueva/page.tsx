'use client'

import { Suspense, useMemo, useState } from 'react'
import { useRouter, useSearchParams } from 'next/navigation'
import useSWR from 'swr'
import { toast } from 'sonner'
import { Check, Loader2, ReceiptText, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { NoDisponible } from '@/lib/contable/plan'
import type { FacturaParaPagar, FacturasRespuesta, ParaArmarRespuesta, ProveedorParaPagar } from '@/lib/contable/ordenes'
import { BOTON, BOTON_SUAVE, INPUT, LABEL, TARJETA, aTexto, enviarIva, fechaCorta, fetcherIva, leerPlata, pesos } from '../../../iva/_components/formato'
import { Encabezado, Estado } from '../../contabilidad/_components/comun'

// ---------------------------------------------------------------------------
// Armar una orden de pago: el proveedor, qué facturas (y cuánto de cada una)
// o un pago a cuenta. La autoriza después un socio que no la armó.
// ---------------------------------------------------------------------------

const API = '/api/contable/ordenes'
const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const hoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
const ENCABEZADO = <Encabezado titulo="Armar orden de pago" subtitulo="Qué facturas se pagan y por cuánto" icon={ReceiptText} volver="/contable/ordenes" />

function ElegirProveedor({ alElegir }: { alElegir: (cuit: string) => void }) {
  const { data, error, isLoading } = useSWR<ParaArmarRespuesta | NoDisponible>(`${API}?armar=1`, fetcherIva, { revalidateOnFocus: false })
  const [buscar, setBuscar] = useState('')
  const d = data?.disponible ? data : null
  const lista = useMemo(() => {
    if (!d) return [] as ProveedorParaPagar[]
    const q = norm(buscar.trim())
    if (!q) return d.proveedores
    const digitos = buscar.replace(/\D/g, '')
    const coincide = (x: { cuit: string; nombre: string }) => norm(x.nombre).includes(q) || (digitos.length >= 3 && x.cuit.includes(digitos))
    const ya = new Set(d.proveedores.map((p) => p.cuit))
    return [
      ...d.proveedores.filter(coincide),
      ...d.conocidos.filter((c) => !ya.has(c.cuit) && coincide(c)).slice(0, 20).map((c) => ({ ...c, saldo: 0, sinPagar: 0, enCuentaCorriente: false })),
    ]
  }, [d, buscar])
  if (!d) return <Estado encabezado={ENCABEZADO} cargando={isLoading && !data} error={error} noDisponible={data && !data.disponible ? data.error : null} />
  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {ENCABEZADO}
      {d.fudoError && <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[11.5px] font-semibold text-[#ea504c]">Fudo no respondió ({d.fudoError}): pueden faltar facturas.</p>}
      <section className={TARJETA}>
        <h2 className="text-[13px] font-bold text-[#3d2c24]">¿A qué proveedor?</h2>
        <label className="relative block">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#a39e97]" />
          <input className={cn(INPUT, 'pl-9')} placeholder="Buscar por nombre o CUIT" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        </label>
        {!lista.length ? (
          <p className="text-[12px] text-[#7d6c64]">{buscar ? 'No aparece ninguno con eso.' : 'No hay proveedores con deuda.'}</p>
        ) : (
          <ul className="divide-y divide-[#f3efe9]">
            {lista.map((p) => (
              <li key={p.cuit}>
                <button type="button" className="flex w-full items-center gap-2 py-2.5 text-left active:bg-[#faf8f5]" onClick={() => alElegir(p.cuit)}>
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-semibold text-[#3d2c24]">{p.nombre}</span>
                    <span className="block text-[10.5px] text-[#a39e97]">CUIT {p.cuit}{p.enCuentaCorriente ? ' · en cuenta corriente' : ''}</span>
                  </span>
                  {p.saldo > 0.009 && <span className="shrink-0 text-right text-[12px] font-bold tabular-nums text-[#3d2c24]">{pesos(p.saldo)}<span className="block text-[10px] font-normal text-[#a39e97]">le debemos</span></span>}
                </button>
              </li>
            ))}
          </ul>
        )}
      </section>
    </div>
  )
}

function ElegirFacturas({ cuit, alVolver }: { cuit: string; alVolver: () => void }) {
  const router = useRouter()
  const { data, error, isLoading } = useSWR<FacturasRespuesta | NoDisponible>(`${API}?armar=1&cuit=${cuit}`, fetcherIva, { revalidateOnFocus: false })
  // ref → cuánto se paga (texto): por defecto, todo lo que falta
  const [elegidas, setElegidas] = useState<Record<string, string>>({})
  const [aCuenta, setACuenta] = useState('')
  const [usarAnticipo, setUsarAnticipo] = useState(true)
  const [fecha, setFecha] = useState(hoy)
  const [nota, setNota] = useState('')
  const [guardando, setGuardando] = useState(false)
  const d = data?.disponible ? data : null
  if (!d) return <Estado encabezado={ENCABEZADO} cargando={isLoading && !data} error={error} noDisponible={data && !data.disponible ? data.error : null} />

  const r2 = (n: number) => Math.round(n * 100) / 100
  const libres = d.facturas.filter((f) => f.pendiente > 0.009)
  const importeDe = (f: FacturaParaPagar) => leerPlata(elegidas[f.ref] ?? '') ?? 0
  const malas = libres.filter((f) => f.ref in elegidas && (importeDe(f) <= 0 || importeDe(f) > f.pendiente + 0.01))
  const deFacturas = r2(libres.reduce((s, f) => s + (f.ref in elegidas ? importeDe(f) : 0), 0))
  const nCuenta = leerPlata(aCuenta) ?? 0
  // El anticipo a favor paga facturas; no se puede dar otro anticipo en la misma orden
  const hayAnticipo = d.anticipo > 0.009
  const aplicado = hayAnticipo && usarAnticipo && nCuenta <= 0 ? r2(Math.min(d.anticipo, deFacturas)) : 0
  const total = r2(deFacturas + nCuenta)
  const conPlata = r2(total - aplicado)
  const listo = total > 0 && !malas.length && !!fecha
  const alternar = (f: FacturaParaPagar) => setElegidas((x) => {
    const y = { ...x }
    if (f.ref in y) delete y[f.ref]
    else y[f.ref] = aTexto(f.pendiente)
    return y
  })
  const todas = () => setElegidas(Object.fromEntries(libres.map((f) => [f.ref, aTexto(f.pendiente)])))

  async function armar() {
    setGuardando(true)
    const r = await enviarIva<{ ok: true; id: string; numero: number }>(API, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        accion: 'armar', cuit, fecha, nota, a_cuenta: nCuenta, anticipo_aplicado: aplicado,
        facturas: libres.filter((f) => f.ref in elegidas).map((f) => ({ ref: f.ref, importe: importeDe(f) })),
      }),
    })
    if (!r.ok) {
      setGuardando(false)
      return void toast.error(r.error)
    }
    toast.success(`Orden de pago N° ${r.data.numero} armada`)
    router.push(`/contable/ordenes/${r.data.id}`)
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {ENCABEZADO}
      <section className={TARJETA}>
        <div className="flex items-start gap-2">
          <div className="min-w-0 flex-1">
            <p className="text-[13px] font-bold text-[#3d2c24]">{d.proveedor.nombre}</p>
            <p className="text-[11px] text-[#a39e97]">CUIT {d.proveedor.cuit}{d.proveedor.saldo > 0.009 ? ` · le debemos ${pesos(d.proveedor.saldo)}` : ''}</p>
          </div>
          <button type="button" className="shrink-0 text-[12px] font-semibold text-[#006d5a]" onClick={alVolver}>Cambiar</button>
        </div>
      </section>
      {d.fudoError && <p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[11.5px] font-semibold text-[#ea504c]">Fudo no respondió ({d.fudoError}): no se pueden ver sus facturas. Probá de nuevo en un rato.</p>}

      <section className={TARJETA}>
        <div className="flex items-baseline justify-between gap-2">
          <h2 className="text-[13px] font-bold text-[#3d2c24]">Facturas sin pagar</h2>
          {libres.length > 1 && <button type="button" className="text-[12px] font-semibold text-[#006d5a]" onClick={todas}>Elegir todas</button>}
        </div>
        {!d.facturas.length ? (
          <p className="text-[12px] text-[#7d6c64]">No tiene facturas sin pagar. Si hay que pagarle antes de que llegue la factura, poné el importe como anticipo.</p>
        ) : (
          <ul className="space-y-1.5">
            {d.facturas.map((f) => {
              const elegida = f.ref in elegidas
              const bloqueada = f.pendiente <= 0.009
              const mala = malas.includes(f)
              return (
                <li key={f.ref} className={cn('rounded-xl px-2.5 py-2 ring-1', elegida ? 'bg-[#f0f7f5] ring-[#006d5a]/30' : 'bg-[#faf8f5] ring-transparent', bloqueada && 'opacity-60')}>
                  <button type="button" disabled={bloqueada} className="flex w-full items-center gap-2 text-left" onClick={() => alternar(f)}>
                    <span className={cn('flex size-5 shrink-0 items-center justify-center rounded-md ring-1', elegida ? 'bg-[#006d5a] ring-[#006d5a]' : 'bg-white ring-[#ebe6df]')}>{elegida && <Check className="size-3.5 text-white" />}</span>
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[12px] font-semibold text-[#3d2c24]">{f.detalle}</span>
                      <span className="block text-[10.5px] text-[#a39e97]">
                        {fechaCorta(f.fecha)}
                        {f.pagado > 0.009 ? ` · total ${pesos(f.total)}, ya pagado ${pesos(f.pagado)}` : ''}
                        {f.enOrden ? (bloqueada ? ` · entera en la orden N° ${f.enOrden.numero}` : ` · ${pesos(f.enOrden.importe)} en la orden N° ${f.enOrden.numero}`) : ''}
                      </span>
                    </span>
                    {!bloqueada && <span className="shrink-0 text-[12.5px] font-bold tabular-nums text-[#3d2c24]">{pesos(f.pendiente)}</span>}
                  </button>
                  {elegida && (
                    <label className="mt-1.5 flex items-center gap-2 pl-7">
                      <span className="text-[11px] text-[#7d6c64]">Se paga</span>
                      <input inputMode="decimal" aria-label={`Cuánto se paga de ${f.detalle}`} className={cn(INPUT, 'min-w-0 flex-1 py-1.5 text-right tabular-nums', mala && 'border-[#ea504c]')} value={elegidas[f.ref]} onChange={(e) => setElegidas((x) => ({ ...x, [f.ref]: e.target.value }))} />
                    </label>
                  )}
                  {mala && <p className="pl-7 pt-1 text-[11px] font-semibold text-[#ea504c]">Tiene que ser más que 0 y hasta {pesos(f.pendiente)}</p>}
                </li>
              )
            })}
          </ul>
        )}
        {deFacturas > 0 && <p className="text-[11px] leading-snug text-[#7d6c64]">Para pagar solo una parte de una factura, cambiá el importe. El resto queda para otra orden.</p>}
        {aplicado <= 0 && (
          <label className="block space-y-1"><span className={LABEL}>Anticipo (todavía no llegó la factura)</span><input inputMode="decimal" className={cn(INPUT, 'tabular-nums')} placeholder="0" value={aCuenta} onChange={(e) => setACuenta(e.target.value)} /></label>
        )}
      </section>

      {hayAnticipo && (
        <section className={TARJETA}>
          <button type="button" className="flex w-full items-start gap-2 text-left" onClick={() => setUsarAnticipo((x) => !x)}>
            <span className={cn('mt-px flex size-5 shrink-0 items-center justify-center rounded-md ring-1', usarAnticipo ? 'bg-[#006d5a] ring-[#006d5a]' : 'bg-white ring-[#ebe6df]')}>{usarAnticipo && <Check className="size-3.5 text-white" />}</span>
            <span className="min-w-0 flex-1">
              <span className="block text-[13px] font-bold text-[#3d2c24]">Usar el anticipo a favor: {pesos(d.anticipo)}</span>
              <span className="block text-[11px] leading-snug text-[#7d6c64]">Se le pagó antes de que llegara la factura. Paga primero las facturas elegidas; con plata, solo lo que falte.</span>
            </span>
          </button>
          {usarAnticipo && nCuenta > 0 && <p className="text-[11px] font-semibold text-[#9a6418]">Con un anticipo nuevo en la misma orden no se puede usar: sacá el anticipo de arriba.</p>}
        </section>
      )}

      <section className={TARJETA}>
        <dl className="space-y-1 text-[12.5px] tabular-nums">
          {deFacturas > 0 && <div className="flex justify-between gap-2"><dt className="text-[#7d6c64]">Facturas</dt><dd className="text-[#3d2c24]">{pesos(deFacturas)}</dd></div>}
          {nCuenta > 0 && <div className="flex justify-between gap-2"><dt className="text-[#7d6c64]">Anticipo que se da</dt><dd className="text-[#3d2c24]">{pesos(nCuenta)}</dd></div>}
          {aplicado > 0 && <div className="flex justify-between gap-2"><dt className="text-[#7d6c64]">Con el anticipo a favor</dt><dd className="text-[#3d2c24]">−{pesos(aplicado)}</dd></div>}
          <div className="flex items-baseline justify-between gap-2 border-t border-[#f3efe9] pt-1"><dt className="font-bold text-[#3d2c24]">A pagar</dt><dd className="text-[17px] font-bold text-[#3d2c24]">{pesos(conPlata)}</dd></div>
        </dl>
        <label className="block space-y-1"><span className={LABEL}>Fecha de la orden</span><input type="date" className={cn(INPUT, 'px-2 text-[13px]')} value={fecha} max={d.hoy} onChange={(e) => setFecha(e.target.value)} /></label>
        <label className="block space-y-1"><span className={LABEL}>Nota</span><input className={INPUT} placeholder="Opcional: cómo y cuándo se paga" value={nota} onChange={(e) => setNota(e.target.value)} /></label>
        <button type="button" className={BOTON} disabled={!listo || guardando} onClick={() => void armar()}>
          {guardando ? <Loader2 className="size-4 animate-spin" /> : conPlata > 0 ? `Armar la orden por ${pesos(conPlata)}` : 'Armar la orden (se paga con el anticipo)'}
        </button>
        <button type="button" className={BOTON_SUAVE} onClick={alVolver}>Volver</button>
        <p className="text-[11px] leading-snug text-[#7d6c64]">Queda para que la autorice un socio que no sea quien la armó. Todavía no baja la deuda: eso pasa cuando se carga el pago.</p>
      </section>
    </div>
  )
}

function Armar() {
  const q = useSearchParams()
  const [cuit, setCuit] = useState(() => (q.get('cuit') ?? '').replace(/\D/g, ''))
  const cambiar = (c: string) => {
    setCuit(c)
    window.history.replaceState(null, '', c ? `?cuit=${c}` : window.location.pathname)
  }
  return cuit.length === 11 ? <ElegirFacturas key={cuit} cuit={cuit} alVolver={() => cambiar('')} /> : <ElegirProveedor alElegir={cambiar} />
}

export default function NuevaOrdenPage() {
  return (
    <Suspense fallback={<Estado encabezado={ENCABEZADO} cargando error={null} />}>
      <Armar />
    </Suspense>
  )
}
