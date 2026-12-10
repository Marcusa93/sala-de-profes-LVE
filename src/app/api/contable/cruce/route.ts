import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { logAudit } from '@/lib/audit'
import { NOMBRE_LOCAL, type LocalFudo } from '@/lib/contable/cruce'
import { faltaTablaIva, sesionIva } from '@/lib/iva/servidor'

// ---------------------------------------------------------------------------
// POST /api/contable/cruce — lo que decide una persona en el cruce con Fudo
// ---------------------------------------------------------------------------
// Body, según la acción:
//   { accion: 'unir', comprobante_id, gastos: [{ local, id }] }     es esta compra
//   { accion: 'no_unir', comprobante_id, gastos: [{ local, id }] }  no es (no se sugiere más)
//   { accion: 'sin_fudo', comprobante_id, motivo }                  no va en Fudo
//   { accion: 'proveedor_sin_fudo', cuit, motivo }                  ese CUIT nunca va en Fudo
//   { accion: 'revisado', local, gasto_id, motivo }                 gasto de Fudo ya revisado
//   { accion: 'deshacer', id }                                      borra una decisión
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const MENSAJE_FALTA_TABLA = 'Falta correr la migración 20261220_contable_cruce_fudo.sql en la base de Santa Fe.'
const LOCALES: LocalFudo[] = ['santa_fe', 'la_24']
const ID_GASTO = /^\d{1,12}$/
const UUID = /^[0-9a-f-]{36}$/i

type Gasto = { local: LocalFudo; id: string }

function leerGastos(v: unknown): Gasto[] | null {
  if (!Array.isArray(v) || !v.length || v.length > 10) return null
  const gastos: Gasto[] = []
  for (const x of v as Record<string, unknown>[]) {
    const local = String(x?.local ?? '') as LocalFudo
    const id = String(x?.id ?? '')
    if (!LOCALES.includes(local) || !ID_GASTO.test(id)) return null
    gastos.push({ local, id })
  }
  return gastos
}

async function compraDe(admin: SupabaseClient, id: unknown) {
  if (typeof id !== 'string' || !UUID.test(id)) return null
  const { data } = await admin
    .from('iva_comprobantes')
    .select('id, periodo, tipo_desc, punto_venta, numero, denominacion, doc_nro')
    .eq('id', id)
    .eq('libro', 'compras')
    .maybeSingle()
  return data as { id: string; periodo: string; tipo_desc: string; punto_venta: number; numero: number; denominacion: string | null; doc_nro: string } | null
}

const describir = (c: { tipo_desc: string; punto_venta: number; numero: number; denominacion: string | null; doc_nro: string }) =>
  `${c.tipo_desc} ${c.punto_venta}-${c.numero} de ${c.denominacion ?? c.doc_nro}`
const gastosTxt = (gs: Gasto[]) => gs.map((g) => `gasto #${g.id} (${NOMBRE_LOCAL[g.local]})`).join(', ')

export async function POST(request: Request) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { admin, userId, nombre } = auth.sesion
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    const motivo = String(b.motivo ?? '').trim().slice(0, 200) || null
    const tabla = () => admin.from('contable_cruce_fudo')
    let descripcion = ''

    switch (b.accion) {
      case 'unir':
      case 'no_unir': {
        const compra = await compraDe(admin, b.comprobante_id)
        const gastos = leerGastos(b.gastos)
        if (!compra || !gastos) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
        for (const g of gastos) {
          // Lo que había de ese par (y, si se une, lo que tenía el gasto con otra compra)
          const { error } = await tabla()
            .delete()
            .eq('fudo_local', g.local)
            .eq('fudo_expense_id', g.id)
            .in('tipo', b.accion === 'unir' ? ['vinculo', 'fudo_sin_arca'] : ['vinculo'])
          if (error) throw error
          const r = await tabla().delete().eq('tipo', 'no_vinculo').eq('comprobante_id', compra.id).eq('fudo_local', g.local).eq('fudo_expense_id', g.id)
          if (r.error) throw r.error
        }
        if (b.accion === 'unir') {
          const r = await tabla().delete().eq('tipo', 'arca_sin_fudo').eq('comprobante_id', compra.id)
          if (r.error) throw r.error
        }
        const { error } = await tabla().insert(gastos.map((g) => ({
          tipo: b.accion === 'unir' ? 'vinculo' : 'no_vinculo',
          comprobante_id: compra.id,
          fudo_local: g.local,
          fudo_expense_id: g.id,
          creado_por: userId,
        })))
        if (error) throw error
        descripcion = b.accion === 'unir'
          ? `Unió ${describir(compra)} con ${gastosTxt(gastos)} de Fudo`
          : `Marcó que ${describir(compra)} no es ${gastosTxt(gastos)} de Fudo`
        break
      }
      case 'sin_fudo': {
        const compra = await compraDe(admin, b.comprobante_id)
        if (!compra) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
        // Si ya estaba marcada (índice único), queda como estaba
        const { error } = await tabla().insert({ tipo: 'arca_sin_fudo', comprobante_id: compra.id, motivo, creado_por: userId })
        if (error && (error as { code?: string }).code !== '23505') throw error
        descripcion = `Marcó que ${describir(compra)} no va en Fudo${motivo ? ` (${motivo})` : ''}`
        break
      }
      case 'proveedor_sin_fudo': {
        const cuit = String(b.cuit ?? '').replace(/\D/g, '')
        if (cuit.length !== 11) return NextResponse.json({ error: 'CUIT inválido' }, { status: 400 })
        const { error } = await tabla().insert({ tipo: 'proveedor_sin_fudo', cuit, motivo, creado_por: userId })
        if (error && (error as { code?: string }).code !== '23505') throw error
        descripcion = `Marcó que lo del CUIT ${cuit} no se carga en Fudo${motivo ? ` (${motivo})` : ''}`
        break
      }
      case 'revisado': {
        const gastos = leerGastos([{ local: b.local, id: b.gasto_id }])
        if (!gastos) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
        const g = gastos[0]
        const { error } = await tabla().insert({ tipo: 'fudo_sin_arca', fudo_local: g.local, fudo_expense_id: g.id, motivo, creado_por: userId })
        if (error && (error as { code?: string }).code !== '23505') throw error
        descripcion = `Marcó como revisado el ${gastosTxt(gastos)} de Fudo${motivo ? ` (${motivo})` : ''}`
        break
      }
      case 'deshacer': {
        const id = String(b.id ?? '')
        if (!UUID.test(id)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
        const { data, error } = await tabla().delete().eq('id', id).select('tipo, comprobante_id, fudo_local, fudo_expense_id, cuit').maybeSingle()
        if (error) throw error
        if (!data) return NextResponse.json({ error: 'Eso ya no estaba' }, { status: 404 })
        const d = data as { tipo: string; comprobante_id: string | null; fudo_expense_id: string | null; cuit: string | null }
        descripcion = `Deshizo en el cruce con Fudo: ${d.tipo}${d.fudo_expense_id ? ` gasto #${d.fudo_expense_id}` : ''}${d.cuit ? ` CUIT ${d.cuit}` : ''}`
        break
      }
      default:
        return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
    }

    await logAudit(admin, {
      userId,
      userName: nombre,
      action: `cruce_fudo_${String(b.accion)}`,
      module: 'contable',
      entityType: 'contable_cruce_fudo',
      description: descripcion,
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (faltaTablaIva(err)) return NextResponse.json({ error: MENSAJE_FALTA_TABLA }, { status: 503 })
    console.error('[contable/cruce POST]', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
