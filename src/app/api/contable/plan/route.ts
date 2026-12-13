import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { CLAVES_CUENTA, CODIGO, NORMAL_DE_TIPO, TIPOS_CUENTA, type PlanRespuesta, type TipoCuenta } from '@/lib/contable/plan'
import {
  MENSAJE_FALTA_PLAN, cuentasUsadas, faltaTablaPlan, guardarAjuste, leerCentros, leerClaves, leerCuentas, personasContables, sesionContable, soloContador,
} from '@/lib/contable/plan-servidor'

// ---------------------------------------------------------------------------
// /api/contable/plan — plan de cuentas, centros de costo y configuración
// ---------------------------------------------------------------------------
// GET: todo. POST (solo socios y contador), según la acción:
//   { accion: 'guardar_cuenta', id?, codigo, nombre, tipo, saldo_normal, imputable, centros, observaciones?, activa }
//   { accion: 'borrar_cuenta', id }                solo si no tiene asientos ni cuentas debajo
//   { accion: 'guardar_clave', clave, cuenta_id }  a qué cuenta va cada cosa de las reglas
//   { accion: 'guardar_centro', id, nombre, activo }
//   { accion: 'guardar_config', fecha_arranque, contador_ids? }   contador_ids: solo socios
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f-]{36}$/i
const texto = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max) || null

