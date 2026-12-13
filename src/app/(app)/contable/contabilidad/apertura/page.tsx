'use client'

import { useMemo, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { Loader2, Scale, Search } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  TIPOS_CUENTA, centroPropuesto, diaAnterior, r2, totales,
  type Cuenta, type DiarioRespuesta, type LineaCarga, type NoDisponible, type PlanRespuesta,
} from '@/lib/contable/plan'
import { BOTON, BOTON_SUAVE, INPUT, TARJETA, aTexto, enviarIva, fetcherIva, leerPlata, pesos } from '../../../iva/_components/formato'
import { Encabezado, Estado, SELECT } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Saldos iniciales (asiento de apertura)
// ---------------------------------------------------------------------------
// El saldo de cada cuenta el día antes del arranque. Se escribe en el sentido
// normal de la cuenta (un pasivo, lo que se debe); con un «-» adelante va al
// revés. Se puede guardar a medias; se registra cuando deudores = acreedores.
// Volver a registrarlo reemplaza la apertura anterior.
// ---------------------------------------------------------------------------

/** Un renglón: una cuenta puede tener varios (uno por subcuenta: cada socio, cada banco) */
type Fila = { cuenta_id: string; subcuenta: string; detalle: string; texto: string; centro: string }

/** "1.234,56" o "-1.234,56" → número con signo (null si no se entiende) */
function leerConSigno(t: string): number | null {
  const s = t.trim()
  if (!s) return 0
  const neg = s.startsWith('-')
  const n = leerPlata(neg ? s.slice(1) : s)
  return n == null ? null : neg ? -n : n
}

/** Saldo en el sentido normal → renglón al debe o al haber */
function aLinea(c: Cuenta, saldo: number, f: Fila): LineaCarga | null {
  if (!saldo) return null
  const alDebe = (c.saldo_normal === 'D') === saldo > 0
  return { cuenta_id: c.id, centro_costo: f.centro, debe: alDebe ? Math.abs(saldo) : 0, haber: alDebe ? 0 : Math.abs(saldo), subcuenta: f.subcuenta.trim() || null, detalle: f.detalle.trim() || null }
}

/** Renglón guardado → saldo en el sentido normal de la cuenta */
const saldoDe = (c: Cuenta, l: LineaCarga) => r2(c.saldo_normal === 'D' ? l.debe - l.haber : l.haber - l.debe)

