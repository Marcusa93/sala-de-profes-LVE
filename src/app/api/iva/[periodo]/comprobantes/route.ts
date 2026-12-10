import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { ALICUOTAS, PERIODO_RE, infoTipo, nombrePeriodo, r2 } from '@/lib/iva/reglas'
import { MENSAJE_FALTA_TABLA, armarPeriodo, asegurarPeriodo, faltaTablaIva, fechaPeriodo, plata, sesionIva } from '@/lib/iva/servidor'

// ---------------------------------------------------------------------------
// POST /api/iva/[periodo]/comprobantes — cargar a mano un comprobante de compra
// ---------------------------------------------------------------------------
// Para lo que no figura en Mis Comprobantes: las notas de débito de los bancos
// (BBVA, Macro), que salen del resumen bancario. Body:
//   { fecha, tipo, punto_venta, numero, cuit, denominacion, alicuota, neto,
//     iva, total?, no_gravado?, exento?, nota? }
// Si viene el total, la diferencia con neto + IVA va a "otros tributos" (las
// ND de los bancos traen percepciones: en octubre, Macro y BBVA). Sin total,
// es neto + IVA. La fecha puede ser del mes o de antes (nunca después).
// Con fudo: { local, id } (una factura A de Fudo que no está en ARCA), queda
// unida a ese gasto en el cruce con Fudo (lib/contable/cruce).
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const FECHA = /^\d{4}-\d{2}-\d{2}$/
const ultimoDia = (p: string) => new Date(Date.UTC(Number(p.slice(0, 4)), Number(p.slice(5, 7)), 0)).toISOString().slice(0, 10)

