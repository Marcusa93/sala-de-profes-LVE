import type { SupabaseClient } from '@supabase/supabase-js'
import { instanteDe } from '@/lib/attendance/jornada'
import { fudoFetch } from '@/lib/fudoClient'
import type { TareaTurno, Turno } from '@/lib/turno/checklist'

// ---------------------------------------------------------------------------
// Checklist que se marca solo
// ---------------------------------------------------------------------------
// Las tareas fijas que dejan rastro en la app o en Fudo se cierran cuando ese
// rastro aparece: nadie tiene que ir a marcarlas. Reglas:
//   · solo se cierra con una prueba concreta, y la nota dice cuál fue;
//   · la falta de datos nunca alcanza (que no haya producciones pendientes no
//     prueba nada si nadie cargó ninguna): queda para una persona;
//   · si alguien reabre una que cerró el sistema, no se vuelve a cerrar sola;
//   · lo que falta se agrega al detalle («Falta: 2 mesas abiertas»).
// Lo que la app no puede ver (vereda, PedidosYa, traspaso) no está acá.
// Se identifica por el id de la definición: cambiarle el título no la rompe.
// ---------------------------------------------------------------------------

/** Así empieza la nota de lo que cerró el sistema. Sirve también para no volver a cerrar lo reabierto. */
export const NOTA_SISTEMA = 'Lo vio el sistema: '
const MARCA_FALTA = '\nFalta: '

export const laCerroElSistema = (t: Pick<TareaTurno, 'origen' | 'estado' | 'hecho_por' | 'nota'>) =>
  t.origen === 'fija' && t.estado === 'hecha' && !t.hecho_por && !!t.nota?.startsWith(NOTA_SISTEMA)

type Resultado = { ok: true; prueba: string; dato?: string; cuando?: string } | { ok: false; falta?: string }
type Contexto = { admin: SupabaseClient; fecha: string; turno: Turno; ahora: Date; caja: () => Promise<Caja[]> }
type Control = (c: Contexto) => Promise<Resultado>

const num = (n: number) => (Math.round(n * 100) / 100).toLocaleString('es-AR')
const hora = (iso: string) => new Date(iso).toLocaleTimeString('es-AR', { timeZone: 'America/Argentina/Buenos_Aires', hour: '2-digit', minute: '2-digit', hour12: false })
const plural = (n: number, uno: string, varios: string) => `${n} ${n === 1 ? uno : varios}`
const NO: Resultado = { ok: false }

/** Tramo del turno: la mañana corta a las 16:00; la tarde sigue hasta el corte de las 06:00. */
function tramo(fecha: string, turno: Turno, desdeCierre = false): { desde: string; hasta: string } {
  const [d, h] = turno === 'manana' ? [desdeCierre ? '12:00' : '06:00', '16:00'] : [desdeCierre ? '19:00' : '16:00', '05:59']
  return { desde: instanteDe(fecha, d).toISOString(), hasta: instanteDe(fecha, h).toISOString() }
}

function leido<T>(r: { data: unknown; error: { message: string } | null }): T[] {
  if (r.error) throw new Error(r.error.message)
  return (r.data ?? []) as T[]
}

// --- Caja de Fudo -------------------------------------------------------------

type Caja = { abierta: string; cerrada: string | null; inicial: number; efectivoFinal: number | null }

/** Últimas cajas, de la más nueva a la más vieja. El medio de pago 1 es efectivo. */
async function cajasDeFudo(): Promise<Caja[]> {
  const r = await fudoFetch<{ data: { attributes: { openedAt: string; closedAt: string | null; init: number | null; canceled: boolean | null; leftoverDetail: Record<string, number> | null } }[] }>('/cash-counts?sort=-id&page[size]=10')
  return r.data.filter((c) => !c.attributes.canceled).map(({ attributes: a }) => ({
    abierta: a.openedAt, cerrada: a.closedAt, inicial: Number(a.init ?? 0),
    efectivoFinal: a.leftoverDetail?.['1'] == null ? null : Number(a.leftoverDetail['1']),
  }))
}

