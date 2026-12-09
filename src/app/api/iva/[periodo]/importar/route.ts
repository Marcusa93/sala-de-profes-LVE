import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { ErrorArchivo, leerMisComprobantes } from '@/lib/iva/arca'
import { PERIODO_RE, nombrePeriodo } from '@/lib/iva/reglas'
import {
  MENSAJE_FALTA_TABLA, actualizarPares, armarPeriodo, asegurarPeriodo, faltaTablaIva, fechaPeriodo, leerComprobantes, sesionIva,
} from '@/lib/iva/servidor'

// ---------------------------------------------------------------------------
// POST /api/iva/[periodo]/importar   (multipart, campo "archivo")
// ---------------------------------------------------------------------------
// Sube Mis Comprobantes Emitidos (ventas) o Recibidos (compras) de ARCA del
// mes. Se da cuenta solo de cuál es. Volver a subirlo reemplaza lo de ARCA de
// ese libro: actualiza lo que estaba, agrega lo nuevo y saca lo que ya no
// figura. Lo cargado a mano y lo que una persona decidió (pares, sacar del
// libro) se mantiene.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 120

const MAX_BYTES = 15 * 1024 * 1024
const clave = (c: { tipo: number; punto_venta: number; numero: number; doc_nro: string }) => `${c.tipo}|${c.punto_venta}|${c.numero}|${c.doc_nro}`

export async function POST(request: Request, { params }: { params: Promise<{ periodo: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { periodo } = await params
    if (!PERIODO_RE.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })

    const form = await request.formData().catch(() => null)
    const archivo = form?.get('archivo')
    if (!archivo || typeof archivo === 'string') return NextResponse.json({ error: 'Falta el archivo' }, { status: 400 })
    if (archivo.size > MAX_BYTES) return NextResponse.json({ error: 'El archivo es muy grande (máximo 15 MB)' }, { status: 400 })

    let lectura
    try {
      lectura = leerMisComprobantes(Buffer.from(await archivo.arrayBuffer()))
    } catch (err) {
      if (err instanceof ErrorArchivo) return NextResponse.json({ error: err.message }, { status: 400 })
      throw err
    }
    const otros = lectura.meses.filter((m) => m !== periodo)
    if (otros.length) {
      const meses = lectura.meses.map(nombrePeriodo).join(', ')
      return NextResponse.json({ error: `El archivo tiene comprobantes de ${meses} y estás en ${nombrePeriodo(periodo)}. Bajá de ARCA solo ese mes (del 1 al último día).` }, { status: 400 })
    }

    const admin = auth.sesion.admin
    const { libro } = lectura
    try {
      await asegurarPeriodo(admin, periodo)
    } catch (err) {
      if (faltaTablaIva(err)) return NextResponse.json({ error: MENSAJE_FALTA_TABLA }, { status: 503 })
      throw err
    }

    const antes = await leerComprobantes(admin, periodo, libro)
    const clavesAntes = new Set(antes.map(clave))
    const clavesNuevas = new Set(lectura.comprobantes.map(clave))
    const ahora = new Date().toISOString()

    const filas = lectura.comprobantes.map((c) => ({ ...c, periodo: fechaPeriodo(periodo), origen: 'arca', updated_at: ahora }))
    for (let i = 0; i < filas.length; i += 500) {
      const { error } = await admin.from('iva_comprobantes').upsert(filas.slice(i, i + 500), { onConflict: 'periodo,libro,tipo,punto_venta,numero,doc_nro' })
      if (error) throw error
    }
    // Lo de ARCA que ya no está en el archivo se va (lo cargado a mano queda)
    const sobran = antes.filter((c) => c.origen === 'arca' && !clavesNuevas.has(clave(c))).map((c) => c.id)
    for (let i = 0; i < sobran.length; i += 200) {
      const { error } = await admin.from('iva_comprobantes').delete().in('id', sobran.slice(i, i + 200))
      if (error) throw error
    }

    const pares = libro === 'compras' ? await actualizarPares(admin, periodo) : 0
    const nombre = archivo.name.slice(0, 200)
    const { error: errP } = await admin
      .from('iva_periodos')
      .update(libro === 'ventas' ? { archivo_emitidos: nombre, emitidos_at: ahora, updated_by: auth.sesion.userId, updated_at: ahora } : { archivo_recibidos: nombre, recibidos_at: ahora, updated_by: auth.sesion.userId, updated_at: ahora })
      .eq('periodo', fechaPeriodo(periodo))
    if (errP) throw errP

    const nuevos = lectura.comprobantes.filter((c) => !clavesAntes.has(clave(c))).length
    await logAudit(admin, {
      userId: auth.sesion.userId,
      userName: auth.sesion.nombre,
      action: 'iva_importar',
      module: 'contable',
      entityType: 'iva_periodo',
      entityId: periodo,
      description: `Subió ${libro === 'ventas' ? 'Mis Comprobantes Emitidos' : 'Mis Comprobantes Recibidos'} de ${nombrePeriodo(periodo)}: ${lectura.comprobantes.length} comprobantes`,
      metadata: { archivo: nombre, libro, cantidad: lectura.comprobantes.length, nuevos, quitados: sobran.length, pares_cambiados: pares },
    })

    return NextResponse.json({
      ok: true,
      libro,
      cantidad: lectura.comprobantes.length,
      nuevos,
      actualizados: lectura.comprobantes.length - nuevos,
      quitados: sobran.length,
      avisos: lectura.avisos,
      periodo: await armarPeriodo(admin, periodo, true),
    })
  } catch (err) {
    console.error('[iva/importar]', err)
    return NextResponse.json({ error: 'No se pudo cargar el archivo' }, { status: 500 })
  }
}
