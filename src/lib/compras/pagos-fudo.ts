import type { SupabaseClient } from '@supabase/supabase-js'
import { fudoFetch } from '@/lib/fudoClient'
import { fudoPaymentMethodId, medioLveDesdeFudo } from '@/lib/fudo/expenses'
import { logAudit } from '@/lib/audit'
import { NOTA_DIFERENCIA_FUDO } from '@/lib/compras/datos-gasto'
import { repartirPago } from '@/lib/compras/saldo'

// ---------------------------------------------------------------------------
// Pagos hechos en Fudo → Sala de Profes
// ---------------------------------------------------------------------------
// Las compras en cuenta corriente se pagan con la orden de pago a proveedores
// de Fudo. Sala de Profes no se enteraba: seguían "a pagar" en Cuentas por
// pagar. Esto revisa en Fudo los gastos de los recibos "a pagar":
//   · pagado en Fudo   → el recibo pasa a pagado (fecha y medio de Fudo)
//   · anulado en Fudo  → el recibo pasa a 'anulado_fudo': deja de sumar a la
//     deuda (Joaquín 23/11, Limplus #2507). El stock NO se toca: Fudo ya lo
//     devolvió al anular, y lo que se contó después queda. Si en Fudo vuelve
//     a estar vigente, el recibo vuelve solo a "a pagar".
//   · sin pagar y con más monto en Fudo que en la app (ej. le agregaron el IVA
//     en Fudo) → la diferencia queda "a pagar" en un recibo NOTA_DIFERENCIA_FUDO
//   · pagado en parte (en Fudo sigue «impago») → lo pagado queda en pagado_fudo
//     de sus recibos y se debe solo el resto (Joaquín 23/12, Oyambre #707)
//   · pagado acá y otra vez impago en Fudo (corrigieron o anularon el pago) →
//     vuelve a "a pagar" (Bennasar #2654: pagado el 3/12, después anulado; igual
//     que en la 24, e40dbce). Solo lo que se marcó solo, no lo que pagó una persona.
// La contabilidad no usa estos recibos: lee los pagos directo de Fudo.
// Corre con el pulso de Fudo (una vez por hora) y al abrir Cuentas por pagar.
// ---------------------------------------------------------------------------

type Recibo = { id: number; fudo_expense_id: string; cost_total: number | null; supplier_id: string | null; payment_status: string; suppliers: { name: string } | null }
type Res = { type: string; id: string; attributes?: Record<string, unknown>; relationships?: Record<string, { data: { id: string; type: string } | { id: string; type: string }[] | null }> }

export type CanceladoEnFudo = { expenseId: string; receiptIds: number[]; proveedor: string | null; total: number }
export type ResultadoPagosFudo = {
  revisados: number
  pagados: number
  recibosPagados: number
  /** Gastos que se anularon en Fudo en esta pasada (sus recibos pasaron a 'anulado_fudo') */
  cancelados: CanceladoEnFudo[]
  /** Gastos anulados que en Fudo volvieron a estar vigentes (sus recibos vuelven a "a pagar") */
  reactivados: number
  ajustados: number
  /** Gastos a los que les cambió lo pagado en parte */
  parciales: number
  /** Gastos pagados acá que en Fudo volvieron a quedar impagos */
  reabiertos: number
  errores: number
}

/** Recibo de un gasto anulado en Fudo: no suma a la deuda (todo filtra 'a_pagar') */
export const ANULADO_EN_FUDO = 'anulado_fudo'

const MAX_GASTOS = 150
/** Los anulados se siguen mirando un tiempo, por si en Fudo se anuló por error */
const DIAS_REVISAR_ANULADOS = 60

const diaAR = (ms: number) => new Date(ms).toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' })

