import type { SupabaseClient } from '@supabase/supabase-js'
import { syncToFudo, writeFudoStockDelta } from '@/lib/fudo/stock-sync'
import { CAFES_CLUB, CAFES_CON_LECHE, LECHES_CLUB, type CafeClub, type LecheClub } from './tipos'

// ---------------------------------------------------------------------------
// Stock del café gratis del Club LVE.
// El café del Club NO se carga en Fudo (no tiene que sumar plata ni ventas).
// En su lugar, al registrar el canje se descuenta del stock de Fudo la receta
// del café elegido (y la leche, si lleva), como movimiento: igual que una
// merma, pero con motivo 'club'. Cada local usa su propia base y su Fudo.
// Si se anula el canje, se devuelven exactamente los movimientos hechos.
// ---------------------------------------------------------------------------

type Admin = SupabaseClient

/** Nombres con que puede figurar cada café en la carta de cada local. */
const ALIAS: Record<CafeClub, string[]> = {
  'Espresso doble': ['espresso doble'],
  Lungo: ['lungo'],
  Americano: ['americano'],
  Cortado: ['cortado'],
  Capuccino: ['capuccino', 'capuchino', 'cappuccino'],
}

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()

export function cafeClubValido(v: unknown): CafeClub | null {
  return (CAFES_CLUB as readonly string[]).includes(String(v)) ? (v as CafeClub) : null
}
export function lecheClubValida(v: unknown): LecheClub | null {
  return (LECHES_CLUB as readonly string[]).includes(String(v)) ? (v as LecheClub) : null
}
export const llevaLeche = (c: CafeClub) => CAFES_CON_LECHE.includes(c)

/** Texto que queda en el canje: "Cortado · leche descremada". */
export function detalleCafe(c: CafeClub, leche: LecheClub | null): string {
  return llevaLeche(c) ? `${c} · leche ${(leche ?? 'Entera').toLowerCase()}` : c
}

/** Receta (ingredientes directos) de un producto de la carta, buscado por nombre. */
async function receta(admin: Admin, nombres: string[]) {
  const { data, error } = await admin
    .from('menu_items')
    .select('name, is_active, recipe_id, recipes(recipe_ingredients(stock_item_id, qty_per_portion, ingredient_unit))')
    .not('recipe_id', 'is', null)
    .or(nombres.map((n) => `name.ilike.${n.split(' ')[0]}*`).join(','))
  if (error) throw new Error(error.message)
  type Fila = { name: string; is_active: boolean | null; recipes: { recipe_ingredients: { stock_item_id: string; qty_per_portion: number; ingredient_unit: string | null }[] } | null }
  const filas = ((data ?? []) as unknown as Fila[]).filter((m) => nombres.includes(norm(m.name)))
  const elegido = filas.find((m) => m.is_active) ?? filas[0]
  return elegido ? { nombre: elegido.name, ingredientes: elegido.recipes?.recipe_ingredients ?? [] } : null
}

/** Pasa la cantidad de la receta a la unidad del insumo (g→kg, ml→l). null si no se puede. */
function aUnidad(qty: number, de: string | null, a: string): number | null {
  const canon = (q: number, u: string | null) => {
    const x = (u ?? '').trim().toLowerCase()
    if (['g', 'gr', 'gramos'].includes(x)) return { q: q / 1000, u: 'kg' }
    if (['ml', 'cc'].includes(x)) return { q: q / 1000, u: 'l' }
    if (['lt', 'litro', 'litros'].includes(x)) return { q, u: 'l' }
    if (['kilo', 'kilos'].includes(x)) return { q, u: 'kg' }
    if (['u', 'un', 'unid', 'unidades'].includes(x)) return { q, u: 'unidad' }
    return { q, u: x }
  }
  if (!de) return qty
  const from = canon(qty, de)
  return from.u === canon(1, a).u ? from.q : null
}

export type StockClub = { ok: boolean; mensaje: string }

/** Marca que va en la nota de cada movimiento: sirve para devolverlos si se anula el canje. */
const marca = (canjeId: string) => `[canje ${canjeId}]`

