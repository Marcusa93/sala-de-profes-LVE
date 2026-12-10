/** Datos de la app de Meta (Unified Login). El secreto lo carga Marco en el servidor; nunca va al navegador. */
export function configMeta() {
  const appId = process.env.META_APP_ID?.trim() ?? ''
  const appSecret = process.env.META_APP_SECRET?.trim() ?? ''
  const configId = process.env.INSTAGRAM_CONFIG_ID?.trim() ?? ''
  const base = (process.env.NEXT_PUBLIC_APP_URL ?? 'https://santafe.laviejaescuelabar.com.ar').replace(/\/+$/, '')
  return {
    appId,
    appSecret,
    configId,
    base,
    /** Exactamente esta URL va en "Redirect URL" de la configuración de Unified Login. */
    redirectUri: `${base}/api/instagram/callback`,
    verifyToken: process.env.INSTAGRAM_WEBHOOK_VERIFY_TOKEN?.trim() ?? '',
    listo: !!(appId && appSecret && configId),
  }
}

export const RUTA_VUELTA = '/egresados'
