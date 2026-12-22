// ---------------------------------------------------------------------------
// Contabilidad · plan de cuentas, centros de costo y asientos (Marco, 13/12)
// ---------------------------------------------------------------------------
// Sale del Excel Plan_de_Cuentas_LVE (pestañas «Plan de cuentas» y «Asientos
// automáticos»). Regla general: ningún asiento se carga a mano; cada carga
// operativa genera el suyo contra el plan. Solo hay dos excepciones: el
// asiento de apertura (saldos iniciales) y los ajustes del contador.
//
// Las reglas no usan códigos fijos: usan «claves» (ej. 'iva_credito') que en
// la base apuntan a una cuenta (contable_mapeos). Así el contador cambia
// códigos y cuentas sin tocar programación.
// Este archivo no importa nada del servidor: lo usan la API y las pantallas.
// ---------------------------------------------------------------------------

export type TipoCuenta = 'activo' | 'pasivo' | 'patrimonio_neto' | 'resultado_positivo' | 'resultado_negativo'
export type SaldoNormal = 'D' | 'H'
export type Confianza = 'seguro' | 'probable' | 'suponiendo'

export const TIPOS_CUENTA: Record<TipoCuenta, string> = {
  activo: 'Activo',
  pasivo: 'Pasivo',
  patrimonio_neto: 'Patrimonio neto',
  resultado_positivo: 'Ingreso',
  resultado_negativo: 'Costo o gasto',
}

/** Saldo normal de cada tipo (para las cuentas que lo traen vacío) */
export const NORMAL_DE_TIPO: Record<TipoCuenta, SaldoNormal> = {
  activo: 'D',
  pasivo: 'H',
  patrimonio_neto: 'H',
  resultado_positivo: 'H',
  resultado_negativo: 'D',
}

export type Cuenta = {
  id: string
  codigo: string
  nombre: string
  nivel: number
  tipo: TipoCuenta
  saldo_normal: SaldoNormal
  imputable: boolean
  centros: string[]
  origen: string | null
  observaciones: string | null
  confianza: Confianza | null
  activa: boolean
}

export type CentroCosto = { id: string; nombre: string; orden: number; activo: boolean }

export const CENTROS_BASE: CentroCosto[] = [
  { id: 'santa_fe', nombre: 'Santa Fe', orden: 1, activo: true },
  { id: 'la_24', nombre: 'La 24', orden: 2, activo: true },
  { id: 'produccion', nombre: 'Producción', orden: 3, activo: true },
  { id: 'administracion', nombre: 'Administración', orden: 4, activo: true },
]

export const CODIGO = /^[0-9]+(\.[0-9]+)*$/

/** Orden natural de los códigos: 1.1.2 antes que 1.1.10 */
export function compararCodigos(a: string, b: string): number {
  const x = a.split('.').map(Number)
  const y = b.split('.').map(Number)
  for (let i = 0; i < Math.max(x.length, y.length); i++) {
    const d = (x[i] ?? -1) - (y[i] ?? -1)
    if (d) return d
  }
  return 0
}

/** La cuenta madre: el código más largo que es prefijo de este (3.4 → 3, 1.1.1.01 → 1.1.1) */
export function codigoPadre(codigo: string, codigos: Iterable<string>): string | null {
  let mejor: string | null = null
  for (const c of codigos) {
    if (c !== codigo && codigo.startsWith(`${c}.`) && (!mejor || c.length > mejor.length)) mejor = c
  }
  return mejor
}

/** Centro que se propone para una cuenta (el primero de los suyos, o Administración) */
export const centroPropuesto = (c: Pick<Cuenta, 'centros'>) => c.centros[0] ?? 'administracion'

// ---------------------------------------------------------------------------
// Cuentas que usan las reglas (contable_mapeos, tipo 'cuenta')
// ---------------------------------------------------------------------------