/** Descuenta del stock (Fudo primero) el café elegido. Nunca tira: devuelve si pudo. */
export async function descontarCafeClub(
  admin: Admin,
  o: { canjeId: string; cafe: CafeClub; leche: LecheClub | null; persona: string; userId?: string },
): Promise<StockClub> {
  try {
    const partes: { nombres: string[]; titulo: string }[] = [{ nombres: ALIAS[o.cafe], titulo: o.cafe }]
    if (llevaLeche(o.cafe)) {
      const l = (o.leche ?? 'Entera').toLowerCase()
      partes.push({ nombres: [`leche ${norm(l)} 100 ml`, `leche de ${norm(l)} 100 ml`], titulo: `leche ${l}` })
    }
    const nota = `Club LVE: café gratis de ${o.persona} (${detalleCafe(o.cafe, o.leche)}) ${marca(o.canjeId)}`
    const faltan: string[] = []
    let hechos = 0
    for (const p of partes) {
      const r = await receta(admin, p.nombres)
      if (!r || r.ingredientes.length === 0) { faltan.push(`${p.titulo} (sin receta)`); continue }
      for (const ing of r.ingredientes) {
        const { data: item } = await admin.from('stock_items').select('name, unit, current_qty').eq('id', ing.stock_item_id).maybeSingle()
        const it = item as { name: string; unit: string; current_qty: number } | null
        if (!it) { faltan.push(`${p.titulo}: insumo inexistente`); continue }
        const qty = aUnidad(Number(ing.qty_per_portion), ing.ingredient_unit, it.unit)
        if (qty == null || !(qty > 0)) { faltan.push(`${it.name} (unidad distinta)`); continue }
        const res = await syncToFudo(admin, ing.stock_item_id, Math.round((Number(it.current_qty) - qty) * 1000) / 1000, o.userId, {
          reason: 'club',
          note: nota,
          deltaOverride: -qty,
        })
        if (res.success) hechos++
        else faltan.push(`${it.name} (${res.error ?? 'error'})`)
      }
    }
    if (faltan.length) {
      console.warn('[club stock]', o.canjeId, faltan.join('; '))
      return { ok: false, mensaje: `No se pudo descontar del stock: ${faltan.join(', ')}. Avisale al encargado.` }
    }
    return { ok: hechos > 0, mensaje: hechos > 0 ? 'Descontado del stock.' : 'No había nada que descontar.' }
  } catch (e) {
    console.error('[club stock]', o.canjeId, e instanceof Error ? e.message : e)
    return { ok: false, mensaje: 'No se pudo descontar del stock. Avisale al encargado.' }
  }
}

/** Si se anula el canje: devuelve al stock lo que se descontó en ESTE local. */
export async function devolverCafeClub(admin: Admin, canjeId: string, userId?: string): Promise<StockClub> {
  try {
    const { data, error } = await admin
      .from('stock_movements')
      .select('stock_item_id, qty')
      .eq('reason', 'club')
      .like('note', `%${marca(canjeId)}%`)
    if (error) throw new Error(error.message)
    const movs = (data ?? []) as { stock_item_id: string; qty: number }[]
    if (!movs.length) return { ok: true, mensaje: '' }
    const fallos: string[] = []
    for (const m of movs) {
      const { data: item } = await admin.from('stock_items').select('name, current_qty').eq('id', m.stock_item_id).maybeSingle()
      const it = item as { name: string; current_qty: number } | null
      if (!it) continue
      const qty = Math.abs(Number(m.qty))
      const res = await syncToFudo(admin, m.stock_item_id, Math.round((Number(it.current_qty) + qty) * 1000) / 1000, userId, {
        reason: 'club_return',
        note: `Club LVE: canje anulado, vuelve al stock ${marca(canjeId)}`,
        deltaOverride: qty,
      })
      if (!res.success) fallos.push(it.name)
    }
    return fallos.length
      ? { ok: false, mensaje: `No se pudo devolver al stock: ${fallos.join(', ')}.` }
      : { ok: true, mensaje: 'El café volvió al stock.' }
  } catch (e) {
    console.error('[club stock devolver]', canjeId, e instanceof Error ? e.message : e)
    return { ok: false, mensaje: 'No se pudo devolver al stock.' }
  }
}

// ---------------------------------------------------------------------------
// El Kiosco (canje de estrellitas): se descuenta del stock de Fudo lo que se
// entrega, igual que el café del Club (motivo 'club', con la marca del canje).
//   - Producto con receta: sus ingredientes (stock_items → Fudo).
//   - Sin receta pero vinculado a Fudo: el stock del producto en Fudo (−1).
// No se carga como venta en Fudo (su API no deja crearlas y no es plata).
// ---------------------------------------------------------------------------

