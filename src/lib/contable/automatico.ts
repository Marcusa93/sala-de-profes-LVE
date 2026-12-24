import { NOMBRE_LOCAL, type LocalFudo } from './cruce'
import type { Asiento } from './plan'

// ---------------------------------------------------------------------------
// Contabilidad automática — tipos y textos (sirve en el navegador)
// ---------------------------------------------------------------------------
// Lo que corre solo (asientos de cada noche, control, vencimientos, cierre) y
// lo que aprende (reglas de medios de pago, categorías de Fudo, CUIT y
// conceptos del banco). Acá también están las lecciones y la explicación en
// palabras de cada asiento: la usan Joaquín y el contador para aprender.
// ---------------------------------------------------------------------------

/** «Tarj. Crédito» → «tarj. credito»: así se guardan las claves de las reglas */
export const normalizar = (s: string) =>
  s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().replace(/\s+/g, ' ').trim()

export type TipoRegla = 'medio_pago' | 'categoria_gasto' | 'cuit_proveedor' | 'concepto_banco'

export const TIPOS_REGLA: Record<TipoRegla, { titulo: string; ayuda: string }> = {
  medio_pago: { titulo: 'Medios de pago', ayuda: 'Con qué se cobró en Fudo y a qué cuenta va (caja, tarjetas, banco). Se separa por local. Los pagos a proveedores tienen su propia regla («Pagos con…»), porque la plata puede salir de otro banco; el efectivo usa la misma caja.' },
  categoria_gasto: { titulo: 'Categorías de gasto', ayuda: 'La categoría de cada gasto de Fudo y a qué cuenta va (mercadería, luz, alquiler…).' },
  cuit_proveedor: { titulo: 'Proveedores (CUIT)', ayuda: 'Para las facturas de ARCA que no están en Fudo: a qué cuenta va cada proveedor.' },
  concepto_banco: { titulo: 'Conceptos del banco', ayuda: 'Palabras del extracto («COMISION», «IMP. LEY 25413») y a qué cuenta van.' },
}

/** La regla de los pagos a proveedores con un medio: aparte de la de los cobros */
export const PREFIJO_PAGO = 'pago:'

/** «pago:santa_fe:transferencias» → «Pagos con transferencias (Santa Fe)» */
export function textoRegla(r: { tipo: TipoRegla; clave: string }): string {
  if (r.tipo !== 'medio_pago') return r.clave
  const pago = r.clave.startsWith(PREFIJO_PAGO)
  const [local, ...medio] = (pago ? r.clave.slice(PREFIJO_PAGO.length) : r.clave).split(':')
  const nombre = NOMBRE_LOCAL[local as LocalFudo]
  if (!nombre || !medio.length) return r.clave
  const m = medio.join(':')
  return `${pago ? `Pagos con ${m}` : m.charAt(0).toUpperCase() + m.slice(1)} (${nombre})`
}

export type OrigenRegla = 'manual' | 'aprendido' | 'sugerido'
export const ORIGEN_REGLA: Record<OrigenRegla, string> = { manual: 'La cargó una persona', aprendido: 'Aprendida', sugerido: 'Sugerida al arrancar' }

export type Regla = {
  tipo: TipoRegla
  clave: string
  cuenta_id: string | null
  centro_costo: string | null
  ignorar: boolean
  origen: OrigenRegla
  veces: number
  nota: string | null
  updated_at: string
}

/** Algo que apareció y no tiene regla: lo enseña una persona (o lo sugiere la IA) */
export type FaltaRegla = {
  tipo: TipoRegla
  clave: string
  /** Cómo se ve en Fudo o en el banco */
  texto: string
  local: string | null
  veces: number
  importe: number
  sugerencia?: Sugerencia | null
}

export type Sugerencia = { cuenta_id: string | null; ignorar?: boolean; motivo: string; confianza: 'alta' | 'media' | 'baja' }

export type ResumenGeneracion = {
  periodo: string
  grabados: number
  sinCambios: number
  borrados: number
  sinImputar: number
  saltados: string[]
  errores: string[]
  faltan: FaltaRegla[]
}

