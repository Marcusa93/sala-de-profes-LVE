import { fudo } from '@/lib/fudoClient'
import { faltaMigracion } from '@/lib/tienda/db'
import type { TiendaDb } from '@/lib/tienda/db'
import { db, egresadoPorId, ErrorEgresados, estadoActual, hoyAr, leerPase } from './nucleo'
import { planEfectivo } from './club'
import type {
  ConfigEstrellitas,
  Estrellitas,
  ItemKiosco,
  MovimientoEstrellitas,
  PanelEstrellitas,
  PlanId,
  SucursalEgresados,
  TipoMovEstrellitas,
  VentaParaSumar,
} from './tipos'

// ---------------------------------------------------------------------------
// Club LVE — Estrellitas (puntos) y El Kiosco (lo que se canjea).
//
//   Se ganan: 1 cada $1.000 pagados (config), por el multiplicador del plan
//   (Recreo x1, Cuadro de Honor x1,5, Medalla de Oro x2), el doble el fin de
//   semana o en el mes del cumpleaños (no se suman entre sí). La caja elige la
//   venta de Fudo: no se tipean montos y cada venta suma una sola vez.
//   No suman: PedidosYa y delivery, lo pagado con "Club LVE" o "Abanderados"
//   (beneficios del plan), ventas abiertas o de hace más de 36 horas.
//
//   Vencen a los 12 meses de ganadas. Los canjes gastan primero las más viejas
//   (función club_gastar_estrellitas, atómica).
//
//   Valor: el Kiosco pone ~$50 de carta por estrellita (5 % de vuelta en Recreo).
//   El costo real es el de la mercadería, cerca del 20 % de ese valor.
// ---------------------------------------------------------------------------

/** Parte del precio de carta que es costo de mercadería en lo que tiene el Kiosco (café y panificados). */
export const COSTO_SOBRE_CARTA = 0.2
const HORAS_VENTA = 36
const MEDIOS_SIN_ESTRELLITAS = /pedidos\s*ya|peya|rappi|club\s*lve|abanderad|cortes[ií]a|invitaci/i

const CONFIG_BASE: ConfigEstrellitas = {
  activo: true,
  pesos_por_estrellita: 1000,
  bienvenida: 25,
  finde_doble: true,
  cumple_doble: true,
  vence_meses: 12,
}

type FilaE = { id: string; tipo: string; plan?: string | null; plan_hasta?: string | null; cumple?: string | null }

function sumarMeses(fecha: string, meses: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCMonth(d.getUTCMonth() + meses)
  return d.toISOString().slice(0, 10)
}

function fechaAr(iso: string): string {
  return new Date(new Date(iso).getTime() - 3 * 3600_000).toISOString().slice(0, 10)
}

// --- Lectura --------------------------------------------------------------------

/** Ajustes; null si falta la migración (todo lo de estrellitas queda oculto). */
export async function leerConfigEstrellitas(admin: TiendaDb = db()): Promise<ConfigEstrellitas | null> {
  const { data, error } = await admin.from('club_estrellitas_config').select('*').eq('id', 1).maybeSingle()
  if (error) {
    if (faltaMigracion(error)) return null
    throw error
  }
  const r = (data ?? {}) as Record<string, unknown>
  return {
    activo: r.activo !== false,
    pesos_por_estrellita: Number(r.pesos_por_estrellita ?? CONFIG_BASE.pesos_por_estrellita) || CONFIG_BASE.pesos_por_estrellita,
    bienvenida: Number(r.bienvenida ?? CONFIG_BASE.bienvenida),
    finde_doble: r.finde_doble !== false,
    cumple_doble: r.cumple_doble !== false,
    vence_meses: Number(r.vence_meses ?? CONFIG_BASE.vence_meses) || CONFIG_BASE.vence_meses,
  }
}

function aItem(r: Record<string, unknown>): ItemKiosco {
  return {
    id: r.id as string,
    nombre: String(r.nombre ?? ''),
    descripcion: String(r.descripcion ?? ''),
    estrellitas: Number(r.estrellitas ?? 0),
    precio_ref: Number(r.precio_ref ?? 0),
    orden: Number(r.orden ?? 0),
    activo: r.activo !== false,
  }
}

