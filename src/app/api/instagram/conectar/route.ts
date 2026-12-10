import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { firmarState, urlAutorizacion } from '@/lib/instagram/meta'
import { configMeta } from '@/lib/instagram/config'

// POST /api/instagram/conectar → { url } del diálogo de Meta (solo socio). El navegador redirige.
export const dynamic = 'force-dynamic'

export async function POST() {
  const auth = await requireRolActivo(['socio'])
  if (auth.response) return auth.response
  const c = configMeta()
  if (!c.listo) {
    return NextResponse.json({ error: 'Falta configurar la app de Meta en el servidor (ID de la app, clave y configuración).' }, { status: 503 })
  }
  const state = await firmarState(auth.user.id, c.appSecret)
  return NextResponse.json({ url: urlAutorizacion({ appId: c.appId, configId: c.configId, redirectUri: c.redirectUri, state }) })
}
