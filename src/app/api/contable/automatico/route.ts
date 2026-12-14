import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { MENSAJE_FALTA_PLAN, faltaTablaPlan, leerCuentas, sesionContable } from '@/lib/contable/plan-servidor'
import { generarMes, hoyAR } from '@/lib/contable/generador'
import { correrControl } from '@/lib/contable/control'
import { sugerirReglas } from '@/lib/contable/ia-tareas'
import { iaDisponible } from '@/lib/contable/ia'
import type { Corrida, EstadoAutomatico, FaltaRegla, Hallazgo, Regla, ResumenGeneracion, TipoRegla } from '@/lib/contable/automatico'

// ---------------------------------------------------------------------------
// /api/contable/automatico — lo que corre solo y lo que se le enseña
// ---------------------------------------------------------------------------
// GET: reglas, lo que falta enseñar, última generación y último control.
// POST, según la acción (los que entran a lo contable):
//   { accion: 'generar', periodo: 'AAAA-MM' }       genera o regenera el mes
//   { accion: 'control' }                           corre el control ahora
//   { accion: 'guardar_reglas', reglas: [{ tipo, clave, cuenta_id, ignorar, centro_costo?, nota? }], aprendida? }
//   { accion: 'borrar_regla', tipo, clave }
//   { accion: 'sugerir' }                           la IA propone las que faltan
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const TIPOS: TipoRegla[] = ['medio_pago', 'categoria_gasto', 'cuit_proveedor', 'concepto_banco']
const PERIODO = /^\d{4}-(0[1-9]|1[0-2])$/
const UUID = /^[0-9a-f-]{36}$/i

async function ultima(admin: Parameters<typeof correrControl>[0], tipo: string): Promise<Corrida | null> {
  const { data } = await admin.from('contable_corridas').select('id, tipo, periodo, resultado, created_at, hecho_por').eq('tipo', tipo).order('created_at', { ascending: false }).limit(1).maybeSingle()
  return (data as Corrida | null) ?? null
}

async function leerReglasLista(admin: Parameters<typeof correrControl>[0]): Promise<Regla[]> {
  const { data, error } = await admin.from('contable_mapeos').select('tipo, clave, cuenta_id, centro_costo, ignorar, origen, veces, nota, updated_at').neq('tipo', 'cuenta').order('tipo').order('clave')
  if (error) throw error
  return (data ?? []) as Regla[]
}

/** Lo que falta enseñar: lo de las últimas generaciones que sigue sin regla */
async function faltantes(admin: Parameters<typeof correrControl>[0], reglas: Regla[]): Promise<FaltaRegla[]> {
  const { data } = await admin.from('contable_corridas').select('resultado').eq('tipo', 'generar').order('created_at', { ascending: false }).limit(6)
  const hay = new Set(reglas.map((r) => `${r.tipo}|${r.clave}`))
  const m = new Map<string, FaltaRegla>()
  for (const c of (data ?? []) as { resultado: ResumenGeneracion }[]) {
    for (const f of c.resultado.faltan ?? []) {
      const k = `${f.tipo}|${f.clave}`
      if (hay.has(k) || m.has(k)) continue
      m.set(k, f)
    }
  }
  // Los pagos de Cuentas corrientes sin banco no se enseñan con una regla: se completan en su pantalla
  return [...m.values()].filter((f) => !f.clave.startsWith('cuentas_corrientes:')).sort((a, b) => b.importe - a.importe)
}

