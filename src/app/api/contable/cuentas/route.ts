import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAudit } from '@/lib/audit'
import { MEDIOS, esCheque, type MedioPago } from '@/lib/contable/cuentas'
import { numeroCheque } from '@/lib/contable/cheques'
import { MENSAJE_FALTA_CHEQUES, MENSAJE_FALTA_TABLA_CUENTAS, armarCuentasCorrientes, faltaColumna } from '@/lib/contable/cuentas-servidor'
import { MENSAJE_FALTA_TABLA, faltaTablaIva, plata, sesionIva } from '@/lib/iva/servidor'

// ---------------------------------------------------------------------------
// /api/contable/cuentas — cuentas corrientes de proveedores
// ---------------------------------------------------------------------------
// GET: la lista. POST, según la acción:
//   { accion: 'guardar', cuit, nombre, saldo_inicial?, saldo_al?, en_cuenta_corriente?, nota? }
//   { accion: 'vincular', cuit, nombre, clave }      proveedor de Fudo ('local:id') → este CUIT
//   { accion: 'desvincular', cuit, clave }           ese proveedor de Fudo no es este CUIT
//   { accion: 'movimiento', cuit, nombre, tipo: 'pago'|'ajuste', fecha, importe, medio?, cuenta?, numero?, fecha_cobro?, nota? }
//   { accion: 'borrar_movimiento', id }
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const CLAVE_FUDO = /^(santa_fe|la_24):\d{1,12}$/
const UUID = /^[0-9a-f-]{36}$/i
const texto = (v: unknown, max: number) => String(v ?? '').trim().slice(0, max) || null
const fechaHoy = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
const pesos = (n: number) => `$${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export async function GET() {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    return NextResponse.json(await armarCuentasCorrientes(auth.sesion.admin))
  } catch (err) {
    if (faltaTablaIva(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_TABLA })
    console.error('[contable/cuentas]', err)
    return NextResponse.json({ error: 'No se pudieron armar las cuentas corrientes' }, { status: 500 })
  }
}

type Fila = { cuit: string; nombre: string; saldo_al: string; fudo_vinculados: string[]; fudo_excluidos: string[] }

/** La fila del proveedor; si no está, se crea (en cuenta corriente) */
async function asegurar(admin: SupabaseClient, cuit: string, nombre: string | null, userId: string): Promise<Fila> {
  const leer = () => admin.from('contable_proveedores').select('cuit, nombre, saldo_al, fudo_vinculados, fudo_excluidos').eq('cuit', cuit).maybeSingle()
  const { data, error } = await leer()
  if (error) throw error
  if (data) return { ...(data as Fila), saldo_al: String((data as Fila).saldo_al).slice(0, 10) }
  const ins = await admin.from('contable_proveedores').insert({ cuit, nombre: nombre ?? cuit, updated_by: userId })
  if (ins.error && (ins.error as { code?: string }).code !== '23505') throw ins.error
  const otra = await leer()
  if (otra.error || !otra.data) throw otra.error ?? new Error('No se pudo crear el proveedor')
  return { ...(otra.data as Fila), saldo_al: String((otra.data as Fila).saldo_al).slice(0, 10) }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { admin, userId, nombre: quien } = auth.sesion
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    const cuit = String(b.cuit ?? '').replace(/\D/g, '')
    const nombre = texto(b.nombre, 200)
    const necesitaCuit = b.accion !== 'borrar_movimiento'
    if (necesitaCuit && cuit.length !== 11) return NextResponse.json({ error: 'El CUIT tiene que tener 11 números' }, { status: 400 })
    let descripcion = ''
    let aviso: string | null = null

    switch (b.accion) {
      case 'guardar': {
        const fila = await asegurar(admin, cuit, nombre, userId)
        const cambios: Record<string, unknown> = { updated_by: userId, updated_at: new Date().toISOString() }
        if ('nombre' in b && nombre) cambios.nombre = nombre
        if ('saldo_inicial' in b) {
          if (b.saldo_inicial === null || b.saldo_inicial === '') cambios.saldo_inicial = null
          else {
            const n = Number(b.saldo_inicial)
            if (!Number.isFinite(n) || Math.abs(n) > 1e12) return NextResponse.json({ error: 'El saldo no es un número válido' }, { status: 400 })
            cambios.saldo_inicial = Math.round(n * 100) / 100
          }
        }
        if ('saldo_al' in b) {
          const f = String(b.saldo_al ?? '')
          if (!FECHA.test(f) || f < '2020-01-01' || f > fechaHoy()) return NextResponse.json({ error: 'Fecha del saldo inválida' }, { status: 400 })
          cambios.saldo_al = f
        }
        if ('en_cuenta_corriente' in b) cambios.en_cuenta_corriente = b.en_cuenta_corriente === true
        if ('nota' in b) cambios.nota = texto(b.nota, 500)
        const { error } = await admin.from('contable_proveedores').update(cambios).eq('cuit', cuit)
        if (error) throw error
        const partes = [
          'saldo_inicial' in cambios ? `saldo ${cambios.saldo_inicial == null ? 'sin cargar' : pesos(Number(cambios.saldo_inicial))} al ${String(cambios.saldo_al ?? fila.saldo_al)}` : null,
          'en_cuenta_corriente' in cambios ? (cambios.en_cuenta_corriente ? 'en cuenta corriente' : 'fuera de cuenta corriente') : null,
          'nota' in cambios ? 'nota' : null,
        ].filter(Boolean)
        descripcion = `Cuenta corriente de ${fila.nombre} (${cuit}): ${partes.join(', ') || 'datos'}`
        break
      }
      case 'vincular':
      case 'desvincular': {
        const clave = String(b.clave ?? '')
        if (!CLAVE_FUDO.test(clave)) return NextResponse.json({ error: 'Proveedor de Fudo inválido' }, { status: 400 })
        const fila = await asegurar(admin, cuit, nombre, userId)
        if (b.accion === 'vincular') {
          // Un proveedor de Fudo va con un solo CUIT: se saca de los demás
          const { data: otros, error: e1 } = await admin.from('contable_proveedores').select('cuit, fudo_vinculados').contains('fudo_vinculados', [clave]).neq('cuit', cuit)
          if (e1) throw e1
          for (const o of (otros ?? []) as { cuit: string; fudo_vinculados: string[] }[]) {
            const r = await admin.from('contable_proveedores').update({ fudo_vinculados: o.fudo_vinculados.filter((x) => x !== clave) }).eq('cuit', o.cuit)
            if (r.error) throw r.error
          }
        }
        const vinculados = b.accion === 'vincular' ? [...new Set([...fila.fudo_vinculados, clave])] : fila.fudo_vinculados.filter((x) => x !== clave)
        const excluidos = b.accion === 'vincular' ? fila.fudo_excluidos.filter((x) => x !== clave) : [...new Set([...fila.fudo_excluidos, clave])]
        const { error } = await admin.from('contable_proveedores').update({ fudo_vinculados: vinculados, fudo_excluidos: excluidos, updated_by: userId, updated_at: new Date().toISOString() }).eq('cuit', cuit)
        if (error) throw error
        descripcion = `${b.accion === 'vincular' ? 'Unió' : 'Separó'} el proveedor de Fudo ${clave} ${b.accion === 'vincular' ? 'con' : 'de'} ${fila.nombre} (${cuit})`
        break
      }
      case 'movimiento': {
        const tipo = b.tipo === 'ajuste' ? 'ajuste' : b.tipo === 'pago' ? 'pago' : null
        if (!tipo) return NextResponse.json({ error: 'Tipo inválido' }, { status: 400 })
        const fecha = String(b.fecha ?? '')
        if (!FECHA.test(fecha) || fecha > fechaHoy()) return NextResponse.json({ error: 'La fecha tiene que ser de hoy o de antes' }, { status: 400 })
        const importe = tipo === 'pago' ? plata(b.importe) : Number(b.importe)
        if (importe == null || !Number.isFinite(importe) || importe === 0 || Math.abs(importe) > 1e12) {
          return NextResponse.json({ error: tipo === 'pago' ? 'El importe tiene que ser mayor que 0' : 'El ajuste no puede ser 0' }, { status: 400 })
        }
        const medio = b.medio == null || b.medio === '' ? null : String(b.medio)
        if (medio && !(medio in MEDIOS)) return NextResponse.json({ error: 'Medio inválido' }, { status: 400 })
        const cheque = tipo === 'pago' && esCheque(medio)
        const cuenta = texto(b.cuenta, 60)
        const numero = texto(b.numero, 60)
        // Un cheque al día se cobra desde el mismo día en que se da
        const fechaCobro = b.fecha_cobro ? String(b.fecha_cobro) : cheque ? fecha : null
        if (fechaCobro && !FECHA.test(fechaCobro)) return NextResponse.json({ error: 'Fecha de cobro inválida' }, { status: 400 })
        if (cheque) {
          if (!numero) return NextResponse.json({ error: 'Poné el número del cheque' }, { status: 400 })
          if (!cuenta) return NextResponse.json({ error: 'Elegí el banco del cheque' }, { status: 400 })
          const maxCobro = new Date(Date.parse(`${fecha}T12:00:00Z`) + 366 * 86_400_000).toISOString().slice(0, 10)
          if (fechaCobro! < fecha || fechaCobro! > maxCobro) return NextResponse.json({ error: 'La fecha de cobro tiene que ser desde el día que se dio el cheque y hasta un año después' }, { status: 400 })
          // El mismo número del mismo banco no puede estar dos veces (salvo que uno se haya anulado)
          const { data: otros, error: e1 } = await admin.from('contable_movimientos').select('numero, cuenta, cheque_estado').in('medio', ['cheque', 'echeq'])
          if (e1) throw e1
          const repetido = ((otros ?? []) as { numero: string | null; cuenta: string | null; cheque_estado: string | null }[]).some(
            (o) => o.cheque_estado !== 'anulado' && numeroCheque(o.numero) === numeroCheque(numero) && (o.cuenta ?? '').toLowerCase() === cuenta.toLowerCase(),
          )
          if (repetido) return NextResponse.json({ error: `Ya está cargado el cheque N° ${numero} de ${cuenta}` }, { status: 409 })
        }
        const fila = await asegurar(admin, cuit, nombre, userId)
        const alSaldo = `${fila.saldo_al.slice(8, 10)}/${fila.saldo_al.slice(5, 7)}`
        if (fecha <= fila.saldo_al) {
          // Los cheques de antes se cargan igual: son para el control del banco, no para la cuenta
          if (!cheque) return NextResponse.json({ error: `Eso ya está dentro del saldo al ${alSaldo}: la fecha tiene que ser posterior` }, { status: 400 })
          aviso = `Es de antes del ${alSaldo}: ya está dentro del saldo de ${fila.nombre}, así que solo cuenta para el control de cheques`
        }
        const { error } = await admin.from('contable_movimientos').insert({
          cuit,
          tipo,
          fecha,
          importe: Math.round(importe * 100) / 100,
          medio: medio as MedioPago | null,
          cuenta,
          numero,
          fecha_cobro: fechaCobro,
          nota: texto(b.nota, 300),
          creado_por: userId,
          ...(cheque ? { cheque_estado: 'pendiente' } : {}),
        })
        if (error) throw error
        descripcion = cheque
          ? `Cargó el ${MEDIOS[medio as MedioPago].toLowerCase()} N° ${numero} de ${cuenta} por ${pesos(importe)} a ${fila.nombre} (${cuit}), dado el ${fecha}, se cobra desde el ${fechaCobro}`
          : `Cargó ${tipo === 'pago' ? 'un pago' : 'un ajuste'} de ${pesos(importe)} a ${fila.nombre} (${cuit}) del ${fecha}${medio ? ` (${MEDIOS[medio as MedioPago]})` : ''}`
        break
      }
      case 'borrar_movimiento': {
        const id = String(b.id ?? '')
        if (!UUID.test(id)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
        // Los pagos de una orden de pago se deshacen desde la orden (sin la migración, no hay)
        const orden = await admin.from('contable_movimientos').select('orden_id').eq('id', id).maybeSingle()
        if (orden.error && !faltaColumna(orden.error)) throw orden.error
        if ((orden.data as { orden_id?: string | null } | null)?.orden_id) {
          return NextResponse.json({ error: 'Es un pago de una orden de pago: se deshace desde la orden' }, { status: 400 })
        }
        const { data, error } = await admin.from('contable_movimientos').delete().eq('id', id).select('cuit, tipo, fecha, importe').maybeSingle()
        if (error) throw error
        if (!data) return NextResponse.json({ error: 'Ese movimiento ya no estaba' }, { status: 404 })
        const d = data as { cuit: string; tipo: string; fecha: string; importe: number }
        descripcion = `Borró ${d.tipo === 'pago' ? 'un pago' : 'un ajuste'} de ${pesos(Number(d.importe))} del ${d.fecha} (CUIT ${d.cuit})`
        break
      }
      default:
        return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
    }

    await logAudit(admin, {
      userId,
      userName: quien,
      action: `cuenta_corriente_${String(b.accion)}`,
      module: 'contable',
      entityType: 'contable_proveedor',
      entityId: cuit || undefined,
      description: descripcion,
    })
    return NextResponse.json({ ok: true, aviso })
  } catch (err) {
    if (faltaTablaIva(err)) return NextResponse.json({ error: MENSAJE_FALTA_TABLA_CUENTAS }, { status: 503 })
    if (faltaColumna(err)) return NextResponse.json({ error: MENSAJE_FALTA_CHEQUES }, { status: 503 })
    console.error('[contable/cuentas POST]', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
