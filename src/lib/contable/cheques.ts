import type { EstadoCheque } from './cuentas'

// ---------------------------------------------------------------------------
// Control de cheques emitidos
// ---------------------------------------------------------------------------
// Cada cheque o e-cheq es un pago de la cuenta corriente de un proveedor
// (contable_movimientos con medio 'cheque' o 'echeq'). Mientras no se anule,
// baja la deuda con el proveedor; acá se sigue cuándo sale la plata del banco.
// ---------------------------------------------------------------------------

export const CUENTAS_BANCO = ['ICBC', 'BBVA', 'Macro', 'Supervielle'] as const

/** Un cheque se puede presentar hasta 30 días después de su fecha de pago */
export const DIAS_PARA_COBRAR = 30

export const ESTADOS_CHEQUE: Record<EstadoCheque, string> = {
  pendiente: 'Por debitar',
  debitado: 'Debitado',
  anulado: 'Anulado o rechazado',
}

export type Cheque = {
  id: string
  cuit: string
  proveedor: string
  medio: 'cheque' | 'echeq'
  /** Banco de donde sale */
  cuenta: string | null
  numero: string | null
  /** Día en que se entregó */
  emitido: string
  /** Desde cuándo se puede cobrar */
  cobro: string
  importe: number
  estado: EstadoCheque
  debitadoEl: string | null
  motivo: string | null
  nota: string | null
  /** De antes del saldo inicial del proveedor: la cuenta corriente no lo suma */
  dentroDelSaldo: boolean
}

export type ChequesRespuesta = {
  disponible: true
  cheques: Cheque[]
  /** Para elegir a quién se le dio el cheque: los guardados y los de ARCA */
  proveedores: { cuit: string; nombre: string }[]
  hoy: string
  /** Falta la migración de cuentas corrientes: no se puede cargar nada */
  sinTabla: boolean
  /** Falta la migración de cheques: no se puede marcar el estado */
  sinCheques: boolean
}

/** Solo números y sin ceros adelante, para comparar números de cheque */
export const numeroCheque = (n: string | null | undefined) => {
  const t = String(n ?? '').trim()
  return /^\d+$/.test(t) ? t.replace(/^0+(?=\d)/, '') : t.toUpperCase()
}
