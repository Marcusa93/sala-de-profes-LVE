import { after, NextRequest, NextResponse } from 'next/server'
import { createAdminClient } from '@/lib/supabase/admin'
import { procesarAvisos } from '@/lib/protocolos/protocolos'
import { borrarFotosViejas } from '@/lib/protocolos/fotos'
import { procesarAvisosAgenda } from '@/lib/agenda/servidor'
import { procesarChecklist } from '@/lib/turno/checklist'
import { controladorSiToca } from '@/lib/turno/controlador'

// ---------------------------------------------------------------------------
// GET /api/cron/protocolos — cada 5 minutos (lo dispara pg_cron desde Supabase,
// porque Vercel Hobby solo permite crons diarios). Manda los avisos de los
// protocolos con horario: "es la hora", "sigue sin asignar", "falta
// completar" y "no se hizo". Es idempotente: cada aviso sale una sola vez.
// También borra las fotos con más de 60 días (la tarea queda registrada) y
// corre el checklist del turno de los encargados (lib/turno/checklist).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET(request: NextRequest) {
  const cronSecret = process.env.CRON_SECRET
  if (process.env.NODE_ENV === 'production' && (!cronSecret || request.headers.get('authorization') !== `Bearer ${cronSecret}`)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 })
  }
  try {
    const admin = createAdminClient()
    const enviados = await procesarAvisos(admin)
    const fotosBorradas = await borrarFotosViejas(admin).catch(() => 0)
    // Agenda (control de stock y aceite): «hoy te toca» y «no se marcó».
    // Aparte: si falla, los avisos de protocolos ya salieron igual.
    const agenda = await procesarAvisosAgenda(admin).catch((err) => {
      console.error('[cron/protocolos] agenda', err)
      return null
    })
    // Checklist del turno: tareas fijas, lo que detecta la app, avisos y resumen.
    const checklist = await procesarChecklist(admin).catch((err) => {
      console.error('[cron/protocolos] checklist', err)
      return null
    })
    // Agente controlador: en sus horarios. Tarda minutos, así que va después de responder.
    after(() => controladorSiToca(admin).catch((err) => console.error('[cron/protocolos] controlador', err)))
    return NextResponse.json({ ok: true, enviados, fotosBorradas, agenda, checklist })
  } catch (err) {
    console.error('[cron/protocolos]', err)
    return NextResponse.json({ error: 'Error interno' }, { status: 500 })
  }
}