export const CLAVES_CUENTA = {
  caja_santa_fe: 'Caja Santa Fe',
  caja_la_24: 'Caja La 24',
  caja_principal: 'Caja principal',
  banco_bbva: 'Banco BBVA',
  banco_macro: 'Banco Macro',
  banco_icbc: 'Banco ICBC',
  banco_supervielle: 'Banco Supervielle',
  mercado_pago: 'Billetera Mercado Pago',
  valores_a_depositar: 'Cheques de terceros a depositar',
  tarjetas_credito_a_cobrar: 'Tarjetas de crédito a cobrar',
  tarjetas_debito_a_cobrar: 'Tarjetas de débito a cobrar',
  pedidosya_a_cobrar: 'PedidosYa a cobrar',
  clientes_cta_cte: 'Clientes en cuenta corriente',
  tienda_web_a_cobrar: 'Tienda web a cobrar',
  iva_credito: 'IVA crédito fiscal',
  iva_saldo_tecnico: 'IVA saldo técnico a favor',
  iva_libre_disponibilidad: 'IVA libre disponibilidad',
  retenciones_iva: 'Retenciones y percepciones de IVA',
  retenciones_iibb: 'Retenciones y percepciones de IIBB',
  retenciones_ganancias: 'Retenciones de Ganancias',
  anticipos_proveedores: 'Anticipos a proveedores',
  adelantos_personal: 'Adelantos al personal',
  mercaderia_cocina: 'Mercadería de cocina',
  mercaderia_cafeteria: 'Mercadería de cafetería y bebidas',
  descartables: 'Descartables y packaging (stock)',
  proveedores: 'Proveedores',
  cheques_diferidos: 'Cheques diferidos emitidos',
  tarjeta_corporativa: 'Tarjeta corporativa a pagar',
  sueldos_a_pagar: 'Sueldos a pagar',
  cargas_sociales_a_pagar: 'Cargas sociales a pagar',
  sindicato_a_pagar: 'Sindicato a pagar',
  iva_debito: 'IVA débito fiscal',
  iva_a_pagar: 'IVA a pagar',
  cuentas_socios: 'Cuentas particulares de socios',
  senas_clientes: 'Señas de clientes',
  resultados_no_asignados: 'Resultados no asignados',
  ventas_salon: 'Ventas salón',
  ventas_take_away: 'Ventas take away',
  ventas_pedidosya: 'Ventas PedidosYa',
  ventas_tienda_web: 'Ventas tienda web',
  ventas_eventos: 'Eventos y alquiler del espacio',
  otros_ingresos: 'Otros ingresos',
  cmv_cocina: 'CMV cocina',
  cmv_cafeteria: 'CMV cafetería y bebidas',
  descartables_consumidos: 'Descartables consumidos',
  mermas: 'Mermas y desperdicios',
  diferencias_inventario: 'Diferencias de inventario',
  sueldos: 'Sueldos y jornales',
  cargas_sociales: 'Cargas sociales',
  consumo_personal: 'Consumo del personal',
  comisiones_pedidosya: 'Comisiones PedidosYa',
  comisiones_tarjetas: 'Comisiones de tarjetas',
  gastos_bancarios: 'Gastos bancarios',
  impuesto_debitos_creditos: 'Impuesto a los débitos y créditos',
} as const

export type ClaveCuenta = keyof typeof CLAVES_CUENTA

// ---------------------------------------------------------------------------
// Asientos automáticos (pestaña «Asientos automáticos» del Excel)
// ---------------------------------------------------------------------------
// Cada carga operativa tiene su regla. 'etapa' dice cuándo empieza a generar
// asientos; hasta entonces la regla está documentada pero no corre.
// ---------------------------------------------------------------------------

export type Regla = {
  id: string
  movimiento: string
  fuente: string
  frecuencia: string
  debe: ClaveCuenta[]
  haber: ClaveCuenta[]
  /** Lo que la regla resuelve en el momento (gasto según la categoría de Fudo, banco según el extracto…) */
  variable?: { debe?: string; haber?: string }
  nota?: string
  etapa: number
}