const arqueo: Control = async ({ fecha, caja }) => {
  const cajas = await caja()
  const { desde, hasta } = tramo(fecha, 'manana')
  const i = cajas.findLastIndex((c) => Date.parse(c.abierta) >= Date.parse(desde) && Date.parse(c.abierta) < Date.parse(hasta))
  if (i < 0) return { ok: false, falta: 'abrir la caja en Fudo.' }
  const anterior = cajas[i + 1]
  if (!anterior || anterior.efectivoFinal == null) return NO
  if (Math.abs(cajas[i].inicial - anterior.efectivoFinal) >= 1) return { ok: false, falta: 'la caja no abrió con el mismo efectivo que dejó el cierre anterior. Explicá la diferencia.' }
  return { ok: true, prueba: 'la caja abrió en Fudo con el mismo efectivo que dejó el cierre anterior.', cuando: cajas[i].abierta }
}

type Venta = {
  attributes: { createdAt: string; closedAt: string | null; saleState: string; total: number | null; customerName: string | null; comment: string | null }
  relationships: { discounts?: { data: unknown[] }; customer?: { data: unknown } }
}

const mesasCerradas: Control = async ({ fecha, turno, caja }) => {
  // La caja del turno se reconoce por la hora en que abrió: la de la tarde, desde las 15:30.
  const [desde, hasta] = (turno === 'manana' ? ['06:00', '15:30'] : ['15:30', '05:59']).map((h) => instanteDe(fecha, h).toISOString())
  const suya = (await caja()).find((c) => Date.parse(c.abierta) >= Date.parse(desde) && Date.parse(c.abierta) < Date.parse(hasta))
  if (!suya?.cerrada) return { ok: false, falta: 'cerrar la caja del turno en Fudo.' }
  const fin = Date.parse(suya.cerrada)
  const [abiertas, ventas] = await Promise.all([
    fudoFetch<{ data: Venta[] }>('/sales?filter[saleState]=in.(IN-COURSE,PENDING,PAYMENT-PROCESS)&sort=-createdAt&page[size]=100'),
    fudoFetch<{ data: Venta[] }>('/sales?sort=-createdAt&page[size]=300'),
  ])
  const quedan = abiertas.data.filter((v) => Date.parse(v.attributes.createdAt) <= fin).length
  const sinMotivo = ventas.data.filter(({ attributes: a, relationships: r }) => {
    const t = Date.parse(a.closedAt ?? a.createdAt)
    if (a.saleState !== 'CLOSED' || t < Date.parse(suya.abierta) || t > fin) return false
    const explicada = !!(a.customerName?.trim() || a.comment?.trim() || r.customer?.data)
    return !explicada && (!Number(a.total) || (r.discounts?.data.length ?? 0) > 0)
  }).length
  const falta = [
    quedan && plural(quedan, 'mesa abierta', 'mesas abiertas'),
    sinMotivo && `${plural(sinMotivo, 'cuenta', 'cuentas')} en $0 o con descuento sin nombre ni comentario`,
  ].filter(Boolean).join(' y ')
  if (falta) return { ok: false, falta: `${falta}.` }
  return { ok: true, prueba: 'caja cerrada en Fudo, ninguna mesa abierta y todo descuento o cuenta en $0 con nombre o comentario.', cuando: suya.cerrada }
}

// --- Conteos --------------------------------------------------------------------

type Insumo = { id: string; name: string; unit: string; current_qty: number; is_produced: boolean; last_counted_at: string | null }
const PRE_PRODUCTO = /\bpre\s*-?\s*producto\b/i

async function insumos(admin: SupabaseClient): Promise<Insumo[]> {
  return leido<Insumo>(await admin.from('stock_items').select('id, name, unit, current_qty, is_produced, last_counted_at').eq('is_active', true).limit(1000))
}

const contadosEn = (lista: Insumo[], desde: string, hasta: string) =>
  lista.filter((i) => i.last_counted_at && Date.parse(i.last_counted_at) >= Date.parse(desde) && Date.parse(i.last_counted_at) < Date.parse(hasta))
const ultimo = (lista: Insumo[]) => lista.map((i) => i.last_counted_at!).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1)

/** Elaborados: al menos la mitad de los que tienen stock, contados en el cierre. */
const elaborados: Control = async ({ admin, fecha, turno }) => {
  const { desde, hasta } = tramo(fecha, turno, true)
  const lista = (await insumos(admin)).filter((i) => i.is_produced && !PRE_PRODUCTO.test(i.name))
  const contados = contadosEn(lista, desde, hasta)
  const conStock = lista.filter((i) => Number(i.current_qty) !== 0 || contados.includes(i)).length
  if (!contados.length || contados.length * 2 < conStock) return contados.length ? { ok: false, falta: `van contados ${contados.length} de ${conStock} elaborados con stock.` } : NO
  return { ok: true, prueba: `${contados.length} de ${conStock} elaborados con stock contados en la app.`, cuando: ultimo(contados) }
}