export async function sincronizarPagosDesdeFudo(admin: SupabaseClient): Promise<ResultadoPagosFudo> {
  // Primero: lo que vuelve a deberse se revisa abajo como el resto
  let reabiertos: string[] | null = null
  try {
    reabiertos = await reabrirImpagos(admin)
  } catch (err) {
    console.warn('[pagos-fudo] no se pudo revisar lo que volvió a quedar impago:', err instanceof Error ? err.message : err)
  }

  // fudo_expense_id no está en los tipos generados
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (admin.from('stock_receipts') as any)
    .select('id, fudo_expense_id, cost_total, supplier_id, payment_status, suppliers:supplier_id(name)')
    .or(`payment_status.eq.a_pagar,and(payment_status.eq.${ANULADO_EN_FUDO},received_date.gte.${diaAR(Date.now() - DIAS_REVISAR_ANULADOS * 86_400_000)})`)
    .not('fudo_expense_id', 'is', null)
    .order('id', { ascending: true })
    .limit(500)
  if (error) throw new Error(`No se pudieron leer los recibos a pagar: ${error.message}`)

  const porGasto = new Map<string, Recibo[]>()
  for (const r of (data ?? []) as Recibo[]) {
    const id = String(r.fudo_expense_id)
    porGasto.set(id, [...(porGasto.get(id) ?? []), r])
  }

  const res: ResultadoPagosFudo = { revisados: 0, pagados: 0, recibosPagados: 0, cancelados: [], reactivados: 0, ajustados: 0, parciales: 0, reabiertos: reabiertos?.length ?? 0, errores: reabiertos ? 0 : 1 }
  const pagadosDetalle: string[] = []
  const anuladosDetalle: string[] = []
  const reactivadosDetalle: string[] = []
  const parcialesDetalle: string[] = []

  for (const [expenseId, recibos] of [...porGasto].slice(0, MAX_GASTOS)) {
    res.revisados++
    let gasto: { data?: Res; included?: Res[] }
    try {
      gasto = await fudoFetch(
        // (sin fields[payment]: Fudo no acepta createdAt ahí y el include ya trae todo)
        `/expenses/${encodeURIComponent(expenseId)}?include=payments&fields[expense]=amount,status,canceled,paymentDate,payments`,
      )
    } catch {
      res.errores++
      continue
    }
    const attrs = gasto.data?.attributes ?? {}
    const proveedor = recibos[0]?.suppliers?.name?.trim() ?? null
    const total = Math.round(recibos.reduce((a, r) => a + (Number(r.cost_total) || 0), 0) * 100) / 100
    const aPagar = recibos.filter((r) => r.payment_status === 'a_pagar')
    const anulados = recibos.filter((r) => r.payment_status === ANULADO_EN_FUDO)

    if (attrs.canceled === true) {
      // Anulado en Fudo: deja de sumar a la deuda (el stock no se toca)
      if (aPagar.length === 0) continue
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: anErr } = await (admin.from('stock_receipts') as any)
        .update({ payment_status: ANULADO_EN_FUDO })
        .in('id', aPagar.map((r) => r.id))
        .eq('payment_status', 'a_pagar')
      if (anErr) { res.errores++; continue }
      const totalAnulado = Math.round(aPagar.reduce((a, r) => a + (Number(r.cost_total) || 0), 0) * 100) / 100
      res.cancelados.push({ expenseId, receiptIds: aPagar.map((r) => r.id), proveedor, total: totalAnulado })
      anuladosDetalle.push(`${proveedor ?? 'Sin proveedor'} $${totalAnulado.toLocaleString('es-AR')} (gasto #${expenseId})`)
      continue
    }

    // Estaba anulado y en Fudo volvió a estar vigente: vuelve a la deuda (y
    // sigue abajo como cualquier "a pagar": si ya está pagado, se marca)
    if (anulados.length > 0) {
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      const { error: reErr } = await (admin.from('stock_receipts') as any)
        .update({ payment_status: 'a_pagar' })
        .in('id', anulados.map((r) => r.id))
        .eq('payment_status', ANULADO_EN_FUDO)
      if (reErr) { res.errores++; continue }
      res.reactivados++
      reactivadosDetalle.push(`${proveedor ?? 'Sin proveedor'} $${total.toLocaleString('es-AR')} (gasto #${expenseId})`)
    }
    if (attrs.status !== 'PAID') {
      if (await ajustarDiferencia(admin, expenseId, Number(attrs.amount ?? NaN))) res.ajustados++
      try {
        const parcial = await aplicarPagoParcial(admin, expenseId, gasto.included ?? [])
        if (parcial != null) {
          res.parciales++
          parcialesDetalle.push(`${proveedor ?? 'Sin proveedor'} (gasto #${expenseId}): pagado $${parcial.toLocaleString('es-AR')} de $${Number(attrs.amount ?? total).toLocaleString('es-AR')}`)
        }
      } catch (err) {
        console.warn('[pagos-fudo] pago parcial no registrado:', expenseId, err instanceof Error ? err.message : err)
        res.errores++
      }
      continue
    }

    // Medio y fecha: el último pago vigente; si no hay detalle, la fecha del gasto
    const pagos = (gasto.included ?? [])
      .filter((i) => i.type === 'Payment' && i.attributes?.canceled !== true)
      .sort((a, b) => String(a.attributes?.createdAt ?? '').localeCompare(String(b.attributes?.createdAt ?? '')))
    const ultimo = pagos[pagos.length - 1]
    const medioFudo = (ultimo?.relationships?.paymentMethod?.data as { id: string } | null | undefined)?.id ?? null
    const medio = medioFudo ? await medioLveDesdeFudo(medioFudo) : null
    const paidAt = typeof ultimo?.attributes?.createdAt === 'string'
      ? ultimo.attributes.createdAt
      : typeof attrs.paymentDate === 'string' ? `${attrs.paymentDate}T12:00:00-03:00` : new Date().toISOString()

    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data: actualizados, error: upErr } = await (admin.from('stock_receipts') as any)
      .update({ payment_status: 'pagado', pagado_fudo: 0, paid_at: paidAt, ...(medio ? { payment_method: medio } : {}) })
      .in('id', recibos.map((r) => r.id))
      .eq('payment_status', 'a_pagar')
      .select('id')
    if (upErr) { res.errores++; continue }
    const n = (actualizados ?? []).length
    if (n > 0) {
      res.pagados++
      res.recibosPagados += n
      pagadosDetalle.push(`${proveedor ?? 'Sin proveedor'} $${total.toLocaleString('es-AR')} (gasto #${expenseId})`)
    }
  }

  if (anuladosDetalle.length > 0 || reactivadosDetalle.length > 0) {
    void logAudit(admin, {
      userId: null,
      userName: 'Sistema',
      action: 'receipts_canceled_in_fudo',
      module: 'pedidos',
      entityType: 'stock_receipt',
      description: [
        anuladosDetalle.length ? `Anulados en Fudo, ya no suman a la deuda: ${anuladosDetalle.join('; ')}` : '',
        reactivadosDetalle.length ? `Vigentes otra vez en Fudo, vuelven a la deuda: ${reactivadosDetalle.join('; ')}` : '',
      ].filter(Boolean).join(' · ').slice(0, 1000),
      metadata: { anulados: res.cancelados, reactivados: res.reactivados },
    })
  }

  if (reabiertos?.length) {
    void logAudit(admin, {
      userId: null,
      userName: 'Sistema',
      action: 'receipts_unpaid_again_in_fudo',
      module: 'pedidos',
      entityType: 'stock_receipt',
      description: `Estaban pagados y en Fudo volvieron a quedar impagos, vuelven a la deuda: ${reabiertos.map((id) => `gasto #${id}`).join('; ')}`.slice(0, 1000),
      metadata: { gastos: reabiertos },
    })
  }

  if (parcialesDetalle.length > 0) {
    void logAudit(admin, {
      userId: null,
      userName: 'Sistema',
      action: 'receipts_partially_paid_in_fudo',
      module: 'pedidos',
      entityType: 'stock_receipt',
      description: `Pagados en parte en Fudo, se debe el resto: ${parcialesDetalle.join('; ')}`.slice(0, 1000),
      metadata: { gastos: res.parciales },
    })
  }

  if (res.pagados > 0) {
    void logAudit(admin, {
      userId: null,
      userName: 'Sistema',
      action: 'receipts_paid_in_fudo',
      module: 'pedidos',
      entityType: 'stock_receipt',
      description: `Pagados en Fudo, marcados como pagados: ${pagadosDetalle.join('; ')}`.slice(0, 1000),
      metadata: { pagados: res.pagados, recibos: res.recibosPagados },
    })
  }
  return res
}

