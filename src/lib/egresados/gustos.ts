import type { TiendaDb } from '@/lib/tienda/db'
import { db, ErrorEgresados } from './nucleo'
import { CAFES_CLUB, LECHES_CLUB, type FavoritoClub, type GustosClub, type ItemKiosco, type LecheClub, type SugerenciaKiosco } from './tipos'

// ---------------------------------------------------------------------------
// Gustos del socio y ofertas de El Kiosco.
//  · favoritosDe: lo que más pide. Sale de sus compras sumadas (los productos de
//    esa venta en fudo_sales, con las opciones del combo: qué café eligió en el
//    Clásico) y de sus cafés del Club. Lo que declaró que le gusta pesa más.
//  · sugerenciasDe: cruza eso con El Kiosco → "Te faltan 20 estrellitas para tu
//    Cortado" o "Ya podés canjear tu Cortado".
// ---------------------------------------------------------------------------

/** Lo que no es un gusto: descartables, leches, envases, promos de delivery. */
const NO_ES_GUSTO = /vaso|bolsa|porta\s*vaso|dips|sorbete|servilleta|take\s*away|envase|cubierto|^leche\b|pedidos\s*ya|\bpeya\b|\brappi\b|^extra|adicional/i
const DIAS = 180
const PESO_DECLARADO = 5

export const GUSTOS_VACIOS: GustosClub = { favoritos: [], leche: null, dulce_salado: null, nota: null, actualizado_at: null }

const normal = (t: string) =>
  t
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/\b(peya|personal)\b/g, '')
    .replace(/\s+/g, ' ')
    .trim()

export function aGustos(v: unknown): GustosClub {
  const g = (v && typeof v === 'object' ? v : {}) as Record<string, unknown>
  const favs = Array.isArray(g.favoritos) ? g.favoritos : []
  return {
    favoritos: favs
      .map((f) => f as Record<string, unknown>)
      .filter((f) => typeof f.id === 'string' && typeof f.nombre === 'string')
      .map((f) => ({ id: String(f.id), nombre: String(f.nombre) }))
      .slice(0, 12),
    leche: LECHES_CLUB.includes(g.leche as LecheClub) ? (g.leche as LecheClub) : null,
    dulce_salado: g.dulce_salado === 'dulce' || g.dulce_salado === 'salado' || g.dulce_salado === 'los dos' ? g.dulce_salado : null,
    nota: typeof g.nota === 'string' && g.nota.trim() ? g.nota.trim().slice(0, 240) : null,
    actualizado_at: typeof g.actualizado_at === 'string' ? g.actualizado_at : null,
  }
}

export async function leerGustos(egresadoId: string, admin: TiendaDb = db()): Promise<GustosClub | null> {
  const { data, error } = await admin.from('egresados').select('gustos').eq('id', egresadoId).maybeSingle()
  if (error) return null // falta la migración
  return aGustos((data as { gustos?: unknown } | null)?.gustos)
}