export type NivelHallazgo = 'alerta' | 'atencion' | 'info'

export type Hallazgo = {
  id: string
  nivel: NivelHallazgo
  titulo: string
  detalle: string
  /** Dónde se resuelve */
  href?: string
  /** La lección que explica cómo */
  leccion?: string
}

export type Corrida = { id: number; tipo: string; periodo: string | null; resultado: Record<string, unknown>; created_at: string; hecho_por: string | null }

export type EstadoAutomatico = {
  disponible: true
  reglas: Regla[]
  faltan: FaltaRegla[]
  ultimaGeneracion: Corrida | null
  ultimoControl: (Corrida & { hallazgos: Hallazgo[] }) | null
  sinImputar: number
  esContador: boolean
}

// ---------------------------------------------------------------------------
// Bancos
// ---------------------------------------------------------------------------

export const BANCOS = { banco_bbva: 'BBVA', banco_macro: 'Macro', banco_icbc: 'ICBC', banco_supervielle: 'Supervielle', mercado_pago: 'Mercado Pago' } as const
export type BancoClave = keyof typeof BANCOS

export type EstadoLinea = 'pendiente' | 'conciliada' | 'asentada' | 'ignorada'
export const ESTADO_LINEA: Record<EstadoLinea, string> = { pendiente: 'Para revisar', conciliada: 'Ya estaba asentada', asentada: 'Asentada ahora', ignorada: 'Ignorada' }

export type PropuestaLinea = {
  cuenta_id: string | null
  centro_costo: string
  motivo: string
  fuente: 'regla' | 'ia' | 'coincide'
  confianza: 'alta' | 'media' | 'baja'
  /** Si coincide con un asiento ya grabado (un pago, un depósito) */
  asiento_id?: string | null
  asiento_texto?: string | null
}

export type LineaExtracto = {
  id: number
  n: number
  fecha: string
  concepto: string
  importe: number
  saldo: number | null
  estado: EstadoLinea
  asiento_id: string | null
  propuesta: PropuestaLinea | null
}

export type Extracto = { id: string; banco: BancoClave; archivo: string; desde: string | null; hasta: string | null; created_at: string; pendientes: number; total: number }

export type ExtractosRespuesta = { disponible: true; extractos: Extracto[]; lineas: LineaExtracto[] | null; extracto: Extracto | null }

// ---------------------------------------------------------------------------
// Vencimientos y cierre
// ---------------------------------------------------------------------------

export type TipoVencimiento = 'impuesto' | 'prestamo' | 'servicio' | 'sueldos' | 'otro'
export const TIPOS_VENCIMIENTO: Record<TipoVencimiento, string> = { impuesto: 'Impuesto', prestamo: 'Préstamo', servicio: 'Servicio', sueldos: 'Sueldos y cargas', otro: 'Otro' }

export type Vencimiento = {
  id: string
  titulo: string
  tipo: TipoVencimiento
  fecha: string | null
  dia_mes: number | null
  monto: number | null
  aviso_dias: number
  hecho_hasta: string | null
  nota: string | null
  activo: boolean
}

/** Un vencimiento con su próxima fecha (incluye cheques diferidos, que salen solos) */
export type ProximoVencimiento = {
  id: string
  titulo: string
  tipo: TipoVencimiento | 'cheque'
  fecha: string
  monto: number | null
  dias: number
  editable: boolean
}

/** Vencimientos que se proponen al arrancar (la fecha exacta la confirma el contador) */
export const VENCIMIENTOS_SUGERIDOS: { titulo: string; tipo: TipoVencimiento; dia_mes: number; nota: string | null }[] = [
  { titulo: 'IVA — declaración y pago', tipo: 'impuesto', dia_mes: 18, nota: 'El día depende de la terminación del CUIT: confirmar con el contador' },
  { titulo: 'Ingresos Brutos Tucumán', tipo: 'impuesto', dia_mes: 15, nota: 'Confirmar el día con el contador' },
  { titulo: 'F.931 — cargas sociales', tipo: 'sueldos', dia_mes: 10, nota: 'Confirmar el día con el contador' },
  { titulo: 'Sueldos', tipo: 'sueldos', dia_mes: 4, nota: 'Cuarto día hábil' },
  { titulo: 'Alquiler', tipo: 'servicio', dia_mes: 10, nota: null },
]