export async function leerKiosco(admin: TiendaDb = db(), soloActivos = true): Promise<ItemKiosco[]> {
  let q = admin.from('club_kiosco').select('*').order('orden').order('estrellitas')
  if (soloActivos) q = q.eq('activo', true)
  const { data, error } = await q
  if (error) {
    if (faltaMigracion(error)) return []
    throw error
  }
  return ((data ?? []) as Record<string, unknown>[]).map(aItem)
}

async function multiplicadores(admin: TiendaDb): Promise<Record<PlanId, number>> {
  const base: Record<PlanId, number> = { gratis: 1, premium: 1.5, gold: 2 }
  const { data, error } = await admin.from('club_planes').select('id, multiplicador')
  if (error) return base
  for (const r of (data ?? []) as { id: PlanId; multiplicador: number | null }[]) {
    if (r.multiplicador != null && Number(r.multiplicador) > 0) base[r.id] = Number(r.multiplicador)
  }
  return base
}

function aMov(r: Record<string, unknown>): MovimientoEstrellitas {
  return {
    id: r.id as string,
    tipo: r.tipo as TipoMovEstrellitas,
    cantidad: Number(r.cantidad ?? 0),
    detalle: (r.detalle as string | null) ?? null,
    monto: Number(r.monto ?? 0),
    vence_el: (r.vence_el as string | null) ?? null,
    sucursal: (r.sucursal as SucursalEgresados | null) ?? null,
    anulado: Boolean(r.anulado),
    created_at: r.created_at as string,
  }
}

/** Da la bienvenida una sola vez (índice único). No frena nada si falla. */
async function asegurarBienvenida(egresadoId: string, cfg: ConfigEstrellitas, admin: TiendaDb) {
  if (!cfg.activo || cfg.bienvenida <= 0) return
  const { count } = await admin.from('club_estrellitas').select('id', { count: 'exact', head: true }).eq('egresado_id', egresadoId).eq('tipo', 'bienvenida')
  if (count) return
  const { error } = await admin.from('club_estrellitas').insert({
    egresado_id: egresadoId,
    tipo: 'bienvenida',
    cantidad: cfg.bienvenida,
    restantes: cfg.bienvenida,
    vence_el: sumarMeses(hoyAr(), cfg.vence_meses),
    detalle: 'Bienvenida al Club',
    registrado_por: 'Sistema',
  })
  if (error && error.code !== '23505') console.error('[estrellitas] bienvenida:', error.message)
}

/** Saldo, lo próximo a vencer, movimientos, reglas y Kiosco. null: no es del Club o falta la migración. */
export async function estrellitasDe(e: FilaE, admin: TiendaDb = db(), movimientos = 30): Promise<Estrellitas | null> {
  if (e.tipo !== 'egresado') return null
  try {
    const cfg = await leerConfigEstrellitas(admin)
    if (!cfg) return null
    await asegurarBienvenida(e.id, cfg, admin)
    const hoy = hoyAr()
    const [vivas, movs, kiosco, mult] = await Promise.all([
      admin.from('club_estrellitas').select('restantes, vence_el').eq('egresado_id', e.id).eq('anulado', false).gt('restantes', 0),
      admin.from('club_estrellitas').select('id, tipo, cantidad, detalle, monto, vence_el, sucursal, anulado, created_at').eq('egresado_id', e.id).order('created_at', { ascending: false }).limit(movimientos),
      leerKiosco(admin),
      multiplicadores(admin),
    ])
    if (vivas.error) throw vivas.error
    const filas = ((vivas.data ?? []) as { restantes: number; vence_el: string | null }[]).filter((v) => !v.vence_el || v.vence_el >= hoy)
    const saldo = filas.reduce((a, v) => a + Number(v.restantes), 0)
    // Lo que vence en los próximos 60 días, agrupado en la fecha más cercana.
    const limite = sumarMeses(hoy, 2)
    const pronto = filas.filter((v) => v.vence_el && v.vence_el <= limite).sort((a, b) => String(a.vence_el).localeCompare(String(b.vence_el)))
    const proxima = pronto[0]?.vence_el ?? null
    const plan = planEfectivo({ plan: e.plan ?? null, plan_hasta: e.plan_hasta ?? null })
    return {
      saldo,
      proximo_vence: proxima ? { fecha: proxima, cantidad: pronto.filter((v) => v.vence_el === proxima).reduce((a, v) => a + Number(v.restantes), 0) } : null,
      movimientos: ((movs.data ?? []) as Record<string, unknown>[]).map(aMov),
      kiosco,
      reglas: { ...cfg, multiplicador: mult[plan] ?? 1, plan },
    }
  } catch (err) {
    console.error('[estrellitas] saldo:', err instanceof Error ? err.message : err)
    return null
  }
}

