import type { TiendaDb } from '@/lib/tienda/db'
import { faltaMigracion } from '@/lib/tienda/db'
import { notifyEvent } from '@/lib/push/notify-event'
import { db, hoyAr } from './nucleo'
import type { AlertaEstrellitas, GravedadAlerta, SucursalEgresados } from './tipos'

// ---------------------------------------------------------------------------
// Auditoría automática de las Estrellitas. Corre SIEMPRE, sin que nadie la pida:
//   1. En cada movimiento (sumar, canjear, regalar, anular), al momento.
//   2. Un repaso completo cada hora (desde el pulso de Fudo, cada 10 min):
//      integridad del libro, ventas que cambiaron en Fudo después de sumar,
//      canjes sin estrellitas o sin stock descontado, ritmos raros.
// Cada anomalía queda como alerta (una sola vez por clave) en Gestión →
// Estrellitas, y las de gravedad alta mandan un aviso a socios y encargados.
// Nunca frena la operación: si la auditoría falla, se registra y sigue.
// ---------------------------------------------------------------------------

export const REGLAS: Record<string, { titulo: string; gravedad: GravedadAlerta }> = {
  venta_monto_distinto: { titulo: 'La caja mandó un monto distinto al de Fudo', gravedad: 'alta' },
  venta_sin_verificar: { titulo: 'No se pudo verificar la venta en Fudo', gravedad: 'media' },
  venta_cambio_en_fudo: { titulo: 'La venta se anuló o cambió en Fudo después de sumar', gravedad: 'alta' },
  compra_grande: { titulo: 'Compra muy grande', gravedad: 'media' },
  compras_seguidas: { titulo: 'Muchas compras sumadas el mismo día', gravedad: 'media' },
  venta_vieja: { titulo: 'Venta sumada muchas horas después', gravedad: 'baja' },
  ritmo_semanal: { titulo: 'Ganó muchas estrellitas en una semana', gravedad: 'media' },
  canjes_seguidos: { titulo: 'Muchos canjes el mismo día', gravedad: 'media' },
  canje_sin_stock: { titulo: 'Canje sin descontar del stock de Fudo', gravedad: 'media' },
  canje_sin_estrellitas: { titulo: 'Canje del Kiosco sin estrellitas descontadas', gravedad: 'alta' },
  regalo_grande: { titulo: 'Regalo manual grande', gravedad: 'media' },
  regalos_de_una_persona: { titulo: 'Mucho regalo manual de una misma persona del equipo', gravedad: 'alta' },
  regalo_a_si_mismo: { titulo: 'Alguien del equipo se regaló estrellitas', gravedad: 'alta' },
  anulacion_gastada: { titulo: 'Se anularon estrellitas que ya se habían canjeado', gravedad: 'media' },
  anulaciones_seguidas: { titulo: 'Muchas anulaciones de la misma persona del equipo', gravedad: 'media' },
  libro_inconsistente: { titulo: 'El libro de estrellitas no cierra', gravedad: 'alta' },
}

// Umbrales (ticket promedio de Santa Fe: ~$20.000)
const COMPRA_MEDIA = 80_000
const COMPRA_ALTA = 200_000
const COMPRAS_POR_DIA = 3
const CANJES_POR_DIA = 3
const GANADAS_SEMANA = 600
const REGALO_GRANDE = 100
const REGALOS_SEMANA_POR_PERSONA = 300
const ANULACIONES_SEMANA = 5
const HORAS_VENTA_VIEJA = 12

