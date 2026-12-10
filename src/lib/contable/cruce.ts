import { infoTipo, r2 } from '@/lib/iva/reglas'

// ---------------------------------------------------------------------------
// Cruce de compras: Mis Comprobantes Recibidos de ARCA ↔ gastos de Fudo
// ---------------------------------------------------------------------------
// Pedido de Joaquín (09/12): hay compras que están en ARCA y no se cargaron en
// Fudo, y compras con factura A que están en Fudo y ARCA no las muestra (hay
// que sumarlas a mano al IVA). Fudo no tiene el CUIT de los proveedores: el
// cruce empieza por lo seguro (mismo número de factura y mismo total), de ahí
// aprende qué proveedor de Fudo es qué CUIT, y después busca por proveedor +
// total + fecha. Lo que solo coincide en total y fecha lo confirma una persona.
// Sin base de datos: recibe las compras, los gastos y lo que ya decidió una
// persona, y devuelve el cruce.
// ---------------------------------------------------------------------------

export type LocalFudo = 'santa_fe' | 'la_24'
export const NOMBRE_LOCAL: Record<LocalFudo, string> = { santa_fe: 'Santa Fe', la_24: 'La 24' }
/** Motivo de «no va en Fudo» mientras no esté el Fudo de la 24: cuando esté, esas compras se vuelven a cruzar */
export const MOTIVO_ES_DE_LA_24 = 'Es de la 24'

export type CompraArca = {
  id: string
  origen: 'arca' | 'manual'
  fecha: string
  tipo: number
  tipo_desc: string
  punto_venta: number
  numero: number
  doc_nro: string
  denominacion: string | null
  total: number
  iva: number
  excluido: string | null
}

export type GastoFudo = {
  local: LocalFudo
  id: string
  proveedorId: string | null
  proveedor: string | null
  /** Día de la compra (YYYY-MM-DD): la fecha de la factura o, si no, el día que se cargó */
  fecha: string
  numero: string | null
  /** Tipo de comprobante en Fudo: «Factura A», «Remito», «Recibo»… o null */
  tipo: string | null
  total: number
  categoria: string | null
  descripcion: string | null
}

/** Lo que decidió una persona (tabla contable_cruce_fudo) */
export type Decision =
  | { id: string; tipo: 'vinculo'; comprobante_id: string; fudo_local: LocalFudo; fudo_expense_id: string }
  | { id: string; tipo: 'no_vinculo'; comprobante_id: string; fudo_local: LocalFudo; fudo_expense_id: string }
  | { id: string; tipo: 'arca_sin_fudo'; comprobante_id: string; motivo: string | null }
  | { id: string; tipo: 'fudo_sin_arca'; fudo_local: LocalFudo; fudo_expense_id: string; motivo: string | null }
  | { id: string; tipo: 'proveedor_sin_fudo'; cuit: string; motivo: string | null }

/**
 * Cómo se encontró el gasto de una compra:
 * - numero: mismo número de factura y mismo total
 * - numero_monto: mismo número y mismo proveedor, pero otro total
 * - proveedor: mismo proveedor y mismo total, fecha cercana
 * - suma: la factura es la suma de varios gastos del mismo proveedor (remitos)
 * - monto: solo mismo total y fecha muy cercana (lo confirma una persona)
 * - manual: lo unió una persona
 */
export type Nivel = 'numero' | 'numero_monto' | 'proveedor' | 'suma' | 'monto' | 'manual'

export type Cruzada = {
  compra: CompraArca
  gastos: GastoFudo[]
  nivel: Nivel
  /** Total de ARCA menos la suma de los gastos */
  diferencia: number
}

/** decisionId: para deshacer (si lo marcó una persona); porProveedor: la regla es de todo el CUIT */
export type CompraNoVa = { compra: CompraArca; motivo: string; decisionId: string | null; porProveedor: boolean }
export type GastoRevisado = { gasto: GastoFudo; motivo: string; decisionId: string }

