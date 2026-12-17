import type { SupabaseClient } from '@supabase/supabase-js'
import { opcionesDeProducto, type GrupoOpciones } from '@/lib/fudo/opciones'
import { ErrorEgresados } from './nucleo'
import { itemCarta, type OpcionElegida } from './stock-club'

// ---------------------------------------------------------------------------
// Combos del Kiosco (ej. el Clásico: infusión + leche + 2 de medialuna /
// bollito / tortilla + descartables). Las opciones salen de Fudo, del Fudo de
// ESTE local, y se validan con sus mismas reglas (mínimo y máximo por grupo).
// Al canjear se descuenta del stock cada opción elegida, igual que Fudo en una venta.
// ---------------------------------------------------------------------------

export type GrupoCanje = { nombre: string; min: number; max: number; opciones: { id: string; nombre: string }[] }

async function gruposDe(admin: SupabaseClient, productoId: string | null, nombre: string | null): Promise<GrupoOpciones[] | null> {
  const it = await itemCarta(admin, productoId, nombre)
  if (!it?.fudo_product_id) return []
  try {
    return await opcionesDeProducto(it.fudo_product_id)
  } catch {
    return null // Fudo no respondió
  }
}

/** Misma lista para la caja y para validar: el índice de cada grupo tiene que coincidir. */
function normalizar(g: GrupoOpciones[]): GrupoCanje[] {
  return g
    .map((x) => ({ nombre: x.nombre, min: x.min, max: x.max, opciones: x.opciones.filter((o) => o.fudoProductId).map((o) => ({ id: o.fudoProductId, nombre: o.nombre })) }))
    .filter((x) => x.opciones.length)
}

/** Grupos de opciones del producto (vacío si no es un combo). */
export async function opcionesDeCanje(admin: SupabaseClient, productoId: string | null, nombre: string | null): Promise<GrupoCanje[]> {
  const g = await gruposDe(admin, productoId, nombre)
  if (g === null) throw new ErrorEgresados('Fudo no respondió. Probá de nuevo en un ratito.', 503, 'fudo')
  return normalizar(g)
}

/**
 * Normaliza y valida lo que eligió la caja: cada opción tiene que ser de un grupo del
 * producto y cada grupo respetar su mínimo y máximo. Sin grupos, no acepta opciones.
 * Si Fudo no responde, se aceptan las opciones tal cual (limpias) para no frenar la caja.
 */
export async function validarOpciones(admin: SupabaseClient, productoId: string | null, nombre: string | null, crudo: unknown): Promise<OpcionElegida[]> {
  const lista = (Array.isArray(crudo) ? crudo : [])
    .slice(0, 30)
    .map((x) => x as Record<string, unknown>)
    .map((x) => ({ id: String(x.id ?? ''), grupo: Number(x.grupo ?? -1), cantidad: Math.trunc(Number(x.cantidad ?? 1)) }))
    .filter((x) => /^\d{1,10}$/.test(x.id) && x.cantidad > 0 && x.cantidad <= 10)
  const crudos = await gruposDe(admin, productoId, nombre)
  if (crudos === null) {
    return lista.map((x) => ({ fudoProductId: x.id, nombre: `Producto ${x.id} de Fudo`, cantidad: x.cantidad }))
  }
  const grupos = normalizar(crudos)
  if (!grupos.length) {
    if (lista.length) throw new ErrorEgresados('Ese producto no tiene opciones.')
    return []
  }
  const salida: OpcionElegida[] = []
  grupos.forEach((g, i) => {
    const deEste = lista.filter((x) => x.grupo === i)
    const total = deEste.reduce((a, x) => a + x.cantidad, 0)
    if (total < g.min) throw new ErrorEgresados(g.min === g.max ? `${g.nombre}: elegí ${g.min}.` : `${g.nombre}: elegí al menos ${g.min}.`)
    if (total > g.max) throw new ErrorEgresados(`${g.nombre}: hasta ${g.max}.`)
    for (const x of deEste) {
      const op = g.opciones.find((o) => o.id === x.id)
      if (!op) throw new ErrorEgresados(`${g.nombre}: esa opción no es de este producto.`)
      const ya = salida.find((s) => s.fudoProductId === x.id)
      if (ya) ya.cantidad += x.cantidad
      else salida.push({ fudoProductId: x.id, nombre: op.nombre, cantidad: x.cantidad })
    }
  })
  if (lista.some((x) => x.grupo < 0 || x.grupo >= grupos.length)) throw new ErrorEgresados('Hay opciones que no son de este producto.')
  return salida
}