/** Lo que más pide, de más a menos (máx. 8). Nunca tira. */
export async function favoritosDe(egresadoId: string, gustos: GustosClub | null, admin: TiendaDb = db()): Promise<FavoritoClub[]> {
  const cuenta = new Map<string, { nombre: string; veces: number; elegido: boolean }>()
  const sumar = (nombre: string, n: number, elegido = false) => {
    if (!nombre || NO_ES_GUSTO.test(nombre)) return
    const k = normal(nombre)
    if (!k) return
    const x = cuenta.get(k) ?? { nombre: nombre.replace(/\s+(peya|personal)$/i, '').trim(), veces: 0, elegido: false }
    x.veces += n
    x.elegido = x.elegido || elegido
    cuenta.set(k, x)
  }
  try {
    const desde = new Date(Date.now() - DIAS * 86_400_000).toISOString()
    const [compras, cafes] = await Promise.all([
      admin.from('club_estrellitas').select('fudo_sale_id').eq('egresado_id', egresadoId).eq('tipo', 'compra').eq('anulado', false).gte('created_at', desde).limit(200),
      admin.from('egresados_canjes').select('detalle').eq('egresado_id', egresadoId).eq('tipo', 'cafe').eq('anulado', false).gte('created_at', desde).limit(200),
    ])
    // Compras: las ventas de Santa Fe están en fudo_sales (con las opciones del combo).
    const tickets = ((compras.data ?? []) as { fudo_sale_id: string | null }[])
      .map((r) => r.fudo_sale_id ?? '')
      .filter((id) => id.startsWith('santa-fe:'))
      .map((id) => id.split(':')[1])
    if (tickets.length) {
      const [items, subs] = await Promise.all([
        admin.from('fudo_sales').select('fudo_product_id, quantity').in('fudo_ticket_id', tickets),
        admin.from('fudo_sale_subitems').select('fudo_product_id, quantity').in('fudo_ticket_id', tickets),
      ])
      const porProducto = new Map<string, number>()
      for (const r of [...((items.data ?? []) as { fudo_product_id: string; quantity: number }[]), ...((subs.data ?? []) as { fudo_product_id: string; quantity: number }[])]) {
        porProducto.set(r.fudo_product_id, (porProducto.get(r.fudo_product_id) ?? 0) + (Number(r.quantity) || 1))
      }
      if (porProducto.size) {
        const { data: nombres } = await admin.from('menu_items').select('fudo_product_id, name, is_active').in('fudo_product_id', [...porProducto.keys()])
        const nombre = new Map<string, string>()
        for (const m of (nombres ?? []) as { fudo_product_id: string; name: string; is_active: boolean }[]) {
          if (!nombre.has(m.fudo_product_id) || m.is_active) nombre.set(m.fudo_product_id, m.name)
        }
        for (const [id, n] of porProducto) {
          const nom = nombre.get(id)
          if (nom) sumar(nom, n)
        }
      }
    }
    // Cafés del Club: "Cortado con leche Entera" → Cortado
    for (const r of (cafes.data ?? []) as { detalle: string | null }[]) {
      const cafe = CAFES_CLUB.find((c) => (r.detalle ?? '').toLowerCase().startsWith(c.toLowerCase()))
      if (cafe) sumar(cafe, 1)
    }
  } catch (e) {
    console.error('[gustos] favoritos:', e instanceof Error ? e.message : e)
  }
  for (const f of gustos?.favoritos ?? []) sumar(f.nombre, PESO_DECLARADO, true)
  return [...cuenta.values()].sort((a, b) => b.veces - a.veces || Number(b.elegido) - Number(a.elegido)).slice(0, 8)
}

/** Cuántas veces lo pidió, sin contar el peso de haberlo elegido como gusto. */
const vecesReales = (f: FavoritoClub) => Math.max(0, f.veces - (f.elegido ? PESO_DECLARADO : 0))

/**
 * Ofertas de El Kiosco según lo que le gusta (máx. 3), de lo más cercano a lo más lejano.
 * Sin gustos conocidos: lo próximo que le alcanza, para que siempre haya un "te faltan X".
 */
