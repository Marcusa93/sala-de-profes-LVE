import type { SupabaseClient } from '@supabase/supabase-js'
import { cargarPlan, registrarAsiento } from './plan-servidor'
import { leerReglas } from './generador'
import { proponerLineasIA, type LineaLeida } from './ia-tareas'
import { iaDisponible } from './ia'
import { normalizar, BANCOS, type BancoClave, type Extracto, type LineaExtracto, type PropuestaLinea } from './automatico'

// ---------------------------------------------------------------------------
// Conciliación bancaria
// ---------------------------------------------------------------------------
// 1. Se guardan los renglones del extracto.
// 2. Los que coinciden con un asiento ya grabado en ese banco (mismo importe,
//    hasta 5 días de diferencia) quedan «Ya estaba asentada» solos.
// 3. Los que matchean una regla aprendida («COMISION» → Gastos bancarios)
//    vienen con esa propuesta; el resto, con la propuesta de la IA.
// 4. Una persona confirma: se graba el asiento (origen 'extracto') y, si pide
//    «Recordar», la palabra clave queda como regla para el mes que viene.
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)

/** La palabra clave que se propone recordar: el concepto sin números ni fechas */
export const claveConcepto = (concepto: string) =>
  normalizar(concepto).replace(/[0-9/.\-:]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40)

export async function guardarExtracto(admin: SupabaseClient, p: { banco: BancoClave; archivo: string; desde: string | null; hasta: string | null; lineas: LineaLeida[]; usuario: string }): Promise<string> {
  const { data, error } = await admin.from('contable_extractos').insert({ banco: p.banco, archivo: p.archivo, desde: p.desde, hasta: p.hasta, subido_por: p.usuario }).select('id').single()
  if (error) throw error
  const id = (data as { id: string }).id
  const filas = p.lineas.map((l, n) => ({ extracto_id: id, n: n + 1, fecha: l.fecha, concepto: l.concepto, importe: l.importe, saldo: l.saldo }))
  for (let i = 0; i < filas.length; i += 500) {
    const { error: e } = await admin.from('contable_extracto_lineas').insert(filas.slice(i, i + 500))
    if (e) {
      await admin.from('contable_extractos').delete().eq('id', id)
      throw e
    }
  }
  return id
}

/** Concilia y propone lo pendiente de un extracto (se puede volver a correr) */
export async function proponerExtracto(admin: SupabaseClient, extractoId: string): Promise<void> {
  const { data: ext } = await admin.from('contable_extractos').select('banco').eq('id', extractoId).single()
  const banco = (ext as { banco: BancoClave }).banco
  const [plan, reglas, { data: filas }] = await Promise.all([
    cargarPlan(admin),
    leerReglas(admin),
    admin.from('contable_extracto_lineas').select('id, fecha, concepto, importe').eq('extracto_id', extractoId).eq('estado', 'pendiente').order('n'),
  ])
  const pendientes = ((filas ?? []) as { id: number; fecha: string; concepto: string; importe: number }[]).map((l) => ({ ...l, importe: Number(l.importe) }))
  if (!pendientes.length) return
  const cuentaBanco = plan.claves[banco]

  // 2. Coincidencias con asientos ya grabados en ese banco
  if (cuentaBanco) {
    const fechas = pendientes.map((l) => l.fecha).sort()
    const { data: lineas } = await admin
      .from('contable_asiento_lineas')
      .select('asiento_id, debe, haber, contable_asientos!inner(fecha, numero, descripcion, origen)')
      .eq('cuenta_id', cuentaBanco)
      .gte('contable_asientos.fecha', sumarDias(fechas[0], -6))
      .lte('contable_asientos.fecha', sumarDias(fechas.at(-1)!, 6))
    // Solo las de este banco: una transferencia entre dos bancos está en los dos extractos
    const { data: usadas } = await admin.from('contable_extracto_lineas').select('asiento_id, contable_extractos!inner(banco)').eq('contable_extractos.banco', banco).not('asiento_id', 'is', null)
    const tomadas = new Set(((usadas ?? []) as unknown as { asiento_id: string }[]).map((u) => u.asiento_id))
    type L = { asiento_id: string; debe: number; haber: number; contable_asientos: { fecha: string; numero: number; descripcion: string; origen: string } }
    const candidatos = (lineas ?? []) as unknown as L[]
    for (const l of pendientes) {
      const m = candidatos.find((c) => {
        if (tomadas.has(c.asiento_id)) return false
        const imp = l.importe > 0 ? Number(c.debe) : Number(c.haber)
        return Math.abs(imp - Math.abs(l.importe)) <= 0.5 && Math.abs(Date.parse(c.contable_asientos.fecha) - Date.parse(l.fecha)) <= 5 * DIA
      })
      if (!m) continue
      tomadas.add(m.asiento_id)
      const propuesta: PropuestaLinea = { cuenta_id: null, centro_costo: 'administracion', motivo: `Coincide con el asiento ${m.contable_asientos.numero}: ${m.contable_asientos.descripcion}`, fuente: 'coincide', confianza: 'alta', asiento_id: m.asiento_id, asiento_texto: `N° ${m.contable_asientos.numero} · ${m.contable_asientos.descripcion}` }
      await admin.from('contable_extracto_lineas').update({ estado: 'conciliada', asiento_id: m.asiento_id, propuesta }).eq('id', l.id)
      l.importe = NaN
    }
  }
  const resto = pendientes.filter((l) => !Number.isNaN(l.importe))

  // 3. Reglas aprendidas (la clave más larga que aparece en el concepto)
  const sinRegla: typeof resto = []
  const conceptos = [...reglas.concepto_banco].sort((a, b) => b[0].length - a[0].length)
  for (const l of resto) {
    const n = normalizar(l.concepto)
    const r = conceptos.find(([clave]) => n.includes(clave))
    if (!r) {
      sinRegla.push(l)
      continue
    }
    const [clave, regla] = r
    const propuesta: PropuestaLinea = regla.ignorar
      ? { cuenta_id: null, centro_costo: 'administracion', motivo: `Regla «${clave}»: se ignora`, fuente: 'regla', confianza: 'alta' }
      : { cuenta_id: regla.cuenta_id, centro_costo: regla.centro ?? 'administracion', motivo: `Regla aprendida «${clave}»`, fuente: 'regla', confianza: 'alta' }
    await admin.from('contable_extracto_lineas').update({ propuesta }).eq('id', l.id)
  }

  // Lo demás, la IA (si está)
  if (sinRegla.length && iaDisponible()) {
    try {
      const props = await proponerLineasIA(plan.cuentas, BANCOS[banco], sinRegla)
      for (const [id, p] of props) {
        await admin.from('contable_extracto_lineas').update({ propuesta: { ...p, centro_costo: 'administracion', fuente: 'ia' } satisfies PropuestaLinea }).eq('id', id)
      }
    } catch (err) {
      console.error('[contable/bancos] la IA no pudo proponer:', err instanceof Error ? err.message : err)
    }
  }
}

