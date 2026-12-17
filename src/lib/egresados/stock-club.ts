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
export type StockCanje = StockClub & { modo: 'receta' | 'producto' | 'nada'; fudo_product_id?: string | null; producto?: string | null }

type ItemCarta = { id: string; name: string; fudo_product_id: string | null; recipes: { recipe_ingredients: { stock_item_id: string; qty_per_portion: number; ingredient_unit: string | null }[] } | null }

async function itemCarta(admin: Admin, id: string | null, nombre: string | null): Promise<ItemCarta | null> {
  const cols = 'id, name, fudo_product_id, recipes(recipe_ingredients(stock_item_id, qty_per_portion, ingredient_unit))'
  if (id) {
    const { data } = await admin.from('menu_items').select(cols).eq('id', id).maybeSingle()
    if (data) return data as unknown as ItemCarta
  }
  // En la otra sucursal los ids de la carta son otros: se busca por nombre.
  if (nombre) {
    const { data } = await admin.from('menu_items').select(cols).ilike('name', nombre).order('is_active', { ascending: false }).limit(1)
    const f = ((data ?? []) as unknown as ItemCarta[])[0]
    if (f) return f
  }
  return null
}

/** Descuenta del stock (Fudo primero) el producto canjeado. Nunca tira. */
export async function descontarCanjeKiosco(
  admin: Admin,
  o: { canjeId: string; menuItemId: string | null; nombre: string | null; persona: string; userId?: string },
): Promise<StockCanje> {
  try {
    const it = await itemCarta(admin, o.menuItemId, o.nombre)
    if (!it) return { ok: false, modo: 'nada', mensaje: `${o.nombre ?? 'El producto'} no está en la carta de este local: no se descontó del stock. Avisale al encargado.` }
    const nota = `Club LVE: canje de estrellitas de ${o.persona} (${it.name}) ${marca(o.canjeId)}`
    const ingredientes = it.recipes?.recipe_ingredients ?? []
    if (ingredientes.length) {
      const faltan: string[] = []
      let hechos = 0
      for (const ing of ingredientes) {
        const { data: item } = await admin.from('stock_items').select('name, unit, current_qty').eq('id', ing.stock_item_id).maybeSingle()
        const si = item as { name: string; unit: string; current_qty: number } | null
        if (!si) { faltan.push('insumo inexistente'); continue }
        const qty = aUnidad(Number(ing.qty_per_portion), ing.ingredient_unit, si.unit)
        if (qty == null || !(qty > 0)) { faltan.push(`${si.name} (unidad distinta)`); continue }
        const res = await syncToFudo(admin, ing.stock_item_id, Math.round((Number(si.current_qty) - qty) * 1000) / 1000, o.userId, {
          reason: 'club',
          note: nota,
          deltaOverride: -qty,
        })
        if (res.success) hechos++
        else faltan.push(`${si.name} (${res.error ?? 'error'})`)
      }
      if (faltan.length) return { ok: false, modo: 'receta', producto: it.name, mensaje: `No se pudo descontar del stock: ${faltan.join(', ')}. Avisale al encargado.` }
      return { ok: hechos > 0, modo: 'receta', producto: it.name, mensaje: `${it.name}: descontado del stock.` }
    }
    if (it.fudo_product_id) {
      const res = await writeFudoStockDelta({ fudoProductId: it.fudo_product_id }, -1, {
        admin,
        operation: 'club_kiosco',
        userId: o.userId ?? null,
        entityType: 'egresados_canje',
        entityId: o.canjeId,
        reason: 'club',
        note: nota,
      })
      return res.success
        ? { ok: true, modo: 'producto', fudo_product_id: it.fudo_product_id, producto: it.name, mensaje: `${it.name}: descontado del stock de Fudo.` }
        : { ok: false, modo: 'producto', fudo_product_id: it.fudo_product_id, producto: it.name, mensaje: `No se pudo descontar ${it.name} en Fudo: ${res.error ?? 'error'}` }
    }
    return { ok: false, modo: 'nada', producto: it.name, mensaje: `${it.name} no tiene receta ni está vinculado a Fudo: no se descontó del stock.` }
  } catch (e) {
    console.error('[kiosco stock]', o.canjeId, e instanceof Error ? e.message : e)
    return { ok: false, modo: 'nada', mensaje: 'No se pudo descontar del stock. Avisale al encargado.' }
  }
}

/** Si se anula el canje del Kiosco: devuelve lo descontado (receta por la marca; producto, +1 en Fudo). */
export async function devolverCanjeKiosco(admin: Admin, canjeId: string, stock: StockCanje | null, userId?: string): Promise<StockClub> {
  if (stock?.modo === 'producto' && stock.ok && stock.fudo_product_id) {
    const res = await writeFudoStockDelta({ fudoProductId: stock.fudo_product_id }, 1, {
      admin,
      operation: 'club_kiosco_devolucion',
      userId: userId ?? null,
      entityType: 'egresados_canje',
      entityId: canjeId,
      reason: 'club_return',
      note: `Club LVE: canje anulado, vuelve al stock ${marca(canjeId)}`,
    })
    return res.success ? { ok: true, mensaje: `${stock.producto ?? 'El producto'} volvió al stock de Fudo.` } : { ok: false, mensaje: `No se pudo devolver al stock de Fudo: ${res.error ?? 'error'}` }
  }
  const r = await devolverCafeClub(admin, canjeId, userId)
  return r.ok && r.mensaje ? { ok: true, mensaje: 'Lo canjeado volvió al stock.' } : r
}