export type ResultadoCruce = {
  /** Cruzadas seguras o confirmadas por una persona */
  cruzadas: Cruzada[]
  /** Posibles: las confirma una persona */
  posibles: Cruzada[]
  /** En ARCA y no en Fudo */
  faltanEnFudo: CompraArca[]
  /** En ARCA, pero no se cargan en Fudo (bancos, PeYa, NC, o lo marcó una persona) */
  noVanEnFudo: CompraNoVa[]
  /** En Fudo con factura A (o número de factura) y no en ARCA: hay que sumarlas al IVA a mano */
  facturasSinArca: GastoFudo[]
  /** El resto de los gastos de Fudo que no están en ARCA (tickets, remitos, sin comprobante) */
  otrosGastos: GastoFudo[]
  /** Gastos de Fudo que una persona ya revisó */
  gastosRevisados: GastoRevisado[]
  /** Proveedor de Fudo (local:id) → CUIT y razón social, aprendido del cruce */
  proveedores: Record<string, { cuit: string; denominacion: string | null }>
  /** Para cada compra que falta en Fudo, los gastos sueltos que más se le parecen (claves de `sueltos`) */
  candidatos: Record<string, string[]>
  /** Los gastos que aparecen en `candidatos`, por clave (local:id), una sola vez */
  sueltos: Record<string, GastoFudo>
}

/** Lo que devuelve GET /api/contable/cruce/[periodo] */
export type CruceMes = ResultadoCruce & {
  disponible: true
  periodo: string
  /** Los Fudo que se leyeron (por ahora solo Santa Fe) */
  locales: LocalFudo[]
  comprasDelMes: number
  gastosDelMes: number
  /** Gastos del mes de cada Fudo leído */
  gastosPorLocal: Partial<Record<LocalFudo, number>>
  /** Si Fudo no respondió: el cruce sale sin gastos */
  fudoError: string | null
  /** Falta la migración de las decisiones: se ve, pero no se puede marcar nada */
  sinTabla: boolean
}

