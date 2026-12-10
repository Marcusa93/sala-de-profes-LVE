// ---------------------------------------------------------------------------
// Otra cuenta de Fudo (solo servidor) — por ahora, el Fudo de La 24
// ---------------------------------------------------------------------------
// lib/fudoClient es la cuenta de Santa Fe y la usa toda la app: no se toca.
// Esto es un cliente aparte, con su propio inicio de sesión, para LEER otra
// cuenta (el cruce de compras de lib/contable). Credenciales en el archivo de
// entorno del servidor, nunca en el repo:
//   FUDO_24_LOGIN / FUDO_24_PASSWORD   (usuario de solo lectura de la 24)
//   FUDO_24_API_KEY / FUDO_24_API_SECRET (alternativa)
// Mismo manejo que fudoClient: un solo login compartido, tiempo máximo, un
// reintento si vence el token (401) y hasta 3 si Fudo limita pedidos (429).
// ---------------------------------------------------------------------------

const AUTH_LOGIN = 'https://auth.fu.do/authenticate'
const AUTH_API = 'https://auth.fu.do/api'
const API_URL = 'https://api.fu.do/v1alpha1'
const TIMEOUT_MS = 20_000

type Credenciales = { login?: string; password?: string; apiKey?: string; apiSecret?: string }

export type CuentaFudo = {
  /** Clave del local ('la_24'): separa los caches de cada cuenta */
  clave: string
  nombre: string
  /** ¿Están las credenciales en el entorno? */
  configurada: () => boolean
  /** GET a la API de esa cuenta (JSON:API tal cual) */
  fetch: <T = unknown>(path: string) => Promise<T>
}

const esperar = (ms: number) => new Promise((r) => setTimeout(r, ms))
const esTimeout = (err: unknown) => err instanceof Error && (err.name === 'TimeoutError' || err.name === 'AbortError')

export function crearCuentaFudo(clave: string, nombre: string, credenciales: () => Credenciales): CuentaFudo {
  let token: string | null = null
  let vence = 0
  let enCurso: Promise<string> | null = null

  async function autenticar(url: string, body: unknown): Promise<string> {
    let res: Response | null = null
    for (let intento = 0; intento < 2; intento++) {
      try {
        res = await fetch(url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: JSON.stringify(body),
          signal: AbortSignal.timeout(15_000),
        })
      } catch (err) {
        if (esTimeout(err)) throw new Error(`El Fudo de ${nombre} no respondió al iniciar sesión`)
        throw err
      }
      if (res.status !== 429) break
      await esperar(Math.min(parseInt(res.headers.get('retry-after') ?? '5') || 5, 10) * 1000)
    }
    if (!res || !res.ok) {
      // Sin el cuerpo de la respuesta: puede repetir lo que se mandó
      throw new Error(`El Fudo de ${nombre} rechazó el inicio de sesión (${res?.status ?? 'sin respuesta'}): revisar el usuario y la contraseña`)
    }
    const data = (await res.json()) as { token?: string; exp?: number }
    if (!data.token) throw new Error(`El Fudo de ${nombre} no devolvió el acceso`)
    token = data.token
    vence = data.exp ?? Date.now() / 1000 + 82_800
    return token
  }

  async function iniciar(): Promise<string> {
    const c = credenciales()
    if (c.login && c.password) return autenticar(AUTH_LOGIN, { login: c.login, password: c.password })
    if (c.apiKey && c.apiSecret) return autenticar(AUTH_API, { apiKey: c.apiKey, apiSecret: c.apiSecret })
    throw new Error(`Faltan las credenciales del Fudo de ${nombre} en el servidor`)
  }

  async function acceso(): Promise<string> {
    if (token && Date.now() / 1000 < vence - 300) return token
    enCurso ??= iniciar().finally(() => { enCurso = null })
    return enCurso
  }

  async function pedir<T>(path: string): Promise<T> {
    let renovado = false
    let limitados = 0
    while (true) {
      const t = await acceso()
      let res: Response
      try {
        res = await fetch(`${API_URL}${path}`, { headers: { Accept: 'application/json', Authorization: `Bearer ${t}` }, signal: AbortSignal.timeout(TIMEOUT_MS) })
      } catch (err) {
        if (esTimeout(err)) throw new Error(`El Fudo de ${nombre} no respondió en ${TIMEOUT_MS / 1000} s`)
        throw err
      }
      if (res.status === 401 && !renovado) {
        renovado = true
        token = null
        vence = 0
        continue
      }
      if (res.status === 429 && limitados < 3) {
        limitados++
        await esperar(Math.min(parseInt(res.headers.get('retry-after') ?? '2') || 2, 15) * 1000 * limitados)
        continue
      }
      if (!res.ok) {
        const cuerpo = await res.text().catch(() => '')
        throw new Error(`Fudo de ${nombre}: ${res.status} en ${path.split('?')[0]}${cuerpo ? `: ${cuerpo.slice(0, 200)}` : ''}`)
      }
      return (await res.json()) as T
    }
  }

  return {
    clave,
    nombre,
    configurada: () => {
      const c = credenciales()
      return !!((c.login && c.password) || (c.apiKey && c.apiSecret))
    },
    fetch: pedir,
  }
}

/** El Fudo de La 24 (solo lectura) */
export const fudoLa24 = crearCuentaFudo('la_24', 'La 24', () => ({
  login: process.env.FUDO_24_LOGIN,
  password: process.env.FUDO_24_PASSWORD,
  apiKey: process.env.FUDO_24_API_KEY,
  apiSecret: process.env.FUDO_24_API_SECRET,
}))