/**
 * Gastos que la app marcó pagados sola (paid_by vacío) y que hoy están impagos
 * en Fudo: vuelven a "a pagar". Una sola consulta con los impagos de Fudo. Los
 * 'anulado_fudo' no entran acá: si vuelven a estar vigentes los reactiva la
 * pasada de abajo. Devuelve los ids de los gastos que volvieron.
 */
async function reabrirImpagos(admin: SupabaseClient): Promise<string[]> {
  const POR_PAGINA = 500
  const impagos: string[] = []
  for (let pagina = 1; pagina <= 10; pagina++) {
    const r = await fudoFetch<{ data?: Res[] }>(
      `/expenses?filter[status]=eq.UNPAID&fields[expense]=status,canceled&page[size]=${POR_PAGINA}&page[number]=${pagina}`,
    )
    const filas = r.data ?? []
    impagos.push(...filas.filter((g) => g.attributes?.status === 'UNPAID' && g.attributes?.canceled !== true).map((g) => String(g.id)))
    if (filas.length < POR_PAGINA) break
  }
  const vuelven = new Set<string>()
  for (let i = 0; i < impagos.length; i += 100) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { data, error } = await (admin.from('stock_receipts') as any)
      .update({ payment_status: 'a_pagar', paid_at: null, payment_method: 'cuenta_corriente' })
      .in('fudo_expense_id', impagos.slice(i, i + 100))
      .eq('payment_status', 'pagado')
      .is('paid_by', null)
      .select('fudo_expense_id')
    if (error) throw error
    for (const f of (data ?? []) as { fudo_expense_id: string }[]) vuelven.add(String(f.fudo_expense_id))
  }
  return [...vuelven]
}