// --- Cuánto suma una compra ----------------------------------------------------------

export function calcularEstrellitas(
  monto: number,
  o: { cfg: ConfigEstrellitas; multiplicador: number; fecha: string; cumple: string | null },
): { base: number; total: number; doble: 'finde' | 'cumple' | null } {
  const base = Math.floor(Math.max(0, monto) / o.cfg.pesos_por_estrellita)
  const dia = new Date(`${o.fecha}T12:00:00Z`).getUTCDay()
  const finde = o.cfg.finde_doble && (dia === 0 || dia === 6)
  const cumple = o.cfg.cumple_doble && !!o.cumple && o.cumple.slice(5, 7) === o.fecha.slice(5, 7)
  const doble = finde ? 'finde' : cumple ? 'cumple' : null
  return { base, total: Math.floor(base * o.multiplicador * (doble ? 2 : 1)), doble }
}

// --- Ventas de Fudo para elegir en la caja ----------------------------------------------

type JsonApiRow = { type: string; id: string; attributes?: Record<string, unknown>; relationships?: Record<string, { data: unknown }> }
type RespuestaVentas = { data?: JsonApiRow[]; included?: JsonApiRow[] }

/**
 * Últimas ventas cerradas de ESTE local (su propio Fudo), con lo que suma estrellitas.
 * `usadas`: ids de venta que ya sumaron (solo se sabe en Santa Fe; en la 24 lo frena el central).
 */
export async function ventasParaSumar(sucursal: SucursalEgresados, admin: TiendaDb | null): Promise<VentaParaSumar[]> {
  let res: RespuestaVentas
  try {
    res = await fudo.fetch<RespuestaVentas>(`/sales?include=payments.paymentMethod,table&sort=-createdAt&page[size]=40&page[number]=1`)
  } catch {
    try {
      res = await fudo.fetch<RespuestaVentas>(`/sales?sort=-createdAt&page[size]=40&page[number]=1`)
    } catch {
      throw new ErrorEgresados('Fudo no respondió. Probá de nuevo en un ratito.', 503, 'fudo')
    }
  }
  const inc = new Map((res.included ?? []).map((r) => [`${r.type}:${r.id}`, r]))
  const rel = (row: JsonApiRow | undefined, key: string) => row?.relationships?.[key]?.data
  const desde = Date.now() - HORAS_VENTA * 3600_000
  const ventas: VentaParaSumar[] = []
  for (const s of res.data ?? []) {
    const a = s.attributes ?? {}
    if (String(a.saleState) !== 'CLOSED') continue
    const creada = String(a.closedAt ?? a.createdAt ?? '')
    if (!creada || new Date(creada).getTime() < desde) continue
    const total = Number(a.total ?? 0)
    const tipo = String(a.saleType ?? '')
    let excluido = 0
    const medios: string[] = []
    const pagos = rel(s, 'payments')
    for (const p of Array.isArray(pagos) ? (pagos as { id: string }[]) : []) {
      const pago = inc.get(`Payment:${p.id}`)
      if (!pago || pago.attributes?.canceled) continue
      const m = rel(pago, 'paymentMethod') as { id?: string } | null
      const nombre = String(inc.get(`PaymentMethod:${m?.id}`)?.attributes?.name ?? '')
      if (nombre) medios.push(nombre)
      if (MEDIOS_SIN_ESTRELLITAS.test(nombre)) excluido += Number(pago.attributes?.amount ?? 0)
    }
    const mesaRef = rel(s, 'table') as { id?: string } | null
    const mesa = mesaRef?.id ? inc.get(`Table:${mesaRef.id}`)?.attributes?.number : null
    const motivo = tipo === 'DELIVERY' ? 'Delivery: no suma' : total - excluido <= 0 && total > 0 ? 'Pagada con PedidosYa o beneficio del Club' : null
    ventas.push({
      id: `${sucursal}:${s.id}`,
      numero: s.id,
      fecha: creada,
      total,
      elegible: motivo ? 0 : Math.max(0, Math.round(total - excluido)),
      tipo: tipo === 'EAT-IN' ? 'Salón' : tipo === 'TAKEAWAY' ? 'Para llevar' : tipo === 'DELIVERY' ? 'Delivery' : tipo || 'Venta',
      mesa: mesa != null ? String(mesa) : null,
      cliente: typeof a.customerName === 'string' && a.customerName.trim() ? a.customerName.trim() : null,
      medios: [...new Set(medios)],
      motivo,
      usada: false,
    })
  }
  if (admin && ventas.length) {
    const { data } = await admin.from('club_estrellitas').select('fudo_sale_id').eq('tipo', 'compra').eq('anulado', false).in('fudo_sale_id', ventas.map((v) => v.id))
    const usadas = new Set(((data ?? []) as { fudo_sale_id: string }[]).map((r) => r.fudo_sale_id))
    for (const v of ventas) v.usada = usadas.has(v.id)
  }
  return ventas
}

