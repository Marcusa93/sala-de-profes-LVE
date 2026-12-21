import { NextRequest, NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { createAdminClient } from '@/lib/supabase/admin'
import { correrControlador } from '@/lib/turno/controlador'

// ---------------------------------------------------------------------------
// GET /api/cron/controlador — corrida a mano del agente controlador.
//   (sin nada)  prueba: devuelve lo que haría, sin grabar ni avisar
//   ?en_serio=1 graba las tareas y avisa al encargado
// Las corridas de todos los días las dispara /api/cron/protocolos.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 300

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const admin = createAdminClient() as unknown as SupabaseClient
    return NextResponse.json(await correrControlador(admin, { prueba: request.nextUrl.searchParams.get('en_serio') !== '1' }))
  } catch (err) {
    console.error('[cron/controlador]', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'Error interno' }, { status: 500 })
  }
}
