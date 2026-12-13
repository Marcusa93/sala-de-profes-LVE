'use client'

import { useMemo, useState } from 'react'
import Link from 'next/link'
import { useRouter } from 'next/navigation'
import useSWR from 'swr'
import { toast } from 'sonner'
import { ChevronRight, HandCoins, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import { LoadingState } from '@/components/ui/LoadingState'
import type { CuentaProveedor, CuentasRespuesta } from '@/lib/contable/cuentas'
import { enviarIva, fechaCorta, fetcherIva, INPUT, pesos, TARJETA } from '../../iva/_components/formato'
import { textoSaldo } from './_components/saldo'

// ---------------------------------------------------------------------------
// Cuentas corrientes de proveedores (Joaquín, 10/12)
// ---------------------------------------------------------------------------
// Saldo al 30/11 (conciliado con cada proveedor) + facturas de ARCA − pagos de
// Fudo (los dos locales) − pagos cargados acá. El cálculo está en
// lib/contable/cuentas. Lo ven los mismos que el IVA.
// ---------------------------------------------------------------------------

type Respuesta = CuentasRespuesta | { disponible: false; error: string }

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()

function FilaCuenta({ c }: { c: CuentaProveedor }) {
  const s = textoSaldo(c.saldo)
  return (
    <li>
      <Link href={`/contable/cuentas/${c.cuit}`} className="flex items-center gap-2 rounded-xl bg-white px-3 py-2.5 ring-1 ring-[#f3efe9] active:bg-[#faf8f5]">
        <span className="min-w-0 flex-1">
          <span className="block truncate text-[13px] font-bold text-[#3d2c24]">{c.nombre}</span>
          <span className="flex flex-wrap items-center gap-1 text-[10.5px] text-[#a39e97]">
            CUIT {c.cuit}
            {c.enCuentaCorriente && c.saldoInicialOrigen === 'falta' && <span className="rounded-full bg-[#fdf3e3] px-1.5 py-px font-bold text-[#9a6418]">Falta el saldo al {fechaCorta(c.saldoAl)}</span>}
            {c.sinPagarFudo.cantidad > 0 && <span className="rounded-full bg-[#f3efe9] px-1.5 py-px font-semibold text-[#7d6c64]">Fudo: {c.sinPagarFudo.cantidad} sin pagar</span>}
          </span>
        </span>
        <span className="shrink-0 text-right">
          <span className={cn('block whitespace-nowrap text-[13px] font-bold tabular-nums', s.cls)}>{s.txt}</span>
          {c.saldo > 0.009 && <span className="block text-[10px] text-[#a39e97]">le debemos</span>}
          {c.fuenteCompras === 'fudo' && Math.abs(c.saldo - c.sinPagarFudo.total) > 1 && <span className="block text-[10px] font-semibold text-[#9a6418]">Fudo: {pesos(c.sinPagarFudo.total)}</span>}
        </span>
        <ChevronRight className="size-4 shrink-0 text-[#a39e97]" />
      </Link>
    </li>
  )
}

export default function CuentasCorrientesPage() {
  const router = useRouter()
  const { data, error, isLoading } = useSWR<Respuesta>('/api/contable/cuentas', fetcherIva, { revalidateOnFocus: false })
  const [buscar, setBuscar] = useState('')
  const [nombreNuevo, setNombreNuevo] = useState('')
  const [creando, setCreando] = useState(false)

  const ok = data && data.disponible ? data : null
  const q = norm(buscar.trim())
  const cuitBuscado = buscar.replace(/\D/g, '')

  const encontrados = useMemo(() => {
    if (!ok || !q) return []
    const yaEstan = new Set(ok.cuentas.map((c) => c.cuit))
    const lista = new Map<string, string>()
    for (const c of ok.otros) lista.set(c.cuit, c.nombre)
    for (const c of ok.conocidos) if (!lista.has(c.cuit)) lista.set(c.cuit, c.nombre)
    return [...lista].filter(([cuit, nombre]) => !yaEstan.has(cuit) && (norm(nombre).includes(q) || cuit.includes(q.replace(/\D/g, '') || '¬'))).slice(0, 12)
  }, [ok, q])

  async function crear() {
    if (cuitBuscado.length !== 11 || !nombreNuevo.trim()) return void toast.error('Poné el CUIT (11 números) y el nombre')
    setCreando(true)
    const r = await enviarIva('/api/contable/cuentas', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'guardar', cuit: cuitBuscado, nombre: nombreNuevo.trim() }) })
    setCreando(false)
    if (!r.ok) return void toast.error(r.error)
    router.push(`/contable/cuentas/${cuitBuscado}`)
  }

  const encabezado = (
    <div className="flex items-center gap-2.5">
      <div className="flex size-9 items-center justify-center rounded-xl bg-[#006d5a]/10">
        <HandCoins className="size-4 text-[#006d5a]" strokeWidth={1.75} />
      </div>
      <div className="min-w-0 flex-1">
        <h1 className="font-display text-xl font-bold tracking-tight text-[#3d2c24]">Cuentas corrientes</h1>
        <p className="text-[12px] text-[#7d6c64]">Proveedores · Santa Fe y la 24</p>
      </div>
    </div>
  )

  if (isLoading && !data) return <div className="mx-auto max-w-lg space-y-4 pb-32">{encabezado}<LoadingState message="Juntando ARCA y Fudo…" /></div>
  if (error && !data) {
    const status = (error as { status?: number }).status
    return (
      <div className="mx-auto max-w-lg space-y-4 pb-32">
        {encabezado}
        <p className="py-6 text-center text-sm text-[#7d6c64]">{status === 403 ? 'Las cuentas corrientes las ven solo los socios y el Jefe de Operaciones.' : (error as Error).message}</p>
      </div>
    )
  }
  if (!data) return null
  if (!data.disponible) return <div className="mx-auto max-w-lg space-y-4 pb-32">{encabezado}<p className="rounded-xl bg-[#fef2f2] px-3 py-2.5 text-[12px] font-semibold text-[#ea504c]">{data.error}</p></div>
  const d = data

  const debemos = d.cuentas.reduce((s, c) => s + Math.max(0, c.saldo), 0)
  const faltanSaldos = d.cuentas.filter((c) => c.saldoInicialOrigen === 'falta').length
  const sugeridos = d.otros.filter((c) => c.sinPagarFudo.cantidad > 0).slice(0, 8)

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}

      <section className={TARJETA}>
        <p className="text-[11px] font-semibold uppercase tracking-wider text-[#a39e97]">Le debemos a proveedores</p>
        <p className="font-display text-2xl font-bold tabular-nums text-[#3d2c24]">{pesos(debemos)}</p>
        <p className="text-[11.5px] leading-snug text-[#7d6c64]">
          Saldo de cada proveedor al 30/11, más las compras cargadas en Fudo (o las facturas de ARCA si el proveedor no está en Fudo), menos los pagos de Fudo y los que se cargan acá. Tocá un proveedor para ver de dónde sale cada peso.
        </p>
        {faltanSaldos > 0 && <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] text-[#9a6418]">Falta el saldo al 30/11 de {faltanSaldos} {faltanSaldos === 1 ? 'proveedor' : 'proveedores'}: sin eso, el total no es real.</p>}
        {!d.locales.includes('la_24') && !d.fudoError && <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] text-[#9a6418]">No se están leyendo los pagos del Fudo de la 24.</p>}
        {d.fudoError && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-[11.5px] font-semibold text-[#ea504c]">Fudo no respondió ({d.fudoError}): faltan sus pagos. Probá de nuevo en un rato.</p>}
        {d.sinTabla && <p className="rounded-xl bg-[#fef2f2] px-3 py-2 text-[11.5px] font-semibold text-[#ea504c]">Se puede mirar, pero para cargar saldos y pagos falta correr la migración 20261221_contable_cuentas_corrientes.sql.</p>}
      </section>

      <section className="space-y-2">
        <h2 className="px-1 text-[13px] font-bold text-[#3d2c24]">En cuenta corriente</h2>
        {d.cuentas.length === 0 ? (
          <p className="rounded-2xl bg-white p-3.5 text-[12px] leading-snug text-[#7d6c64] ring-1 ring-[#ebe6df]">
            Todavía no hay ninguno. Buscá abajo los proveedores que se pagan a plazo y cargá el saldo al 30/11 que conciliaste con cada uno.
          </p>
        ) : (
          <ul className="space-y-1.5">{d.cuentas.map((c) => <FilaCuenta key={c.cuit} c={c} />)}</ul>
        )}
      </section>

      <section className={TARJETA}>
        <h2 className="text-[13px] font-bold text-[#3d2c24]">Agregar un proveedor</h2>
        <label className="relative block">
          <Search className="pointer-events-none absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#a39e97]" />
          <input className={cn(INPUT, 'pl-9')} value={buscar} onChange={(e) => setBuscar(e.target.value)} placeholder="Nombre o CUIT" />
        </label>
        {q && (
          <ul className="space-y-1">
            {encontrados.map(([cuit, nombre]) => (
              <li key={cuit}>
                <Link href={`/contable/cuentas/${cuit}`} className="flex items-center gap-2 rounded-xl bg-[#faf8f5] px-3 py-2 active:bg-[#f3efe9]">
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[12.5px] font-semibold text-[#3d2c24]">{nombre}</span>
                    <span className="block text-[10.5px] text-[#a39e97]">CUIT {cuit}</span>
                  </span>
                  <ChevronRight className="size-4 shrink-0 text-[#a39e97]" />
                </Link>
              </li>
            ))}
            {!encontrados.length && cuitBuscado.length !== 11 && <li className="px-1 text-[11.5px] text-[#a39e97]">No está en las facturas de ARCA cargadas. Si tenés el CUIT, escribilo (11 números) para agregarlo.</li>}
          </ul>
        )}
        {cuitBuscado.length === 11 && !encontrados.some(([c]) => c === cuitBuscado) && !d.cuentas.some((c) => c.cuit === cuitBuscado) && (
          <div className="flex gap-2">
            <input className={INPUT} value={nombreNuevo} onChange={(e) => setNombreNuevo(e.target.value)} placeholder="Nombre del proveedor" />
            <button type="button" className="shrink-0 rounded-xl bg-[#006d5a] px-4 text-sm font-bold text-white disabled:opacity-50" disabled={creando || d.sinTabla} onClick={() => void crear()}>
              Agregar
            </button>
          </div>
        )}
        {!q && sugeridos.length > 0 && (
          <div className="space-y-1.5">
            <p className="text-[11.5px] leading-snug text-[#7d6c64]">Estos tienen compras en cuenta corriente en Fudo:</p>
            <ul className="space-y-1.5">{sugeridos.map((c) => <FilaCuenta key={c.cuit} c={c} />)}</ul>
          </div>
        )}
      </section>

      <details className="rounded-2xl bg-white p-3.5 text-[12px] text-[#7d6c64] ring-1 ring-[#ebe6df]">
        <summary className="cursor-pointer text-[13px] font-bold text-[#3d2c24]">Cómo se usa</summary>
        <ol className="mt-2 list-decimal space-y-1.5 pl-4 leading-snug">
          <li><b>Agregá cada proveedor</b> que se paga a plazo y cargale el saldo al 30/11 que conciliaste con él.</li>
          <li><b>Las facturas</b> salen de ARCA: subí Mis Comprobantes Recibidos en IVA (se puede subir el mes en curso las veces que quieras).</li>
          <li><b>Los pagos</b> hechos en Fudo (orden de pago, de los dos locales) se descuentan solos. Los que no pasan por Fudo (cheques de ICBC, transferencias directas) se cargan en la cuenta de cada proveedor.</li>
          <li><b>Si la app no reconoce</b> un proveedor de Fudo, unilo a mano desde la cuenta del proveedor.</li>
        </ol>
      </details>
    </div>
  )
}