const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/\s+/g, ' ').trim()
const pesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`

type NuevaAlerta = {
  regla: keyof typeof REGLAS
  clave: string
  detalle: string
  egresado_id?: string | null
  mov_id?: string | null
  canje_id?: string | null
  gravedad?: GravedadAlerta
}

/** Guarda la alerta (si la clave ya existe, no hace nada). Las altas avisan al equipo. */
export async function alertar(a: NuevaAlerta, admin: TiendaDb = db()): Promise<boolean> {
  try {
    const gravedad = a.gravedad ?? REGLAS[a.regla].gravedad
    const { data, error } = await admin
      .from('club_estrellitas_alertas')
      .upsert(
        { clave: a.clave, regla: a.regla, gravedad, detalle: a.detalle.slice(0, 500), egresado_id: a.egresado_id ?? null, mov_id: a.mov_id ?? null, canje_id: a.canje_id ?? null },
        { onConflict: 'clave', ignoreDuplicates: true },
      )
      .select('id')
    if (error) {
      if (!faltaMigracion(error)) console.error('[auditoria estrellitas]', error.message)
      return false
    }
    const nueva = (data ?? []).length > 0
    if (nueva && gravedad === 'alta') {
      await notifyEvent(admin, 'estrellitas_anomalia', { title: `Estrellitas: ${REGLAS[a.regla].titulo}`, body: a.detalle.slice(0, 180), url: '/egresados' }).catch(() => {})
    }
    return nueva
  } catch (e) {
    console.error('[auditoria estrellitas]', e instanceof Error ? e.message : e)
    return false
  }
}

const hace = (h: number) => new Date(Date.now() - h * 3600_000).toISOString()
const inicioHoy = () => `${hoyAr()}T03:00:00.000Z`

async function nombre(admin: TiendaDb, egresadoId: string): Promise<string> {
  const { data } = await admin.from('egresados').select('nombre').eq('id', egresadoId).maybeSingle()
  return (data as { nombre?: string } | null)?.nombre ?? 'Socio'
}

// --- 1. Al momento ----------------------------------------------------------------------

export async function auditarCompra(o: {
  egresado_id: string
  mov_id: string | null
  venta_id: string
  monto: number
  monto_caja: number
  verificada: boolean | null
  fecha_venta: string
  por: string
  sucursal: SucursalEgresados
}) {
  try {
    const admin = db()
    const quien = await nombre(admin, o.egresado_id)
    const base = { egresado_id: o.egresado_id, mov_id: o.mov_id }
    if (o.verificada === false) {
      await alertar({ ...base, regla: 'venta_sin_verificar', clave: `sinverif:${o.venta_id}`, detalle: `${quien}: la venta ${o.venta_id} (${pesos(o.monto)}) se sumó sin poder releerla en Fudo. La registró ${o.por}. El repaso horario la vuelve a controlar.` }, admin)
    }
    if (Math.round(o.monto_caja) > Math.round(o.monto) + 1) {
      await alertar({ ...base, regla: 'venta_monto_distinto', clave: `monto:${o.venta_id}`, detalle: `${quien}: la caja mandó ${pesos(o.monto_caja)} y en Fudo la venta ${o.venta_id} suma ${pesos(o.monto)}. Se tomó lo de Fudo. La registró ${o.por}.` }, admin)
    }
    if (o.monto >= COMPRA_MEDIA) {
      await alertar({ ...base, regla: 'compra_grande', gravedad: o.monto >= COMPRA_ALTA ? 'alta' : 'media', clave: `grande:${o.venta_id}`, detalle: `${quien} sumó una compra de ${pesos(o.monto)} (venta ${o.venta_id}). Registró ${o.por}.` }, admin)
    }
    const horas = (Date.now() - Date.parse(o.fecha_venta)) / 3600_000
    if (horas > HORAS_VENTA_VIEJA) {
      await alertar({ ...base, regla: 'venta_vieja', clave: `vieja:${o.venta_id}`, detalle: `${quien}: la venta ${o.venta_id} se sumó ${Math.round(horas)} horas después de cerrarse. Registró ${o.por}.` }, admin)
    }
    const { count } = await admin.from('club_estrellitas').select('id', { count: 'exact', head: true }).eq('egresado_id', o.egresado_id).eq('tipo', 'compra').eq('anulado', false).gte('created_at', inicioHoy())
    if ((count ?? 0) > COMPRAS_POR_DIA) {
      await alertar({ ...base, regla: 'compras_seguidas', clave: `comprasdia:${o.egresado_id}:${hoyAr()}`, detalle: `${quien} lleva ${count} compras sumadas hoy. La última la registró ${o.por}.` }, admin)
    }
  } catch (e) {
    console.error('[auditoria compra]', e instanceof Error ? e.message : e)
  }
}

export async function auditarCanje(o: { egresado_id: string; canje_id: string; item: string; por: string; stock: { ok: boolean; mensaje: string } | null }) {
  try {
    const admin = db()
    const quien = await nombre(admin, o.egresado_id)
    if (o.stock && !o.stock.ok) {
      await alertar({ egresado_id: o.egresado_id, canje_id: o.canje_id, regla: 'canje_sin_stock', clave: `stock:${o.canje_id}`, detalle: `${quien} canjeó ${o.item}: ${o.stock.mensaje} Registró ${o.por}.` }, admin)
    }
    const { count } = await admin.from('egresados_canjes').select('id', { count: 'exact', head: true }).eq('egresado_id', o.egresado_id).eq('tipo', 'kiosco').eq('anulado', false).gte('created_at', inicioHoy())
    if ((count ?? 0) > CANJES_POR_DIA) {
      await alertar({ egresado_id: o.egresado_id, canje_id: o.canje_id, regla: 'canjes_seguidos', clave: `canjesdia:${o.egresado_id}:${hoyAr()}`, detalle: `${quien} lleva ${count} canjes en El Kiosco hoy. El último lo registró ${o.por}.` }, admin)
    }
  } catch (e) {
    console.error('[auditoria canje]', e instanceof Error ? e.message : e)
  }
}

export async function auditarRegalo(o: { egresado_id: string; mov_id: string | null; cantidad: number; motivo: string; por: string; por_id: string }) {
  try {
    const admin = db()
    const quien = await nombre(admin, o.egresado_id)
    if (Math.abs(o.cantidad) >= REGALO_GRANDE) {
      await alertar({ egresado_id: o.egresado_id, mov_id: o.mov_id, regla: 'regalo_grande', clave: `regalo:${o.mov_id ?? `${o.egresado_id}:${Date.now()}`}`, detalle: `${o.por} le ${o.cantidad > 0 ? 'regaló' : 'descontó'} ${Math.abs(o.cantidad)} estrellitas a ${quien}: "${o.motivo}".` }, admin)
    }
    if (o.cantidad > 0 && norm(o.por) && norm(o.por) === norm(quien)) {
      await alertar({ egresado_id: o.egresado_id, mov_id: o.mov_id, regla: 'regalo_a_si_mismo', clave: `propio:${o.mov_id ?? Date.now()}`, detalle: `${o.por} se regaló ${o.cantidad} estrellitas a su propia libreta: "${o.motivo}".` }, admin)
    }
    const { data } = await admin.from('club_estrellitas').select('cantidad').eq('tipo', 'extra').eq('anulado', false).eq('registrado_por', o.por).gte('created_at', hace(24 * 7))
    const total = ((data ?? []) as { cantidad: number }[]).reduce((a, r) => a + Math.max(0, r.cantidad), 0)
    if (total > REGALOS_SEMANA_POR_PERSONA) {
      const semana = hoyAr().slice(0, 8)
      await alertar({ egresado_id: o.egresado_id, mov_id: o.mov_id, regla: 'regalos_de_una_persona', clave: `regalossemana:${norm(o.por)}:${semana}${Math.ceil(Number(hoyAr().slice(8)) / 7)}`, detalle: `${o.por} regaló ${total} estrellitas a mano en los últimos 7 días (la última a ${quien}).` }, admin)
    }
  } catch (e) {
    console.error('[auditoria regalo]', e instanceof Error ? e.message : e)
  }
}

export async function auditarAnulacion(o: { egresado_id: string; mov_id: string; cantidad: number; restantes_antes: number; por: string }) {
  try {
    const admin = db()
    const quien = await nombre(admin, o.egresado_id)
    if (o.restantes_antes < o.cantidad) {
      await alertar({ egresado_id: o.egresado_id, mov_id: o.mov_id, regla: 'anulacion_gastada', clave: `anulgastada:${o.mov_id}`, detalle: `${o.por} anuló ${o.cantidad} estrellitas de ${quien}, pero ya había canjeado ${o.cantidad - o.restantes_antes}. Revisar si hay que recuperar el producto.` }, admin)
    }
    await alertarAnulacionesDe(o.por, admin)
  } catch (e) {
    console.error('[auditoria anulacion]', e instanceof Error ? e.message : e)
  }
}

/** Anular un canje del Kiosco también cuenta para las anulaciones de esa persona del equipo. */
export async function alertarAnulacionesDe(por: string, admin: TiendaDb = db()) {
  const { count: c1 } = await admin.from('egresados_canjes').select('id', { count: 'exact', head: true }).eq('tipo', 'kiosco').eq('anulado', true).eq('anulado_por', por).gte('created_at', hace(24 * 7))
  const { count: c2 } = await admin.from('club_estrellitas').select('id', { count: 'exact', head: true }).eq('anulado', true).in('tipo', ['compra', 'extra', 'bienvenida']).gte('created_at', hace(24 * 7))
  // Los canjes anulados se cuentan por persona; las estrellitas anuladas, en total.
  const n = (c1 ?? 0) + (c2 ?? 0)
  if (n >= ANULACIONES_SEMANA) {
    await alertar({ regla: 'anulaciones_seguidas', clave: `anulaciones:${norm(por)}:${hoyAr()}`, detalle: `En los últimos 7 días hubo ${n} anulaciones de estrellitas o canjes del Kiosco (${c1 ?? 0} canjes anulados por ${por}).` }, admin)
  }
}

// --- 2. Repaso completo (cada hora) ------------------------------------------------------------

/**
 * Repasa todo. `releer`: función que vuelve a leer una venta en Fudo (solo las de este local).
 * Devuelve cuántas alertas nuevas encontró.
 */
export async function repasoEstrellitas(
  releer: (id: string) => Promise<{ elegible: number } | null | undefined>,
  sucursal: SucursalEgresados,
  o: { forzar?: boolean } = {},
  admin: TiendaDb = db(),
): Promise<string> {
  const { data: cfg, error } = await admin.from('club_estrellitas_config').select('auditoria_at').eq('id', 1).maybeSingle()
  if (error) return faltaMigracion(error) ? 'sin migración' : `error: ${error.message}`
  const ultima = (cfg as { auditoria_at?: string | null } | null)?.auditoria_at
  if (!o.forzar && ultima && Date.now() - Date.parse(ultima) < 55 * 60_000) return 'repasado hace menos de 1 h'
  await admin.from('club_estrellitas_config').update({ auditoria_at: new Date().toISOString() }).eq('id', 1)

  let nuevas = 0
  const sumar = async (a: NuevaAlerta) => {
    if (await alertar(a, admin)) nuevas++
  }
  const hoy = hoyAr()

  // a) Integridad del libro
  const { data: libro } = await admin
    .from('club_estrellitas')
    .select('id, egresado_id, tipo, cantidad, restantes, anulado, canje_id, kiosco_id, created_at')
    .limit(50_000)
  const filas = (libro ?? []) as { id: string; egresado_id: string; tipo: string; cantidad: number; restantes: number; anulado: boolean; canje_id: string | null; kiosco_id: string | null; created_at: string }[]
  for (const f of filas) {
    if (f.cantidad > 0 && f.restantes > f.cantidad) {
      await sumar({ regla: 'libro_inconsistente', clave: `libro:resto:${f.id}`, egresado_id: f.egresado_id, mov_id: f.id, detalle: `Un movimiento de ${f.cantidad} estrellitas figura con ${f.restantes} sin usar (más de lo que se ganó).` })
    }
    if (f.cantidad < 0 && f.restantes !== 0) {
      await sumar({ regla: 'libro_inconsistente', clave: `libro:neg:${f.id}`, egresado_id: f.egresado_id, mov_id: f.id, detalle: 'Un canje figura con estrellitas sin usar.' })
    }
    if (f.tipo === 'canje' && !f.canje_id && !f.anulado) {
      await sumar({ regla: 'libro_inconsistente', clave: `libro:sincanje:${f.id}`, egresado_id: f.egresado_id, mov_id: f.id, detalle: `Se descontaron ${-f.cantidad} estrellitas por un canje que no figura en Consumos.` })
    }
  }
  // Lo gastado no puede superar lo ganado (por persona)
  const porPersona = new Map<string, { ganado: number; gastado: number }>()
  for (const f of filas) {
    const p = porPersona.get(f.egresado_id) ?? { ganado: 0, gastado: 0 }
    if (f.cantidad > 0 && !f.anulado) p.ganado += f.cantidad
    else if (!f.anulado) p.gastado += -f.cantidad
    porPersona.set(f.egresado_id, p)
  }
  for (const [id, p] of porPersona) {
    if (p.gastado > p.ganado) {
      await sumar({ regla: 'libro_inconsistente', clave: `libro:saldo:${id}:${p.gastado}`, egresado_id: id, detalle: `Canjeó ${p.gastado} estrellitas y ganó ${p.ganado}: el saldo da negativo.` })
    }
  }

  // b) Canjes del Kiosco (últimos 7 días) sin estrellitas descontadas o sin stock
  const { data: canjes } = await admin.from('egresados_canjes').select('id, egresado_id, detalle, created_at').eq('tipo', 'kiosco').eq('anulado', false).gte('created_at', hace(24 * 7))
  const conMov = new Map(filas.filter((f) => f.tipo === 'canje' && f.canje_id).map((f) => [f.canje_id as string, f]))
  for (const c of (canjes ?? []) as { id: string; egresado_id: string; detalle: string | null; created_at: string }[]) {
    if (!conMov.has(c.id) && Date.now() - Date.parse(c.created_at) > 5 * 60_000) {
      await sumar({ regla: 'canje_sin_estrellitas', clave: `canjesinmov:${c.id}`, egresado_id: c.egresado_id, canje_id: c.id, detalle: `Se entregó ${c.detalle ?? 'algo del Kiosco'} y no se descontaron estrellitas.` })
    }
  }
  const { data: sinStock } = await admin.from('club_estrellitas').select('id, egresado_id, canje_id, detalle, stock, sucursal').eq('tipo', 'canje').eq('anulado', false).gte('created_at', hace(24 * 7))
  for (const m of (sinStock ?? []) as { id: string; egresado_id: string; canje_id: string | null; detalle: string | null; sucursal: string | null; stock: { ok?: boolean; mensaje?: string } | null }[]) {
    // Los de la otra sucursal se descuentan en su propio Fudo: acá no se ven.
    if (m.sucursal && m.sucursal !== sucursal) continue
    if (!m.stock || m.stock.ok === false) {
      await sumar({ regla: 'canje_sin_stock', clave: `stock:${m.canje_id ?? m.id}`, egresado_id: m.egresado_id, mov_id: m.id, canje_id: m.canje_id, detalle: `${m.detalle ?? 'Canje'}: ${m.stock?.mensaje ?? 'no quedó registrado que se haya descontado del stock.'}` })
    }
  }

  // c) Ventas sumadas en las últimas 48 h: ¿siguen iguales en Fudo?
  const { data: compras } = await admin
    .from('club_estrellitas')
    .select('id, egresado_id, fudo_sale_id, monto, cantidad')
    .eq('tipo', 'compra')
    .eq('anulado', false)
    .like('fudo_sale_id', `${sucursal}:%`)
    .gte('created_at', hace(48))
  for (const c of (compras ?? []) as { id: string; egresado_id: string; fudo_sale_id: string; monto: number; cantidad: number }[]) {
    const v = await releer(c.fudo_sale_id)
    if (v === undefined) continue // Fudo no respondió: en el próximo repaso
    if (v === null) {
      await sumar({ regla: 'venta_cambio_en_fudo', clave: `cambio:${c.fudo_sale_id}:anulada`, egresado_id: c.egresado_id, mov_id: c.id, detalle: `La venta ${c.fudo_sale_id} ya no está cerrada en Fudo (¿se anuló o reabrió?) y sumó ${c.cantidad} estrellitas.` })
    } else if (v.elegible + 1 < Number(c.monto)) {
      await sumar({ regla: 'venta_cambio_en_fudo', clave: `cambio:${c.fudo_sale_id}:${v.elegible}`, egresado_id: c.egresado_id, mov_id: c.id, detalle: `La venta ${c.fudo_sale_id} sumó por ${pesos(c.monto)} y ahora en Fudo da ${pesos(v.elegible)}.` })
    }
  }

  // d) Ritmo: muchas estrellitas ganadas en 7 días
  const ganadas = new Map<string, number>()
  for (const f of filas) {
    if (f.cantidad > 0 && !f.anulado && f.tipo !== 'bienvenida' && Date.now() - Date.parse(f.created_at) < 7 * 86400_000) ganadas.set(f.egresado_id, (ganadas.get(f.egresado_id) ?? 0) + f.cantidad)
  }
  for (const [id, n] of ganadas) {
    if (n > GANADAS_SEMANA) await sumar({ regla: 'ritmo_semanal', clave: `ritmo:${id}:${hoy}`, egresado_id: id, detalle: `Ganó ${n} estrellitas en los últimos 7 días.` })
  }

  return `${nuevas} alertas nuevas`
}

// --- Lectura y revisión (Gestión) ------------------------------------------------------------

export async function leerAlertas(admin: TiendaDb = db(), todas = false): Promise<AlertaEstrellitas[]> {
  let q = admin.from('club_estrellitas_alertas').select('*, egresados(nombre)').order('created_at', { ascending: false }).limit(150)
  if (!todas) q = q.eq('estado', 'abierta')
  const { data, error } = await q
  if (error) {
    if (faltaMigracion(error)) return []
    throw error
  }
  return ((data ?? []) as Record<string, unknown>[]).map((r) => ({
    id: r.id as string,
    regla: r.regla as string,
    titulo: REGLAS[r.regla as string]?.titulo ?? String(r.regla),
    gravedad: r.gravedad as GravedadAlerta,
    egresado: ((r.egresados as { nombre?: string } | null)?.nombre ?? null) as string | null,
    egresado_id: (r.egresado_id as string | null) ?? null,
    detalle: String(r.detalle ?? ''),
    estado: r.estado as AlertaEstrellitas['estado'],
    nota: (r.nota as string | null) ?? null,
    revisado_por: (r.revisado_por as string | null) ?? null,
    created_at: r.created_at as string,
  }))
}

export async function revisarAlerta(id: string, estado: unknown, nota: unknown, por: string, admin: TiendaDb = db()) {
  const e = estado === 'descartada' ? 'descartada' : 'revisada'
  const { error } = await admin
    .from('club_estrellitas_alertas')
    .update({ estado: e, nota: String(nota ?? '').trim().slice(0, 300) || null, revisado_por: por.slice(0, 120), revisado_at: new Date().toISOString() })
    .eq('id', id)
  if (error) throw error
}