export type PasoCierre = { id: string; titulo: string; ok: boolean; detalle: string; href?: string; leccion?: string; obligatorio: boolean }

export type CierreRespuesta = {
  disponible: true
  periodo: string
  cerrado: { por: string | null; at: string; nota: string | null } | null
  pasos: PasoCierre[]
  puedeCerrar: boolean
  esContador: boolean
  esSocio: boolean
}

// ---------------------------------------------------------------------------
// Reportes
// ---------------------------------------------------------------------------

export type FilaResultado = { codigo: string; nombre: string; porCentro: Record<string, number>; total: number }

export type EstadoResultados = {
  desde: string
  hasta: string
  centros: { id: string; nombre: string }[]
  ingresos: FilaResultado[]
  costos: FilaResultado[]
  gastos: FilaResultado[]
  totalIngresos: Record<string, number>
  totalCostos: Record<string, number>
  totalGastos: Record<string, number>
  resultado: Record<string, number>
}

export type InformeRespuesta = {
  disponible: true
  periodo: string
  informe: { texto: string; created_at: string; modelo: string | null } | null
  resultados: EstadoResultados
  anterior: EstadoResultados
  esSocio: boolean
}

// ---------------------------------------------------------------------------
// Explicar un asiento en palabras
// ---------------------------------------------------------------------------

/** Qué hace un renglón según el tipo de cuenta (por el primer número del código) */
function queHace(codigo: string, lado: 'debe' | 'haber'): string {
  const rubro = codigo.split('.')[0]
  const debe = lado === 'debe'
  switch (rubro) {
    case '1': return debe ? 'entra o aumenta' : 'sale o disminuye'
    case '2': return debe ? 'se paga o baja la deuda' : 'queda debiendo (sube la deuda)'
    case '3': return debe ? 'baja el patrimonio' : 'sube el patrimonio'
    case '4': return debe ? 'baja el ingreso' : 'se gana (ingreso)'
    case '5':
    case '6': return debe ? 'se gasta (costo del período)' : 'se corrige un gasto'
    default: return debe ? 'debe' : 'haber'
  }
}

const ORIGEN_EN_PALABRAS: Record<string, string> = {
  venta_dia: 'Son las ventas cerradas de un día en Fudo, separadas por medio de pago. Lo cobrado entra a la caja, a tarjetas a cobrar o a PedidosYa a cobrar, y del otro lado se registra la venta, separada en salón, take away y PedidosYa. El IVA de lo facturado se separa una vez por mes.',
  factura_gasto: 'Es un gasto cargado en Fudo. Del lado del debe va lo que se compró (mercadería o un gasto, según la categoría); del lado del haber, lo que se le debe al proveedor. Si la factura está en ARCA con IVA, el IVA va aparte como crédito fiscal.',
  pago_gasto: 'Es el pago de un gasto de Fudo: baja la deuda con el proveedor y sale la plata de la caja o del banco con que se pagó.',
  imputacion_anticipo: 'Llegó la factura de algo que se le había pagado por adelantado: la orden de pago usa ese anticipo. Baja lo que se le debe al proveedor y baja el anticipo a favor, sin que salga plata.',
  pago_proveedor: 'Es un pago a un proveedor, de una orden de pago o cargado en Cuentas corrientes: baja la deuda con el proveedor y sale del banco, de la caja principal o, si es un cheque, queda en cheques diferidos hasta que se debita. Si en la orden es un anticipo (todavía sin factura), va a Anticipos a proveedores.',
  debito_cheque: 'Se debitó un cheque emitido: deja de deberse el cheque y sale la plata del banco.',
  iva_ventas: 'Una vez por mes se separa el IVA de las ventas facturadas en ARCA: baja la venta (que se había registrado con IVA incluido) y sube la deuda de IVA.',
  compra_arca: 'Es una factura que está en ARCA y no en Fudo. Se asienta con la cuenta que se aprendió para ese proveedor.',
  extracto: 'Es un movimiento del extracto del banco que no estaba asentado: lo confirmó una persona.',
  cierre_caja: 'Es efectivo que se llevó de la caja de un local a la caja principal. No es un gasto: la plata cambió de lugar.',
  deposito: 'Es efectivo que se depositó en el banco: baja la caja y sube el banco por lo mismo.',
  traspaso: 'Es plata que pasó de una cuenta a otra (por ejemplo, entre dos bancos). No es un gasto ni una venta: cambió de lugar.',
  apertura: 'Son los saldos de todas las cuentas el día antes de empezar: el punto de partida.',
  ajuste_contador: 'Es un ajuste que cargó el contador a mano (amortizaciones, provisiones, correcciones).',
}

