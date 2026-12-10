import { NextResponse, type NextRequest } from 'next/server'
import { secretoIgual, verificarAppMeta } from '@/lib/instagram/meta'
import { configMeta } from '@/lib/instagram/config'
import { controlarConexion, refrescarRedes } from '@/lib/egresados/redes'

// POST /api/instagram/control (Authorization: Bearer CRON_SECRET)
//   { "verificar_app": true } → ¿Meta acepta el ID y la clave? Sin mostrar la clave: solo largo y formato.
//   {}                        → controla la conexión y refresca las tarjetas de redes.
export const dynamic = 'force-dynamic'
export const maxDuration = 120

export async function POST(req: NextRequest) {
  const cron = process.env.CRON_SECRET ?? ''
  if (!secretoIgual(req.headers.get('authorization')?.replace(/^Bearer /, ''), cron)) {
    return NextResponse.json({ error: 'No autorizado' }, { status: 401 })
  }
  const body = ((await req.json().catch(() => ({}))) ?? {}) as { verificar_app?: boolean }
  const c = configMeta()
  if (body.verificar_app) {
    const crudo = process.env.META_APP_SECRET ?? ''
    if (!c.appId || !c.appSecret) return NextResponse.json({ ok: false, error: 'Faltan META_APP_ID o META_APP_SECRET' })
    const r = await verificarAppMeta(c.appId, c.appSecret)
    return NextResponse.json({
      ...r,
      largo_clave: c.appSecret.length,
      con_espacios: crudo !== crudo.trim(),
      solo_hex: /^[0-9a-f]+$/i.test(c.appSecret),
      config_id: !!c.configId,
      verify_token: !!c.verifyToken,
      redirect_uri: c.redirectUri,
    })
  }
  const conexion = await controlarConexion()
  const redes = await refrescarRedes()
  return NextResponse.json({ conexion, redes })
}