export async function GET() {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, esContador } = auth.sesion
    const reglas = await leerReglasLista(admin)
    const [faltan, gen, control, { count }] = await Promise.all([
      faltantes(admin, reglas),
      ultima(admin, 'generar'),
      ultima(admin, 'control'),
      admin.from('contable_sin_imputar').select('id', { count: 'exact', head: true }),
    ])
    const respuesta: EstadoAutomatico = {
      disponible: true,
      reglas,
      faltan,
      ultimaGeneracion: gen,
      ultimoControl: control ? { ...control, hallazgos: ((control.resultado as { hallazgos?: Hallazgo[] }).hallazgos ?? []) } : null,
      sinImputar: count ?? 0,
      esContador,
    }
    return NextResponse.json(respuesta)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: `${MENSAJE_FALTA_PLAN} Y también 20261226_contable_automatico.sql.` })
    console.error('[contable/automatico] GET', err)
    return NextResponse.json({ error: 'No se pudo leer' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre } = auth.sesion
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

    switch (b.accion) {
      case 'generar': {
        const periodo = String(b.periodo ?? '')
        if (!PERIODO.test(periodo) || periodo > hoyAR().slice(0, 7)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
        const resumen = await generarMes(admin, periodo, { usuario: userId })
        await logAudit(admin, { userId, userName: nombre, action: 'contable_generar_mes', module: 'contable', description: `Generó los asientos automáticos de ${periodo}: ${resumen.grabados} grabados, ${resumen.sinImputar} sin imputar` })
        return NextResponse.json({ ok: true, resumen })
      }
      case 'control': {
        const hallazgos = await correrControl(admin, { usuario: userId })
        return NextResponse.json({ ok: true, hallazgos })
      }
      case 'guardar_reglas': {
        const lista = Array.isArray(b.reglas) ? (b.reglas as Record<string, unknown>[]) : []
        if (!lista.length || lista.length > 200) return NextResponse.json({ error: 'No hay reglas para guardar' }, { status: 400 })
        const cuentas = new Map((await leerCuentas(admin)).map((c) => [c.id, c]))
        const filas = []
        for (const r of lista) {
          const tipo = r.tipo as TipoRegla
          const clave = String(r.clave ?? '').trim().slice(0, 120)
          const ignorar = r.ignorar === true
          const cuenta_id = ignorar ? null : String(r.cuenta_id ?? '')
          if (!TIPOS.includes(tipo) || !clave) return NextResponse.json({ error: 'Regla inválida' }, { status: 400 })
          if (!ignorar) {
            const c = cuenta_id && UUID.test(cuenta_id) ? cuentas.get(cuenta_id) : null
            if (!c || !c.imputable || !c.activa) return NextResponse.json({ error: `«${clave}»: elegí una cuenta imputable` }, { status: 400 })
          }
          filas.push({
            tipo,
            clave,
            cuenta_id,
            ignorar,
            centro_costo: typeof r.centro_costo === 'string' && r.centro_costo ? r.centro_costo : null,
            nota: typeof r.nota === 'string' ? r.nota.slice(0, 300) || null : null,
            origen: b.aprendida ? 'aprendido' : 'manual',
            updated_by: userId,
            updated_at: new Date().toISOString(),
          })
        }
        const { error } = await admin.from('contable_mapeos').upsert(filas, { onConflict: 'tipo,clave' })
        if (error) throw error
        await logAudit(admin, { userId, userName: nombre, action: 'contable_reglas', module: 'contable', description: `Enseñó ${filas.length} regla${filas.length === 1 ? '' : 's'}: ${filas.map((f) => `${f.tipo} «${f.clave}» → ${f.ignorar ? 'ignorar' : cuentas.get(f.cuenta_id!)?.codigo}`).join('; ').slice(0, 900)}` })
        return NextResponse.json({ ok: true })
      }
      case 'borrar_regla': {
        const tipo = b.tipo as TipoRegla
        const clave = String(b.clave ?? '')
        if (!TIPOS.includes(tipo) || !clave) return NextResponse.json({ error: 'Regla inválida' }, { status: 400 })
        const { error } = await admin.from('contable_mapeos').delete().eq('tipo', tipo).eq('clave', clave)
        if (error) throw error
        await logAudit(admin, { userId, userName: nombre, action: 'contable_reglas', module: 'contable', description: `Borró la regla ${tipo} «${clave}»` })
        return NextResponse.json({ ok: true })
      }
      case 'sugerir': {
        if (!iaDisponible()) return NextResponse.json({ error: 'La IA no está configurada en el servidor' }, { status: 503 })
        const reglas = await leerReglasLista(admin)
        const faltan = (await faltantes(admin, reglas)).slice(0, 80)
        if (!faltan.length) return NextResponse.json({ ok: true, sugerencias: {} })
        const cuentas = await leerCuentas(admin)
        const codigo = new Map(cuentas.map((c) => [c.id, `${c.codigo} ${c.nombre}`]))
        const ejemplos = reglas.filter((r) => r.origen !== 'sugerido' || r.veces > 0).map((r) => ({ tipo: r.tipo, clave: r.clave, cuenta: r.ignorar ? 'ignorar' : codigo.get(r.cuenta_id ?? '') ?? '?' }))
        const sug = await sugerirReglas(cuentas, faltan, ejemplos)
        return NextResponse.json({ ok: true, sugerencias: Object.fromEntries(sug) })
      }
      default:
        return NextResponse.json({ error: 'Acción desconocida' }, { status: 400 })
    }
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ error: 'Falta correr la migración 20261226_contable_automatico.sql' }, { status: 503 })
    console.error('[contable/automatico] POST', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo hacer' }, { status: 500 })
  }
}
