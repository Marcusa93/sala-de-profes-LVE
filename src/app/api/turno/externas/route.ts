import { NextResponse } from 'next/server'
import { timingSafeEqual } from 'crypto'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { cargarExternas } from '@/lib/turno/checklist'

// ---------------------------------------------------------------------------
// POST /api/turno/externas — los controles programados (producción, compras,
// pan…) mandan lo que encontraron y le aparece al encargado para resolverlo,
// sin pasar primero por Marco.
//   Authorization: Bearer <TURNO_API_SECRET>
//   { items: [{ clave, titulo, detalle?, enlace_url?, pide?: 'check'|'nota'|'dato' }] }
// La clave evita duplicados (ej. "produccion:2026-12-18:pollo-inflado").
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

function autorizado(request: Request): boolean {
  const secreto = process.env.TURNO_API_SECRET ?? ''
  const dado = (request.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '')
  if (secreto.length < 32 || dado.length !== secreto.length) return false
  return timingSafeEqual(Buffer.from(dado), Buffer.from(secreto))
}

export async function POST(request: Request) {
  if (!autorizado(request)) return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  const b = (await request.json().catch(() => null)) as { items?: unknown } | null
  if (!b || !Array.isArray(b.items) || b.items.length === 0) return NextResponse.json({ error: 'Faltan items' }, { status: 400 })
  try {
    const nuevas = await cargarExternas(createAdminClient() as unknown as SupabaseClient, b.items)
    return NextResponse.json({ ok: true, nuevas })
  } catch (e) {
    console.error('[api/turno/externas]', e)
    return NextResponse.json({ error: 'No pudimos guardarlo' }, { status: 500 })
  }
}
