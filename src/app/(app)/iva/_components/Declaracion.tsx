'use client'

import { AlertTriangle, CheckCircle2 } from 'lucide-react'
import { cn } from '@/lib/utils'
import { nombrePeriodo, periodoAnterior } from '@/lib/iva/reglas'
import type { FuenteSaldo, PeriodoIva, Presentado } from '@/lib/iva/tipos'
import { pesos, TARJETA } from './formato'

// ---------------------------------------------------------------------------
// El resultado del mes (F.2051) y lo que falta cargar para que esté completo
// ---------------------------------------------------------------------------

const FUENTE: Record<FuenteSaldo, string> = {
  cargado: 'cargado a mano',
  mes_anterior: 'del cálculo del mes anterior',
  sin_dato: 'sin dato: cargalo en «Cargar a mano»',
}

function Renglon({ titulo, valor, detalle, fuerte, alerta }: { titulo: string; valor: number; detalle?: string; fuerte?: boolean; alerta?: boolean }) {
  return (
    <div className="flex items-start gap-2 py-1">
      <div className="min-w-0 flex-1">
        <p className={cn('text-[12.5px] leading-snug text-[#3d2c24]', fuerte && 'font-bold')}>{titulo}</p>
        {detalle && <p className={cn('text-[11px] leading-snug', alerta ? 'font-semibold text-[#b0762a]' : 'text-[#a39e97]')}>{detalle}</p>}
      </div>
      <p className={cn('shrink-0 text-[12.5px] tabular-nums text-[#3d2c24]', fuerte && 'font-bold')}>{pesos(valor)}</p>
    </div>
  )
}

/** Lo que falta para que el mes esté completo (o huele raro) */
export function faltantes(p: PeriodoIva): string[] {
  const out: string[] = []
  const d = p.datos
  if (!d.archivo_emitidos) out.push('Falta subir Mis Comprobantes Emitidos (ventas).')
  if (!d.archivo_recibidos) out.push('Falta subir Mis Comprobantes Recibidos (compras).')
  if (p.posibles.length) out.push(`Hay ${p.posibles.length === 1 ? 'una NC' : `${p.posibles.length} NC`} para revisar en Compras: casi igual a una factura del mismo proveedor.`)
  if (!p.resumen.compras.manuales) out.push('No hay notas de débito de los bancos (BBVA, Macro). Salen del resumen bancario y se cargan en Compras.')
  if (!d.contribuciones_ss) out.push('Faltan las contribuciones de seguridad social del F.931 (en «Cargar a mano»).')
  if (!d.retenciones) out.push('Faltan las retenciones y percepciones del mes (en «Cargar a mano»).')
  if (p.anterior.fuente_tecnico === 'sin_dato' || p.anterior.fuente_libre === 'sin_dato') out.push(`Falta el saldo a favor de ${nombrePeriodo(periodoAnterior(p.periodo))} (en «Cargar a mano»).`)
  return out
}

const COMPARAR: { k: keyof Presentado; label: string; valor: (p: PeriodoIva) => number }[] = [
  { k: 'debito', label: 'Débito fiscal', valor: (p) => p.resumen.ddjj.debito },
  { k: 'credito', label: 'Crédito fiscal', valor: (p) => p.resumen.ddjj.credito },
  { k: 'saldo_tecnico', label: 'Saldo técnico a favor', valor: (p) => p.resumen.ddjj.saldoTecnico },
  { k: 'libre_final', label: 'Libre disponibilidad', valor: (p) => p.resumen.ddjj.libreFinal },
  { k: 'a_pagar', label: 'A pagar', valor: (p) => p.resumen.ddjj.aPagar },
]

