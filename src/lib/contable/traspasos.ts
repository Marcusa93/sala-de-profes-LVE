import { codigoPadre, compararCodigos, type ClaveCuenta, type Cuenta } from './plan'
import type { AvisosReporte } from './mayor'

// ---------------------------------------------------------------------------
// Contable · movimientos entre cuentas (Matías, 16/12; etapa 2 de Joaquín)
// ---------------------------------------------------------------------------
// Plata que cambia de lugar: de la caja de un local a la principal, de una caja
// al banco, de un banco a otro. No es una venta ni un gasto: baja una cuenta y
// sube otra. Este archivo no importa nada del servidor.
// ---------------------------------------------------------------------------

export type OrigenTraspaso = 'cierre_caja' | 'deposito' | 'traspaso'

export type Claves = Partial<Record<ClaveCuenta, string>>

const CAJAS_LOCALES: ClaveCuenta[] = ['caja_santa_fe', 'caja_la_24']
const BANCOS_CLAVE: ClaveCuenta[] = ['banco_bbva', 'banco_macro', 'banco_icbc', 'banco_supervielle']
const PLATA: ClaveCuenta[] = [...CAJAS_LOCALES, 'caja_principal', ...BANCOS_CLAVE, 'mercado_pago', 'valores_a_depositar']

/**
 * Las cuentas donde hay plata: las del rubro de la caja principal
 * («Disponibilidades»). Se busca por el rubro y no por el código, porque el
 * contador puede cambiar los códigos.
 */
export function cuentasDePlata(cuentas: Cuenta[], claves: Claves): Cuenta[] {
  const principal = cuentas.find((c) => c.id === claves.caja_principal)
  const rubro = principal ? codigoPadre(principal.codigo, cuentas.map((c) => c.codigo)) : null
  const fijas = new Set(PLATA.map((k) => claves[k]).filter(Boolean))
  return cuentas
    .filter((c) => c.imputable && c.activa && (fijas.has(c.id) || (!!rubro && c.codigo.startsWith(`${rubro}.`))))
    .sort((a, b) => compararCodigos(a.codigo, b.codigo))
}

/** Qué tipo de movimiento es, según de dónde sale y a dónde va */
export function origenTraspaso(desde: string, hasta: string, claves: Claves): OrigenTraspaso {
  const es = (id: string, ks: ClaveCuenta[]) => ks.some((k) => claves[k] === id)
  if (es(desde, CAJAS_LOCALES) && es(hasta, ['caja_principal'])) return 'cierre_caja'
  if (es(desde, [...CAJAS_LOCALES, 'caja_principal']) && es(hasta, BANCOS_CLAVE)) return 'deposito'
  return 'traspaso'
}

export function descripcionTraspaso(origen: OrigenTraspaso, desde: string, hasta: string): string {
  if (origen === 'cierre_caja') return `Retiro de efectivo: ${desde} → ${hasta}`
  if (origen === 'deposito') return `Depósito de efectivo: ${desde} → ${hasta}`
  return `Movimiento entre cuentas: ${desde} → ${hasta}`
}

export type CuentaPlata = { id: string; codigo: string; nombre: string; saldo: number; alReves: boolean }

export type Traspaso = {
  id: string
  fecha: string
  desde: string
  hasta: string
  importe: number
  origen: OrigenTraspaso
  comprobante: string | null
  nota: string | null
  /** Quién lo cargó y cuándo */
  quien: string | null
  created_at: string
  /** Número de su asiento (null si está anulado) */
  asiento: number | null
  anulado: { at: string; quien: string | null; motivo: string | null } | null
  puedeAnular: boolean
}

export type TraspasosRespuesta = {
  disponible: true
  mes: string
  hoy: string
  fechaArranque: string
  cuentas: CuentaPlata[]
  claves: Claves
  traspasos: Traspaso[]
  avisos: AvisosReporte
}

/** Cargar: o quedó guardado, o hay uno muy parecido y hay que confirmar */
export type CargarTraspasoRespuesta = { ok: true; parecido?: undefined } | { ok?: undefined; parecido: string }