const stockCompleto: Control = async ({ admin, fecha, turno }) => {
  const { desde, hasta } = tramo(fecha, turno)
  const lista = await insumos(admin)
  const contados = contadosEn(lista, desde, hasta)
  if (contados.length < lista.length * 0.8) return contados.length ? { ok: false, falta: `van contados ${contados.length} de ${lista.length} productos.` } : NO
  return { ok: true, prueba: `${contados.length} de ${lista.length} productos contados en la app.`, cuando: ultimo(contados) }
}

/** Brioche (de molde o de hamburguesa), hogaza (masa madre) y sin TACC. */
const PANES: { nombre: string; ids: string[] }[] = [
  { nombre: 'brioche', ids: ['3144a7af-f021-45ee-a7aa-b70bd4f92fbb', '5c2ff249-5e41-46ce-abe1-e1ca9026eb2f'] },
  { nombre: 'hogaza', ids: ['d192373d-f5d8-443e-823c-1c63e7a58f00'] },
  { nombre: 'sin TACC', ids: ['1e945808-e235-428a-82bf-f9d45910fa1e'] },
]

const pan = (momento: 'abrir' | 'cerrar'): Control => async ({ admin, fecha, turno }) => {
  const { desde, hasta } = momento === 'abrir'
    ? { desde: instanteDe(fecha, '06:00').toISOString(), hasta: instanteDe(fecha, '12:00').toISOString() }
    : tramo(fecha, turno, true)
  const contados = contadosEn((await insumos(admin)).filter((i) => PANES.some((p) => p.ids.includes(i.id))), desde, hasta)
  if (!contados.length) return NO
  const faltan = PANES.filter((p) => !contados.some((c) => p.ids.includes(c.id))).map((p) => p.nombre)
  if (faltan.length) return { ok: false, falta: `contar ${faltan.join(' y ')}.` }
  // El número contado, no el stock de ahora (que ya bajó con las ventas).
  const movs = leido<{ stock_item_id: string; new_qty: number }>(await admin.from('stock_movements').select('stock_item_id, new_qty')
    .eq('reason', 'physical_count').in('stock_item_id', contados.map((c) => c.id)).gte('created_at', desde).lt('created_at', hasta).order('created_at'))
  const qty = new Map(movs.map((m) => [m.stock_item_id, Number(m.new_qty)]))
  return {
    ok: true, prueba: 'el pan se contó en la app.', cuando: ultimo(contados),
    dato: contados.map((c) => `${c.name.trim()}: ${num(qty.get(c.id) ?? Number(c.current_qty))}`).join(' · ').slice(0, 200),
  }
}

// --- Horneados --------------------------------------------------------------------

type Horneado = { pieza: string; cantidad: number; created_at: string }
const PIEZAS = [['medialuna', 'medialunas'], ['bollito', 'bollitos'], ['tortilla', 'tortillas']] as const

async function horneados(c: Contexto, tipo: 'tanda' | 'sobrante'): Promise<Horneado[]> {
  const { desde, hasta } = tramo(c.fecha, c.turno, tipo === 'sobrante')
  return leido<Horneado>(await c.admin.from('horneado_registros').select('pieza, cantidad, created_at').eq('fecha', c.fecha).eq('tipo', tipo)
    .gte('created_at', desde).lt('created_at', hasta).order('created_at'))
}

const sobrantes: Control = async (c) => {
  const filas = await horneados(c, 'sobrante')
  if (!filas.length) return NO
  const por = new Map(filas.map((f) => [f.pieza, f.cantidad]))
  const faltan = PIEZAS.filter(([p]) => !por.has(p)).map(([, varias]) => varias)
  if (faltan.length) return { ok: false, falta: `contar ${faltan.join(' y ')}.` }
  return { ok: true, prueba: 'los sobrantes se cargaron en Horneado (el chipá no se lleva ahí).', dato: PIEZAS.map(([p, varias]) => `${num(por.get(p)!)} ${varias}`).join(' · '), cuando: filas.at(-1)!.created_at }
}

