import type { SupabaseClient } from '@supabase/supabase-js'
import { sendPushToUser } from '@/lib/push/send'
import { hoyAR } from './generador'
import { cargarPlan, leerAsientos, leerConfig } from './plan-servidor'
import { estadoResultados, mesAnterior, resultadosEnTexto, saldosAl, ultimoDiaMes } from './reportes'
import { pasosCierre } from './cierre-servidor'
import { proximosVencimientos } from './vencimientos-servidor'
import { redactarInformeIA } from './ia-tareas'
import { iaDisponible } from './ia'
import { ORIGENES } from './plan'

// ---------------------------------------------------------------------------
// Informe mensual y datos para «Preguntale al contable»
// ---------------------------------------------------------------------------

const plata = (n: number) => `$ ${Math.round(n).toLocaleString('es-AR')}`

/** Arma (y guarda) el informe del mes. Si avisar, manda el aviso a socios y contador. */
export async function generarInforme(admin: SupabaseClient, periodo: string, opciones: { avisar?: boolean } = {}) {
  const desde = `${periodo}-01`
  const hasta = ultimoDiaMes(periodo)
  const ant = mesAnterior(periodo)
  const plan = await cargarPlan(admin)
  const { data: centros } = await admin.from('contable_centros_costo').select('id, nombre')
  const datos = { cuentas: plan.cuentas, centros: (centros ?? []) as { id: string; nombre: string }[] }
  const [actual, anterior, pasos] = await Promise.all([
    estadoResultados(admin, desde, hasta, datos),
    estadoResultados(admin, `${ant}-01`, ultimoDiaMes(ant), datos),
    pasosCierre(admin, periodo),
  ])
  const pendientes = pasos.filter((p) => !p.ok && p.id !== 'terminado').map((p) => `- ${p.titulo}: ${p.detalle}`)
  const texto = [
    `MES: ${periodo}`,
    resultadosEnTexto(actual),
    '',
    `MES ANTERIOR (${ant}):`,
    resultadosEnTexto(anterior),
    '',
    'PENDIENTES DEL CIERRE:',
    ...(pendientes.length ? pendientes : ['- Nada']),
  ].join('\n')

  let informe = ''
  let modelo: string | null = null
  if (iaDisponible() && actual.ingresos.length) {
    try {
      const r = await redactarInformeIA(texto)
      informe = r.texto
      modelo = r.modelo
    } catch (err) {
      console.error('[contable/informe] la IA no respondió:', err instanceof Error ? err.message : err)
    }
  }
  if (!informe) {
    const r = actual.resultado
    informe = actual.ingresos.length
      ? [
        `Resultado del mes: ${plata(r.total ?? 0)}.`,
        ...actual.centros.filter((c) => r[c.id] != null).map((c) => `- ${c.nombre}: ${plata(r[c.id])}`),
        `Ventas: ${plata(actual.totalIngresos.total ?? 0)} (mes anterior ${plata(anterior.totalIngresos.total ?? 0)}).`,
        `Gastos: ${plata(actual.totalGastos.total ?? 0)}. Costo de ventas: ${plata(actual.totalCostos.total ?? 0)}.`,
        ...(pendientes.length ? ['Pendientes:', ...pendientes] : []),
      ].join('\n')
      : 'Todavía no hay asientos de este mes.'
  }
  await admin.from('contable_informes').upsert({ periodo: desde, texto: informe, datos: { pendientes }, modelo, created_at: new Date().toISOString() }, { onConflict: 'periodo' })
  await admin.from('contable_corridas').insert({ tipo: 'informe', periodo: desde, resultado: { modelo, caracteres: informe.length } })

  if (opciones.avisar) {
    // Informe con resultados: solo socios y contador (como los avisos de ventas)
    const config = await leerConfig(admin)
    const { data: socios } = await admin.from('profiles').select('id').eq('role', 'socio').eq('is_active', true)
    const ids = new Set([...((socios ?? []) as { id: string }[]).map((s) => s.id), ...config.contador_ids])
    const mes = `${periodo.slice(5, 7)}/${periodo.slice(0, 4)}`
    await Promise.allSettled([...ids].map((id) => sendPushToUser(id, { title: `Informe contable de ${mes}`, body: informe.split('\n')[0].slice(0, 140), url: `/contable/contabilidad/informe?periodo=${periodo}` })))
  }
  return { informe, modelo, actual, anterior }
}