export const REGLAS: Regla[] = [
  { id: 'venta_dia', movimiento: 'Venta del día (por sucursal y medio de pago)', fuente: 'Fudo → Ventas', frecuencia: 'Diaria', debe: ['caja_santa_fe', 'caja_la_24', 'tarjetas_credito_a_cobrar', 'tarjetas_debito_a_cobrar', 'pedidosya_a_cobrar', 'clientes_cta_cte'], haber: ['ventas_salon', 'ventas_take_away', 'ventas_pedidosya', 'iva_debito'], nota: 'IVA solo sobre lo facturado. El criterio para las ventas sin comprobante lo define el contador.', etapa: 1 },
  { id: 'cierre_caja', movimiento: 'Retiro de efectivo: de un local a la caja principal', fuente: 'Finanzas › Movimientos entre cuentas', frecuencia: 'Cuando ocurre', debe: ['caja_principal'], haber: ['caja_santa_fe', 'caja_la_24'], nota: 'Se carga en la app: Fudo no comparte los retiros. La diferencia de arqueo todavía no se asienta sola.', etapa: 1 },
  { id: 'deposito', movimiento: 'Depósito de efectivo en el banco', fuente: 'Finanzas › Movimientos entre cuentas', frecuencia: 'Cuando ocurre', debe: ['banco_bbva', 'banco_macro', 'banco_icbc', 'banco_supervielle'], haber: ['caja_principal', 'caja_santa_fe', 'caja_la_24'], etapa: 1 },
  { id: 'traspaso', movimiento: 'Movimiento entre cuentas (bancos, billetera, cajas)', fuente: 'Finanzas › Movimientos entre cuentas', frecuencia: 'Cuando ocurre', debe: [], haber: [], variable: { debe: 'La cuenta donde entra', haber: 'La cuenta de donde sale' }, etapa: 1 },
  { id: 'liquidacion_tarjetas', movimiento: 'Liquidación de tarjetas acreditada', fuente: 'Finanzas › Cobros con tarjeta', frecuencia: 'Por liquidación', debe: ['banco_bbva', 'banco_macro', 'comisiones_tarjetas', 'iva_credito', 'retenciones_iva', 'retenciones_iibb', 'retenciones_ganancias'], haber: ['tarjetas_credito_a_cobrar', 'tarjetas_debito_a_cobrar'], etapa: 1 },
  { id: 'liquidacion_pedidosya', movimiento: 'Liquidación de PedidosYa', fuente: 'Ventas › Cobros a acreditar', frecuencia: 'Por liquidación', debe: ['comisiones_pedidosya', 'iva_credito'], haber: ['pedidosya_a_cobrar'], variable: { debe: 'Banco donde acredita' }, etapa: 1 },
  { id: 'factura_mercaderia', movimiento: 'Factura de proveedor — mercadería', fuente: 'Compras › Facturas (ARCA + Fudo)', frecuencia: 'Por factura', debe: ['mercaderia_cocina', 'mercaderia_cafeteria', 'descartables', 'iva_credito', 'retenciones_iva', 'retenciones_iibb'], haber: ['proveedores'], nota: 'Subcuenta por CUIT. Si no es factura A, el IVA va al costo.', etapa: 1 },
  { id: 'factura_gasto', movimiento: 'Factura de proveedor — gasto', fuente: 'Compras › Facturas', frecuencia: 'Por factura', debe: ['iva_credito'], haber: ['proveedores'], variable: { debe: 'Cuenta 6.x según la categoría del gasto en Fudo' }, nota: 'Sin mapeo de la categoría, no se imputa: queda en «Sin imputar».', etapa: 1 },
  { id: 'factura_bien_uso', movimiento: 'Factura de proveedor — bien de uso', fuente: 'Compras › Facturas (marcada bien de uso)', frecuencia: 'Por factura', debe: ['iva_credito'], haber: ['proveedores'], variable: { debe: 'Cuenta 1.2.1.xx del bien' }, etapa: 3 },
  { id: 'orden_pago', movimiento: 'Orden de pago pagada', fuente: 'Compras › Órdenes de pago', frecuencia: 'Por pago', debe: ['proveedores'], haber: ['cheques_diferidos'], variable: { haber: 'Caja o banco con que se paga' }, nota: 'Uno arma la orden, otro la autoriza, otro paga.', etapa: 3 },
  { id: 'debito_cheque', movimiento: 'Débito de cheque emitido', fuente: 'Finanzas › Cheques emitidos', frecuencia: 'Al debitar', debe: ['cheques_diferidos'], haber: [], variable: { haber: 'Banco del cheque' }, etapa: 1 },
  { id: 'gastos_bancarios', movimiento: 'Gastos bancarios e impuesto al cheque', fuente: 'Disponibilidades › Bancos (extracto)', frecuencia: 'Mensual', debe: ['gastos_bancarios', 'impuesto_debitos_creditos', 'iva_credito'], haber: [], variable: { haber: 'Banco del extracto' }, etapa: 1 },
  { id: 'liquidacion_sueldos', movimiento: 'Liquidación de sueldos', fuente: 'Sueldos (mensual)', frecuencia: 'Mensual', debe: ['sueldos', 'cargas_sociales'], haber: ['sueldos_a_pagar', 'cargas_sociales_a_pagar', 'sindicato_a_pagar'], nota: 'Por centro de costo según dónde trabaja cada persona.', etapa: 6 },
  { id: 'pago_sueldos', movimiento: 'Pago de sueldos', fuente: 'Disponibilidades', frecuencia: 'Mensual', debe: ['sueldos_a_pagar'], haber: ['adelantos_personal'], variable: { haber: 'Caja o banco con que se paga' }, etapa: 6 },
  { id: 'sena_evento', movimiento: 'Seña de evento', fuente: 'Ventas › Eventos', frecuencia: 'Por seña', debe: [], haber: ['senas_clientes'], variable: { debe: 'Caja o banco donde entra' }, nota: 'Al hacerse el evento: de Señas a Eventos.', etapa: 4 },
  { id: 'retiro_socio', movimiento: 'Retiro o gasto personal de un socio', fuente: 'Disponibilidades / pedidos de socios', frecuencia: 'Cuando ocurre', debe: ['cuentas_socios'], haber: [], variable: { haber: 'Caja o banco' }, nota: 'Nunca como gasto de la empresa.', etapa: 2 },
  { id: 'consumo_personal', movimiento: 'Consumo del personal', fuente: 'Fudo (Consumo Personal-Beneficio)', frecuencia: 'Mensual', debe: ['consumo_personal'], haber: ['mercaderia_cocina', 'mercaderia_cafeteria'], nota: 'Al costo de receta, no al precio.', etapa: 6 },
  { id: 'desperdicio', movimiento: 'Desperdicio registrado', fuente: 'Fudo / Sala de Profes', frecuencia: 'Mensual', debe: ['mermas'], haber: ['mercaderia_cocina', 'mercaderia_cafeteria'], etapa: 6 },
  { id: 'cmv', movimiento: 'Cierre de stock (CMV)', fuente: 'Cierre mensual (conteo)', frecuencia: 'Mensual', debe: ['cmv_cocina', 'cmv_cafeteria', 'descartables_consumidos'], haber: ['mercaderia_cocina', 'mercaderia_cafeteria', 'descartables'], nota: 'CMV = stock inicial + compras − stock final contado.', etapa: 6 },
  { id: 'envio_la_24', movimiento: 'Envío de producción a La 24', fuente: 'Sala de Profes › Enviar a la 24', frecuencia: 'Por envío', debe: [], haber: [], nota: 'No mueve cuentas: pasa el costo del centro Producción al centro La 24.', etapa: 6 },
  { id: 'posicion_iva', movimiento: 'Posición mensual de IVA', fuente: 'Impositivo › Declaración', frecuencia: 'Mensual', debe: ['iva_debito'], haber: ['iva_credito', 'iva_saldo_tecnico', 'iva_a_pagar'], nota: 'Lo revisa el contador antes de presentar.', etapa: 6 },
  { id: 'pago_gasto', movimiento: 'Pago de un gasto cargado en Fudo', fuente: 'Fudo → Gastos (pagos)', frecuencia: 'Diaria', debe: ['proveedores'], haber: [], variable: { haber: 'Caja o banco según el medio de pago' }, nota: 'Lo pagado en «Cta. Cte.» no es pago: queda como deuda.', etapa: 1 },
  { id: 'pago_proveedor', movimiento: 'Pago a proveedor (orden de pago o cargado en Cuentas corrientes)', fuente: 'Compras › Órdenes de pago y Cuentas corrientes', frecuencia: 'Por pago', debe: ['proveedores', 'anticipos_proveedores'], haber: [], variable: { haber: 'Banco, caja o cheques diferidos' }, nota: 'Lo que en la orden es anticipo (sin factura todavía) va a Anticipos a proveedores; el resto, a Proveedores.', etapa: 1 },
  { id: 'imputacion_anticipo', movimiento: 'Anticipo aplicado a facturas del proveedor', fuente: 'Compras › Órdenes de pago', frecuencia: 'Por orden', debe: ['proveedores'], haber: ['anticipos_proveedores'], nota: 'Cuando llega la factura de un anticipo, la orden que la paga usa ese anticipo: baja la deuda y el anticipo, sin mover plata.', etapa: 1 },
  { id: 'compra_arca', movimiento: 'Factura de ARCA que no está en Fudo', fuente: 'Impositivo › Compras de ARCA', frecuencia: 'Mensual', debe: ['iva_credito'], haber: ['proveedores'], variable: { debe: 'Cuenta que se aprendió para ese CUIT' }, nota: 'Sin regla para el CUIT queda en «Sin imputar».', etapa: 1 },
  { id: 'iva_ventas', movimiento: 'IVA débito de las ventas facturadas del mes', fuente: 'Impositivo › Ventas de ARCA', frecuencia: 'Mensual', debe: ['ventas_salon'], haber: ['iva_debito'], nota: 'Las ventas diarias se asientan con IVA incluido; a fin de mes se separa el IVA de lo facturado.', etapa: 1 },
  { id: 'extracto', movimiento: 'Movimiento del extracto bancario', fuente: 'Contabilidad › Bancos', frecuencia: 'Al conciliar', debe: [], haber: [], variable: { debe: 'Lo que confirma una persona', haber: 'Banco del extracto' }, nota: 'Lo que ya está asentado se concilia sin asiento nuevo.', etapa: 1 },
  { id: 'ajuste_contador', movimiento: 'Ajustes del contador (amortizaciones, provisiones, Ganancias)', fuente: 'Contador (asiento manual)', frecuencia: 'Cuando hace falta', debe: [], haber: [], nota: 'El único asiento que se carga a mano. Queda marcado «ajuste contador».', etapa: 1 },
]