/** Confirma un renglón: graba su asiento y, si se pide, recuerda la regla */
export async function confirmarLinea(admin: SupabaseClient, p: { id: number; cuenta_id: string; centro_costo: string; detalle?: string | null; recordar?: string | null; usuario: string }): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data } = await admin.from('contable_extracto_lineas').select('id, extracto_id, n, fecha, concepto, importe, estado, contable_extractos!inner(banco)').eq('id', p.id).single()
  if (!data) return { ok: false, error: 'No existe ese renglón' }
  const l = data as unknown as { id: number; extracto_id: string; n: number; fecha: string; concepto: string; importe: number; estado: string; contable_extractos: { banco: BancoClave } }
  if (l.estado === 'asentada' || l.estado === 'conciliada') return { ok: false, error: 'Ese renglón ya está resuelto' }
  const importe = Math.abs(Number(l.importe))
  const entra = Number(l.importe) > 0
  const banco = l.contable_extractos.banco
  const r = await registrarAsiento(admin, {
    fecha: l.fecha,
    descripcion: `${BANCOS[banco]} · ${l.concepto}`.slice(0, 200),
    origen: 'extracto',
    origen_id: `${l.extracto_id}:${l.n}`,
    usuario: p.usuario,
    renglones: entra
      ? [{ cuenta: { clave: banco }, centro_costo: 'administracion', debe: importe }, { cuenta: { id: p.cuenta_id }, centro_costo: p.centro_costo, haber: importe, detalle: p.detalle ?? null }]
      : [{ cuenta: { id: p.cuenta_id }, centro_costo: p.centro_costo, debe: importe, detalle: p.detalle ?? null }, { cuenta: { clave: banco }, centro_costo: 'administracion', haber: importe }],
  })
  if (!r.ok) return { ok: false, error: r.motivo }
  await admin.from('contable_extracto_lineas').update({ estado: 'asentada', asiento_id: r.id, revisado_por: p.usuario, revisado_at: new Date().toISOString() }).eq('id', l.id)
  const clave = p.recordar ? normalizar(p.recordar).slice(0, 60) : null
  if (clave && clave.length >= 3) {
    await admin.from('contable_mapeos').upsert({ tipo: 'concepto_banco', clave, cuenta_id: p.cuenta_id, centro_costo: p.centro_costo, ignorar: false, origen: 'aprendido', updated_by: p.usuario, updated_at: new Date().toISOString() }, { onConflict: 'tipo,clave' })
  }
  return { ok: true }
}

export async function leerExtractos(admin: SupabaseClient): Promise<Extracto[]> {
  const [{ data: ext, error }, { data: lineas }] = await Promise.all([
    admin.from('contable_extractos').select('id, banco, archivo, desde, hasta, created_at').order('created_at', { ascending: false }).limit(100),
    admin.from('contable_extracto_lineas').select('extracto_id, estado').limit(50000),
  ])
  if (error) throw error
  const cuenta = new Map<string, { total: number; pendientes: number }>()
  for (const l of (lineas ?? []) as { extracto_id: string; estado: string }[]) {
    const x = cuenta.get(l.extracto_id) ?? { total: 0, pendientes: 0 }
    x.total++
    if (l.estado === 'pendiente') x.pendientes++
    cuenta.set(l.extracto_id, x)
  }
  return ((ext ?? []) as Omit<Extracto, 'pendientes' | 'total'>[]).map((e) => ({ ...e, ...(cuenta.get(e.id) ?? { total: 0, pendientes: 0 }) }))
}

export async function leerLineas(admin: SupabaseClient, extractoId: string): Promise<LineaExtracto[]> {
  const { data, error } = await admin.from('contable_extracto_lineas').select('id, n, fecha, concepto, importe, saldo, estado, asiento_id, propuesta').eq('extracto_id', extractoId).order('n')
  if (error) throw error
  return ((data ?? []) as LineaExtracto[]).map((l) => ({ ...l, importe: Number(l.importe), saldo: l.saldo == null ? null : Number(l.saldo) }))
}
