import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { auditar, nombreDe } from '@/lib/tienda/staff'
import { faltaMigracion } from '@/lib/tienda/db'
import { modoEgresados, respuestaError, sucursalActual } from '@/lib/egresados/central'
import { db, ErrorEgresados } from '@/lib/egresados/nucleo'
import { leerAlertas, repasoEstrellitas, revisarAlerta } from '@/lib/egresados/auditoria-estrellitas'
import {
  anularCompra,
  borrarItemKiosco,
  buscarCarta,
  leerVentaFudo,
  darEstrellitas,
  guardarConfigEstrellitas,
  guardarItemKiosco,
  panelEstrellitas,
} from '@/lib/egresados/estrellitas'

// ---------------------------------------------------------------------------
// /api/egresados/estrellitas — gestión de las Estrellitas y El Kiosco (Santa Fe).
// GET: ajustes, Kiosco, totales (lo que se debe a los socios) y últimos movimientos.
// POST { accion }: config y item/borrar_item (socio) · dar, anular, buscar_carta,
//   alertas, revisar_alerta y auditar (socio o encargado).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const ROLES = ['socio', 'encargado'] as const
const SIN_MIGRACION = { error: 'Falta actualizar la base para las estrellitas (migración 20261229_club_estrellitas).', codigo: 'sin_migracion' }

export async function GET() {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  if (modoEgresados() !== 'central') return NextResponse.json({ error: 'Solo en Santa Fe.' }, { status: 404 })
  try {
    const panel = await panelEstrellitas()
    if (!panel) return NextResponse.json(SIN_MIGRACION, { status: 503 })
    return NextResponse.json(panel, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json(SIN_MIGRACION, { status: 503 })
    return respuestaError(e)
  }
}

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  if (modoEgresados() !== 'central') return NextResponse.json({ error: 'Solo en Santa Fe.' }, { status: 404 })
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  const admin = db()
  const esSocio = auth.user.role === 'socio'
  const soloSocio = () => {
    if (!esSocio) throw new ErrorEgresados('Esto lo cambia un socio.', 403)
  }
  try {
    switch (b.accion) {
      case 'config': {
        soloSocio()
        await guardarConfigEstrellitas(b, admin)
        await auditar(admin, auth.user.id, 'estrellitas_config', 'club_estrellitas_config', '1', 'Cambió las reglas de las estrellitas')
        return NextResponse.json({ ok: true })
      }
      case 'item': {
        soloSocio()
        const id = await guardarItemKiosco(b, admin)
        await auditar(admin, auth.user.id, 'kiosco_item', 'club_kiosco', id, `Guardó ${String(b.nombre ?? '')} en El Kiosco`)
        return NextResponse.json({ ok: true, id })
      }
      case 'borrar_item': {
        soloSocio()
        const id = String(b.id ?? '')
        await borrarItemKiosco(id, admin)
        await auditar(admin, auth.user.id, 'kiosco_borrar', 'club_kiosco', id, 'Sacó un producto de El Kiosco')
        return NextResponse.json({ ok: true })
      }
      case 'dar': {
        const id = String(b.egresado_id ?? '')
        const quien = (await nombreDe(admin, auth.user.id)) ?? 'Equipo'
        await darEstrellitas(id, b.cantidad, b.motivo, quien, auth.user.id, admin)
        await auditar(admin, auth.user.id, 'estrellitas_dar', 'egresado', id, `${String(b.cantidad)} estrellitas: ${String(b.motivo ?? '')}`)
        return NextResponse.json({ ok: true })
      }
      case 'anular': {
        const id = String(b.id ?? '')
        await anularCompra(id, (await nombreDe(admin, auth.user.id)) ?? 'Equipo', admin)
        await auditar(admin, auth.user.id, 'estrellitas_anular', 'club_estrellitas', id, 'Anuló estrellitas')
        return NextResponse.json({ ok: true })
      }
      case 'buscar_carta':
        return NextResponse.json({ productos: await buscarCarta(b.q, admin) })
      case 'alertas':
        return NextResponse.json({ alertas: await leerAlertas(admin, true) }, { headers: { 'Cache-Control': 'no-store' } })
      case 'revisar_alerta': {
        const quien = (await nombreDe(admin, auth.user.id)) ?? 'Equipo'
        await revisarAlerta(String(b.id ?? ''), b.estado, b.nota, quien, admin)
        await auditar(admin, auth.user.id, 'estrellitas_alerta', 'club_estrellitas_alertas', String(b.id ?? ''), `Marcó una alerta como ${b.estado === 'descartada' ? 'descartada' : 'revisada'}`)
        return NextResponse.json({ ok: true })
      }
      case 'auditar': {
        // Repaso completo ahora (además del automático de cada hora)
        const r = await repasoEstrellitas((id) => leerVentaFudo(id, sucursalActual()), sucursalActual(), { forzar: true }, admin)
        return NextResponse.json({ ok: true, resultado: r })
      }
      default:
        throw new ErrorEgresados('Acción desconocida.')
    }
  } catch (e) {
    if (faltaMigracion(e)) return NextResponse.json(SIN_MIGRACION, { status: 503 })
    return respuestaError(e)
  }
}
