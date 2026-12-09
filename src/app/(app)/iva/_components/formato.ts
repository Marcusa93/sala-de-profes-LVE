import type { Comprobante } from '@/lib/iva/tipos'

export const fetcherIva = async <T,>(url: string): Promise<T> => {
  const r = await fetch(url)
  const j = await r.json().catch(() => null)
  if (!r.ok || !j) throw Object.assign(new Error(j?.error ?? 'No se pudo cargar'), { status: r.status })
  return j as T
}

/** $ 1.234.567,89 */
export const pesos = (n: number) => `$ ${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

/** 1.234.567 (sin decimales, para totales grandes) */
export const pesosRedondo = (n: number) => `$ ${Math.round(n).toLocaleString('es-AR')}`

/**
 * Lo que escribe una persona en Argentina → número.
 * "1.258.012,13", "1258012.13", "50.040" (miles) y "47552,96" valen.
 */
export function leerPlata(txt: string): number | null {
  let s = txt.trim().replace(/[$\s]/g, '')
  if (!s) return null
  if (s.includes(',')) s = s.replace(/\./g, '').replace(',', '.')
  else if ((s.match(/\./g) ?? []).length > 1 || /^\d{1,3}\.\d{3}$/.test(s)) s = s.replace(/\./g, '')
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) / 100 : null
}

/** Para poner en un campo: 1258012.13 → "1.258.012,13" */
export const aTexto = (n: number | null | undefined) =>
  n == null ? '' : n.toLocaleString('es-AR', { minimumFractionDigits: n % 1 ? 2 : 0, maximumFractionDigits: 2 })

export const fechaCorta = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`

export const nroComprobante = (c: Pick<Comprobante, 'punto_venta' | 'numero'>) => `${String(c.punto_venta).padStart(4, '0')}-${String(c.numero).padStart(8, '0')}`

export const INPUT = 'w-full rounded-xl border border-[#ebe6df] bg-[#faf8f5] px-3 py-2.5 text-sm text-[#3d2c24] focus:border-[#006d5a] focus:outline-none'
export const LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]'
export const BOTON = 'flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#006d5a] py-2.5 text-sm font-bold text-white active:scale-[0.98] disabled:opacity-50'
export const BOTON_SUAVE = 'flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#f3efe9] py-2.5 text-sm font-semibold text-[#7d6c64] active:scale-[0.98] disabled:opacity-50'
export const TARJETA = 'space-y-2.5 rounded-2xl bg-white p-3.5 ring-1 ring-[#ebe6df]'

/** PATCH/POST/DELETE que devuelven el mes armado */
export async function enviarIva<T>(url: string, init: RequestInit): Promise<{ ok: true; data: T } | { ok: false; error: string }> {
  try {
    const r = await fetch(url, init)
    const j = await r.json().catch(() => null)
    if (!r.ok) return { ok: false, error: j?.error ?? 'No se pudo guardar' }
    return { ok: true, data: j as T }
  } catch {
    return { ok: false, error: 'Sin conexión: no se guardó' }
  }
}
