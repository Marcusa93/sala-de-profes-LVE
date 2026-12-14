// ---------------------------------------------------------------------------
// Importe de las líneas de venta de Fudo — EL lugar donde se lee `price`.
// ---------------------------------------------------------------------------
// Fudo manda en Item.attributes.price (guardado en fudo_sales.raw_payload.price)
// el TOTAL DE LA LÍNEA: "6 × $35.000" llega con price = 210.000. No es el
// precio unitario.
//
// Medido contra producción el 14/12/2026:
//   - de mayo a diciembre, 1.470 líneas con cantidad ≥ 2 traen
//     price = cantidad × precio de lista del mes, y ninguna el unitario;
//   - desde septiembre (cuando se empezó a guardar sale_total), ningún ticket
//     cierra con Σ cantidad × price y la mayoría cierra con Σ price (el resto
//     tiene descuentos).
// El 11/9/2026 se había pasado a cantidad × price creyendo que era unitario:
// inflaba la facturación ~13 % (más ~5 % de descuentos que no se restaban).
//
// Los descuentos de ticket no están en las líneas: el importe de línea es
// ANTES de descuentos (igual que el importe por producto de Fudo). El total
// cobrado está en raw_payload.sale_total (uno por ticket) — ver ventasNetas.
// ---------------------------------------------------------------------------

/** Importe de una línea de venta (total de la línea, antes de descuentos). 0 si no tiene precio. */
export function importeLinea(price: unknown): number {
  const p = Number(price ?? 0)
  return Number.isFinite(p) && p > 0 ? p : 0
}

/** Precio unitario de una línea: total de la línea ÷ cantidad. 0 si no se puede calcular. */
export function precioUnitario(price: unknown, quantity: unknown): number {
  const q = Number(quantity ?? 0)
  const importe = importeLinea(price)
  return q > 0 && importe > 0 ? importe / q : 0
}

/**
 * Acumulador de ventas NETAS (lo que se cobró, con descuentos) a partir de
 * filas de fudo_sales: suma el sale_total de cada ticket una sola vez. Los
 * tickets sin sale_total (filas anteriores a septiembre de 2026) caen a la
 * suma de sus líneas.
 */
export function crearVentasNetas() {
  const totalTicket = new Map<string, number>()
  const lineasTicket = new Map<string, number>()
  return {
    agregar(ticketId: unknown, price: unknown, saleTotal: unknown) {
      if (ticketId == null) return
      const id = String(ticketId)
      lineasTicket.set(id, (lineasTicket.get(id) ?? 0) + importeLinea(price))
      const t = Number(saleTotal)
      if (saleTotal != null && Number.isFinite(t) && t >= 0) totalTicket.set(id, t)
    },
    total(): number {
      let suma = 0
      for (const [id, lineas] of lineasTicket) suma += totalTicket.get(id) ?? lineas
      return suma
    },
  }
}