/**
 * Gasto impago con una parte ya pagada en Fudo: reparte lo pagado entre sus
 * recibos «a pagar». La Cta. Cte. figura en Fudo como un pago más, pero es lo
 * que se debe: no cuenta. Si anulan el pago en Fudo, vuelve a deberse todo.
 * Lo que una persona ya marcó pagado en la app es parte de ese mismo pago: se
 * resta, para no descontarlo dos veces.
 * Devuelve lo pagado si algo cambió; si no, null.
 */
async function aplicarPagoParcial(admin: SupabaseClient, expenseId: string, incluidos: Res[]): Promise<number | null> {
  const ctaCte = await fudoPaymentMethodId('cuenta_corriente')
  const pagado = incluidos
    .filter((i) => i.type === 'Payment' && i.attributes?.canceled !== true)
    .filter((i) => (i.relationships?.paymentMethod?.data as { id: string } | null | undefined)?.id !== ctaCte)
    .reduce((t, i) => t + (Number(i.attributes?.amount) || 0), 0)
  // Se releen: la diferencia con Fudo pudo agregar o cambiar un recibo recién
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data, error } = await (admin.from('stock_receipts') as any)
    .select('id, cost_total, pagado_fudo, payment_status')
    .eq('fudo_expense_id', expenseId)
    .in('payment_status', ['a_pagar', 'pagado'])
    .order('id', { ascending: true })
  if (error) throw error
  const filas = (data ?? []) as { id: number; cost_total: number | null; pagado_fudo: number | null; payment_status: string }[]
  const recibos = filas.filter((r) => r.payment_status === 'a_pagar')
  const yaEnApp = filas.filter((r) => r.payment_status === 'pagado').reduce((t, r) => t + (Number(r.cost_total) || 0), 0)
  const antes = new Map(recibos.map((r) => [r.id, Number(r.pagado_fudo) || 0]))
  const cambios = repartirPago(recibos, pagado - yaEnApp).filter((x) => Math.abs(x.pagado_fudo - (antes.get(x.id) ?? 0)) >= 0.01)
  for (const c of cambios) {
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error: upErr } = await (admin.from('stock_receipts') as any)
      .update({ pagado_fudo: c.pagado_fudo }).eq('id', c.id).eq('payment_status', 'a_pagar')
    if (upErr) throw upErr
  }
  return cambios.length ? Math.round(pagado * 100) / 100 : null
}

/**
 * Gasto sin pagar cuyo monto en Fudo es mayor que la suma de sus recibos (le
 * agregaron el IVA u otro renglón en Fudo): la diferencia queda "a pagar" en
 * un recibo sin producto, que se ajusta si vuelve a cambiar. Si Fudo tiene
 * menos, no se toca nada solo (lo corrige una persona).
 */
async function ajustarDiferencia(admin: SupabaseClient, expenseId: string, montoFudo: number): Promise<boolean> {
  if (!Number.isFinite(montoFudo) || montoFudo <= 0) return false
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { data } = await (admin.from('stock_receipts') as any)
    .select('id, cost_total, payment_status, note, supplier_id, received_date')
    .eq('fudo_expense_id', expenseId)
    .order('id', { ascending: true })
  const filas = (data ?? []) as { id: number; cost_total: number | null; payment_status: string; note: string | null; supplier_id: string | null; received_date: string | null }[]
  if (filas.length === 0) return false
  const ajuste = filas.find((f) => (f.note ?? '').startsWith(NOTA_DIFERENCIA_FUDO))
  const enApp = filas.filter((f) => f !== ajuste).reduce((t, f) => t + (Number(f.cost_total) || 0), 0)
  const dif = Math.round((montoFudo - enApp) * 100) / 100
  if (ajuste) {
    if (ajuste.payment_status !== 'a_pagar') return false
    if (dif <= 1) {
      await admin.from('stock_receipts').delete().eq('id', ajuste.id)
      return true
    }
    if (Math.abs((Number(ajuste.cost_total) || 0) - dif) < 0.01) return false
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
    const { error } = await (admin.from('stock_receipts') as any).update({ cost_total: dif }).eq('id', ajuste.id)
    return !error
  }
  if (dif <= 1) return false
  const base = filas[0]
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  const { error } = await (admin.from('stock_receipts') as any).insert({
    stock_item_id: null,
    supplier_id: base.supplier_id,
    qty: 1,
    unit: null,
    cost_total: dif,
    cost_per_unit: null,
    received_date: base.received_date ?? new Date().toLocaleDateString('en-CA', { timeZone: 'America/Argentina/Buenos_Aires' }),
    fudo_expense_id: expenseId,
    payment_status: 'a_pagar',
    payment_method: 'cuenta_corriente',
    note: `${NOTA_DIFERENCIA_FUDO} (gasto #${expenseId}): en Fudo el total es mayor (por ejemplo, le sumaron el IVA)`,
  })
  if (error) console.warn('[pagos-fudo] diferencia no registrada:', expenseId, error.message)
  return !error
}