export function explicarAsiento(a: Pick<Asiento, 'origen' | 'lineas'>): { resumen: string; renglones: string[] } {
  const resumen = ORIGEN_EN_PALABRAS[a.origen] ?? 'Asiento generado por el sistema.'
  const renglones = a.lineas.map((l) => {
    const lado = l.debe > 0 ? 'debe' : 'haber'
    const importe = (l.debe || l.haber).toLocaleString('es-AR', { maximumFractionDigits: 0 })
    return `${lado === 'debe' ? 'Debe' : 'Haber'} ${l.nombre} $ ${importe}: ${queHace(l.codigo, lado)}${l.detalle ? ` (${l.detalle})` : ''}.`
  })
  return { resumen, renglones }
}

// ---------------------------------------------------------------------------
// Lecciones
// ---------------------------------------------------------------------------
// Cortas, en palabras simples y con un paso práctico en la app. Cada pantalla
// enlaza la suya en «¿Cómo se usa?». El progreso se guarda por persona.
// ---------------------------------------------------------------------------

export type Leccion = {
  id: string
  titulo: string
  minutos: number
  /** Para quién es sobre todo */
  para: 'todos' | 'operaciones' | 'contador'
  parrafos: string[]
  /** Ejemplo con números */
  ejemplo?: { titulo: string; renglones: { cuenta: string; debe?: number; haber?: number }[]; nota: string }
  practica?: { texto: string; href: string }
}