/** Una tanda cargada temprano no dice nada de las siguientes: se mira recién en la última hora. */
const tandas: Control = async (c) => {
  const desde = instanteDe(c.fecha, c.turno === 'manana' ? '14:00' : '22:00')
  if (c.ahora < desde) return NO
  const filas = await horneados(c, 'tanda')
  if (!filas.length) return NO
  const total = PIEZAS.map(([p, varias]) => [filas.filter((f) => f.pieza === p).reduce((s, f) => s + Number(f.cantidad), 0), varias] as const).filter(([n]) => n > 0)
  return { ok: true, prueba: `${plural(filas.length, 'carga', 'cargas')} en el turno (${total.map(([n, v]) => `${num(n)} ${v}`).join(', ')}).` }
}

// --- Producción, protocolos y pedidos ------------------------------------------------

const produccionNoche: Control = async ({ admin, fecha }) => {
  const inicio = instanteDe(fecha, '06:00')
  const ayer = new Date(inicio.getTime() - 86_400_000).toISOString()
  const corte = instanteDe(fecha, '10:00').toISOString()
  const filas = leido<{ status: string; reviewed_at: string | null }>(await admin.from('production_orders').select('status, reviewed_at').gte('submitted_at', ayer).lt('submitted_at', corte).limit(300))
  // Sin nada cargado no hay prueba: puede que no se haya producido o que nadie lo haya cargado.
  if (!filas.length) return { ok: false, falta: 'no hay producción cargada desde ayer. Si se produjo, cargala; si no, aclaralo.' }
  const pendientes = filas.filter((f) => f.status === 'pending_review').length
  if (pendientes) return { ok: false, falta: `confirmar ${plural(pendientes, 'producción', 'producciones')}.` }
  const revisadas = filas.map((f) => f.reviewed_at).filter(Boolean) as string[]
  const fin = revisadas.sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1)
  return { ok: true, prueba: `${plural(filas.length, 'producción cargada desde ayer, revisada', 'producciones cargadas desde ayer, todas revisadas')}.`, cuando: fin && Date.parse(fin) > inicio.getTime() ? fin : undefined }
}

const protocolos: Control = async ({ admin, fecha, turno }) => {
  const filas = leido<{ hora: string | null; estado: string; asignado_a: string | null; hecho_por: string | null }>(
    await admin.from('protocolo_tareas').select('hora, estado, asignado_a, hecho_por').eq('fecha', fecha).not('hora', 'is', null))
  // Los de 15:30 a 16:00 son del cambio de turno: no cuentan para la apertura de ninguno.
  const suyos = filas.filter((f) => (turno === 'manana' ? f.hora! < '15:30' : f.hora! >= '16:00'))
  if (!suyos.length) return NO
  const libres = suyos.filter((f) => !f.asignado_a && !f.hecho_por).length
  if (libres) return { ok: false, falta: `asignar ${plural(libres, 'protocolo', 'protocolos')}.` }
  return { ok: true, prueba: `los ${suyos.length} protocolos del turno tienen responsable.` }
}

const pedidoA = (proveedores: string[]): Control => async ({ admin, fecha, ahora }) => {
  const filas = leido<{ status: string; ordered_at: string | null }>(await admin.from('kitchen_orders').select('status, ordered_at')
    .in('supplier_id', proveedores).in('status', ['pending', 'ordered', 'received']).order('created_at', { ascending: false }).limit(200))
  const desde = instanteDe(fecha, '06:00').getTime()
  const hoy = filas.filter((f) => f.ordered_at && Date.parse(f.ordered_at) >= desde && Date.parse(f.ordered_at) <= ahora.getTime())
  const sinPedir = filas.filter((f) => f.status === 'pending').length
  if (!hoy.length) return sinPedir ? { ok: false, falta: `hay ${plural(sinPedir, 'producto', 'productos')} en Pedidos para pedirle.` } : NO
  if (sinPedir) return { ok: false, falta: `se pidió una parte; ${sinPedir === 1 ? 'queda' : 'quedan'} ${plural(sinPedir, 'producto', 'productos')} sin pedir.` }
  return { ok: true, prueba: `${plural(hoy.length, 'producto pedido', 'productos pedidos')} hoy en Pedidos.`, cuando: hoy.map((f) => f.ordered_at!).sort((a, b) => Date.parse(a) - Date.parse(b)).at(-1) }
}

// --- Qué control va con qué tarea ------------------------------------------------------