export async function GET() {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, config, esContador, esSocio } = auth.sesion
    const [cuentas, centros, claves, usadas, personas] = await Promise.all([
      leerCuentas(admin), leerCentros(admin), leerClaves(admin), cuentasUsadas(admin), personasContables(admin),
    ])
    const r: PlanRespuesta = { disponible: true, cuentas, centros, claves, config, esContador, esSocio, personas, usadas }
    return NextResponse.json(r)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_PLAN })
    console.error('[contable/plan]', err)
    return NextResponse.json({ error: 'No se pudo leer el plan de cuentas' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre: quien, esContador, esSocio, config } = auth.sesion
    if (!esContador) return soloContador()
    const b = (await request.json().catch(() => ({}))) as Record<string, unknown>
    let descripcion = ''

    if (b.accion === 'guardar_cuenta') {
      const id = typeof b.id === 'string' && UUID.test(b.id) ? b.id : null
      const codigo = String(b.codigo ?? '').trim()
      const nombre = texto(b.nombre, 200)
      const tipo = String(b.tipo) as TipoCuenta
      if (!CODIGO.test(codigo)) return NextResponse.json({ error: 'El código va con números separados por puntos (ej. 6.2.10)' }, { status: 400 })
      if (!nombre) return NextResponse.json({ error: 'Falta el nombre de la cuenta' }, { status: 400 })
      if (!(tipo in TIPOS_CUENTA)) return NextResponse.json({ error: 'Tipo de cuenta inválido' }, { status: 400 })
      const imputable = b.imputable === true
      const activa = b.activa !== false
      const saldo_normal = b.saldo_normal === 'D' || b.saldo_normal === 'H' ? b.saldo_normal : NORMAL_DE_TIPO[tipo]
      const centros = Array.isArray(b.centros) ? b.centros.filter((x): x is string => typeof x === 'string' && /^[a-z0-9_]{2,30}$/.test(x)) : []
      if (id && !imputable) {
        const usadas = await cuentasUsadas(admin)
        if (usadas.includes(id)) return NextResponse.json({ error: 'La cuenta ya tiene asientos: no puede dejar de ser imputable' }, { status: 409 })
      }
      const fila = {
        codigo, nombre, tipo, saldo_normal, imputable, activa, centros,
        nivel: imputable ? 4 : Math.min(codigo.split('.').length, 3),
        observaciones: texto(b.observaciones, 500),
        updated_by: userId, updated_at: new Date().toISOString(),
      }
      const { error } = id ? await admin.from('contable_cuentas').update(fila).eq('id', id) : await admin.from('contable_cuentas').insert(fila)
      if (error) {
        if ((error as { code?: string }).code === '23505') return NextResponse.json({ error: `Ya hay una cuenta con el código ${codigo}` }, { status: 409 })
        throw error
      }
      descripcion = `${id ? 'Editó' : 'Agregó'} la cuenta ${codigo} ${nombre}${activa ? '' : ' (dada de baja)'}`
    } else if (b.accion === 'borrar_cuenta') {
      const id = String(b.id ?? '')
      if (!UUID.test(id)) return NextResponse.json({ error: 'Cuenta inválida' }, { status: 400 })
      const [cuentas, usadas, claves] = await Promise.all([leerCuentas(admin), cuentasUsadas(admin), leerClaves(admin)])
      const c = cuentas.find((x) => x.id === id)
      if (!c) return NextResponse.json({ error: 'La cuenta no existe' }, { status: 404 })
      if (usadas.includes(id)) return NextResponse.json({ error: 'La cuenta tiene asientos: no se puede borrar. Dala de baja.' }, { status: 409 })
      if (cuentas.some((x) => x.codigo.startsWith(`${c.codigo}.`))) return NextResponse.json({ error: 'Tiene cuentas debajo: borralas o movelas primero' }, { status: 409 })
      const clave = Object.entries(claves).find(([, v]) => v === id)
      if (clave) return NextResponse.json({ error: `La usan las reglas automáticas («${CLAVES_CUENTA[clave[0] as keyof typeof CLAVES_CUENTA]}»): cambiá esa asignación primero` }, { status: 409 })
      const { error } = await admin.from('contable_cuentas').delete().eq('id', id)
      if (error) throw error
      descripcion = `Borró la cuenta ${c.codigo} ${c.nombre}`
    } else if (b.accion === 'guardar_clave') {
      const clave = String(b.clave ?? '')
      const cuentaId = String(b.cuenta_id ?? '')
      if (!(clave in CLAVES_CUENTA)) return NextResponse.json({ error: 'Clave inválida' }, { status: 400 })
      const { data: c } = await admin.from('contable_cuentas').select('codigo, nombre, imputable, activa').eq('id', cuentaId).maybeSingle()
      const cuenta = c as { codigo: string; nombre: string; imputable: boolean; activa: boolean } | null
      if (!cuenta?.imputable || !cuenta.activa) return NextResponse.json({ error: 'Elegí una cuenta imputable y activa' }, { status: 400 })
      const { error } = await admin.from('contable_mapeos').upsert({ tipo: 'cuenta', clave, cuenta_id: cuentaId, updated_by: userId, updated_at: new Date().toISOString() }, { onConflict: 'tipo,clave' })
      if (error) throw error
      descripcion = `«${CLAVES_CUENTA[clave as keyof typeof CLAVES_CUENTA]}» va a ${cuenta.codigo} ${cuenta.nombre}`
    } else if (b.accion === 'guardar_centro') {
      const id = String(b.id ?? '').trim()
      const nombre = texto(b.nombre, 60)
      if (!/^[a-z0-9_]{2,30}$/.test(id) || !nombre) return NextResponse.json({ error: 'Falta el nombre del centro de costo' }, { status: 400 })
      const { data: hay } = await admin.from('contable_centros_costo').select('orden').order('orden', { ascending: false }).limit(1)
      const orden = ((hay ?? [])[0] as { orden: number } | undefined)?.orden ?? 0
      const { data: existe } = await admin.from('contable_centros_costo').select('id').eq('id', id).maybeSingle()
      const { error } = existe
        ? await admin.from('contable_centros_costo').update({ nombre, activo: b.activo !== false }).eq('id', id)
        : await admin.from('contable_centros_costo').insert({ id, nombre, activo: b.activo !== false, orden: orden + 1 })
      if (error) throw error
      descripcion = `Centro de costo ${nombre}${b.activo === false ? ' (dado de baja)' : ''}`
    } else if (b.accion === 'guardar_config') {
      const fecha = String(b.fecha_arranque ?? '')
      if (!FECHA.test(fecha)) return NextResponse.json({ error: 'Fecha de arranque inválida' }, { status: 400 })
      let contadorIds = config.contador_ids
      if (Array.isArray(b.contador_ids)) {
        if (!esSocio) return NextResponse.json({ error: 'Quién es el contador lo eligen los socios' }, { status: 403 })
        contadorIds = b.contador_ids.filter((x): x is string => typeof x === 'string' && UUID.test(x))
      }
      await guardarAjuste(admin, 'contable_config', { fecha_arranque: fecha, contador_ids: contadorIds })
      descripcion = `Configuración contable: arranque ${fecha}, ${contadorIds.length} con permiso de contador`
    } else {
      return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
    }

    await logAudit(admin, { userId, userName: quien, action: `contable_plan_${String(b.accion)}`, module: 'contable', description: descripcion })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ error: MENSAJE_FALTA_PLAN }, { status: 409 })
    console.error('[contable/plan POST]', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