// --- Sumar y canjear (corren en Santa Fe; la 24 llega por /api/egresados/sucursal) ---------

async function personaHabilitada(pase: string, admin: TiendaDb) {
  const id = leerPase(pase)
  const e = await egresadoPorId(id, admin)
  if (!e) throw new ErrorEgresados('No encontramos a esa persona.', 404, 'no_encontrado')
  if (e.tipo !== 'egresado') throw new ErrorEgresados('Las estrellitas son del Club de egresados.', 409, 'no_disponible')
  const { bloqueo } = await estadoActual(e, admin)
  if (bloqueo) throw new ErrorEgresados(bloqueo, 409, 'bloqueado')
  const cfg = await leerConfigEstrellitas(admin)
  if (!cfg) throw new ErrorEgresados('Las estrellitas todavía no están habilitadas (falta actualizar la base).', 503, 'sin_migracion')
  if (!cfg.activo) throw new ErrorEgresados('Las estrellitas están pausadas.', 409, 'pausado')
  return { e, cfg }
}

export type DatosVenta = { id: string; elegible: number; fecha: string }

export async function sumarCompra(
  pase: string,
  venta: DatosVenta,
  sucursal: SucursalEgresados,
  registradoPor: string,
): Promise<{ egresado_id: string; sumadas: number; doble: 'finde' | 'cumple' | null; saldo: number }> {
  const admin = db()
  const { e, cfg } = await personaHabilitada(pase, admin)
  const id = String(venta.id ?? '')
  if (!/^(santa-fe|24-de-septiembre):[\w-]{1,40}$/.test(id) || !id.startsWith(`${sucursal}:`)) throw new ErrorEgresados('Elegí la venta de Fudo.')
  const monto = Math.round(Number(venta.elegible))
  if (!Number.isFinite(monto) || monto <= 0) throw new ErrorEgresados('Esa venta no suma estrellitas.', 409, 'no_suma')
  if (monto > 5_000_000) throw new ErrorEgresados('El monto de la venta no es válido.')
  const fecha = typeof venta.fecha === 'string' && !Number.isNaN(Date.parse(venta.fecha)) ? venta.fecha : new Date().toISOString()
  if (Date.now() - Date.parse(fecha) > HORAS_VENTA * 3600_000) throw new ErrorEgresados('Esa venta es vieja: suman las de hoy y ayer.', 409, 'vieja')

  const mult = await multiplicadores(admin)
  const plan = planEfectivo(e)
  const c = calcularEstrellitas(monto, { cfg, multiplicador: mult[plan] ?? 1, fecha: fechaAr(fecha), cumple: e.cumple ?? null })
  if (c.total <= 0) throw new ErrorEgresados(`Suma desde $${cfg.pesos_por_estrellita.toLocaleString('es-AR')}.`, 409, 'no_suma')

  const extra = [mult[plan] !== 1 ? `x${String(mult[plan]).replace('.', ',')} por su plan` : null, c.doble === 'finde' ? 'doble de fin de semana' : c.doble === 'cumple' ? 'doble de cumpleaños' : null].filter(Boolean)
  const { error } = await admin.from('club_estrellitas').insert({
    egresado_id: e.id,
    tipo: 'compra',
    cantidad: c.total,
    restantes: c.total,
    vence_el: sumarMeses(hoyAr(), cfg.vence_meses),
    fudo_sale_id: id,
    monto,
    detalle: `Compra de $${monto.toLocaleString('es-AR')}${extra.length ? ` (${extra.join(', ')})` : ''}`,
    sucursal,
    registrado_por: registradoPor.slice(0, 120),
  })
  if (error) {
    if (error.code === '23505') throw new ErrorEgresados('Esa venta ya sumó estrellitas.', 409, 'repetida')
    throw error
  }
  const saldo = (await estrellitasDe(e, admin, 1))?.saldo ?? c.total
  void import('./push')
    .then((m) => m.avisar(e.id, { titulo: `Sumaste ${c.total} estrellitas`, cuerpo: `Tenés ${saldo} para canjear en El Kiosco.`, clave: 'estrellitas' }))
    .catch(() => {})
  return { egresado_id: e.id, sumadas: c.total, doble: c.doble, saldo }
}

