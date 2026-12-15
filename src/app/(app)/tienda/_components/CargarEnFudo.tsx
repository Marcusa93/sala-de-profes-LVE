'use client'

import { useState } from 'react'
import { AlertTriangle, Check, Copy, Loader2, ReceiptText } from 'lucide-react'
import { toast } from 'sonner'
import type { RespuestaVentasStaff, VentaStaff } from '@/lib/tienda/tipos'
import { comentarioFudo, fmtFechaHora, fmtPesos } from './formato'

// ---------------------------------------------------------------------------
// «Cargala en Fudo»: los datos de una venta web cobrada para cargarla a mano en
// la caja (la API de Fudo no deja crear ventas). Fudo baja el stock al cargarla;
// la app no lo toca. Después se marca «Ya la cargué» y el cuadro desaparece.
// ---------------------------------------------------------------------------

type Props = {
  venta: VentaStaff
  productosFudo: RespuestaVentasStaff['productos_fudo']
  /** socio o encargado: puede deshacer «Ya la cargué» */
  esManager: boolean
  onCargada: (venta: VentaStaff, cargada: boolean) => Promise<boolean>
}

/** Importe que no se corta al final del renglón. */
const Resta = ({ n }: { n: number }) => <span className="whitespace-nowrap">−{fmtPesos(n)}</span>

function Dato({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div className="flex gap-3 py-1.5">
      <dt className="w-20 shrink-0 text-[11px] text-[#7d6c64]">{label}</dt>
      <dd className="min-w-0 flex-1 break-words text-xs font-semibold text-[#3d2c24]">{children}</dd>
    </div>
  )
}

export function CargarEnFudo({ venta, productosFudo, esManager, onCargada }: Props) {
  const [enviando, setEnviando] = useState(false)
  const fudo = venta.fudo
  if (!fudo) return null

  async function marcar(cargada: boolean) {
    setEnviando(true)
    await onCargada(venta, cargada)
    setEnviando(false)
  }

  if (!fudo.por_cargar) {
    if (!fudo.cargada_at) return null
    if (venta.estado === 'cancelado') {
      return (
        <p className="mx-4 mt-2 flex items-start gap-1.5 rounded-xl bg-[#fef2f2] px-3 py-2 text-xs font-semibold text-[#b23121]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          Estaba cargada en Fudo: anulá la venta allá también, así vuelve el stock.
        </p>
      )
    }
    return (
      <div className="mx-4 mt-2 flex items-center gap-2 text-[11px] text-[#7d6c64]">
        <Check className="size-3.5 shrink-0 text-[#006d5a]" aria-hidden />
        <span className="min-w-0 flex-1">
          Cargada en Fudo {fmtFechaHora(fudo.cargada_at)}{fudo.cargada_por_nombre ? ` por ${fudo.cargada_por_nombre}` : ''}
        </span>
        {esManager && (
          <button
            type="button"
            onClick={() => void marcar(false)}
            disabled={enviando}
            className="h-9 shrink-0 rounded-lg px-2 font-semibold text-[#7d6c64] underline active:scale-95 disabled:opacity-60"
          >
            Deshacer
          </button>
        )}
      </div>
    )
  }

  const comentario = comentarioFudo(venta)
  const descuento = venta.descuento + venta.descuento_transferencia
  const bolsas = venta.items.reduce((acc, it) => acc + it.cantidad, 0)

  async function copiar() {
    try {
      await navigator.clipboard.writeText(comentario)
      toast.success('Comentario copiado: pegalo en la venta de Fudo')
    } catch {
      toast.error('No se pudo copiar')
    }
  }

  return (
    <section aria-label={`Cargar ${venta.codigo} en Fudo`} className="mx-4 mt-3 rounded-xl bg-[#fdf6ec] p-3 ring-1 ring-[#d4943a]/30">
      <h4 className="flex items-center gap-1.5 text-sm font-bold text-[#9a6418]">
        <ReceiptText className="size-4 shrink-0" aria-hidden />
        Cargala en Fudo
      </h4>
      <dl className="mt-1 divide-y divide-[#d4943a]/15">
        <Dato label="Producto">
          <ul className="space-y-1">
            {venta.items.map((it, i) => {
              const f = it.producto_id ? productosFudo[it.producto_id] : undefined
              return (
                <li key={i}>
                  {it.cantidad} × {f?.nombre ?? it.nombre}
                  {f && <span className="font-normal text-[#7d6c64]"> (#{f.id})</span>}
                  <span className="whitespace-nowrap font-normal text-[#7d6c64]"> a {fmtPesos(it.precio_unitario)}</span>
                </li>
              )
            })}
          </ul>
        </Dato>
        {descuento > 0 && (
          <Dato label="Descuento">
            {venta.descuento > 0 && (
              <p>Promo {venta.promo_nombre ?? ''}: <Resta n={venta.descuento} /></p>
            )}
            {venta.descuento_transferencia > 0 && (
              <p>
                {venta.descuento_transferencia_pct} % por transferencia: <Resta n={venta.descuento_transferencia} />
              </p>
            )}
            {venta.descuento > 0 && venta.descuento_transferencia > 0 && <p>En total: <Resta n={descuento} /></p>}
          </Dato>
        )}
        {venta.costo_envio > 0 && <Dato label="Envío">{fmtPesos(venta.costo_envio)}</Dato>}
        <Dato label="Medio de pago">{venta.pago_metodo === 'mercadopago' ? 'Mercado Pago' : 'Transferencias'}</Dato>
        <Dato label="Total">{fmtPesos(venta.total)}</Dato>
        <Dato label="Cliente">
          {venta.cliente_nombre} <span className="whitespace-nowrap font-normal text-[#7d6c64]">{venta.cliente_telefono}</span>
        </Dato>
        <div className="flex items-center gap-3 py-1.5">
          <dt className="w-20 shrink-0 text-[11px] text-[#7d6c64]">Comentario</dt>
          <dd className="min-w-0 flex-1 break-words text-xs font-semibold text-[#3d2c24]">{comentario}</dd>
          <button
            type="button"
            onClick={() => void copiar()}
            aria-label="Copiar el comentario"
            className="flex size-11 shrink-0 items-center justify-center rounded-lg bg-white text-[#9a6418] ring-1 ring-[#d4943a]/30 active:scale-95"
          >
            <Copy className="size-4" aria-hidden />
          </button>
        </div>
      </dl>
      {fudo.stock_ya_descontado && (
        <p className="mt-2 flex items-start gap-1.5 rounded-lg bg-white px-2.5 py-2 text-[11px] font-semibold text-[#b23121]">
          <AlertTriangle className="mt-0.5 size-3.5 shrink-0" aria-hidden />
          A esta venta la app ya le bajó el stock al cobrarla. Al cargarla, Fudo lo baja otra vez: después sumale {bolsas} al stock.
        </p>
      )}
      <button
        type="button"
        onClick={() => void marcar(true)}
        disabled={enviando}
        className="mt-2 flex h-11 w-full items-center justify-center gap-1.5 rounded-xl bg-[#9a6418] text-xs font-semibold text-white active:scale-95 disabled:opacity-60"
      >
        {enviando ? <Loader2 className="size-3.5 animate-spin" aria-hidden /> : <Check className="size-3.5" aria-hidden />}
        Ya la cargué
      </button>
    </section>
  )
}