export default function AperturaPage() {
  const plan = useSWR<PlanRespuesta | NoDisponible>('/api/contable/plan', fetcherIva, { revalidateOnFocus: false })
  const p = plan.data && plan.data.disponible ? plan.data : null
  const fecha = p ? diaAnterior(p.config.fecha_arranque) : null
  const diario = useSWR<DiarioRespuesta | NoDisponible>(fecha ? `/api/contable/asientos?desde=${fecha}&hasta=${fecha}` : null, fetcherIva, { revalidateOnFocus: false })
  const d = diario.data && diario.data.disponible ? diario.data : null

  const [filas, setFilas] = useState<Fila[] | null>(null)
  const [buscar, setBuscar] = useState('')
  const [soloConSaldo, setSoloConSaldo] = useState(false)
  const [guardando, setGuardando] = useState<'borrador' | 'registrar' | null>(null)

  const registrada = d?.asientos.find((a) => a.origen === 'apertura') ?? null
  const cuentas = useMemo(() => (p?.cuentas ?? []).filter((c) => c.imputable && c.activa), [p])

  // Lo guardado: el borrador si hay, si no la apertura registrada
  const iniciales = useMemo(() => {
    const m: Fila[] = []
    if (!p || !d) return m
    const porId = new Map(cuentas.map((c) => [c.id, c]))
    const lineas: LineaCarga[] = d.borradorApertura ?? registrada?.lineas ?? []
    for (const l of lineas) {
      const c = porId.get(l.cuenta_id)
      if (c) m.push({ cuenta_id: c.id, subcuenta: l.subcuenta ?? '', detalle: l.detalle ?? '', texto: aTexto(saldoDe(c, l)), centro: l.centro_costo })
    }
    return m
  }, [p, d, cuentas, registrada])

  const encabezado = <Encabezado titulo="Saldos iniciales" subtitulo={fecha ? `Al ${fecha.split('-').reverse().join('/')}` : 'Asiento de apertura'} icon={Scale} />
  const error = plan.error ?? diario.error
  const noDisp = (plan.data && !plan.data.disponible ? plan.data.error : null) ?? (diario.data && !diario.data.disponible ? diario.data.error : null)
  if (!p || !d) return <Estado encabezado={encabezado} cargando={(plan.isLoading || diario.isLoading) && !noDisp} error={error} noDisponible={noDisp} />

  const actual = filas ?? iniciales
  const vacia = (c: Cuenta): Fila => ({ cuenta_id: c.id, subcuenta: '', detalle: '', texto: '', centro: centroPropuesto(c) })
  /** Los renglones de una cuenta (con su posición en la lista); si no tiene, uno vacío */
  const filasDe = (c: Cuenta): { f: Fila; i: number }[] => {
    const r = actual.map((f, i) => ({ f, i })).filter((x) => x.f.cuenta_id === c.id)
    return r.length ? r : [{ f: vacia(c), i: -1 }]
  }
  const set = (c: Cuenta, i: number, x: Partial<Fila>) => setFilas(i < 0 ? [...actual, { ...vacia(c), ...x }] : actual.map((f, j) => (j === i ? { ...f, ...x } : f)))
  const agregar = (c: Cuenta) => setFilas([...actual, ...(actual.some((f) => f.cuenta_id === c.id) ? [] : [vacia(c)]), vacia(c)])
  const sacar = (i: number) => setFilas(actual.filter((_, j) => j !== i))

  const porId = new Map(cuentas.map((c) => [c.id, c]))
  const malas: string[] = []
  const lineas: LineaCarga[] = []
  for (const f of actual) {
    const c = porId.get(f.cuenta_id)
    if (!c) continue
    const n = leerConSigno(f.texto)
    if (n == null) { malas.push(c.codigo); continue }
    const l = aLinea(c, n, f)
    if (l) lineas.push(l)
  }
  const t = totales(lineas)
  const conSaldo = new Set(lineas.map((l) => l.cuenta_id))

  const q = buscar.trim().toLowerCase()
  const visibles = cuentas.filter((c) => (!q || c.codigo.startsWith(q) || c.nombre.toLowerCase().includes(q)) && (!soloConSaldo || conSaldo.has(c.id)))
  const grupos = (Object.keys(TIPOS_CUENTA) as (keyof typeof TIPOS_CUENTA)[]).map((tipo) => ({ tipo, cuentas: visibles.filter((c) => c.tipo === tipo) })).filter((g) => g.cuentas.length)

  async function enviar(accion: 'apertura_borrador' | 'apertura_registrar') {
    if (malas.length) return void toast.error(`No se entiende el importe de ${malas.join(', ')}`)
    if (accion === 'apertura_registrar' && registrada && !confirm('Ya hay una apertura registrada. ¿Reemplazarla por estos saldos?')) return
    setGuardando(accion === 'apertura_borrador' ? 'borrador' : 'registrar')
    const r = await enviarIva<{ ok: true }>('/api/contable/asientos', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion, lineas }) })
    setGuardando(null)
    if (!r.ok) return void toast.error(r.error)
    toast.success(accion === 'apertura_borrador' ? 'Guardado sin registrar' : 'Saldos iniciales registrados')
    setFilas(null)
    void diario.mutate()
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-40">
      {encabezado}

      <section className={TARJETA}>
        <p className="text-[12px] leading-snug text-[#7d6c64]">
          El saldo de cada cuenta al cierre del {fecha!.split('-').reverse().join('/')}, en su sentido normal: lo que hay en caja, lo que se debe a proveedores. Con un «-» adelante va al revés. Sale del último balance o de lo que pase el contador.
        </p>
        {registrada ? (
          <p className="rounded-xl bg-[#006d5a]/10 px-3 py-2 text-[11.5px] font-semibold text-[#006d5a]">Registrada: asiento N° {registrada.numero}, {pesos(totales(registrada.lineas).debe)}.</p>
        ) : (
          <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] font-semibold text-[#9a6418]">Todavía no hay saldos iniciales registrados.</p>
        )}
        {d.borradorOrigen && !registrada && <p className="text-[11.5px] leading-snug text-[#7d6c64]">Precargados desde el <b>{d.borradorOrigen}</b> (auditado). Revisalos con el contador y registralos.</p>}
        {!p.esContador && <p className="text-[11.5px] text-[#7d6c64]">Los cargan los socios y el contador.</p>}
      </section>

      <div className="flex items-center gap-2">
        <label className="relative block flex-1">
          <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#a39e97]" />
          <input className={cn(INPUT, 'pl-9')} placeholder="Buscar cuenta" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
        </label>
        <label className="flex shrink-0 items-center gap-1.5 text-[12px] text-[#7d6c64]">
          <input type="checkbox" checked={soloConSaldo} onChange={(e) => setSoloConSaldo(e.target.checked)} /> Con saldo
        </label>
      </div>

      {grupos.map((g) => (
        <section key={g.tipo} className="space-y-1.5">
          <p className="px-1 text-[11px] font-bold uppercase tracking-wider text-[#a39e97]">{TIPOS_CUENTA[g.tipo]}</p>
          {g.cuentas.map((c) => {
            const mala = malas.includes(c.codigo)
            const propias = filasDe(c)
            const varias = propias.length > 1
            return (
              <div key={c.id} className="space-y-1.5 rounded-xl bg-white px-3 py-2 ring-1 ring-[#f3efe9]">
                <div className="flex items-baseline gap-2">
                  <span className="w-[58px] shrink-0 font-mono text-[11px] text-[#7d6c64]">{c.codigo}</span>
                  <span className="min-w-0 flex-1 text-[12.5px] leading-snug text-[#3d2c24]">{c.nombre}</span>
                  <span className="text-[10px] font-bold text-[#a39e97]">{c.saldo_normal}</span>
                </div>
                {propias.map(({ f, i }, k) => (
                  <div key={k} className="space-y-1">
                    {(varias || f.subcuenta) && (
                      <div className="flex gap-2">
                        <input className={cn(INPUT, 'py-1.5 text-[12px]')} placeholder="Subcuenta (socio, banco, CUIT)" disabled={!p.esContador} value={f.subcuenta} onChange={(e) => set(c, i, { subcuenta: e.target.value })} />
                        {p.esContador && varias && i >= 0 && <button className="shrink-0 text-[11px] font-semibold text-[#ea504c]" onClick={() => sacar(i)}>Sacar</button>}
                      </div>
                    )}
                    <div className="grid grid-cols-[1fr_120px] gap-2">
                      <input
                        className={cn(INPUT, 'py-2 text-right tabular-nums', mala && 'border-[#ea504c]')}
                        inputMode="decimal" placeholder="0" disabled={!p.esContador}
                        value={f.texto} onChange={(e) => set(c, i, { texto: e.target.value })}
                      />
                      <select className={SELECT} value={f.centro} disabled={!p.esContador} onChange={(e) => set(c, i, { centro: e.target.value })}>
                        {p.centros.filter((x) => x.activo).map((x) => <option key={x.id} value={x.id}>{x.nombre}</option>)}
                      </select>
                    </div>
                    {f.detalle && <p className="text-[10.5px] leading-snug text-[#a39e97]">{f.detalle}</p>}
                  </div>
                ))}
                {p.esContador && <button className="text-[11px] font-semibold text-[#006d5a]" onClick={() => agregar(c)}>+ Otra subcuenta</button>}
              </div>
            )
          })}
        </section>
      ))}

      <div className="fixed inset-x-0 bottom-0 z-20 border-t border-[#ebe6df] bg-white/95 px-4 pb-[calc(env(safe-area-inset-bottom)+12px)] pt-3 backdrop-blur">
        <div className="mx-auto max-w-lg space-y-2">
          <div className="grid grid-cols-3 gap-2 text-center text-[11px] text-[#7d6c64]">
            <span>Deudores<br /><b className="text-[12.5px] tabular-nums text-[#3d2c24]">{pesos(t.debe)}</b></span>
            <span>Acreedores<br /><b className="text-[12.5px] tabular-nums text-[#3d2c24]">{pesos(t.haber)}</b></span>
            <span>Diferencia<br /><b className={cn('text-[12.5px] tabular-nums', t.diferencia ? 'text-[#ea504c]' : 'text-[#006d5a]')}>{pesos(t.diferencia)}</b></span>
          </div>
          {p.esContador && (
            <div className="grid grid-cols-2 gap-2">
              <button className={BOTON_SUAVE} disabled={!!guardando || !filas} onClick={() => enviar('apertura_borrador')}>{guardando === 'borrador' ? <Loader2 className="size-4 animate-spin" /> : 'Guardar a medias'}</button>
              <button className={BOTON} disabled={!!guardando || !!t.diferencia || lineas.length < 2} onClick={() => enviar('apertura_registrar')}>{guardando === 'registrar' ? <Loader2 className="size-4 animate-spin" /> : 'Registrar'}</button>
            </div>
          )}
        </div>
      </div>
    </div>
  )
}