export async function canjearKiosco(
  pase: string,
  kioscoId: string,
  sucursal: SucursalEgresados,
  registradoPor: string,
): Promise<{ egresado_id: string; item: ItemKiosco; saldo: number }> {
  const admin = db()
  const { e } = await personaHabilitada(pase, admin)
  const { data: it } = await admin.from('club_kiosco').select('*').eq('id', String(kioscoId ?? '')).eq('activo', true).maybeSingle()
  if (!it) throw new ErrorEgresados('Eso ya no está en El Kiosco.', 404, 'no_encontrado')
  const item = aItem(it as Record<string, unknown>)

  const { data: canje, error: errCanje } = await admin
    .from('egresados_canjes')
    .insert({
      egresado_id: e.id,
      sucursal,
      tipo: 'kiosco',
      detalle: `${item.nombre} (${item.estrellitas} estrellitas)`,
      monto: item.precio_ref,
      registrado_por: registradoPor.slice(0, 120),
      plan: planEfectivo(e),
    })
    .select('id')
    .single()
  if (errCanje) throw errCanje
  const canjeId = (canje as { id: string }).id
  const { data: saldo, error } = await admin.rpc('club_gastar_estrellitas', {
    p_egresado: e.id,
    p_cantidad: item.estrellitas,
    p_tipo: 'canje',
    p_detalle: item.nombre,
    p_monto: item.precio_ref,
    p_kiosco: item.id,
    p_canje: canjeId,
    p_sucursal: sucursal,
    p_por: registradoPor.slice(0, 120),
  })
  if (error) {
    await admin.from('egresados_canjes').delete().eq('id', canjeId)
    if (/sin_estrellitas/.test(error.message)) throw new ErrorEgresados('No le alcanzan las estrellitas.', 409, 'sin_estrellitas')
    throw error
  }
  return { egresado_id: e.id, item, saldo: Number(saldo ?? 0) }
}

/** Al anular un canje del Kiosco desde Consumos: vuelven las estrellitas. */
export async function devolverCanje(canjeId: string, por: string, admin: TiendaDb = db()): Promise<number> {
  const { data } = await admin.from('club_estrellitas').select('id, egresado_id, cantidad, detalle, sucursal').eq('canje_id', canjeId).eq('anulado', false).maybeSingle()
  const m = data as { id: string; egresado_id: string; cantidad: number; detalle: string | null; sucursal: string | null } | null
  if (!m || m.cantidad >= 0) return 0
  const cfg = (await leerConfigEstrellitas(admin)) ?? CONFIG_BASE
  await admin.from('club_estrellitas').update({ anulado: true }).eq('id', m.id)
  const vuelven = -m.cantidad
  const { error } = await admin.from('club_estrellitas').insert({
    egresado_id: m.egresado_id,
    tipo: 'ajuste',
    cantidad: vuelven,
    restantes: vuelven,
    vence_el: sumarMeses(hoyAr(), cfg.vence_meses),
    detalle: `Devolución: se anuló el canje de ${m.detalle ?? 'El Kiosco'}`,
    sucursal: m.sucursal,
    registrado_por: por.slice(0, 120),
  })
  if (error) throw error
  return vuelven
}

