import { NextResponse } from 'next/server'
import { faltaTablaIva, sesionIva } from '@/lib/iva/servidor'
import type { ListaIva, ResultadoGuardado } from '@/lib/iva/tipos'

// ---------------------------------------------------------------------------
// GET /api/iva — los meses que ya tienen algo cargado (el más nuevo primero)
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

export async function GET() {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { data, error } = await auth.sesion.admin
      .from('iva_periodos')
      .select('periodo, resultado, archivo_emitidos, archivo_recibidos')
      .order('periodo', { ascending: false })
      .limit(60)
    if (error) {
      if (faltaTablaIva(error)) return NextResponse.json({ disponible: false, puedeEditar: true, periodos: [] } satisfies ListaIva)
      throw error
    }
    const periodos = ((data ?? []) as { periodo: string; resultado: ResultadoGuardado | null; archivo_emitidos: string | null; archivo_recibidos: string | null }[])
      .map((p) => ({ ...p, periodo: String(p.periodo).slice(0, 7) }))
    return NextResponse.json({ disponible: true, puedeEditar: true, periodos } satisfies ListaIva)
  } catch (err) {
    console.error('[iva]', err)
    return NextResponse.json({ error: 'No se pudo leer el IVA' }, { status: 500 })
  }
}