export function sugerenciasDe(saldo: number, kiosco: ItemKiosco[], favoritos: FavoritoClub[]): SugerenciaKiosco[] {
  const activos = kiosco.filter((k) => k.activo !== false)
  const salida: (SugerenciaKiosco & { puntaje: number })[] = []
  for (const it of activos) {
    // El producto del premio que más le gusta
    let mejor: { prod: { id: string; nombre: string } | null; fav: FavoritoClub } | null = null
    const candidatos = it.productos.length ? it.productos : [{ id: '', nombre: it.nombre }]
    for (const p of candidatos) {
      const np = normal(p.nombre)
      const fav = favoritos.find((f) => {
        const nf = normal(f.nombre)
        return nf === np || (nf.length >= 5 && (np.startsWith(nf) || nf.startsWith(np)))
      })
      if (fav && (!mejor || fav.veces > mejor.fav.veces)) mejor = { prod: p.id ? p : null, fav }
    }
    if (!mejor) continue
    const faltan = Math.max(0, it.estrellitas - saldo)
    const nombre = mejor.prod?.nombre.replace(/\s+(peya|personal)$/i, '') ?? it.nombre
    const veces = vecesReales(mejor.fav)
    salida.push({
      item_id: it.id,
      item: it.nombre,
      producto: nombre,
      producto_id: mejor.prod?.id ?? null,
      estrellitas: it.estrellitas,
      faltan,
      texto: faltan > 0 ? `Te faltan ${faltan} estrellitas para tu ${nombre.toLowerCase()}` : `Ya podés canjear tu ${nombre.toLowerCase()} por ${it.estrellitas} estrellitas`,
      motivo: veces >= 2 ? `Lo pediste ${veces} veces` : mejor.fav.elegido ? 'Está entre tus gustos' : veces === 1 ? 'Lo pediste hace poco' : null,
      puntaje: mejor.fav.veces,
    })
  }
  // Primero lo que ya puede canjear (de lo que más le gusta), después lo más cercano.
  salida.sort((a, b) => Number(a.faltan > 0) - Number(b.faltan > 0) || (a.faltan > 0 ? a.faltan - b.faltan : b.puntaje - a.puntaje))
  if (!salida.length) {
    const prox = [...activos].sort((a, b) => a.estrellitas - b.estrellitas).find((k) => k.estrellitas > saldo)
    if (prox) {
      const faltan = prox.estrellitas - saldo
      return [{ item_id: prox.id, item: prox.nombre, producto: null, producto_id: null, estrellitas: prox.estrellitas, faltan, texto: `Te faltan ${faltan} estrellitas para ${prox.nombre.toLowerCase()}`, motivo: null }]
    }
    return []
  }
  return salida.slice(0, 3).map(({ puntaje: _p, ...s }) => s)
}

/** Guarda lo que cuenta el socio (o anota la caja). Los favoritos se validan contra la carta. */
export async function guardarGustos(egresadoId: string, b: Record<string, unknown>, admin: TiendaDb = db()): Promise<GustosClub> {
  const ids = (Array.isArray(b.favoritos) ? b.favoritos : [])
    .map((x) => (typeof x === 'string' ? x : String((x as Record<string, unknown>)?.id ?? '')))
    .filter((x) => /^[0-9a-f-]{36}$/i.test(x))
    .slice(0, 12)
  let favoritos: { id: string; nombre: string }[] = []
  if (ids.length) {
    const { data, error } = await admin.from('menu_items').select('id, name').in('id', ids)
    if (error) throw error
    const porId = new Map(((data ?? []) as { id: string; name: string }[]).map((m) => [m.id, m.name]))
    favoritos = ids.filter((id) => porId.has(id)).map((id) => ({ id, nombre: porId.get(id)! }))
  }
  const g = aGustos({ ...b, favoritos, actualizado_at: new Date().toISOString() })
  const { error } = await admin.from('egresados').update({ gustos: g }).eq('id', egresadoId)
  if (error) {
    if (/gustos/.test(error.message)) throw new ErrorEgresados('Los gustos todavía no están habilitados.', 503, 'no_disponible')
    throw error
  }
  return g
}

/** Carta para elegir gustos: lo que se vende en el salón, sin duplicados de delivery ni descartables. */
export async function cartaParaGustos(admin: TiendaDb = db()): Promise<{ id: string; nombre: string; categoria: string }[]> {
  const { data, error } = await admin.from('menu_items').select('id, name, category').eq('is_active', true).order('category').order('name').limit(1000)
  if (error) throw error
  const vistos = new Set<string>()
  const salida: { id: string; nombre: string; categoria: string }[] = []
  for (const m of (data ?? []) as { id: string; name: string; category: string | null }[]) {
    if (NO_ES_GUSTO.test(m.name) || /promo|personal/i.test(m.name)) continue
    const k = normal(m.name)
    if (!k || vistos.has(k)) continue
    vistos.add(k)
    salida.push({ id: m.id, nombre: m.name.trim(), categoria: m.category ?? 'otros' })
  }
  return salida
}
