import { NextResponse } from 'next/server'
import { modoEgresados, respuestaError, secretoSucursalValido } from '@/lib/egresados/central'
import { canjesDeSucursal, ErrorEgresados, fichaPorId, registrarCanje, verificarCodigo, type DatosCanje } from '@/lib/egresados/nucleo'
import { canjearKiosco, registrarStockCanje, sumarCompra } from '@/lib/egresados/estrellitas'
import type { SucursalEgresados } from '@/lib/egresados/tipos'

// ---------------------------------------------------------------------------
// /api/egresados/sucursal — SOLO para el servidor de la 24.
// Authorization: Bearer <EGRESADOS_API_SECRET>. Sin secreto configurado: 503.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const SUCURSALES: SucursalEgresados[] = ['santa-fe', '24-de-septiembre']

export async function POST(request: Request) {
  if (modoEgresados() !== 'central' || !secretoSucursalValido(request)) {
    return NextResponse.json({ error: 'No autorizado.', codigo: 'no_autorizado' }, { status: 401 })
  }
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const sucursal = b.sucursal as SucursalEgresados
  try {
    if (!SUCURSALES.includes(sucursal)) throw new ErrorEgresados('Sucursal inválida.')
    if (b.accion === 'verificar') return NextResponse.json({ ficha: await verificarCodigo(String(b.codigo ?? '')) })
    if (b.accion === 'canje') {
      const datos: DatosCanje = {
        pase: String(b.pase ?? ''),
        tipo: b.tipo as DatosCanje['tipo'],
        detalle: typeof b.detalle === 'string' ? b.detalle : null,
        monto: Number(b.monto ?? 0),
        acompanante: b.acompanante === true,
      }
      const quien = typeof b.registrado_por === 'string' && b.registrado_por.trim() ? b.registrado_por.trim() : 'Equipo 24'
      return NextResponse.json(await registrarCanje(datos, sucursal, quien))
    }
    if (b.accion === 'sumar' || b.accion === 'kiosco') {
      const quien = typeof b.registrado_por === 'string' && b.registrado_por.trim() ? b.registrado_por.trim() : 'Equipo 24'
      const v = (b.venta ?? {}) as Record<string, unknown>
      const r = b.accion === 'sumar'
        ? await sumarCompra(String(b.pase ?? ''), { id: String(v.id ?? ''), elegible: Number(v.elegible ?? 0), fecha: String(v.fecha ?? '') }, sucursal, quien)
        : await canjearKiosco(String(b.pase ?? ''), String(b.item ?? ''), typeof b.producto === 'string' ? b.producto : null, sucursal, quien, typeof b.opciones_texto === 'string' ? b.opciones_texto : '')
      return NextResponse.json({ ...r, ficha: await fichaPorId(r.egresado_id) })
    }
    if (b.accion === 'kiosco_stock') {
      // La 24 avisa qué descontó de su stock en un canje del Kiosco (para la auditoría).
      const st = (b.stock ?? {}) as Record<string, unknown>
      await registrarStockCanje(
        String(b.canje_id ?? ''),
        { ...st, ok: st.ok === true, mensaje: String(st.mensaje ?? '').slice(0, 300) },
        { egresado_id: String(b.egresado_id ?? ''), item: String(b.item ?? ''), por: String(b.por ?? 'Equipo 24') },
      )
      return NextResponse.json({ ok: true })
    }
    if (b.accion === 'historial') return NextResponse.json({ canjes: await canjesDeSucursal(sucursal, 100) })
    throw new ErrorEgresados('Acción desconocida.')
  } catch (e) {
    return respuestaError(e)
  }
}
