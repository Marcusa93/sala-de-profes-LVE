import { NextRequest, NextResponse } from 'next/server'
import { createClient } from '@/lib/supabase/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { isSocio } from '@/lib/roles'
import { fetchFudoExpenses } from '@/lib/fudo/expenses'
import { RUBROS, esRubroValido, grupoDeRubro } from '@/lib/compras/mercaderia'

// ---------------------------------------------------------------------------
// /api/proveedores/rubros — rubro de cada proveedor, para el food cost real.
// ---------------------------------------------------------------------------
// GET: proveedores con su rubro y lo gastado en los últimos 60 días (gastos
//   de Fudo, por suppliers.fudo_provider_id), de mayor a menor gasto, más los
//   gastos de proveedores de Fudo que no están cargados en la app.
// PATCH { id, rubro }: cambia el rubro (suppliers.category) de un proveedor.
// Solo socios: muestra montos de compras.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const DIAS = 60

async function usuarioSocio(): Promise<{ id: string } | NextResponse> {
  const supabase = await createClient()
  const { data: { user } } = await supabase.auth.getUser()
  if (!user) return NextResponse.json({ error: 'No autenticado' }, { status: 401 })
  const { data: profile } = await supabase.from('profiles').select('role').eq('id', user.id).single()
  if (!isSocio(profile?.role)) return NextResponse.json({ error: 'Sin acceso' }, { status: 403 })
  return { id: user.id }
}

export async function GET() {
  try {
    const u = await usuarioSocio()
    if (u instanceof NextResponse) return u

    const admin = createAdminClient()
    const desde = new Date(Date.now() - DIAS * 86_400_000).toISOString()
    const [sup, gastos] = await Promise.all([
      admin.from('suppliers').select('id, name, category, fudo_provider_id').order('name'),
      fetchFudoExpenses(desde).catch(() => null),
    ])
    if (sup.error) throw new Error(sup.error.message)

    // Gasto por proveedor de Fudo ('' = gasto sin proveedor)
    const gastoPorProveedor = new Map<string, number>()
    const nombreEnFudo = new Map<string, string>()
    for (const g of gastos ?? []) {
      const clave = g.providerId ? String(g.providerId) : ''
      gastoPorProveedor.set(clave, (gastoPorProveedor.get(clave) ?? 0) + Number(g.amount ?? 0))
      if (g.providerId && g.provider) nombreEnFudo.set(String(g.providerId), g.provider)
    }

    const vinculados = new Set<string>()
    type Fila = { id: string; name: string; category: string | null; fudo_provider_id: string | number | null }
    const proveedores = ((sup.data ?? []) as Fila[])
      .map((s) => {
        const fid = s.fudo_provider_id != null ? String(s.fudo_provider_id) : null
        if (fid) vinculados.add(fid)
        return {
          id: String(s.id),
          nombre: s.name,
          rubro: (s.category ?? '').trim().toLowerCase() || 'otros',
          grupo: grupoDeRubro(s.category),
          gasto: fid ? Math.round(gastoPorProveedor.get(fid) ?? 0) : 0,
          vinculado: fid != null,
        }
      })
      .sort((a, b) => b.gasto - a.gasto || a.nombre.localeCompare(b.nombre, 'es'))

    const sinCargar = [...gastoPorProveedor.entries()]
      .filter(([fid]) => fid !== '' && !vinculados.has(fid))
      .map(([fid, gasto]) => ({ nombre: nombreEnFudo.get(fid) ?? `Proveedor ${fid} de Fudo`, gasto: Math.round(gasto) }))
      .sort((a, b) => b.gasto - a.gasto)

    return NextResponse.json({
      dias: DIAS,
      gastosOk: gastos != null,
      rubros: RUBROS,
      proveedores,
      sinCargar,
      sinProveedor: Math.round(gastoPorProveedor.get('') ?? 0),
    })
  } catch (err) {
    console.error('[GET /api/proveedores/rubros]', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}

export async function PATCH(request: NextRequest) {
  try {
    const u = await usuarioSocio()
    if (u instanceof NextResponse) return u

    const body = (await request.json().catch(() => ({}))) as { id?: unknown; rubro?: unknown }
    const id = body.id != null ? String(body.id) : ''
    const rubro = typeof body.rubro === 'string' ? body.rubro.trim().toLowerCase() : ''
    if (!id || !esRubroValido(rubro)) {
      return NextResponse.json({ error: 'Proveedor o rubro inválido' }, { status: 400 })
    }

    const admin = createAdminClient()
    const { data: antes, error: errAntes } = await admin
      .from('suppliers')
      .select('name, category')
      .eq('id', id)
      .single()
    if (errAntes || !antes) return NextResponse.json({ error: 'Proveedor no encontrado' }, { status: 404 })

    const { error } = await admin
      .from('suppliers')
      .update({ category: rubro, updated_at: new Date().toISOString() })
      .eq('id', id)
    if (error) throw new Error(error.message)

    await admin.from('audit_trail').insert({
      user_id: u.id,
      action: 'update_supplier',
      module: 'proveedores',
      entity_type: 'supplier',
      entity_id: id,
      description: `Rubro de ${antes.name}: ${antes.category ?? 'otros'} → ${rubro}`,
      metadata: { rubro_antes: antes.category ?? null, rubro_despues: rubro },
    })

    return NextResponse.json({ ok: true })
  } catch (err) {
    console.error('[PATCH /api/proveedores/rubros]', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
