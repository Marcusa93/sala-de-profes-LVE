// ---------------------------------------------------------------------------
// Cuánto se debe de un recibo «a pagar»
// ---------------------------------------------------------------------------
// Si en Fudo pagaron una parte del gasto, el recibo sigue «a pagar» con lo ya
// pagado en `pagado_fudo` (lo escribe lib/compras/pagos-fudo). Todo lo que sume
// deuda usa saldoRecibo, no cost_total. No importa nada del servidor.
// ---------------------------------------------------------------------------

type ConSaldo = { cost_total: number | null; pagado_fudo?: number | null }

const r2 = (n: number) => Math.round(n * 100) / 100

export const saldoRecibo = (r: ConSaldo) => Math.max(0, r2((Number(r.cost_total) || 0) - (Number(r.pagado_fudo) || 0)))

/** Reparte lo pagado de un gasto entre sus recibos, en orden y sin pasarse de cada uno */
export function repartirPago<T extends ConSaldo & { id: number }>(recibos: T[], pagado: number): { id: number; pagado_fudo: number }[] {
  let resto = r2(Math.max(0, pagado))
  return recibos.map((r) => {
    const parte = r2(Math.min(resto, Math.max(0, Number(r.cost_total) || 0)))
    resto = r2(resto - parte)
    return { id: r.id, pagado_fudo: parte }
  })
}