export const LECCIONES: Leccion[] = [
  {
    id: 'como-funciona',
    titulo: 'Cómo funciona la contabilidad automática',
    minutos: 3,
    para: 'todos',
    parrafos: [
      'Cada noche, después de que se sincroniza Fudo, el sistema lee las ventas, los gastos y los pagos del día y arma los asientos solo. Nadie carga asientos a mano, salvo los saldos iniciales y los ajustes del contador.',
      'Para saber a qué cuenta va cada cosa usa reglas: «Efectivo de Santa Fe va a Caja Santa Fe», «la categoría Verdulería va a Mercadería de cocina». Cuando aparece algo sin regla, no inventa: lo deja en «Sin imputar» y pide que una persona le enseñe.',
      'Después corre un control: busca días sin ventas asentadas, cheques vencidos, extractos sin revisar y otras cosas raras, y avisa.',
      'El trabajo de las personas es revisar, enseñar y cerrar el mes. Cuanto más se le enseña, menos queda para revisar.',
    ],
    practica: { texto: 'Mirá qué hizo anoche el sistema', href: '/contable/contabilidad/automatico' },
  },
  {
    id: 'debe-haber',
    titulo: 'Debe y haber en dos minutos',
    minutos: 2,
    para: 'operaciones',
    parrafos: [
      'Cada asiento cuenta una misma operación desde dos lados, y los dos lados suman lo mismo. El debe dice adónde fue la plata (o qué se usó); el haber, de dónde salió.',
      'Para las cuentas de lo que tenemos (caja, bancos, mercadería), el debe suma y el haber resta. Para las deudas y las ventas es al revés: el haber suma.',
      'Un truco: si entra plata a la caja, la caja va al debe. Si le quedamos debiendo a un proveedor, la deuda va al haber.',
    ],
    ejemplo: {
      titulo: 'Se vendieron $ 100.000 en efectivo en Santa Fe',
      renglones: [{ cuenta: 'Caja Santa Fe', debe: 100000 }, { cuenta: 'Ventas salón', haber: 100000 }],
      nota: 'Entra plata a la caja (debe) porque se vendió (haber). Debe = haber = $ 100.000.',
    },
    practica: { texto: 'Abrí un asiento del diario y tocá «¿Por qué?»', href: '/contable/contabilidad/diario' },
  },
  {
    id: 'sin-imputar',
    titulo: 'Qué es «Sin imputar» y cómo se resuelve',
    minutos: 3,
    para: 'operaciones',
    parrafos: [
      '«Sin imputar» es lo que el sistema no supo a qué cuenta mandar. No es un error: es una pregunta. Por ejemplo, apareció el medio de pago «Transferencias» y no sabe a qué banco entra.',
      'Se resuelve en «Automático › Enseñar»: elegís la cuenta una vez y queda la regla. Esa misma noche (o al tocar «Generar el mes»), todo lo que estaba esperando se asienta solo.',
      'Si algo no tiene que ir a la contabilidad (por ejemplo, el consumo del personal, que no es una venta), se marca «Ignorar».',
      'El botón «Sugerir con IA» propone una cuenta para cada cosa sin regla. Es una sugerencia: la acepta o la cambia una persona.',
    ],
    practica: { texto: 'Ir a enseñar las reglas que faltan', href: '/contable/contabilidad/automatico?tab=ensenar' },
  },
  {
    id: 'ensenar',
    titulo: 'Cómo aprende el sistema',
    minutos: 3,
    para: 'todos',
    parrafos: [
      'Hay cuatro tipos de reglas: medios de pago (Fudo), categorías de gasto (Fudo), proveedores por CUIT (facturas de ARCA que no están en Fudo) y conceptos del banco (lo que dice el extracto).',
      'Cada regla dice de dónde salió: «Sugerida al arrancar» (la propuso el sistema con el plan de cuentas), «Aprendida» (salió de una confirmación tuya en Bancos o en el clasificador) o «La cargó una persona». También muestra cuántas veces se usó.',
      'Cambiar una regla no cambia el pasado al instante: al regenerar el mes, los asientos se rehacen con la regla nueva. Los meses cerrados no se tocan.',
      'Conviene revisar las «Sugeridas» con el contador la primera semana: son la base de todo lo demás.',
    ],
    practica: { texto: 'Ver las reglas', href: '/contable/contabilidad/automatico?tab=ensenar' },
  },
  {
    id: 'leer-diario',
    titulo: 'Cómo leer el libro diario',
    minutos: 2,
    para: 'operaciones',
    parrafos: [
      'El diario lista todos los asientos del mes en orden. Cada uno dice de dónde salió (ventas del día, gasto de Fudo, extracto, ajuste del contador), el comprobante y quién lo cargó.',
      'En cada asiento, «¿Por qué?» lo explica en palabras: qué entra, qué sale y por qué.',
      'Los automáticos no se borran a mano: si están mal, se corrige el origen (el gasto en Fudo o la regla) y se regenera.',
    ],
    practica: { texto: 'Ir al diario', href: '/contable/contabilidad/diario' },
  },
  {
    id: 'mayor-sumas',
    titulo: 'Sumas y saldos y libro mayor',
    minutos: 3,
    para: 'todos',
    parrafos: [
      'El balance de sumas y saldos es la foto de todas las cuentas: cuánto entró por el debe, cuánto por el haber y qué saldo quedó. Sirve para ver de un vistazo si algo está raro.',
      'El libro mayor es la película de una sola cuenta: cada movimiento con su fecha y el saldo que va quedando. Se abre tocando la cuenta en el balance.',
      'La D es saldo deudor (lo normal en cajas, bancos, mercadería y gastos) y la A es saldo acreedor (lo normal en deudas y ventas). Si una cuenta queda del lado contrario, aparece marcada: por ejemplo, una caja con saldo acreedor dice que salió más plata de la que entró, así que falta asentar algo.',
      'Los dos se bajan en Excel. Con todos los centros de costo, el debe y el haber siempre suman lo mismo.',
    ],
    practica: { texto: 'Abrir el balance y tocar una cuenta', href: '/contable/contabilidad/sumas' },
  },
  {
    id: 'movimientos-cuentas',
    titulo: 'Movimientos entre cuentas',
    minutos: 2,
    para: 'operaciones',
    parrafos: [
      'Es para la plata que cambia de lugar: el efectivo que se lleva de un local a la caja principal, un depósito en el banco o una transferencia de un banco a otro. No es un gasto ni una venta, así que no cambia el resultado.',
      'Se carga de dónde sale, a dónde va, cuánto y qué día. El asiento se arma solo. Conviene cargarlo en el momento: Fudo no comparte los retiros, y si no se anotan la caja del local muestra plata que ya no está.',
      'Los gastos y los pagos a proveedores no van acá: se siguen cargando en Fudo o en Cuentas corrientes.',
      'Si te equivocaste, se anula y se carga de nuevo. Al subir el extracto del banco, los depósitos y las transferencias cargados se concilian solos.',
    ],
    ejemplo: {
      titulo: 'Se llevan $ 200.000 de Santa Fe a la caja principal',
      renglones: [{ cuenta: 'Caja principal', debe: 200000 }, { cuenta: 'Caja Santa Fe', haber: 200000 }],
      nota: 'Entra en la principal (debe) y sale de la del local (haber). En total, la plata es la misma.',
    },
    practica: { texto: 'Ver cuánto hay en cada caja y banco', href: '/contable/traspasos' },
  },
  {
    id: 'ordenes-pago',
    titulo: 'Órdenes de pago',
    minutos: 3,
    para: 'operaciones',
    parrafos: [
      'Una orden de pago dice qué facturas de un proveedor se pagan y por cuánto. La arma una persona y la autoriza un socio que no sea el que la armó: así siempre son dos los que miran cada pago.',
      'Para armarla se elige el proveedor y se marcan sus facturas sin pagar (las que Fudo tiene en cuenta corriente). Se puede pagar una parte de una factura: el resto queda para otra orden. Lo que se paga de una factura que ya llegó baja Proveedores.',
      'Si hay que pagarle antes de que llegue la factura, se pone un anticipo: va a Anticipos a proveedores (es plata que el proveedor nos debe en mercadería). Cuando llega la factura, la orden que la paga usa ese anticipo a favor: baja Proveedores y baja el anticipo, y con plata se paga solo lo que falte.',
      'Cuando se paga, se carga con qué: transferencia (de qué banco), cheque o e-cheq (número y desde cuándo se cobra) o efectivo. Pueden ser varios pagos, por ejemplo dos cheques. Ahí baja la deuda, los cheques pasan al control de cheques y el asiento se arma solo.',
      'Si después en Fudo se cambia la «Cta. Cte.» por el pago real, la app no lo cuenta dos veces. La orden se puede imprimir o guardar en PDF para mandarle al proveedor.',
    ],
    ejemplo: {
      titulo: 'Se paga una factura de $ 300.000 y $ 50.000 de anticipo, con una transferencia del BBVA',
      renglones: [{ cuenta: 'Proveedores', debe: 300000 }, { cuenta: 'Anticipos a proveedores', debe: 50000 }, { cuenta: 'Banco BBVA', haber: 350000 }],
      nota: 'Baja lo que se le debe al proveedor, el anticipo queda a favor hasta que llegue su factura, y sale la plata del banco. Si fuera un cheque diferido, el haber va a «cheques diferidos» hasta que el banco lo debita.',
    },
    practica: { texto: 'Ver las órdenes de pago', href: '/contable/ordenes' },
  },
  {
    id: 'bancos',
    titulo: 'Conciliar el banco paso a paso',
    minutos: 4,
    para: 'operaciones',
    parrafos: [
      'Conciliar es comprobar que lo que dice el banco coincide con lo que tenemos asentado. Se hace una vez por mes con cada banco.',
      '1. Bajá el extracto del home banking (PDF o Excel) y subilo en «Bancos». El sistema lee cada renglón.',
      '2. Lo que ya estaba asentado (un pago a proveedor, un cheque debitado) se marca «Ya estaba asentada» solo, buscando el mismo importe en fechas cercanas.',
      '3. Lo demás (comisiones, impuesto al cheque, liquidaciones de tarjetas) viene con una propuesta. Revisás y confirmás. Con «Recordar» queda la regla para el mes que viene.',
      'Cuando no queda nada «Para revisar», el banco está conciliado.',
    ],
    practica: { texto: 'Subir un extracto', href: '/contable/contabilidad/bancos' },
  },
  {
    id: 'facturas',
    titulo: 'Cargar una factura con una foto',
    minutos: 2,
    para: 'operaciones',
    parrafos: [
      'Para las facturas que no están en ARCA todavía o que llegaron en papel: sacás una foto o subís el PDF y el sistema lee el CUIT, el número, el neto, el IVA y el total.',
      'Siempre revisá lo leído antes de guardar, sobre todo el total y el IVA. Se guarda en el libro de IVA compras y entra al cruce con Fudo.',
    ],
    practica: { texto: 'Leer una factura', href: '/contable/contabilidad/facturas' },
  },
  {
    id: 'vencimientos',
    titulo: 'Vencimientos y avisos',
    minutos: 2,
    para: 'operaciones',
    parrafos: [
      'En «Vencimientos» están los impuestos, préstamos y servicios con su día. Los cheques diferidos aparecen solos con su fecha de cobro.',
      'Unos días antes llega un aviso al celular. Cuando se paga, se marca «Hecho» y pasa al mes siguiente.',
    ],
    practica: { texto: 'Ver los vencimientos', href: '/contable/contabilidad/vencimientos' },
  },
  {
    id: 'cierre',
    titulo: 'Cerrar el mes',
    minutos: 3,
    para: 'todos',
    parrafos: [
      'Cerrar el mes es decir «esto ya está revisado y se le entregó al contador». Desde ese momento nadie puede grabar ni borrar asientos de ese mes, ni siquiera el sistema.',
      'La lista de cierre muestra lo que falta: días sin ventas, cosas sin imputar, bancos sin conciliar, el cruce con ARCA y el IVA del mes. Con todo en verde se habilita «Cerrar».',
      'Si hay que corregir algo de un mes cerrado, un socio lo reabre, se corrige y se vuelve a cerrar. Queda registrado.',
    ],
    practica: { texto: 'Ver el cierre de este mes', href: '/contable/contabilidad/cierre' },
  },
  {
    id: 'iva-ventas',
    titulo: 'Por qué el IVA de ventas va una vez por mes',
    minutos: 2,
    para: 'contador',
    parrafos: [
      'Fudo no dice qué ventas se facturaron. Por eso las ventas de cada día se asientan con IVA incluido, y una vez por mes, con los comprobantes emitidos de ARCA, se separa el IVA débito de lo facturado.',
      'Lo vendido sin comprobante queda en ventas sin IVA. El criterio para esas ventas lo define el contador: si hace falta, se corrige con un ajuste.',
    ],
  },
  {
    id: 'centros',
    titulo: 'Centros de costo',
    minutos: 2,
    para: 'todos',
    parrafos: [
      'Cada renglón de un asiento lleva un centro de costo: Santa Fe, La 24, Producción o Administración. Así el estado de resultados sale por sucursal.',
      'Las ventas y los gastos de Fudo toman el local de donde vienen. Lo del banco y los impuestos va a Administración salvo que se diga otra cosa.',
    ],
  },
  {
    id: 'preguntar',
    titulo: 'Preguntarle al contable virtual',
    minutos: 2,
    para: 'todos',
    parrafos: [
      'En «Preguntale al contable» podés escribir como le hablarías a una persona: «¿cuánto gastamos en verdulería este mes?», «¿qué es el IVA crédito fiscal?», «explicame el asiento 120».',
      'Responde solo con los números de la contabilidad. Si un dato no está, lo dice: no inventa. Para las decisiones fiscales, la palabra final es del contador.',
      'Marcá si la respuesta te sirvió: con eso se mejoran las respuestas.',
    ],
    practica: { texto: 'Hacer una pregunta', href: '/contable/contabilidad/preguntar' },
  },
  {
    id: 'informe',
    titulo: 'Leer el informe del mes',
    minutos: 3,
    para: 'todos',
    parrafos: [
      'El día 5 se arma solo el informe del mes anterior: ventas, costo de la mercadería, gastos y resultado de cada sucursal, comparados con el mes anterior.',
      'El resultado es lo que queda de las ventas después de pagar todo. Si la mercadería todavía no se contó (CMV), el resultado sale más alto de lo real: el informe lo avisa.',
    ],
    practica: { texto: 'Ver el informe', href: '/contable/contabilidad/informe' },
  },
  {
    id: 'para-el-contador',
    titulo: 'Guía para el contador',
    minutos: 4,
    para: 'contador',
    parrafos: [
      'Los asientos automáticos salen de Fudo (ventas, gastos y sus pagos), de Cuentas corrientes (pagos y cheques), de ARCA (IVA de ventas, facturas que no están en Fudo) y de los extractos conciliados.',
      'La mercadería se compra contra Bienes de cambio. El CMV y el consumo del personal se asientan en el cierre, con el conteo de stock, como ajuste.',
      'Para revisar: las reglas «Sugeridas» en Automático, el informe mensual, la lista de cierre y «Sin imputar». Los ajustes (amortizaciones, provisiones, Ganancias) se cargan en el diario y quedan marcados «Ajuste contador».',
      'Pendientes de definir: el criterio para ventas sin comprobante, el régimen de IIBB y la fecha de arranque (propuesta: 01/06/2026).',
    ],
    practica: { texto: 'Revisar las reglas sugeridas', href: '/contable/contabilidad/automatico?tab=ensenar' },
  },
]

