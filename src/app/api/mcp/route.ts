import { NextResponse } from 'next/server'
import type { SupabaseClient } from '@supabase/supabase-js'
import { WebStandardStreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/webStandardStreamableHttp.js'
import { createAdminClient } from '@/lib/supabase/admin'
import { autenticarBearer, METADATA_RECURSO, nombreDe, SCOPE } from '@/lib/mcp/oauth'
import { crearServidorFudo } from '@/lib/mcp/fudo-servidor'
import { z } from 'zod'
import { avisarNuevas, cargarExternas } from '@/lib/turno/checklist'
import { logAudit } from '@/lib/audit'

// ---------------------------------------------------------------------------
// /api/mcp — Conector de Fudo para claude.ai (Streamable HTTP, sin estado).
// Sin token válido responde 401 con el puntero a los metadatos: así Claude
// arranca el inicio de sesión. Solo socios; solo lectura; cada consulta queda
// en la auditoría. Las credenciales de Fudo no salen nunca del servidor.
// Única escritura: checklist_cargar_anomalias, que solo agrega tareas al
// «Para resolver» del encargado (no toca stock, ventas ni Fudo).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 230 // Claude espera hasta 240 s por llamada

const noAutorizado = () => NextResponse.json({ error: 'unauthorized' }, {
  status: 401,
  headers: { 'WWW-Authenticate': `Bearer resource_metadata="${METADATA_RECURSO}", scope="${SCOPE}"` },
})

export async function POST(request: Request) {
  const admin = createAdminClient() as unknown as SupabaseClient
  const userId = await autenticarBearer(admin, request.headers.get('authorization'))
  if (!userId) return noAutorizado()

  const server = crearServidorFudo(async (herramienta, args) => {
    await logAudit(admin, {
      userId, userName: await nombreDe(admin, userId), action: 'mcp_fudo_consulta', module: 'configuracion', entityType: 'mcp', entityId: herramienta,
      description: `Claude consultó Fudo: ${herramienta}`, metadata: { args },
    }).catch(() => {})
  })
  server.registerTool('checklist_cargar_anomalias', {
    title: 'Cargar anomalías en el checklist del turno',
    description: 'Manda al «Para resolver» del encargado de turno de la Central (Santa Fe) las anomalías que tiene que resolver el equipo: '
      + 'stock que no cierra, producción sin confirmar, cargas mal hechas, faltantes, compras sin cargar. Una tarea por problema, '
      + 'escrita para el encargado: qué pasa y qué hacer, sin montos de ventas, rentabilidad, deudas, cuentas corrientes ni El Puesto. '
      + 'La clave identifica el problema y no lleva fecha (ej. "stock-imposible:milanesa-cruda"): si ya hay una abierta con esa clave no se repite.',
    inputSchema: {
      items: z.array(z.object({
        clave: z.string().min(3).max(120).regex(/^[\w:.-]+$/, 'Solo letras, números, guiones, puntos y dos puntos'),
        titulo: z.string().min(3).max(140).describe('Qué hacer, corto. Ej.: "Recontar la bondiola"'),
        detalle: z.string().max(800).optional().describe('Por qué y cómo, en dos o tres líneas'),
        pide: z.enum(['check', 'nota', 'dato']).optional().describe('check: marcar hecho; nota: tiene que explicar qué hizo; dato: anotar un número'),
        enlace_url: z.string().max(200).regex(/^\//).optional().describe('Ruta de la app, ej. /stock/item/<id> o /cocina/lo-de-hoy'),
      })).min(1).max(20),
    },
    annotations: { title: 'Cargar anomalías en el checklist', readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false },
  }, async ({ items }) => {
    const nuevas = await cargarExternas(admin, items)
    const avisadas = await avisarNuevas(admin, nuevas).catch(() => 0)
    await logAudit(admin, {
      userId, userName: await nombreDe(admin, userId), action: 'mcp_checklist_anomalias', module: 'turnos', entityType: 'mcp', entityId: 'checklist_cargar_anomalias',
      description: `Claude cargó ${nuevas.length} anomalía(s) en el checklist del turno`, metadata: { claves: items.map((i) => i.clave) },
    }).catch(() => {})
    const texto = `Cargadas: ${nuevas.length} de ${items.length} (las demás ya estaban abiertas). Avisadas al encargado ahora: ${avisadas}.`
    return { content: [{ type: 'text' as const, text: texto }] }
  })

  const transport = new WebStandardStreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
  await server.connect(transport)
  return transport.handleRequest(request)
}

// Sin sesiones ni canal de eventos: solo POST
async function soloPost(request: Request) {
  const admin = createAdminClient() as unknown as SupabaseClient
  if (!(await autenticarBearer(admin, request.headers.get('authorization')))) return noAutorizado()
  return new NextResponse(null, { status: 405, headers: { Allow: 'POST' } })
}
export const GET = soloPost
export const DELETE = soloPost