// ---------------------------------------------------------------------------
// Asientos
// ---------------------------------------------------------------------------

export const ORIGENES: Record<string, string> = {
  apertura: 'Saldos iniciales',
  ajuste_contador: 'Ajuste contador',
  ...Object.fromEntries(REGLAS.map((r) => [r.id, r.movimiento])),
}

export type LineaAsiento = {
  cuenta_id: string
  codigo: string
  nombre: string
  centro_costo: string
  debe: number
  haber: number
  subcuenta: string | null
  detalle: string | null
}

export type Asiento = {
  id: string
  numero: number
  fecha: string
  descripcion: string
  origen: string
  origen_id: string | null
  comprobante: string | null
  usuario: string | null
  created_at: string
  lineas: LineaAsiento[]
}

export type SinImputar = { id: number; origen: string; origen_id: string; fecha: string; motivo: string; created_at: string }

/** Renglón de la apertura o de un ajuste, como lo carga la pantalla */
export type LineaCarga = { cuenta_id: string; centro_costo: string; debe: number; haber: number; subcuenta?: string | null; detalle?: string | null }

export type ConfigContable = {
  /** Primer día con movimientos; los saldos iniciales son al día anterior */
  fecha_arranque: string
  /** Quiénes cargan ajustes, además de los socios */
  contador_ids: string[]
}