export const LECCION = Object.fromEntries(LECCIONES.map((l) => [l.id, l])) as Record<string, Leccion>

export type AprenderRespuesta = { disponible: true; vistas: string[]; consejo: { texto: string; href?: string; leccion?: string } | null }

/** Consejo del día según lo que está pendiente (lo primero que conviene aprender o resolver) */
export function consejoDelDia(p: { vistas: string[]; sinImputar: number; faltanReglas: number; extractosPendientes: number; mesSinCerrar: string | null }): AprenderRespuesta['consejo'] {
  if (!p.vistas.includes('como-funciona')) return { texto: 'Empezá por acá: en tres minutos, cómo funciona la contabilidad automática.', leccion: 'como-funciona' }
  if (p.faltanReglas > 0) return { texto: `Hay ${p.faltanReglas} cosa${p.faltanReglas === 1 ? '' : 's'} que el sistema no sabe a qué cuenta mandar. Enseñáselas una vez y se asientan solas.`, href: '/contable/contabilidad/automatico?tab=ensenar', leccion: 'sin-imputar' }
  if (p.sinImputar > 0) return { texto: `Quedaron ${p.sinImputar} movimientos sin imputar. Mirá el motivo de cada uno.`, href: '/contable/contabilidad/diario', leccion: 'sin-imputar' }
  if (p.extractosPendientes > 0) return { texto: `Hay ${p.extractosPendientes} renglones del banco para revisar.`, href: '/contable/contabilidad/bancos', leccion: 'bancos' }
  if (p.mesSinCerrar) return { texto: `El mes ${p.mesSinCerrar} todavía no se cerró. La lista de cierre dice qué falta.`, href: '/contable/contabilidad/cierre', leccion: 'cierre' }
  const pendiente = LECCIONES.find((l) => !p.vistas.includes(l.id))
  if (pendiente) return { texto: `Todo al día. Para seguir aprendiendo: «${pendiente.titulo}» (${pendiente.minutos} min).`, leccion: pendiente.id }
  return { texto: 'Todo al día y todas las lecciones vistas. Probá preguntarle algo al contable virtual.', href: '/contable/contabilidad/preguntar' }
}
