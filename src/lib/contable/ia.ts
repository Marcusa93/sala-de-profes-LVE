// ---------------------------------------------------------------------------
// IA de Contabilidad (por OpenRouter, como el resto de la app)
// ---------------------------------------------------------------------------
// La IA propone y lee documentos; nunca graba sola. Todo lo que devuelve pasa
// por una persona (clasificar, conciliar, leer facturas) o se arma sobre
// números ya calculados por el sistema (preguntas, informe).
// ---------------------------------------------------------------------------

const MODELO = 'anthropic/claude-sonnet-5.5'

export const iaDisponible = () => !!process.env.OPENROUTER_API_KEY

type Parte = { type: 'text'; text: string } | { type: 'image_url'; image_url: { url: string } } | { type: 'file'; file: { filename: string; file_data: string } }

export type ArchivoIA = { nombre: string; tipo: string; base64: string }

/** Llama al modelo. Con archivos, los manda como imagen o PDF. */
export async function llamarIA(p: { sistema: string; usuario: string; archivos?: ArchivoIA[]; maxTokens?: number; temperatura?: number }): Promise<{ texto: string; modelo: string }> {
  const key = process.env.OPENROUTER_API_KEY
  if (!key) throw new Error('La IA no está configurada en el servidor')
  const partes: Parte[] = [{ type: 'text', text: p.usuario }]
  for (const a of p.archivos ?? []) {
    const url = `data:${a.tipo};base64,${a.base64}`
    partes.push(a.tipo.startsWith('image/') ? { type: 'image_url', image_url: { url } } : { type: 'file', file: { filename: a.nombre, file_data: url } })
  }
  const res = await fetch('https://openrouter.ai/api/v1/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model: MODELO,
      temperature: p.temperatura ?? 0.1,
      max_tokens: p.maxTokens ?? 2000,
      messages: [
        { role: 'system', content: p.sistema },
        { role: 'user', content: p.archivos?.length ? partes : p.usuario },
      ],
      ...(p.archivos?.some((a) => !a.tipo.startsWith('image/')) ? { plugins: [{ id: 'file-parser', pdf: { engine: 'native' } }] } : {}),
    }),
    signal: AbortSignal.timeout(120_000),
  })
  if (!res.ok) throw new Error(`La IA respondió con error ${res.status}`)
  const j = (await res.json()) as { model?: string; choices?: { message?: { content?: string } }[] }
  const texto = j.choices?.[0]?.message?.content?.trim()
  if (!texto) throw new Error('La IA no devolvió respuesta')
  return { texto, modelo: j.model ?? MODELO }
}

/** El primer bloque JSON de la respuesta (con o sin ```json) */
export function leerJSON<T>(texto: string): T {
  const limpio = texto.replace(/```(?:json)?/g, '').trim()
  const ini = Math.min(...['{', '['].map((c) => limpio.indexOf(c)).filter((i) => i >= 0))
  if (!Number.isFinite(ini)) throw new Error('La IA no devolvió datos legibles')
  const cierre = limpio[ini] === '{' ? '}' : ']'
  const fin = limpio.lastIndexOf(cierre)
  return JSON.parse(limpio.slice(ini, fin + 1)) as T
}

export const CONTEXTO_LVE = `La Vieja Escuela es un bar y cafetería de Tucumán, Argentina, con dos locales: Santa Fe (con la cocina de producción) y La 24. Usa Fudo como sistema de ventas y gastos. Responsable inscripto en IVA; Ingresos Brutos en Tucumán.`