export function Declaracion({ p }: { p: PeriodoIva }) {
  const d = p.resumen.ddjj
  const falta = faltantes(p)
  const pagar = d.aPagar > 0
  const presentado = p.datos.presentado
  const comparables = presentado ? COMPARAR.filter((c) => presentado[c.k] != null) : []

  return (
    <section className={TARJETA} aria-live="polite">
      <p className="text-[13px] font-bold text-[#3d2c24]">Declaración de {nombrePeriodo(p.periodo)}</p>
      <div className={cn('rounded-xl px-3 py-2.5', pagar ? 'bg-[#fef2f2]' : 'bg-[#f2f9f6]')}>
        <p className={cn('text-[11px] font-semibold uppercase tracking-wider', pagar ? 'text-[#c8312c]' : 'text-[#006d5a]')}>
          {pagar ? 'IVA a pagar' : 'Saldo a favor que pasa al mes siguiente'}
        </p>
        <p className={cn('font-display text-2xl font-bold tabular-nums', pagar ? 'text-[#c8312c]' : 'text-[#006d5a]')}>{pesos(pagar ? d.aPagar : d.saldoTecnico)}</p>
        {pagar && d.usoLibre > 0 && <p className="text-[11px] text-[#7d6c64]">Ya descontada la libre disponibilidad usada: {pesos(d.usoLibre)}</p>}
        {falta.length > 0 && <p className="mt-0.5 text-[11px] font-semibold text-[#b0762a]">Provisorio: falta cargar datos (abajo).</p>}
      </div>

      <div className="divide-y divide-[#f3efe9]">
        <Renglon titulo="Débito fiscal" valor={d.debito} fuerte detalle={`Ventas ${pesos(d.debitoVentas)} + NC de compras ${pesos(d.restituir)}`} />
        <Renglon titulo="Crédito fiscal" valor={d.credito} fuerte detalle={`Compras ${pesos(d.creditoComprobantes)} + contribuciones F.931 ${pesos(d.contribucionesSS)}`} />
        <Renglon
          titulo="Saldo técnico a favor del mes anterior"
          valor={d.saldoTecnicoAnterior}
          detalle={FUENTE[p.anterior.fuente_tecnico]}
          alerta={p.anterior.fuente_tecnico === 'sin_dato'}
        />
        {d.impuestoDeterminado > 0 && <Renglon titulo="Impuesto determinado" valor={d.impuestoDeterminado} fuerte />}
        <Renglon
          titulo="Libre disponibilidad"
          valor={d.libreFinal}
          detalle={`Anterior ${pesos(d.libreAnterior)} (${FUENTE[p.anterior.fuente_libre]}) + retenciones ${pesos(d.retenciones)} − restituciones ${pesos(d.restituciones)}${d.usoLibre ? ` − usada ${pesos(d.usoLibre)}` : ''}`}
          alerta={p.anterior.fuente_libre === 'sin_dato'}
        />
      </div>

      {comparables.length > 0 && (
        <div className="space-y-1 rounded-xl bg-[#faf8f5] px-3 py-2">
          <p className="text-[11px] font-bold uppercase tracking-wider text-[#a39e97]">Contra lo que presentó el estudio</p>
          {comparables.map((c) => {
            const dif = Math.round((c.valor(p) - (presentado![c.k] as number)) * 100) / 100
            return (
              <p key={c.k} className="flex items-center gap-1.5 text-[12px] text-[#3d2c24]">
                {dif === 0 ? <CheckCircle2 className="size-3.5 shrink-0 text-[#006d5a]" /> : <AlertTriangle className="size-3.5 shrink-0 text-[#ea504c]" />}
                <span className="flex-1">{c.label}</span>
                <span className={cn('tabular-nums', dif === 0 ? 'text-[#006d5a]' : 'font-semibold text-[#c8312c]')}>{dif === 0 ? 'igual' : `${dif > 0 ? '+' : '−'}${pesos(Math.abs(dif))}`}</span>
              </p>
            )
          })}
        </div>
      )}

      {falta.length > 0 && (
        <ul className="space-y-1 rounded-xl bg-[#fdf6ea] px-3 py-2">
          {falta.map((f) => (
            <li key={f} className="flex items-start gap-1.5 text-[11.5px] leading-snug text-[#7a5418]">
              <AlertTriangle className="mt-0.5 size-3 shrink-0" /> {f}
            </li>
          ))}
        </ul>
      )}
      <p className="text-[10.5px] leading-snug text-[#a39e97]">Lo arma la app con los archivos de ARCA y lo cargado a mano. Antes de presentar lo revisa el contador.</p>
    </section>
  )
}