/** Qué se descontó: sirve para devolverlo si se anula y para la auditoría. */
export type StockCanje = StockClub & {
  modo: 'receta' | 'producto' | 'mixto' | 'nada'
  /** Lo descontado directo del stock de productos de Fudo (sin receta): vuelve si se anula. */
  productos_fudo?: { id: string; cantidad: number }[]
  /** Compatibilidad con canjes anteriores (un solo producto). */
  fudo_product_id?: string | null
  producto?: string | null
}

/** Opción elegida de un combo (grupo de opciones de Fudo, ej. "2 de medialuna/tortilla"). */
export type OpcionElegida = { fudoProductId: string; nombre: string; cantidad: number }

type ItemCarta = { id: string; name: string; fudo_product_id: string | null; recipes: { recipe_ingredients: { stock_item_id: string; qty_per_portion: number; ingredient_unit: string | null }[] } | null }
const COLS_CARTA = 'id, name, fudo_product_id, recipes(recipe_ingredients(stock_item_id, qty_per_portion, ingredient_unit))'

export async function itemCarta(admin: Admin, id: string | null, nombre: string | null): Promise<ItemCarta | null> {
  if (id) {
    const { data } = await admin.from('menu_items').select(COLS_CARTA).eq('id', id).maybeSingle()
    if (data) return data as unknown as ItemCarta
  }
  // En la otra sucursal los ids de la carta son otros: se busca por nombre.
  if (nombre) {
    const { data } = await admin.from('menu_items').select(COLS_CARTA).ilike('name', nombre).order('is_active', { ascending: false }).limit(1)
    const f = ((data ?? []) as unknown as ItemCarta[])[0]
    if (f) return f
  }
  return null
}

async function itemPorFudo(admin: Admin, fudoProductId: string): Promise<ItemCarta | null> {
  const { data } = await admin.from('menu_items').select(COLS_CARTA).eq('fudo_product_id', fudoProductId).order('is_active', { ascending: false }).limit(1)
  return ((data ?? []) as unknown as ItemCarta[])[0] ?? null
}

/**
 * Descuenta UN producto de la carta × cantidad: su receta, o si no tiene, el stock del
 * producto en Fudo. Sin receta y sin control de stock en Fudo no hay nada que descontar
 * (es normal en opciones como "sin vaso"): eso no cuenta como error.
 */
async function descontarUno(
  admin: Admin,
  it: { name: string; fudo_product_id: string | null; ingredientes: { stock_item_id: string; qty_per_portion: number; ingredient_unit: string | null }[] },
  cantidad: number,
  nota: string,
  canjeId: string,
  userId: string | undefined,
  r: { faltan: string[]; recetas: number; productos: { id: string; cantidad: number }[] },
) {
  if (it.ingredientes.length) {
    for (const ing of it.ingredientes) {
      const { data: item } = await admin.from('stock_items').select('name, unit, current_qty').eq('id', ing.stock_item_id).maybeSingle()
      const si = item as { name: string; unit: string; current_qty: number } | null
      if (!si) { r.faltan.push(`${it.name}: insumo inexistente`); continue }
      const q1 = aUnidad(Number(ing.qty_per_portion), ing.ingredient_unit, si.unit)
      if (q1 == null || !(q1 > 0)) { r.faltan.push(`${si.name} (unidad distinta)`); continue }
      const qty = Math.round(q1 * cantidad * 10000) / 10000
      const res = await syncToFudo(admin, ing.stock_item_id, Math.round((Number(si.current_qty) - qty) * 1000) / 1000, userId, {
        reason: 'club',
        note: nota,
        deltaOverride: -qty,
      })
      if (res.success) r.recetas++
      else r.faltan.push(`${si.name} (${res.error ?? 'error'})`)
    }
    return
  }
  if (it.fudo_product_id) {
    const res = await writeFudoStockDelta({ fudoProductId: it.fudo_product_id }, -cantidad, {
      admin,
      operation: 'club_kiosco',
      userId: userId ?? null,
      entityType: 'egresados_canje',
      entityId: canjeId,
      reason: 'club',
      note: nota,
    })
    if (res.success) r.productos.push({ id: it.fudo_product_id, cantidad })
    // Producto sin control de stock en Fudo: Fudo tampoco lo descontaría en una venta.
    else if (!/no tiene cargada la cantidad/i.test(res.error ?? '')) r.faltan.push(`${it.name} (${res.error ?? 'error'})`)
    return
  }
  r.faltan.push(`${it.name} (sin receta ni vínculo con Fudo)`)
}

