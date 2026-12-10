import { NextResponse, type NextRequest } from 'next/server'
import { firmaWebhookValida, secretoIgual } from '@/lib/instagram/meta'
import { configMeta } from '@/lib/instagram/config'
import { procesarWebhook } from '@/lib/egresados/redes'

// /api/instagram/webhook — avisos de Meta.
// GET: verificación (hub.challenge). POST: firma X-Hub-Signature-256 con la clave de la app;
// se responde 200 siempre que la firma sea válida (Meta reintenta 36 h si no).
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const p = req.nextUrl.searchParams
  const { verifyToken } = configMeta()
  if (p.get('hub.mode') === 'subscribe' && verifyToken && secretoIgual(p.get('hub.verify_token'), verifyToken)) {
    return new NextResponse(p.get('hub.challenge') ?? '', { status: 200, headers: { 'Content-Type': 'text/plain' } })
  }
  return new NextResponse('Forbidden', { status: 403 })
}

export async function POST(req: NextRequest) {
  const crudo = await req.text()
  const { appSecret } = configMeta()
  if (!(await firmaWebhookValida(crudo, req.headers.get('x-hub-signature-256'), appSecret))) {
    return new NextResponse('Firma inválida', { status: 401 })
  }
  try {
    const n = await procesarWebhook(JSON.parse(crudo))
    if (n) console.log(`[instagram/webhook] ${n} menciones nuevas`)
  } catch (e) {
    console.error('[instagram/webhook]', e instanceof Error ? e.message : e)
  }
  return NextResponse.json({ ok: true })
}