// --- Gestión (socio y encargado) ----------------------------------------------------------

/** Estrellitas a mano: trajo a un amigo, historia en Instagram, corrección. Negativo: descuenta. */
export async function darEstrellitas(egresadoId: string, cantidad: unknown, motivo: unknown, por: string, admin: TiendaDb = db()) {
  const n = Math.trunc(Number(cantidad))
  const texto = String(motivo ?? '').trim().slice(0, 160)
  if (!Number.isFinite(n) || n === 0 || Math.abs(n) > 2000) throw new ErrorEgresados('Poné cuántas estrellitas (hasta 2.000).')
  if (!texto) throw new ErrorEgresados('Escribí el motivo.')
  const e = await egresadoPorId(egresadoId, admin)
  if (!e || e.tipo !== 'egresado') throw new ErrorEgresados('Elegí una persona del Club.', 404)
  const cfg = await leerConfigEstrellitas(admin)
  if (!cfg) throw new ErrorEgresados('Falta actualizar la base para usar estrellitas.', 503, 'sin_migracion')
  if (n > 0) {
    const { error } = await admin.from('club_estrellitas').insert({
      egresado_id: e.id,
      tipo: 'extra',
      cantidad: n,
      restantes: n,
      vence_el: sumarMeses(hoyAr(), cfg.vence_meses),
      detalle: texto,
      registrado_por: por.slice(0, 120),
    })
    if (error) throw error
    void import('./push')
      .then((m) => m.avisar(e.id, { titulo: `Te regalamos ${n} estrellitas`, cuerpo: texto, clave: 'estrellitas' }))
      .catch(() => {})
    return
  }
  const { error } = await admin.rpc('club_gastar_estrellitas', {
    p_egresado: e.id, p_cantidad: -n, p_tipo: 'ajuste', p_detalle: texto, p_monto: 0, p_kiosco: null, p_canje: null, p_sucursal: null, p_por: por.slice(0, 120),
  })
  if (error) {
    if (/sin_estrellitas/.test(error.message)) throw new ErrorEgresados('No tiene tantas estrellitas para descontar.', 409)
    throw error
  }
}

/** Anula una compra que sumó por error (la venta queda libre para sumarla a quien corresponde). */
export async function anularCompra(movId: string, admin: TiendaDb = db()) {
  const { data, error } = await admin
    .from('club_estrellitas')
    .update({ anulado: true, restantes: 0 })
    .eq('id', movId)
    .in('tipo', ['compra', 'extra', 'bienvenida'])
    .eq('anulado', false)
    .select('id')
    .maybeSingle()
  if (error) throw error
  if (!data) throw new ErrorEgresados('No encontramos ese movimiento.', 404)
}

function entero(v: unknown, min: number, max: number, nombre: string): number {
  const n = Math.trunc(Number(v))
  if (!Number.isFinite(n) || n < min || n > max) throw new ErrorEgresados(`${nombre}: entre ${min} y ${max}.`)
  return n
}

export async function guardarConfigEstrellitas(b: Record<string, unknown>, admin: TiendaDb = db()) {
  const fila = {
    id: 1,
    activo: b.activo !== false,
    pesos_por_estrellita: entero(b.pesos_por_estrellita, 100, 100_000, 'Pesos por estrellita'),
    bienvenida: entero(b.bienvenida, 0, 1000, 'Bienvenida'),
    finde_doble: b.finde_doble === true,
    cumple_doble: b.cumple_doble === true,
    vence_meses: entero(b.vence_meses, 1, 60, 'Meses hasta que vencen'),
    updated_at: new Date().toISOString(),
  }
  const { error } = await admin.from('club_estrellitas_config').upsert(fila)
  if (error) throw error
  const mult = (b.multiplicadores ?? {}) as Record<string, unknown>
  for (const id of ['gratis', 'premium', 'gold'] as const) {
    if (mult[id] == null) continue
    const n = Math.round(Number(mult[id]) * 100) / 100
    if (!Number.isFinite(n) || n < 1 || n > 5) throw new ErrorEgresados('El multiplicador va de 1 a 5.')
    const { error: e2 } = await admin.from('club_planes').update({ multiplicador: n }).eq('id', id)
    if (e2) throw e2
  }
}