const CONTROLES: Record<string, Control> = {
  '18b6360e-1e5b-4d36-8bc5-58e946a102bf': arqueo,
  'f40f667b-0400-4396-9a26-99b954f0d1e8': mesasCerradas,
  'dd66cb00-4539-4c7f-b14c-fffbe57c7b11': protocolos,
  '9b2a7e58-e96a-434b-9035-1daf1100280b': pan('abrir'),
  '9415fe8b-af45-40eb-8ede-287046f0712c': pan('cerrar'),
  '5b52605e-363a-4b20-893a-526376be9373': sobrantes,
  'b9b22eed-e292-4c69-92de-0ae3dec25660': tandas,
  '84b2c568-72d2-45e1-a211-3d994f7fd5d5': elaborados,
  '2e90a27a-38da-4bfe-8799-8394ccfa6694': stockCompleto,
  '3fb9a636-3a6b-4b4a-bfe1-fe450bbe0a88': produccionNoche,
  '30aded24-b971-4dd0-b285-4e686acfb62f': pedidoA(['d4de5958-c678-48ae-9b09-5eca366c938b']), // Alem 500
  '57387fe0-407d-471e-9a5f-6a346fc28b9b': pedidoA(['770692de-daf7-4799-bf1d-7c59d2b098fe']), // Bruno
  '07987e89-aa5c-486d-b30f-a992f76094f0': pedidoA(['3d3d1007-845c-4704-b8d0-650fe9fe97ea', '9d442eee-1836-4d1a-84bf-5e50fcd143da', '9bdf03e5-233d-46b6-8ef2-de29b297c2a9']), // bebidas
}

/** Lo del cierre se mira recién cerca del cierre: antes, «falta cerrar la caja» sería ruido. */
const DESDE_CIERRE: Record<Turno, string> = { manana: '14:30', tarde: '21:30', dia: '21:30' }

export type Comprobada = { id: string; titulo: string; turno: Turno; resultado: Resultado }

/** Mira las tareas fijas abiertas del día que se pueden comprobar. No escribe nada. */
export async function comprobarFijas(admin: SupabaseClient, fecha: string, ahora = new Date(), turno?: Turno): Promise<(Comprobada & { tarea: TareaTurno })[]> {
  let q = admin.from('turno_tareas').select('*').eq('fecha', fecha).eq('origen', 'fija').in('estado', ['pendiente', 'asignada']).in('def_id', Object.keys(CONTROLES))
  if (turno) q = q.eq('turno', turno)
  const { data, error } = await q
  if (error) return []
  let cajas: Promise<Caja[]> | null = null
  const caja = () => (cajas ??= cajasDeFudo())
  const listas = ((data ?? []) as TareaTurno[]).filter((t) => {
    if (t.nota?.startsWith(NOTA_SISTEMA)) return false // la reabrió una persona: manda ella
    if (t.turno === 'tarde' && ahora < instanteDe(fecha, '15:30')) return false
    return t.momento !== 'cierre' || ahora >= instanteDe(fecha, DESDE_CIERRE[t.turno])
  })
  return (await Promise.all(listas.map(async (t) => {
    try {
      const resultado = await CONTROLES[t.def_id!]({ admin, fecha, turno: t.turno, ahora, caja })
      return { id: t.id, titulo: t.titulo, turno: t.turno, resultado, tarea: t }
    } catch (err) {
      // Fudo o la base no respondieron: queda abierta y se vuelve a mirar en la próxima pasada.
      console.error(`[turno/automaticas] ${t.titulo}`, err instanceof Error ? err.message : err)
      return null
    }
  }))).filter((x) => x !== null)
}

/** Cierra las que están probadas y anota en el detalle lo que falta en las demás. Devuelve cuántas cerró. */
export async function cerrarComprobadas(admin: SupabaseClient, fecha: string, ahora = new Date(), turno?: Turno): Promise<number> {
  let cerradas = 0
  for (const { tarea: t, resultado: r } of await comprobarFijas(admin, fecha, ahora, turno)) {
    const base = (t.detalle ?? '').split(MARCA_FALTA)[0]
    if (r.ok) {
      const { data } = await admin.from('turno_tareas').update({
        estado: 'hecha', hecho_por: null, hecho_at: r.cuando ?? ahora.toISOString(), nota: NOTA_SISTEMA + r.prueba, dato: r.dato ?? null,
        detalle: base || null, updated_at: ahora.toISOString(),
      }).eq('id', t.id).in('estado', ['pendiente', 'asignada']).select('id')
      cerradas += (data ?? []).length
      continue
    }
    const detalle = (r.falta ? base + MARCA_FALTA + r.falta : base) || null
    if (detalle !== t.detalle) await admin.from('turno_tareas').update({ detalle, updated_at: ahora.toISOString() }).eq('id', t.id).in('estado', ['pendiente', 'asignada'])
  }
  return cerradas
}
