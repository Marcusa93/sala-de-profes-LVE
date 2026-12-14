import type { SupabaseClient } from '@supabase/supabase-js'

// ---------------------------------------------------------------------------
// Compras de mercadería — qué gastos de Fudo entran al food cost.
// ---------------------------------------------------------------------------
// En Fudo se cargan todos los gastos: mercadería, pero también mantenimiento,
// sueldos, limpieza, envases, sonido. La categoría del gasto viene vacía, así
// que se clasifica por el RUBRO del proveedor (suppliers.category, texto
// libre), vinculado al gasto por suppliers.fudo_provider_id.
//
// Food cost = mercadería + proveedores sin rubro. Los sin rubro se cuentan
// (la mayoría de los proveedores grandes de comida todavía está en "otros")
// y se muestran aparte, para que se les ponga rubro en /proveedores/rubros.
// Descartables y otros gastos NO entran al food cost.
// ---------------------------------------------------------------------------

export type GrupoRubro = 'mercaderia' | 'descartables' | 'otros_gastos' | 'sin_rubro'

export const RUBROS: { valor: string; etiqueta: string; grupo: GrupoRubro }[] = [
  { valor: 'carnes', etiqueta: 'Carnes y pollo', grupo: 'mercaderia' },
  { valor: 'lacteos', etiqueta: 'Lácteos y fiambres', grupo: 'mercaderia' },
  { valor: 'verduras', etiqueta: 'Verdulería y frutas', grupo: 'mercaderia' },
  { valor: 'panaderia', etiqueta: 'Panadería', grupo: 'mercaderia' },
  { valor: 'almacen', etiqueta: 'Almacén', grupo: 'mercaderia' },
  { valor: 'condimentos', etiqueta: 'Condimentos y aceites', grupo: 'mercaderia' },
  { valor: 'bebidas', etiqueta: 'Bebidas, café y hielo', grupo: 'mercaderia' },
  { valor: 'desechables', etiqueta: 'Descartables y envases', grupo: 'descartables' },
  { valor: 'limpieza', etiqueta: 'Limpieza', grupo: 'otros_gastos' },
  { valor: 'mantenimiento', etiqueta: 'Mantenimiento', grupo: 'otros_gastos' },
  { valor: 'servicios', etiqueta: 'Servicios', grupo: 'otros_gastos' },
  { valor: 'personal', etiqueta: 'Sueldos y personal', grupo: 'otros_gastos' },
  { valor: 'otros', etiqueta: 'Sin rubro', grupo: 'sin_rubro' },
]

const GRUPO_POR_RUBRO = new Map(RUBROS.map((r) => [r.valor, r.grupo]))

export const ETIQUETA_GRUPO: Record<GrupoRubro, string> = {
  mercaderia: 'Mercadería',
  descartables: 'Descartables',
  otros_gastos: 'Otros gastos',
  sin_rubro: 'Sin rubro',
}

/** Grupo de un rubro de proveedor. Vacío, 'otros' o desconocido → 'sin_rubro'. */
export function grupoDeRubro(rubro: string | null | undefined): GrupoRubro {
  return GRUPO_POR_RUBRO.get((rubro ?? '').trim().toLowerCase()) ?? 'sin_rubro'
}

export function esRubroValido(rubro: string): boolean {
  return GRUPO_POR_RUBRO.has(rubro)
}

/** Mapa id de proveedor de Fudo → grupo de su rubro (solo proveedores vinculados). */
export async function cargarGrupoPorProveedorFudo(admin: SupabaseClient): Promise<Map<string, GrupoRubro>> {
  const { data, error } = await admin
    .from('suppliers')
    .select('category, fudo_provider_id')
    .not('fudo_provider_id', 'is', null)
  if (error) throw new Error(error.message)
  const mapa = new Map<string, GrupoRubro>()
  for (const s of (data ?? []) as { category: string | null; fudo_provider_id: string | number | null }[]) {
    if (s.fudo_provider_id == null) continue
    mapa.set(String(s.fudo_provider_id), grupoDeRubro(s.category))
  }
  return mapa
}

export type ComprasDesglose = {
  /** Lo que entra al food cost: mercadería + sin rubro. */
  paraFoodCost: number
  mercaderia: number
  /** Proveedores sin rubro (ya incluido en paraFoodCost). */
  sinRubro: number
  descartables: number
  otrosGastos: number
  /** Todos los gastos del período. */
  total: number
}

/** Separa los gastos de Fudo según el rubro de su proveedor. */
export function desglosarCompras(
  gastos: { providerId: string | null; amount: number }[],
  grupoPorProveedor: Map<string, GrupoRubro>,
): ComprasDesglose {
  const d = { mercaderia: 0, sinRubro: 0, descartables: 0, otrosGastos: 0, total: 0 }
  for (const g of gastos) {
    const monto = Number(g.amount ?? 0)
    if (!Number.isFinite(monto)) continue
    d.total += monto
    const grupo = g.providerId ? grupoPorProveedor.get(String(g.providerId)) ?? 'sin_rubro' : 'sin_rubro'
    if (grupo === 'mercaderia') d.mercaderia += monto
    else if (grupo === 'descartables') d.descartables += monto
    else if (grupo === 'otros_gastos') d.otrosGastos += monto
    else d.sinRubro += monto
  }
  const r = (n: number) => Math.round(n)
  return {
    paraFoodCost: r(d.mercaderia + d.sinRubro),
    mercaderia: r(d.mercaderia),
    sinRubro: r(d.sinRubro),
    descartables: r(d.descartables),
    otrosGastos: r(d.otrosGastos),
    total: r(d.total),
  }
}