export async function POST(request: Request, { params }: { params: Promise<{ periodo: string }> }) {
  try {
    const auth = await sesionIva()
    if (auth.response) return auth.response
    const { periodo } = await params
    if (!PERIODO_RE.test(periodo)) return NextResponse.json({ error: 'Mes inválido' }, { status: 400 })
    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })

    const fecha = String(b.fecha ?? '')
    if (!FECHA.test(fecha) || fecha > ultimoDia(periodo) || fecha < '2020-01-01') {
      return NextResponse.json({ error: `La fecha tiene que ser de ${nombrePeriodo(periodo)} o de antes` }, { status: 400 })
    }
    const tipo = Number(b.tipo)
    if (!Number.isInteger(tipo) || tipo <= 0 || tipo > 999) return NextResponse.json({ error: 'Tipo de comprobante inválido' }, { status: 400 })
    const pv = Number(b.punto_venta)
    const numero = Number(b.numero)
    if (!Number.isInteger(pv) || pv < 0 || pv > 99999 || !Number.isInteger(numero) || numero <= 0) {
      return NextResponse.json({ error: 'Punto de venta o número inválido' }, { status: 400 })
    }
    const cuit = String(b.cuit ?? '').replace(/\D/g, '')
    if (cuit.length !== 11) return NextResponse.json({ error: 'El CUIT tiene que tener 11 números' }, { status: 400 })
    const denominacion = String(b.denominacion ?? '').trim().slice(0, 200)
    if (!denominacion) return NextResponse.json({ error: 'Falta el nombre del emisor' }, { status: 400 })
    const alicuota = Number(b.alicuota)
    if (!(ALICUOTAS as readonly number[]).includes(alicuota)) return NextResponse.json({ error: 'Alícuota inválida' }, { status: 400 })
    const neto = plata(b.neto)
    const iva = plata(b.iva)
    const noGravado = plata(b.no_gravado ?? 0)
    const exento = plata(b.exento ?? 0)
    const totalDado = b.total == null || b.total === '' ? null : plata(b.total)
    if (neto == null || iva == null || noGravado == null || exento == null || (b.total != null && b.total !== '' && totalDado == null)) {
      return NextResponse.json({ error: 'Los importes tienen que ser números de 0 para arriba' }, { status: 400 })
    }
    const otros = totalDado == null ? 0 : r2(totalDado - neto - iva - noGravado - exento)
    if (otros < 0) return NextResponse.json({ error: 'El total no puede ser menor que el neto más el IVA' }, { status: 400 })
    if (neto > 0 && Math.abs(iva - (neto * alicuota) / 100) > Math.max(1, neto * 0.001)) {
      return NextResponse.json({ error: `El IVA no coincide con el ${alicuota}% del neto (sería ${r2((neto * alicuota) / 100)})` }, { status: 400 })
    }
    const nota = String(b.nota ?? '').trim().slice(0, 500) || null
    const fudo = b.fudo as { local?: unknown; id?: unknown } | null | undefined
    const gastoFudo = fudo && (fudo.local === 'santa_fe' || fudo.local === 'la_24') && /^\d{1,12}$/.test(String(fudo.id ?? ''))
      ? { local: fudo.local, id: String(fudo.id) }
      : null
    if (fudo && !gastoFudo) return NextResponse.json({ error: 'Gasto de Fudo inválido' }, { status: 400 })

    const admin = auth.sesion.admin
    try {
      await asegurarPeriodo(admin, periodo)
    } catch (err) {
      if (faltaTablaIva(err)) return NextResponse.json({ error: MENSAJE_FALTA_TABLA }, { status: 503 })
      throw err
    }
    const info = infoTipo(tipo)
    const { data, error } = await admin
      .from('iva_comprobantes')
      .insert({
        periodo: fechaPeriodo(periodo),
        libro: 'compras',
        origen: 'manual',
        fecha,
        tipo,
        tipo_desc: info.desc,
        punto_venta: pv,
        numero,
        doc_tipo: 80,
        doc_nro: cuit,
        denominacion,
        moneda: '$',
        tipo_cambio: 1,
        neto_gravado: neto,
        no_gravado: noGravado,
        exento,
        otros_tributos: otros,
        iva,
        total: r2(neto + noGravado + exento + otros + iva),
        alicuotas: neto || iva ? [{ alicuota, neto, iva }] : [],
        fijado: true,
        nota,
        creado_por: auth.sesion.userId,
      })
      .select('id')
      .single()
    if (error) {
      if ((error as { code?: string }).code === '23505') return NextResponse.json({ error: 'Ese comprobante ya está cargado en este mes' }, { status: 409 })
      throw error
    }

    const nuevoId = (data as { id: string }).id
    if (gastoFudo) {
      // Unida al gasto de Fudo: si ese gasto estaba unido a otra compra o
      // marcado como revisado, se reemplaza. Sin la tabla del cruce, se sigue.
      const cruce = () => admin.from('contable_cruce_fudo')
      const borrar = await cruce().delete().eq('fudo_local', gastoFudo.local).eq('fudo_expense_id', gastoFudo.id).in('tipo', ['vinculo', 'fudo_sin_arca'])
      const unir = borrar.error ? borrar : await cruce().insert({ tipo: 'vinculo', comprobante_id: nuevoId, fudo_local: gastoFudo.local, fudo_expense_id: gastoFudo.id, creado_por: auth.sesion.userId })
      if (unir.error && !faltaTablaIva(unir.error)) console.error('[iva/comprobantes] no se pudo unir con el gasto de Fudo', unir.error)
    }

    await logAudit(admin, {
      userId: auth.sesion.userId,
      userName: auth.sesion.nombre,
      action: 'iva_comprobante_manual',
      module: 'contable',
      entityType: 'iva_comprobante',
      entityId: nuevoId,
      description: `Cargó a mano ${info.desc} ${pv}-${numero} de ${denominacion} (IVA ${iva}) en ${nombrePeriodo(periodo)}${gastoFudo ? `, desde el gasto #${gastoFudo.id} de Fudo` : ''}`,
    })
    return NextResponse.json(await armarPeriodo(admin, periodo, true))
  } catch (err) {
    console.error('[iva/comprobantes]', err)
    return NextResponse.json({ error: 'No se pudo guardar el comprobante' }, { status: 500 })
  }
}
