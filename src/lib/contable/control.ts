import type { SupabaseClient } from '@supabase/supabase-js'
import { leerAcceso } from '@/lib/operaciones/acceso'
import { sendPushToUser } from '@/lib/push/send'
import { fudoLa24 } from '@/lib/fudo/cuenta'
import { NOMBRE_LOCAL, type LocalFudo } from './cruce'
import { hoyAR } from './generador'
import { leerConfig } from './plan-servidor'
import { saldosAl } from './reportes'
import { proximosVencimientos } from './vencimientos-servidor'
import type { Hallazgo, ResumenGeneracion } from './automatico'

// ---------------------------------------------------------------------------
// Control diario de salud contable
// ---------------------------------------------------------------------------
// Corre cada noche después de generar los asientos. Busca lo que suele
// salir mal y lo deja en una lista con dónde se resuelve y qué lección lo
// explica. Si hay algo importante, manda un aviso al celular a quienes ven
// lo contable.
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)
const fechaCorta = (f: string) => `${f.slice(8, 10)}/${f.slice(5, 7)}`
const plata = (n: number) => `$ ${Math.round(n).toLocaleString('es-AR')}`

export async function correrControl(admin: SupabaseClient, opciones: { usuario?: string | null } = {}): Promise<Hallazgo[]> {
  const hoy = hoyAR()
  const config = await leerConfig(admin)
  const h: Hallazgo[] = []

  // 1. Lo que quedó sin imputar
  const { data: sinImp } = await admin.from('contable_sin_imputar').select('id, created_at, motivo')
  const pendientes = (sinImp ?? []) as { id: number; created_at: string; motivo: string }[]
  if (pendientes.length) {
    const viejos = pendientes.filter((p) => Date.now() - Date.parse(p.created_at) > 2 * DIA).length
    const motivos = [...new Set(pendientes.map((p) => p.motivo))].slice(0, 3)
    h.push({
      id: 'sin_imputar',
      nivel: viejos ? 'alerta' : 'atencion',
      titulo: `${pendientes.length} movimiento${pendientes.length === 1 ? '' : 's'} sin imputar${viejos ? ` (${viejos} de hace más de 2 días)` : ''}`,
      detalle: motivos.join(' · '),
      href: '/contable/contabilidad/automatico?tab=ensenar',
      leccion: 'sin-imputar',
    })
  }

  // 2. Lo que dejó la última generación
  const { data: gen } = await admin.from('contable_corridas').select('resultado, created_at').eq('tipo', 'generar').order('created_at', { ascending: false }).limit(1).maybeSingle()
  const r = (gen as { resultado: ResumenGeneracion } | null)?.resultado
  if (r?.errores?.length) {
    h.push({ id: 'errores_generacion', nivel: 'alerta', titulo: 'La última generación de asientos tuvo errores', detalle: r.errores.join(' · '), href: '/contable/contabilidad/automatico' })
  }

  // 3. Días sin ventas asentadas (últimos 14 días desde el arranque)
  const desde = [sumarDias(hoy, -14), config.fecha_arranque].sort()[1]
  const ayer = sumarDias(hoy, -1)
  if (desde <= ayer) {
    const { data: ventas } = await admin.from('contable_asientos').select('origen_id').eq('origen', 'venta_dia').gte('fecha', desde).lte('fecha', ayer)
    const { data: ventasPend } = await admin.from('contable_sin_imputar').select('origen_id').eq('origen', 'venta_dia')
    const hechos = new Set([...((ventas ?? []) as { origen_id: string }[]), ...((ventasPend ?? []) as { origen_id: string }[])].map((v) => v.origen_id))
    const locales: LocalFudo[] = fudoLa24.configurada() ? ['santa_fe', 'la_24'] : ['santa_fe']
    for (const local of locales) {
      const faltan: string[] = []
      for (let f = desde; f <= ayer; f = sumarDias(f, 1)) if (!hechos.has(`${local}:${f}`)) faltan.push(f)
      if (faltan.length) {
        h.push({
          id: `dias_sin_ventas_${local}`,
          nivel: faltan.length > 2 ? 'alerta' : 'atencion',
          titulo: `${NOMBRE_LOCAL[local]}: ${faltan.length} día${faltan.length === 1 ? '' : 's'} sin ventas asentadas`,
          detalle: `${faltan.map(fechaCorta).join(', ')}. Si el local abrió, puede faltar la sincronización de Fudo: generá el mes de nuevo.`,
          href: '/contable/contabilidad/automatico',
        })
      }
    }
  }

  // 4. Posibles pagos dobles: el mismo importe al mismo proveedor por Fudo y por Cuentas corrientes
  {
    const { data } = await admin
      .from('contable_asientos')
      .select('id, numero, fecha, origen, contable_asiento_lineas(debe, subcuenta)')
      .in('origen', ['pago_gasto', 'pago_proveedor'])
      .gte('fecha', sumarDias(hoy, -60))
    type Fila = { id: string; numero: number; fecha: string; origen: string; contable_asiento_lineas: { debe: number; subcuenta: string | null }[] }
    const pagos = ((data ?? []) as Fila[]).map((a) => {
      const l = a.contable_asiento_lineas.find((x) => Number(x.debe) > 0)
      return { ...a, importe: Number(l?.debe ?? 0), cuit: l?.subcuenta ?? null }
    })
    const fudo = pagos.filter((p) => p.origen === 'pago_gasto' && p.cuit && /^\d{11}$/.test(p.cuit))
    const dobles: string[] = []
    for (const m of pagos.filter((p) => p.origen === 'pago_proveedor')) {
      const igual = fudo.find((f) => f.cuit === m.cuit && Math.abs(f.importe - m.importe) <= 1 && Math.abs(Date.parse(f.fecha) - Date.parse(m.fecha)) <= 5 * DIA)
      if (igual) dobles.push(`asientos ${igual.numero} y ${m.numero} (${plata(m.importe)})`)
    }
    if (dobles.length) {
      h.push({ id: 'pagos_dobles', nivel: 'alerta', titulo: `${dobles.length} posible${dobles.length === 1 ? '' : 's'} pago${dobles.length === 1 ? '' : 's'} contado${dobles.length === 1 ? '' : 's'} dos veces`, detalle: `El mismo pago aparece en Fudo y en Cuentas corrientes: ${dobles.slice(0, 4).join('; ')}. Hay que borrarlo de uno de los dos.`, href: '/contable/contabilidad/diario' })
    }
  }

  // 5. Cheques que ya tendrían que haberse debitado
  {
    const proximos = await proximosVencimientos(admin, 0)
    const cheques = proximos.filter((p) => p.tipo === 'cheque' && p.dias < -2)
    if (cheques.length) {
      h.push({ id: 'cheques_sin_debitar', nivel: 'atencion', titulo: `${cheques.length} cheque${cheques.length === 1 ? '' : 's'} con fecha de cobro pasada y sin marcar como debitado${cheques.length === 1 ? '' : 's'}`, detalle: cheques.slice(0, 4).map((c) => `${c.titulo} (${fechaCorta(c.fecha)}, ${plata(c.monto ?? 0)})`).join(' · '), href: '/contable/cheques', leccion: 'bancos' })
    }
    const venc = proximos.filter((p) => p.tipo !== 'cheque' && p.dias < 0)
    if (venc.length) {
      h.push({ id: 'vencidos', nivel: 'alerta', titulo: `${venc.length} vencimiento${venc.length === 1 ? '' : 's'} pasado${venc.length === 1 ? '' : 's'} sin marcar como hecho${venc.length === 1 ? '' : 's'}`, detalle: venc.map((v) => `${v.titulo} (${fechaCorta(v.fecha)})`).join(' · '), href: '/contable/contabilidad/vencimientos', leccion: 'vencimientos' })
    }
  }
  {
    const proximos = (await proximosVencimientos(admin, 7)).filter((p) => p.dias >= 0)
    if (proximos.length) {
      h.push({ id: 'proximos', nivel: 'info', titulo: `Vence esta semana: ${proximos.length}`, detalle: proximos.map((v) => `${v.titulo} (${fechaCorta(v.fecha)}${v.monto ? `, ${plata(v.monto)}` : ''})`).join(' · '), href: '/contable/contabilidad/vencimientos', leccion: 'vencimientos' })
    }
  }

  // 6. Renglones del banco sin revisar hace más de una semana
  {
    const { data } = await admin.from('contable_extracto_lineas').select('id, fecha').eq('estado', 'pendiente')
    const viejas = ((data ?? []) as { fecha: string }[]).filter((l) => l.fecha < sumarDias(hoy, -7)).length
    if (viejas) h.push({ id: 'banco_pendiente', nivel: 'atencion', titulo: `${viejas} renglones del banco sin revisar`, detalle: 'Mientras haya renglones para revisar, el banco no está conciliado.', href: '/contable/contabilidad/bancos', leccion: 'bancos' })
  }

  // 7. Mes anterior sin cerrar pasado el 15
  if (Number(hoy.slice(8, 10)) > 15) {
    const anterior = sumarDias(`${hoy.slice(0, 7)}-01`, -1).slice(0, 7)
    if (`${anterior}-01` >= config.fecha_arranque.slice(0, 7) + '-01') {
      const { data } = await admin.from('contable_cierres').select('periodo').eq('periodo', `${anterior}-01`).maybeSingle()
      if (!data) h.push({ id: 'mes_sin_cerrar', nivel: 'atencion', titulo: `El mes ${anterior.slice(5, 7)}/${anterior.slice(0, 4)} no está cerrado`, detalle: 'La lista de cierre dice qué falta.', href: `/contable/contabilidad/cierre?periodo=${anterior}`, leccion: 'cierre' })
    }
  }

  // 8. Cajas o bancos con saldo negativo (suele ser un cobro o un depósito sin cargar)
  try {
    const saldos = await saldosAl(admin, hoy)
    const negativos = saldos.filter((s) => s.codigo.startsWith('1.1.1.') && s.saldo < -1)
    if (negativos.length) {
      h.push({ id: 'saldos_negativos', nivel: 'atencion', titulo: 'Cajas o bancos con saldo negativo', detalle: `${negativos.map((s) => `${s.nombre}: ${plata(s.saldo)}`).join(' · ')}. Suele faltar un depósito, una liquidación de tarjetas o un extracto por conciliar.`, href: '/contable/contabilidad/bancos', leccion: 'bancos' })
    }
  } catch {
    /* sin asientos todavía */
  }

  await admin.from('contable_corridas').insert({ tipo: 'control', resultado: { hallazgos: h }, hecho_por: opciones.usuario ?? null })
  return h
}

/** A quiénes les llegan los avisos contables: los que entran a lo contable y el contador */
export async function destinatariosContables(admin: SupabaseClient): Promise<string[]> {
  const [{ ids }, config] = await Promise.all([leerAcceso(admin), leerConfig(admin)])
  return [...new Set([...ids, ...config.contador_ids])]
}

export async function avisarContables(admin: SupabaseClient, payload: { title: string; body: string; url?: string }) {
  const ids = await destinatariosContables(admin)
  await Promise.allSettled(ids.map((id) => sendPushToUser(id, payload)))
}