// ---------------------------------------------------------------------------
// Ayudas
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const dias = (a: string, b: string) => Math.abs(Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / DIA
const claveProveedor = (g: Pick<GastoFudo, 'local' | 'proveedorId'>) => (g.proveedorId ? `${g.local}:${g.proveedorId}` : null)
export const claveGasto = (g: Pick<GastoFudo, 'local' | 'id'>) => `${g.local}:${g.id}`

/** Mismo total: hasta $1 de diferencia */
const mismoTotal = (a: number, b: number) => Math.abs(a - b) <= 1

/** Número de comprobante cargado en Fudo → punto de venta y número ("0003-00006771", "6771", "A 3-6771") */
export function leerNumeroFudo(s: string | null): { pv: number | null; numero: number | null } {
  const grupos = (s ?? '').match(/\d+/g)
  if (!grupos?.length) return { pv: null, numero: null }
  const numero = Number(grupos[grupos.length - 1])
  const pv = grupos.length >= 2 ? Number(grupos[grupos.length - 2]) : null
  return { pv: pv != null && pv > 0 && pv <= 99999 ? pv : null, numero: numero > 0 ? numero : null }
}

const PALABRAS_VACIAS = new Set([
  's', 'a', 'sa', 'srl', 'sas', 'sac', 'sh', 'r', 'l', 'de', 'del', 'la', 'las', 'los', 'el', 'y', 'e', 'hijos', 'hnos', 'hermanos',
  'cia', 'sociedad', 'anonima', 'responsabilidad', 'limitada', 'simple', 'por', 'acciones', 'comercial', 'argentina',
])

function palabras(nombre: string | null): string[] {
  return (nombre ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .split(' ')
    .filter((p) => p.length >= 3 && !PALABRAS_VACIAS.has(p))
    // «Congelado» y «Congelados» son lo mismo
    .map((p) => (p.length > 4 && p.endsWith('s') ? p.slice(0, -1) : p))
}

/** El nombre del proveedor en Fudo se parece a la razón social de ARCA */
export function nombreParecido(fudo: string | null, arca: string | null): boolean {
  const a = new Set(palabras(fudo))
  const b = new Set(palabras(arca))
  if (!a.size || !b.size) return false
  let comunes = 0
  let larga = false
  for (const p of a) {
    if (b.has(p)) {
      comunes++
      if (p.length >= 4) larga = true
    }
  }
  return larga && comunes / Math.min(a.size, b.size) >= 0.6
}

/** Lo que no se carga en Fudo (Joaquín, 10/12): bancos, Payway y PeYa */
const NO_VA_EN_FUDO = /\bbanco\b|\bbank\b|\bbbva\b|\bmacro\b|\bicbc\b|delivery hero|pedidos ?ya|prisma medios|payway/i

/** Gasto de Fudo que es una factura (puede dar crédito de IVA si es A) */
export function esFacturaFudo(g: GastoFudo): boolean {
  if (g.tipo) return /factura/i.test(g.tipo)
  return /^\D*\d{1,5}\s*-\s*\d{1,8}\D*$/.test(g.numero ?? '')
}

/** Factura A o M en Fudo: da crédito de IVA */
export const esFacturaAFudo = (g: GastoFudo) => (g.tipo ? /factura\s*[am]\b/i.test(g.tipo) : esFacturaFudo(g))

// ---------------------------------------------------------------------------
// El cruce
// ---------------------------------------------------------------------------

/**
 * Cruza las compras de ARCA con los gastos de Fudo. Para que cruce bien lo que
 * se cargó en Fudo con otra fecha, conviene pasar también las compras y los
 * gastos de los meses de al lado; `enPeriodo` dice qué entra en el resultado
 * (las listas son solo del mes).
 */
export function cruzarCompras(p: {
  compras: CompraArca[]
  gastos: GastoFudo[]
  decisiones: Decision[]
  /** ¿La compra / el gasto es del mes que se mira? */
  compraDelMes: (c: CompraArca) => boolean
  gastoDelMes: (g: GastoFudo) => boolean
}): ResultadoCruce {
  const gastoPorClave = new Map(p.gastos.map((g) => [claveGasto(g), g]))
  const compraPorId = new Map(p.compras.map((c) => [c.id, c]))
  const usados = new Set<string>()
  const cruzada = new Map<string, Cruzada>()
  const posibles: Cruzada[] = []

  const sinFudoPorCompra = new Map<string, { motivo: string | null; id: string }>()
  const proveedorSinFudo = new Map<string, { motivo: string | null; id: string }>()
  const revisado = new Map<string, { motivo: string | null; id: string }>()
  /** compra|local:gasto que una persona dijo que no van juntos */
  const rechazados = new Set<string>()
  const rechazado = (c: CompraArca, g: GastoFudo) => rechazados.has(`${c.id}|${claveGasto(g)}`)

  // 1. Lo que decidió una persona
  for (const d of p.decisiones) {
    if (d.tipo === 'vinculo') {
      const c = compraPorId.get(d.comprobante_id)
      const g = gastoPorClave.get(`${d.fudo_local}:${d.fudo_expense_id}`)
      if (!c || !g || usados.has(claveGasto(g))) continue
      usados.add(claveGasto(g))
      const prev = cruzada.get(c.id)
      if (prev) prev.gastos.push(g)
      else cruzada.set(c.id, { compra: c, gastos: [g], nivel: 'manual', diferencia: 0 })
    } else if (d.tipo === 'no_vinculo') rechazados.add(`${d.comprobante_id}|${d.fudo_local}:${d.fudo_expense_id}`)
    else if (d.tipo === 'arca_sin_fudo') sinFudoPorCompra.set(d.comprobante_id, { motivo: d.motivo, id: d.id })
    else if (d.tipo === 'proveedor_sin_fudo') proveedorSinFudo.set(d.cuit, { motivo: d.motivo, id: d.id })
    else revisado.set(`${d.fudo_local}:${d.fudo_expense_id}`, { motivo: d.motivo, id: d.id })
  }
  for (const x of cruzada.values()) x.diferencia = r2(x.compra.total - x.gastos.reduce((s, g) => s + g.total, 0))

  // Las compras que se cruzan: facturas, ND y recibos de ARCA que siguen en el
  // libro. Los pares factura/NC y los comprobantes en $0 no van a Fudo.
  const aCruzar = p.compras.filter((c) => !c.excluido && infoTipo(c.tipo, c.tipo_desc).clase !== 'nc' && !cruzada.has(c.id) && !sinFudoPorCompra.has(c.id))
  const libres = () => p.gastos.filter((g) => !usados.has(claveGasto(g)) && !revisado.has(claveGasto(g)))

  const unir = (c: CompraArca, gs: GastoFudo[], nivel: Nivel, destino: 'cruzada' | 'posible') => {
    for (const g of gs) usados.add(claveGasto(g))
    const x: Cruzada = { compra: c, gastos: gs, nivel, diferencia: r2(c.total - gs.reduce((s, g) => s + g.total, 0)) }
    if (destino === 'cruzada') cruzada.set(c.id, x)
    else {
      posibles.push(x)
      enPosibles.add(c.id)
    }
  }

  // Elige los pares de a uno, del mejor al peor, sin repetir compra ni gasto
  const enPosibles = new Set<string>()
  const elegir = (pares: { c: CompraArca; g: GastoFudo; orden: number }[], nivel: Nivel, destino: 'cruzada' | 'posible') => {
    pares.sort((a, b) => a.orden - b.orden)
    for (const { c, g } of pares) {
      if (cruzada.has(c.id) || enPosibles.has(c.id) || usados.has(claveGasto(g)) || rechazado(c, g)) continue
      unir(c, [g], nivel, destino)
    }
  }

  // 2. Mismo número y mismo total
  {
    const numeroDe = new Map(p.gastos.map((g) => [claveGasto(g), leerNumeroFudo(g.numero)]))
    const pares: { c: CompraArca; g: GastoFudo; orden: number }[] = []
    for (const g of libres()) {
      const n = numeroDe.get(claveGasto(g))!
      if (!n.numero) continue
      for (const c of aCruzar) {
        if (c.numero !== n.numero || (n.pv != null && n.pv !== c.punto_venta) || !mismoTotal(c.total, g.total)) continue
        const d = dias(c.fecha, g.fecha)
        if (d <= 90) pares.push({ c, g, orden: d })
      }
    }
    elegir(pares, 'numero', 'cruzada')
  }

  // Lo aprendido: qué proveedor de Fudo es qué CUIT
  const votos = new Map<string, Map<string, number>>()
  for (const x of cruzada.values()) {
    for (const g of x.gastos) {
      const k = claveProveedor(g)
      if (!k) continue
      const m = votos.get(k) ?? new Map<string, number>()
      m.set(x.compra.doc_nro, (m.get(x.compra.doc_nro) ?? 0) + 1)
      votos.set(k, m)
    }
  }
  const cuitDeProveedor: Record<string, string> = {}
  for (const [k, m] of votos) cuitDeProveedor[k] = [...m].sort((a, b) => b[1] - a[1])[0][0]

  /** ¿El gasto es de ese proveedor? Por lo aprendido o, si no se sabe, por el nombre */
  const mismoProveedor = (c: CompraArca, g: GastoFudo) => {
    const k = claveProveedor(g)
    const cuit = k ? cuitDeProveedor[k] : undefined
    if (cuit) return cuit === c.doc_nro
    return nombreParecido(g.proveedor, c.denominacion)
  }
  const pendientes = () => aCruzar.filter((c) => !cruzada.has(c.id) && !enPosibles.has(c.id))

  // 3. Mismo número y mismo proveedor, otro total (cargaron otro monto en Fudo)
  {
    const pares: { c: CompraArca; g: GastoFudo; orden: number }[] = []
    const quedan = pendientes()
    for (const g of libres()) {
      const n = leerNumeroFudo(g.numero)
      if (!n.numero) continue
      for (const c of quedan) {
        if (c.numero !== n.numero || (n.pv != null && n.pv !== c.punto_venta) || !mismoProveedor(c, g)) continue
        const d = dias(c.fecha, g.fecha)
        if (d <= 60) pares.push({ c, g, orden: Math.abs(c.total - g.total) })
      }
    }
    elegir(pares, 'numero_monto', 'cruzada')
  }

  // 4. Mismo proveedor y mismo total, hasta 20 días de diferencia
  {
    const pares: { c: CompraArca; g: GastoFudo; orden: number }[] = []
    const quedan = pendientes()
    for (const g of libres()) {
      for (const c of quedan) {
        if (!mismoTotal(c.total, g.total) || !mismoProveedor(c, g)) continue
        const d = dias(c.fecha, g.fecha)
        if (d <= 20) pares.push({ c, g, orden: d })
      }
    }
    elegir(pares, 'proveedor', 'cruzada')
  }

  // 5. La factura es la suma de 2 a 4 gastos del mismo proveedor (los remitos
  //    de las dos semanas antes de la factura, o de hasta 3 días después)
  const enVentana = (c: CompraArca, g: GastoFudo) => {
    const d = (Date.parse(`${g.fecha}T12:00:00Z`) - Date.parse(`${c.fecha}T12:00:00Z`)) / DIA
    return d >= -15 && d <= 3
  }
  for (const c of pendientes()) {
    const cand = libres()
      .filter((g) => g.total > 0 && g.total < c.total + 1 && !rechazado(c, g) && mismoProveedor(c, g) && enVentana(c, g))
      .sort((a, b) => dias(c.fecha, a.fecha) - dias(c.fecha, b.fecha))
      .slice(0, 14)
    const encontrado = buscarSuma(cand, c.total)
    if (encontrado) unir(c, encontrado, 'suma', 'posible')
  }

  // 6. Solo el mismo total, hasta 5 días, y que no haya otro igual: lo confirma una persona
  {
    const quedan = libres()
    const comprasQuedan = pendientes()
    for (const c of comprasQuedan) {
      const cand = quedan.filter((g) => !usados.has(claveGasto(g)) && !rechazado(c, g) && mismoTotal(c.total, g.total) && dias(c.fecha, g.fecha) <= 5)
      if (cand.length !== 1) continue
      const g = cand[0]
      const otras = comprasQuedan.filter((o) => o.id !== c.id && !enPosibles.has(o.id) && mismoTotal(o.total, g.total) && dias(o.fecha, g.fecha) <= 5)
      if (otras.length) continue
      // Si el proveedor de Fudo ya se sabe que es otro CUIT, no
      const k = claveProveedor(g)
      if (k && cuitDeProveedor[k] && cuitDeProveedor[k] !== c.doc_nro) continue
      unir(c, [g], 'monto', 'posible')
    }
  }

  // 7. Armar las listas del mes
  const cruzadas = [...cruzada.values()].filter((x) => p.compraDelMes(x.compra) || x.gastos.some(p.gastoDelMes))
  const posiblesMes = posibles.filter((x) => p.compraDelMes(x.compra) || x.gastos.some(p.gastoDelMes))
  const enPosible = new Set(posibles.flatMap((x) => [x.compra.id, ...x.gastos.map(claveGasto)]))

  const faltanEnFudo: CompraArca[] = []
  const noVanEnFudo: CompraNoVa[] = []
  for (const c of p.compras) {
    if (!p.compraDelMes(c) || c.excluido || cruzada.has(c.id) || enPosible.has(c.id)) continue
    const decidida = sinFudoPorCompra.get(c.id)
    const delProveedor = proveedorSinFudo.get(c.doc_nro)
    if (decidida) noVanEnFudo.push({ compra: c, motivo: decidida.motivo ?? 'Marcada a mano', decisionId: decidida.id, porProveedor: false })
    else if (delProveedor) noVanEnFudo.push({ compra: c, motivo: delProveedor.motivo ?? 'Este proveedor no se carga en Fudo', decisionId: delProveedor.id, porProveedor: true })
    else if (infoTipo(c.tipo, c.tipo_desc).clase === 'nc') noVanEnFudo.push({ compra: c, motivo: 'Nota de crédito', decisionId: null, porProveedor: false })
    else if (NO_VA_EN_FUDO.test(c.denominacion ?? '')) noVanEnFudo.push({ compra: c, motivo: 'Bancos, Payway y PeYa no se cargan en Fudo', decisionId: null, porProveedor: false })
    else faltanEnFudo.push(c)
  }

  const facturasSinArca: GastoFudo[] = []
  const otrosGastos: GastoFudo[] = []
  const gastosRevisados: GastoRevisado[] = []
  for (const g of p.gastos) {
    const k = claveGasto(g)
    if (!p.gastoDelMes(g) || usados.has(k) || enPosible.has(k)) continue
    const r = revisado.get(k)
    if (r) gastosRevisados.push({ gasto: g, motivo: r.motivo ?? 'Revisado', decisionId: r.id })
    else if (esFacturaAFudo(g)) facturasSinArca.push(g)
    else otrosGastos.push(g)
  }

  // Para unir a mano: los gastos sueltos de ±20 días del mismo proveedor o de
  // un total parecido (hasta 15% de diferencia), los más parecidos primero
  const sueltos = p.gastos.filter((g) => !usados.has(claveGasto(g)) && !enPosible.has(claveGasto(g)) && !revisado.has(claveGasto(g)))
  const candidatos: Record<string, string[]> = {}
  const sueltosUsados: Record<string, GastoFudo> = {}
  for (const c of faltanEnFudo) {
    const lista = sueltos
      .filter((g) => !rechazado(c, g) && dias(c.fecha, g.fecha) <= 20)
      .map((g) => ({ g, prov: mismoProveedor(c, g), dif: Math.abs(c.total - g.total) / Math.max(c.total, 1) }))
      .filter((x) => x.prov || x.dif <= 0.15)
      .sort((a, b) => Number(b.prov) - Number(a.prov) || a.dif - b.dif)
      .slice(0, 5)
      .map((x) => x.g)
    if (!lista.length) continue
    candidatos[c.id] = lista.map(claveGasto)
    for (const g of lista) sueltosUsados[claveGasto(g)] = g
  }

  const nombreDeCuit = new Map<string, string | null>()
  for (const c of p.compras) if (!nombreDeCuit.has(c.doc_nro)) nombreDeCuit.set(c.doc_nro, c.denominacion)
  const proveedores: ResultadoCruce['proveedores'] = {}
  for (const [k, cuit] of Object.entries(cuitDeProveedor)) proveedores[k] = { cuit, denominacion: nombreDeCuit.get(cuit) ?? null }

  const porFecha = <T extends { fecha: string }>(a: T, b: T) => a.fecha.localeCompare(b.fecha)
  return {
    cruzadas: cruzadas.sort((a, b) => porFecha(a.compra, b.compra)),
    posibles: posiblesMes.sort((a, b) => porFecha(a.compra, b.compra)),
    faltanEnFudo: faltanEnFudo.sort(porFecha),
    noVanEnFudo: noVanEnFudo.sort((a, b) => porFecha(a.compra, b.compra)),
    facturasSinArca: facturasSinArca.sort(porFecha),
    otrosGastos: otrosGastos.sort(porFecha),
    gastosRevisados: gastosRevisados.sort((a, b) => porFecha(a.gasto, b.gasto)),
    proveedores,
    candidatos,
    sueltos: sueltosUsados,
  }
}

/** De 2 a 4 gastos que suman el total (hasta $1 de diferencia), los más cercanos en fecha primero */
function buscarSuma(cand: GastoFudo[], total: number): GastoFudo[] | null {
  const n = cand.length
  for (let tam = 2; tam <= Math.min(4, n); tam++) {
    const idx: number[] = []
    const probar = (desde: number, suma: number): GastoFudo[] | null => {
      if (idx.length === tam) return mismoTotal(suma, total) ? idx.map((i) => cand[i]) : null
      for (let i = desde; i < n; i++) {
        if (suma + cand[i].total > total + 1) continue
        idx.push(i)
        const r = probar(i + 1, suma + cand[i].total)
        idx.pop()
        if (r) return r
      }
      return null
    }
    const r = probar(0, 0)
    if (r) return r
  }
  return null
}
