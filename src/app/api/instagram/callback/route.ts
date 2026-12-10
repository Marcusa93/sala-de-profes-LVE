import { NextResponse, type NextRequest } from 'next/server'
import { tiendaAdmin } from '@/lib/tienda/db'
import { auditar } from '@/lib/tienda/staff'
import { canjearCode, cuentasAsignadas, IgError, leerState, suscribirWebhooks } from '@/lib/instagram/meta'
import { configMeta, RUTA_VUELTA } from '@/lib/instagram/config'
import { refrescarRedes } from '@/lib/egresados/redes'

// GET /api/instagram/callback?code&state — vuelta del diálogo de Meta.
// Canjea el code, lee la cuenta compartida, guarda la conexión (una sola fila),
// suscribe los avisos (menciones y mensajes) y vuelve a Egresados.
export const dynamic = 'force-dynamic'

export async function GET(req: NextRequest) {
  const c = configMeta()
  const volver = (params: Record<string, string>) => {
    const u = new URL(`${c.base}${RUTA_VUELTA}`)
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v.slice(0, 200))
    return NextResponse.redirect(u)
  }
  if (!c.listo) return volver({ instagram_error: 'Instagram no está configurado en el servidor' })

  const p = req.nextUrl.searchParams
  if (p.get('error')) {
    return volver({ instagram_error: p.get('error_reason') === 'user_denied' ? 'Se canceló la conexión con Instagram' : (p.get('error_description') ?? 'Meta devolvió un error') })
  }
  const code = p.get('code')
  if (!code) return volver({ instagram_error: 'Instagram no devolvió el código de autorización' })
  const userId = await leerState(p.get('state'), c.appSecret)
  if (!userId) return volver({ instagram_error: 'El pedido de conexión venció. Volvé a tocar «Conectar Instagram».' })

  const admin = tiendaAdmin()
  try {
    const { data: perfil } = await admin.from('profiles').select('role, is_active').eq('id', userId).maybeSingle()
    const pf = perfil as { role: string; is_active: boolean } | null
    if (!pf?.is_active || pf.role !== 'socio') return volver({ instagram_error: 'Solo un socio puede conectar el Instagram de LVE' })

    const token = await canjearCode({ appId: c.appId, appSecret: c.appSecret, redirectUri: c.redirectUri, code })
    const cuentas = await cuentasAsignadas(token.accessToken)
    if (!cuentas.length) throw new IgError('No se compartió ninguna cuenta de Instagram. Volvé a conectar y elegí @laviejaescuelatuc.')
    const cuenta = cuentas.find((x) => x.username?.toLowerCase() === 'laviejaescuelatuc') ?? cuentas[0]

    const ahora = new Date()
    const { error } = await admin.from('instagram_conexion').upsert(
      {
        id: 1,
        account_id: cuenta.id,
        account_name: cuenta.username,
        access_token: token.accessToken,
        expires_at: token.expiresIn ? new Date(ahora.getTime() + token.expiresIn * 1000).toISOString() : null,
        conectado_por: userId,
        estado: 'vigente',
        error: null,
        revisado_at: ahora.toISOString(),
        updated_at: ahora.toISOString(),
      },
      { onConflict: 'id' },
    )
    if (error) throw new Error(`No se pudo guardar la conexión: ${error.message}`)

    try {
      await suscribirWebhooks(cuenta.id, token.accessToken)
    } catch (e) {
      console.error('[instagram/callback] suscripción a avisos:', e instanceof Error ? e.message : e)
    }
    await auditar(admin, userId, 'instagram_conectado', 'instagram', cuenta.id, `@${cuenta.username ?? cuenta.id}`).catch(() => {})
    void refrescarRedes({ forzar: true }).catch(() => {})
    return volver({ instagram: 'conectado' })
  } catch (e) {
    const msg = e instanceof Error ? e.message : 'Error desconocido'
    console.error('[instagram/callback]', msg)
    return volver({ instagram_error: msg })
  }
}
