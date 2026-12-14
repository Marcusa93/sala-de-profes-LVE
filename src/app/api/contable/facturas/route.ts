import { NextResponse } from 'next/server'
import { sesionContable } from '@/lib/contable/plan-servidor'
import { leerFacturaIA } from '@/lib/contable/ia-tareas'
import { iaDisponible } from '@/lib/contable/ia'

// ---------------------------------------------------------------------------
// POST /api/contable/facturas — lee una factura (foto o PDF) con la IA
// ---------------------------------------------------------------------------
// Solo lee: devuelve los datos para que una persona los revise. Se guarda con
// POST /api/iva/[periodo]/comprobantes (el mismo que la carga a mano de IVA).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const MAX = 10 * 1024 * 1024

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    if (!iaDisponible()) return NextResponse.json({ error: 'La lectura de facturas necesita la IA, que no está configurada' }, { status: 503 })
    const form = await request.formData().catch(() => null)
    const archivo = form?.get('archivo')
    if (!(archivo instanceof File) || !archivo.size) return NextResponse.json({ error: 'Falta la foto o el PDF' }, { status: 400 })
    if (archivo.size > MAX) return NextResponse.json({ error: 'El archivo pesa más de 10 MB' }, { status: 400 })
    const tipo = archivo.type || (archivo.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg')
    if (!tipo.startsWith('image/') && tipo !== 'application/pdf') return NextResponse.json({ error: 'Subí una foto o un PDF' }, { status: 400 })
    const base64 = Buffer.from(await archivo.arrayBuffer()).toString('base64')
    const leida = await leerFacturaIA({ nombre: archivo.name.slice(0, 120), tipo, base64 })
    return NextResponse.json({ ok: true, factura: leida })
  } catch (err) {
    console.error('[contable/facturas]', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo leer la factura' }, { status: 500 })
  }
}