/** Lo que sabe el contador virtual para responder: números ya calculados */
export async function contextoPregunta(admin: SupabaseClient, pregunta: string): Promise<string> {
  const hoy = hoyAR()
  const mes = hoy.slice(0, 7)
  const ant = mesAnterior(mes)
  const plan = await cargarPlan(admin)
  const { data: centros } = await admin.from('contable_centros_costo').select('id, nombre')
  const datos = { cuentas: plan.cuentas, centros: (centros ?? []) as { id: string; nombre: string }[] }
  const config = await leerConfig(admin)
  const [actual, anterior, saldos, venc, sinImp] = await Promise.all([
    estadoResultados(admin, `${mes}-01`, hoy, datos),
    estadoResultados(admin, `${ant}-01`, ultimoDiaMes(ant), datos),
    saldosAl(admin, hoy),
    proximosVencimientos(admin, 30).catch(() => []),
    admin.from('contable_sin_imputar').select('motivo').limit(200),
  ])

  // Deuda con proveedores por subcuenta (CUIT o nombre)
  const prov = plan.claves.proveedores
  const deuda = new Map<string, number>()
  if (prov) {
    for (let i = 0; ; i += 1000) {
      const { data } = await admin.from('contable_asiento_lineas').select('subcuenta, debe, haber, detalle').eq('cuenta_id', prov).order('id').range(i, i + 999)
      for (const l of (data ?? []) as { subcuenta: string | null; debe: number; haber: number; detalle: string | null }[]) {
        const k = l.subcuenta ?? 'Sin identificar'
        deuda.set(k, (deuda.get(k) ?? 0) + Number(l.haber) - Number(l.debe))
      }
      if ((data ?? []).length < 1000) break
    }
  }
  const topDeuda = [...deuda].filter(([, v]) => Math.abs(v) > 1).sort((a, b) => b[1] - a[1]).slice(0, 15)

  // Si pregunta por un asiento puntual, se agrega
  let asientoTxt = ''
  const n = /asiento\s*(?:n[°ºo.]?\s*)?(\d{1,7})/i.exec(pregunta)?.[1]
  if (n) {
    const { data } = await admin.from('contable_asientos').select('fecha, origen').eq('numero', Number(n)).maybeSingle()
    if (data) {
      const a = (await leerAsientos(admin, { desde: (data as { fecha: string }).fecha, hasta: (data as { fecha: string }).fecha })).find((x) => x.numero === Number(n))
      if (a) asientoTxt = `\nASIENTO ${a.numero} (${a.fecha}, ${ORIGENES[a.origen] ?? a.origen}): ${a.descripcion}\n${a.lineas.map((l) => `  ${l.debe ? 'Debe' : 'Haber'} ${l.codigo} ${l.nombre} ${l.debe || l.haber}${l.subcuenta ? ` [${l.subcuenta}]` : ''}${l.detalle ? ` (${l.detalle})` : ''}`).join('\n')}`
    }
  }

  const motivos = new Map<string, number>()
  for (const s of (sinImp.data ?? []) as { motivo: string }[]) motivos.set(s.motivo, (motivos.get(s.motivo) ?? 0) + 1)

  return [
    `Hoy: ${hoy}. Fecha de arranque de la contabilidad: ${config.fecha_arranque}.`,
    '',
    `ESTE MES (${mes}, hasta hoy):`,
    resultadosEnTexto(actual),
    '',
    `MES ANTERIOR (${ant}):`,
    resultadosEnTexto(anterior),
    '',
    'SALDOS AL DÍA DE HOY (activo y pasivo):',
    ...saldos.filter((s) => /^[12]\./.test(s.codigo)).map((s) => `  ${s.codigo} ${s.nombre}: ${s.saldo.toFixed(0)}`),
    '',
    'DEUDA CON PROVEEDORES POR CUIT O NOMBRE (las 15 mayores):',
    ...(topDeuda.length ? topDeuda.map(([k, v]) => `  ${k}: ${v.toFixed(0)}`) : ['  (sin datos)']),
    '',
    'VENCIMIENTOS (30 días):',
    ...(venc.length ? venc.map((v) => `  ${v.fecha} ${v.titulo}${v.monto ? ` ${v.monto.toFixed(0)}` : ''}`) : ['  (ninguno cargado)']),
    '',
    `SIN IMPUTAR: ${(sinImp.data ?? []).length}`,
    ...[...motivos].slice(0, 8).map(([m, c]) => `  ${c} × ${m}`),
    asientoTxt,
  ].join('\n')
}
