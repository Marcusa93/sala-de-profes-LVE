import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAudit } from '@/lib/audit'
import { nombrePeriodo } from '@/lib/iva/reglas'
import { actualizarPares, armarPeriodo, faltaTablaIva, sesionIva } from '@/lib/iva/servidor'

// ---------------------------------------------------------------------------
// /api/iva/comprobantes/[id]
//   PATCH { accion }
//     'excluir'     → sacarlo del libro (queda fijado así)
//     'incluir'     → volverlo al libro (si estaba en par, el otro también)
//     'emparejar'   → { con: id } NC + factura que se anulan entre sí: salen los dos
//     'automatico'  → que lo vuelva a decidir la app (él y su par)
//   DELETE → borrar un comprobante cargado a mano
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i

type Fila = { id: string; periodo: string; libro: string; origen: string; excluido: string | null; par_id: string | null; tipo_desc: string | null; punto_venta: number; numero: number; denominacion: string | null; doc_nro: string }

async function leer(admin: SupabaseClient, id: string): Promise<Fila | null> {
  const { data, error } = await admin.from('iva_comprobantes').select('id, periodo, libro, origen, excluido, par_id, tipo_desc, punto_venta, numero, denominacion, doc_nro').eq('id', id).maybeSingle()
  if (error) throw error
  return (data as Fila | null) ?? null
}

const nombreDe = (f: Fila) => `${f.tipo_desc ?? 'Comprobante'} ${f.punto_venta}-${f.numero}${f.denominacion ? ` de ${f.denominacion}` : ''}`

export async function PATCH(request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Comprobante inválido' }, { status: 400 })
    const b = (await request.json().catch(() => null)) as { accion?: unknown; con?: unknown } | null
    const accion = String(b?.accion ?? '')
    const admin = auth.sesion.admin
    let fila: Fila | null
    try {
      fila = await leer(admin, id)
    } catch (err) {
      if (faltaTablaIva(err)) return NextResponse.json({ error: 'Falta la migración del IVA' }, { status: 503 })
      throw err
    }
    if (!fila) return NextResponse.json({ error: 'No existe ese comprobante' }, { status: 404 })
    const periodo = String(fila.periodo).slice(0, 7)
    const ahora = new Date().toISOString()
    const upd = (ids: string[], v: Record<string, unknown>) => admin.from('iva_comprobantes').update({ ...v, updated_at: ahora }).in('id', ids)
    let descripcion = ''

    if (accion === 'excluir') {
      if (fila.excluido === 'par') return NextResponse.json({ error: 'Está en un par: primero marcá que no es par' }, { status: 400 })
      const { error } = await upd([id], { excluido: 'manual', par_id: null, fijado: true })
      if (error) throw error
      descripcion = `Sacó del libro ${nombreDe(fila)}`
    } else if (accion === 'incluir') {
      const ids = fila.par_id ? [id, fila.par_id] : [id]
      const { error } = await upd(ids, { excluido: null, par_id: null, fijado: true })
      if (error) throw error
      descripcion = fila.par_id ? `Marcó que no es un par: ${nombreDe(fila)} y su NC vuelven al libro` : `Volvió al libro ${nombreDe(fila)}`
    } else if (accion === 'emparejar') {
      const con = String(b?.con ?? '')
      if (!UUID.test(con) || con === id) return NextResponse.json({ error: 'Falta el otro comprobante del par' }, { status: 400 })
      const otro = await leer(admin, con)
      if (!otro || otro.periodo !== fila.periodo || otro.libro !== 'compras' || fila.libro !== 'compras') {
        return NextResponse.json({ error: 'Los dos tienen que ser compras del mismo mes' }, { status: 400 })
      }
      if (otro.doc_nro !== fila.doc_nro) return NextResponse.json({ error: 'Los dos tienen que ser del mismo proveedor' }, { status: 400 })
      if (fila.excluido || otro.excluido) return NextResponse.json({ error: 'Alguno de los dos ya está fuera del libro' }, { status: 400 })
      const r1 = await upd([id], { excluido: 'par', par_id: con, fijado: true })
      if (r1.error) throw r1.error
      const r2 = await upd([con], { excluido: 'par', par_id: id, fijado: true })
      if (r2.error) throw r2.error
      descripcion = `Marcó como par (se anulan entre sí) ${nombreDe(fila)} y ${nombreDe(otro)}`
    } else if (accion === 'automatico') {
      const ids = fila.par_id ? [id, fila.par_id] : [id]
      const { error } = await upd(ids, { excluido: null, par_id: null, fijado: false })
      if (error) throw error
      await actualizarPares(admin, periodo)
      descripcion = `Devolvió a la detección automática ${nombreDe(fila)}`
    } else {
      return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
    }

    await logAudit(admin, {
      userId: auth.sesion.userId,
      userName: auth.sesion.nombre,
      action: `iva_${accion}`,
      module: 'contable',
      entityType: 'iva_comprobante',
      entityId: id,
      description: `${descripcion} (${nombrePeriodo(periodo)})`,
    })
    return NextResponse.json(await armarPeriodo(admin, periodo, true))
  } catch (err) {
    console.error('[iva/comprobante PATCH]', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}

export async function DELETE(_request: Request, { params }: { params: Promise<{ id: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { id } = await params
    if (!UUID.test(id)) return NextResponse.json({ error: 'Comprobante inválido' }, { status: 400 })
    const admin = auth.sesion.admin
    const fila = await leer(admin, id)
    if (!fila) return NextResponse.json({ error: 'No existe ese comprobante' }, { status: 404 })
    if (fila.origen !== 'manual') return NextResponse.json({ error: 'Solo se borran los cargados a mano. Los de ARCA se sacan del libro.' }, { status: 400 })
    const { error } = await admin.from('iva_comprobantes').delete().eq('id', id)
    if (error) throw error
    const periodo = String(fila.periodo).slice(0, 7)
    await logAudit(admin, {
      userId: auth.sesion.userId,
      userName: auth.sesion.nombre,
      action: 'iva_borrar_manual',
      module: 'contable',
      entityType: 'iva_comprobante',
      entityId: id,
      description: `Borró ${nombreDe(fila)}, cargado a mano (${nombrePeriodo(periodo)})`,
    })
    return NextResponse.json(await armarPeriodo(admin, periodo, true))
  } catch (err) {
    console.error('[iva/comprobante DELETE]', err)
    return NextResponse.json({ error: 'No se pudo borrar' }, { status: 500 })
  }
}