/**
 * Descuenta del stock (Fudo primero) lo canjeado, como lo haría Fudo en una venta:
 * la receta del producto y, si es un combo (ej. el Clásico), la de cada opción elegida.
 * Nunca tira.
 */
export async function descontarCanjeKiosco(
  admin: Admin,
  o: { canjeId: string; menuItemId: string | null; nombre: string | null; persona: string; opciones?: OpcionElegida[]; userId?: string },
): Promise<StockCanje> {
  try {
    const it = await itemCarta(admin, o.menuItemId, o.nombre)
    if (!it) return { ok: false, modo: 'nada', mensaje: `${o.nombre ?? 'El producto'} no está en la carta de este local: no se descontó del stock. Avisale al encargado.` }
    const nota = `Club LVE: canje de estrellitas de ${o.persona} (${it.name}) ${marca(o.canjeId)}`
    const r = { faltan: [] as string[], recetas: 0, productos: [] as { id: string; cantidad: number }[] }
    const opciones = (o.opciones ?? []).filter((x) => x.cantidad > 0)
    const ingredientes = it.recipes?.recipe_ingredients ?? []
    // El producto en sí: su receta. Si es un combo sin receta propia, el stock va por sus opciones
    // (Fudo hace lo mismo); solo si no hay opciones se descuenta el producto entero.
    if (ingredientes.length || !opciones.length) {
      await descontarUno(admin, { name: it.name, fudo_product_id: it.fudo_product_id, ingredientes }, 1, nota, o.canjeId, o.userId, r)
    }
    for (const op of opciones) {
      const oc = await itemPorFudo(admin, op.fudoProductId)
      if (!oc) {
        r.faltan.push(`${op.nombre} (no está en la carta de la app)`)
        continue
      }
      await descontarUno(admin, { name: oc.name, fudo_product_id: oc.fudo_product_id, ingredientes: oc.recipes?.recipe_ingredients ?? [] }, op.cantidad, nota, o.canjeId, o.userId, r)
    }
    const detalle = opciones.length ? `${it.name} (${opciones.map((x) => (x.cantidad > 1 ? `${x.cantidad} ${x.nombre}` : x.nombre)).join(', ')})` : it.name
    const modo = r.recetas && r.productos.length ? 'mixto' : r.productos.length ? 'producto' : r.recetas ? 'receta' : 'nada'
    if (r.faltan.length) {
      return { ok: false, modo, productos_fudo: r.productos, producto: detalle, mensaje: `No se pudo descontar del stock: ${r.faltan.join(', ')}. Avisale al encargado.` }
    }
    return { ok: modo !== 'nada', modo, productos_fudo: r.productos, producto: detalle, mensaje: modo !== 'nada' ? `${detalle}: descontado del stock.` : `${detalle}: no había nada que descontar.` }
  } catch (e) {
    console.error('[kiosco stock]', o.canjeId, e instanceof Error ? e.message : e)
    return { ok: false, modo: 'nada', mensaje: 'No se pudo descontar del stock. Avisale al encargado.' }
  }
}

/** Si se anula el canje del Kiosco: devuelve lo descontado (recetas por la marca; productos, + en Fudo). */
export async function devolverCanjeKiosco(admin: Admin, canjeId: string, stock: StockCanje | null, userId?: string): Promise<StockClub> {
  const productos = [...(stock?.productos_fudo ?? [])]
  if (!productos.length && stock?.modo === 'producto' && stock.ok && stock.fudo_product_id) productos.push({ id: stock.fudo_product_id, cantidad: 1 })
  const fallos: string[] = []
  for (const p of productos) {
    const res = await writeFudoStockDelta({ fudoProductId: p.id }, p.cantidad, {
      admin,
      operation: 'club_kiosco_devolucion',
      userId: userId ?? null,
      entityType: 'egresados_canje',
      entityId: canjeId,
      reason: 'club_return',
      note: `Club LVE: canje anulado, vuelve al stock ${marca(canjeId)}`,
    })
    if (!res.success) fallos.push(res.error ?? `producto ${p.id}`)
  }
  const r = await devolverCafeClub(admin, canjeId, userId)
  if (!r.ok) fallos.push(r.mensaje)
  if (fallos.length) return { ok: false, mensaje: `No se pudo devolver todo al stock: ${fallos.join('; ')}` }
  return { ok: true, mensaje: productos.length || r.mensaje ? 'Lo canjeado volvió al stock.' : '' }
}