export const r2 = (n: number) => Math.round(n * 100) / 100

export function totales(lineas: { debe: number; haber: number }[]) {
  const debe = r2(lineas.reduce((s, l) => s + (l.debe || 0), 0))
  const haber = r2(lineas.reduce((s, l) => s + (l.haber || 0), 0))
  return { debe, haber, diferencia: r2(debe - haber) }
}

/** El día anterior a la fecha de arranque (la de los saldos iniciales) */
export const diaAnterior = (f: string) => new Date(Date.parse(`${f}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10)

// ---------------------------------------------------------------------------
// Respuestas de la API
// ---------------------------------------------------------------------------

export type PersonaContable = { id: string; nombre: string; socio: boolean }

export type PlanRespuesta = {
  disponible: true
  cuentas: Cuenta[]
  centros: CentroCosto[]
  /** clave → id de la cuenta */
  claves: Partial<Record<ClaveCuenta, string>>
  config: ConfigContable
  /** Puede editar el plan, los saldos iniciales y cargar ajustes */
  esContador: boolean
  esSocio: boolean
  /** Personas con acceso a lo contable (para elegir al contador) */
  personas: PersonaContable[]
  /** Cuentas que ya tienen asientos (no se pueden borrar) */
  usadas: string[]
}

export type DiarioRespuesta = {
  disponible: true
  desde: string
  hasta: string
  asientos: Asiento[]
  sinImputar: SinImputar[]
  /** Borrador de la apertura (guardado mientras no balancea) */
  borradorApertura: LineaCarga[] | null
  /** De dónde salió el borrador (ej. «Balance al 31/05/2026») */
  borradorOrigen: string | null
  esContador: boolean
}

/** Lo que cambiaría (o cambió) al importar el Excel del plan */
export type ResumenImportacion = {
  nuevas: string[]
  cambian: { codigo: string; campos: string[] }[]
  iguales: number
  /** Están en la app y no en el archivo (no se tocan) */
  noEstan: string[]
  /** Tienen asientos: siguen imputables aunque el archivo diga que no */
  protegidas: string[]
  aplicado: boolean
}

export type NoDisponible = { disponible: false; error: string }
