import type { Libro } from './reglas'

// ---------------------------------------------------------------------------
// Tipos de los libros de IVA (los usan la API y la pantalla)
// ---------------------------------------------------------------------------

/** Neto e IVA de una alícuota. alicuota null = IVA sin desglose por alícuota. */
export type Alicuota = { alicuota: number | null; neto: number; iva: number }

/** Un comprobante como viene de ARCA (o cargado a mano), ya en pesos. */
export type ComprobanteBase = {
  libro: Libro
  fecha: string
  tipo: number
  tipo_desc: string
  punto_venta: number
  numero: number
  numero_hasta: number | null
  cae: string | null
  doc_tipo: number | null
  /** CUIT o documento de la otra parte: el proveedor en compras, el cliente en ventas ('0' = consumidor final) */
  doc_nro: string
  denominacion: string | null
  moneda: string | null
  tipo_cambio: number | null
  neto_gravado: number
  no_gravado: number
  exento: number
  otros_tributos: number
  iva: number
  total: number
  alicuotas: Alicuota[]
}

/** Por qué un comprobante quedó fuera del libro */
export type Excluido = 'par' | 'cero' | 'manual'

export type Comprobante = ComprobanteBase & {
  id: string
  origen: 'arca' | 'manual'
  excluido: Excluido | null
  par_id: string | null
  /** Lo tocó una persona: la detección automática de pares no lo cambia */
  fijado: boolean
  nota: string | null
}

/** Lo que se carga a mano en el mes (no sale de los comprobantes) */
export type Ajustes = {
  saldo_tecnico_anterior: number
  saldo_libre_anterior: number
  retenciones: number
  restituciones: number
  contribuciones_ss: number
}

export type LineaAlicuota = { alicuota: number | null; neto: number; iva: number; cantidad: number }

export type Ddjj = {
  debitoVentas: number
  restituir: number
  /** Débito de la DDJJ = IVA de ventas + crédito a restituir por NC de compras */
  debito: number
  creditoComprobantes: number
  contribucionesSS: number
  /** Crédito de la DDJJ = crédito de las compras + contribuciones de seguridad social */
  credito: number
  saldoTecnicoAnterior: number
  /** Saldo técnico a favor de la empresa que pasa al mes siguiente */
  saldoTecnico: number
  /** Impuesto determinado (saldo técnico a favor de ARCA) */
  impuestoDeterminado: number
  libreAnterior: number
  retenciones: number
  restituciones: number
  /** Libre disponibilidad antes de usarla: anterior + retenciones − restituciones */
  libreDisponible: number
  usoLibre: number
  /** Lo que queda para pagar después de usar la libre disponibilidad */
  aPagar: number
  libreFinal: number
}

export type ResumenLibros = {
  ventas: {
    cantidad: number
    enLibro: number
    operaciones: LineaAlicuota[]
    notasCredito: LineaAlicuota[]
    netoGravado: number
    noGravadoExento: number
    total: number
    /** Débito por ventas: IVA de facturas y ND − IVA de NC */
    iva: number
    porPV: { pv: number; local: string; cantidad: number; total: number; iva: number }[]
    porTipo: { tipo: number; desc: string; cantidad: number; total: number; iva: number }[]
  }
  compras: {
    cantidad: number
    enLibro: number
    excluidos: Record<Excluido, number>
    manuales: number
    /** Facturas, ND y liquidaciones A/M: crédito computable, por alícuota */
    operaciones: LineaAlicuota[]
    netoGravado: number
    noGravadoExento: number
    /** NC A/M recibidas: crédito a restituir (va al débito), por alícuota */
    notasCredito: LineaAlicuota[]
    /** Comprobantes B, C y demás que no dan crédito (importe total, NC restan) */
    sinCredito: { cantidad: number; total: number }
    credito: number
    restituir: number
  }
  ddjj: Ddjj
}

/** Lo que se guarda del cálculo en iva_periodos.resultado (para el mes siguiente y la lista) */
export type ResultadoGuardado = {
  debito: number
  credito: number
  saldo_tecnico: number
  libre_final: number
  a_pagar: number
  ventas: number
  compras: number
}

/** Lo que presentó el estudio, para comparar */
export type Presentado = {
  debito?: number | null
  credito?: number | null
  saldo_tecnico?: number | null
  libre_final?: number | null
  a_pagar?: number | null
}

/** NC que puede anular una factura con centavos de diferencia: la decide una persona */
export type PosiblePar = { nc_id: string; factura_id: string; diferencia: number }

export type FuenteSaldo = 'cargado' | 'mes_anterior' | 'sin_dato'

export type PeriodoIva = {
  disponible: true
  periodo: string
  puedeEditar: boolean
  datos: {
    saldo_tecnico_anterior: number | null
    saldo_libre_anterior: number | null
    retenciones: number
    restituciones: number
    contribuciones_ss: number
    presentado: Presentado | null
    nota: string | null
    archivo_emitidos: string | null
    emitidos_at: string | null
    archivo_recibidos: string | null
    recibidos_at: string | null
  }
  anterior: { saldo_tecnico: number; saldo_libre: number; fuente_tecnico: FuenteSaldo; fuente_libre: FuenteSaldo }
  resumen: ResumenLibros
  /** Todas las compras del mes (en el libro y fuera) */
  compras: Comprobante[]
  /** Las ventas que conviene mirar: notas de crédito, facturas A y lo del punto de venta manual */
  ventasDestacadas: Comprobante[]
  posibles: PosiblePar[]
}

export type ListaIva = {
  disponible: boolean
  puedeEditar: boolean
  periodos: { periodo: string; resultado: ResultadoGuardado | null; archivo_emitidos: string | null; archivo_recibidos: string | null }[]
}
