import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { ESTADOS_CHEQUE } from '@/lib/contable/cheques'
import { armarCheques, hoyAR } from '@/lib/contable/cheques-servidor'
import { MEDIOS, esCheque, type EstadoCheque, type MedioPago } from '@/lib/contable/cuentas'
import { MENSAJE_FALTA_CHEQUES, MENSAJE_FALTA_TABLA_CUENTAS, faltaColumna } from '@/lib/contable/cuentas-servidor'
import { MENSAJE_FALTA_TABLA, faltaTablaIva, sesionIva } from '@/lib/iva/servidor'

// ---------------------------------------------------------------------------
// /api/contable/cheques — control de cheques emitidos
// ---------------------------------------------------------------------------
// GET: todos los cheques y e-cheq (pagos de las cuentas corrientes).
// POST { accion: 'estado', id, estado: 'pendiente'|'debitado'|'anulado', debitado_el?, motivo? }
// Cargar y borrar un cheque se hace con /api/contable/cuentas (es un pago).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const UUID = /^[0-9a-f-]{36}$/i
const pesos = (n: number) => `$${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`

export async function GET() {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    return NextResponse.json(await armarCheques(auth.sesion.admin))
  } catch (err) {
    if (faltaTablaIva(err)) return NextResponse.json({ disponible: false, error: MENSAJE_FALTA_TABLA })
    console.error('[contable/cheques]', err)
    return NextResponse.json({ error: 'No se pudieron leer los cheques' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { admin, userId, nombre: quien } = auth.sesion
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b || b.accion !== 'estado') return NextResponse.json({ error: 'Acción inválida' }, { status: 400 })
    const id = String(b.id ?? '')
    const estado = String(b.estado ?? '') as EstadoCheque
    if (!UUID.test(id) || !(estado in ESTADOS_CHEQUE)) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

    const { data, error } = await admin.from('contable_movimientos').select('id, cuit, tipo, medio, fecha, importe, cuenta, numero').eq('id', id).maybeSingle()
    if (error) throw error
    const m = data as { cuit: string; tipo: string; medio: string | null; fecha: string; importe: number; cuenta: string | null; numero: string | null } | null
    if (!m) return NextResponse.json({ error: 'Ese cheque ya no está' }, { status: 404 })
    if (m.tipo !== 'pago' || !esCheque(m.medio)) return NextResponse.json({ error: 'Eso no es un cheque' }, { status: 400 })

    const cambios: Record<string, unknown> = { cheque_estado: estado, cheque_debitado_el: null, cheque_motivo: null, cheque_estado_por: userId, cheque_estado_at: new Date().toISOString() }
    if (estado === 'debitado') {
      const f = String(b.debitado_el ?? '')
      if (!FECHA.test(f) || f < String(m.fecha).slice(0, 10) || f > hoyAR()) return NextResponse.json({ error: 'La fecha del débito tiene que ser desde el día que se dio el cheque hasta hoy' }, { status: 400 })
      cambios.cheque_debitado_el = f
    }
    if (estado === 'anulado') {
      const motivo = String(b.motivo ?? '').trim().slice(0, 200)
      if (!motivo) return NextResponse.json({ error: 'Contá qué pasó: si se anuló, se reemplazó o lo rechazó el banco' }, { status: 400 })
      cambios.cheque_motivo = motivo
    }
    const r = await admin.from('contable_movimientos').update(cambios).eq('id', id)
    if (r.error) throw r.error

    const { data: prov } = await admin.from('contable_proveedores').select('nombre').eq('cuit', m.cuit).maybeSingle()
    const cheque = `${MEDIOS[m.medio as MedioPago].toLowerCase()} N° ${m.numero ?? 's/n'} de ${m.cuenta ?? 'banco sin cargar'} por ${pesos(Number(m.importe))} a ${(prov as { nombre?: string } | null)?.nombre ?? m.cuit}`
    await logAudit(admin, {
      userId,
      userName: quien,
      action: `cheque_${estado}`,
      module: 'contable',
      entityType: 'contable_cheque',
      entityId: id,
      description:
        estado === 'debitado'
          ? `Marcó como debitado el ${cambios.cheque_debitado_el} el ${cheque}`
          : estado === 'anulado'
            ? `Marcó como anulado el ${cheque}: ${cambios.cheque_motivo}`
            : `Volvió a «por debitar» el ${cheque}`,
    })
    return NextResponse.json({ ok: true })
  } catch (err) {
    if (faltaTablaIva(err)) return NextResponse.json({ error: MENSAJE_FALTA_TABLA_CUENTAS }, { status: 503 })
    if (faltaColumna(err)) return NextResponse.json({ error: MENSAJE_FALTA_CHEQUES }, { status: 503 })
    console.error('[contable/cheques POST]', err)
    return NextResponse.json({ error: 'No se pudo guardar' }, { status: 500 })
  }
}