export async function guardarItemKiosco(b: Record<string, unknown>, admin: TiendaDb = db()): Promise<string> {
  const nombre = String(b.nombre ?? '').trim().slice(0, 80)
  if (!nombre) throw new ErrorEgresados('Poné el nombre.')
  const fila = {
    nombre,
    descripcion: String(b.descripcion ?? '').trim().slice(0, 200),
    estrellitas: entero(b.estrellitas, 1, 100_000, 'Estrellitas'),
    precio_ref: Math.max(0, Math.round(Number(b.precio_ref) || 0)),
    orden: Math.trunc(Number(b.orden) || 0),
    activo: b.activo !== false,
    updated_at: new Date().toISOString(),
  }
  const id = typeof b.id === 'string' && b.id ? b.id : null
  if (id) {
    const { error } = await admin.from('club_kiosco').update(fila).eq('id', id)
    if (error) throw error
    return id
  }
  const { data, error } = await admin.from('club_kiosco').insert(fila).select('id').single()
  if (error) throw error
  return (data as { id: string }).id
}

export async function borrarItemKiosco(id: string, admin: TiendaDb = db()) {
  const { error } = await admin.from('club_kiosco').delete().eq('id', id)
  if (error) throw error
}

export async function panelEstrellitas(admin: TiendaDb = db()): Promise<PanelEstrellitas | null> {
  const cfg = await leerConfigEstrellitas(admin)
  if (!cfg) return null
  const hoy = hoyAr()
  const [kiosco, mult, todos, ultimos] = await Promise.all([
    leerKiosco(admin, false),
    multiplicadores(admin),
    admin.from('club_estrellitas').select('tipo, cantidad, restantes, vence_el, anulado, monto').limit(50_000),
    admin
      .from('club_estrellitas')
      .select('id, tipo, cantidad, detalle, monto, vence_el, sucursal, anulado, created_at, egresado_id, registrado_por, egresados(nombre)')
      .order('created_at', { ascending: false })
      .limit(80),
  ])
  if (todos.error) throw todos.error
  const filas = (todos.data ?? []) as { tipo: string; cantidad: number; restantes: number; vence_el: string | null; anulado: boolean; monto: number }[]
  let emitidas = 0
  let canjeadas = 0
  let vivas = 0
  let vencidas = 0
  let canjeadoCarta = 0
  for (const f of filas) {
    if (f.anulado) continue
    if (f.cantidad > 0) emitidas += f.cantidad
    if (f.tipo === 'canje') {
      canjeadas += -f.cantidad
      canjeadoCarta += Number(f.monto ?? 0)
    }
    if (f.restantes > 0) {
      if (!f.vence_el || f.vence_el >= hoy) vivas += f.restantes
      else vencidas += f.restantes
    }
  }
  const activos = kiosco.filter((k) => k.activo && k.precio_ref > 0)
  const valor = activos.length ? activos.reduce((a, k) => a + k.precio_ref / k.estrellitas, 0) / activos.length : 50
  return {
    config: cfg,
    multiplicadores: mult,
    kiosco,
    totales: {
      emitidas,
      canjeadas,
      vivas,
      vencidas,
      canjeado_carta: Math.round(canjeadoCarta),
      valor_carta: Math.round(valor * 100) / 100,
      pasivo_carta: Math.round(vivas * valor),
      pasivo_costo: Math.round(vivas * valor * COSTO_SOBRE_CARTA),
    },
    ultimos: ((ultimos.data ?? []) as Record<string, unknown>[]).map((r) => ({
      ...aMov(r),
      egresado_id: r.egresado_id as string,
      egresado: ((r.egresados as { nombre?: string } | null)?.nombre ?? '') as string,
      registrado_por: (r.registrado_por as string | null) ?? null,
    })),
  }
}
