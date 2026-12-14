import { NextResponse } from 'next/server'
import * as XLSX from 'xlsx'
import { logAudit } from '@/lib/audit'
import { MENSAJE_FALTA_PLAN, faltaTablaPlan, sesionContable } from '@/lib/contable/plan-servidor'
import { confirmarLinea, guardarExtracto, leerExtractos, leerLineas, proponerExtracto } from '@/lib/contable/bancos-servidor'
import { leerExtractoIA } from '@/lib/contable/ia-tareas'
import { iaDisponible } from '@/lib/contable/ia'
import { BANCOS, type BancoClave, type ExtractosRespuesta } from '@/lib/contable/automatico'

// ---------------------------------------------------------------------------
// /api/contable/bancos — extractos y conciliación
// ---------------------------------------------------------------------------
// GET ?id=<extracto>: la lista de extractos y, si hay id, sus renglones.
// POST multipart { archivo, banco }: lee el extracto (PDF, foto, Excel o CSV),
//   guarda los renglones, concilia lo que ya está asentado y propone el resto.
// POST json, según la acción:
//   { accion: 'confirmar', id, cuenta_id, centro_costo, detalle?, recordar? }
//   { accion: 'ignorar', id } · { accion: 'reabrir', id }
//   { accion: 'reproponer', extracto_id } · { accion: 'borrar', extracto_id }
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'
export const maxDuration = 300

const UUID = /^[0-9a-f-]{36}$/i
const MAX = 15 * 1024 * 1024

export async function GET(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin } = auth.sesion
    const id = new URL(request.url).searchParams.get('id')
    const extractos = await leerExtractos(admin)
    const extracto = id && UUID.test(id) ? extractos.find((e) => e.id === id) ?? null : null
    const r: ExtractosRespuesta = { disponible: true, extractos, extracto, lineas: extracto ? await leerLineas(admin, extracto.id) : null }
    return NextResponse.json(r)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ disponible: false, error: `${MENSAJE_FALTA_PLAN} Y también 20261226_contable_automatico.sql.` })
    console.error('[contable/bancos] GET', err)
    return NextResponse.json({ error: 'No se pudo leer' }, { status: 500 })
  }
}

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre } = auth.sesion

    if ((request.headers.get('content-type') ?? '').includes('multipart/form-data')) {
      const form = await request.formData()
      const archivo = form.get('archivo')
      const banco = String(form.get('banco') ?? '') as BancoClave
      if (!(banco in BANCOS)) return NextResponse.json({ error: 'Elegí el banco' }, { status: 400 })
      if (!(archivo instanceof File) || !archivo.size) return NextResponse.json({ error: 'Falta el archivo' }, { status: 400 })
      if (archivo.size > MAX) return NextResponse.json({ error: 'El archivo pesa más de 15 MB' }, { status: 400 })
      if (!iaDisponible()) return NextResponse.json({ error: 'La lectura de extractos necesita la IA, que no está configurada' }, { status: 503 })
      const buf = Buffer.from(await archivo.arrayBuffer())
      const nombreArch = archivo.name.slice(0, 200)
      const esPlanilla = /\.(xlsx|xls|csv|txt)$/i.test(nombreArch)
      let texto: string | undefined
      if (esPlanilla) {
        const libro = XLSX.read(buf, { type: 'buffer', cellDates: true })
        texto = libro.SheetNames.map((n) => XLSX.utils.sheet_to_csv(libro.Sheets[n], { FS: ';' })).join('\n')
      }
      const tipo = archivo.type || (nombreArch.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg')
      const leido = await leerExtractoIA({ banco: BANCOS[banco], texto, archivo: texto ? undefined : { nombre: nombreArch, tipo, base64: buf.toString('base64') } })
      if (!leido.lineas.length) return NextResponse.json({ error: 'No se encontraron movimientos en el archivo' }, { status: 422 })
      const id = await guardarExtracto(admin, { banco, archivo: nombreArch, desde: leido.desde, hasta: leido.hasta, lineas: leido.lineas, usuario: userId })
      await proponerExtracto(admin, id)
      await logAudit(admin, { userId, userName: nombre, action: 'contable_extracto', module: 'contable', description: `Subió el extracto ${nombreArch} de ${BANCOS[banco]} (${leido.lineas.length} movimientos)` })
      return NextResponse.json({ ok: true, id, movimientos: leido.lineas.length })
    }

    const b = (await request.json().catch(() => null)) as Record<string, unknown> | null
    if (!b) return NextResponse.json({ error: 'Datos inválidos' }, { status: 400 })
    const id = Number(b.id)
    switch (b.accion) {
      case 'confirmar': {
        const cuenta = String(b.cuenta_id ?? '')
        if (!Number.isInteger(id) || !UUID.test(cuenta)) return NextResponse.json({ error: 'Elegí la cuenta' }, { status: 400 })
        const r = await confirmarLinea(admin, {
          id,
          cuenta_id: cuenta,
          centro_costo: typeof b.centro_costo === 'string' && b.centro_costo ? b.centro_costo : 'administracion',
          detalle: typeof b.detalle === 'string' ? b.detalle.slice(0, 200) : null,
          recordar: typeof b.recordar === 'string' ? b.recordar : null,
          usuario: userId,
        })
        if (!r.ok) return NextResponse.json({ error: r.error }, { status: 400 })
        return NextResponse.json({ ok: true })
      }
      case 'ignorar': {
        const { error } = await admin.from('contable_extracto_lineas').update({ estado: 'ignorada', revisado_por: userId, revisado_at: new Date().toISOString() }).eq('id', id).eq('estado', 'pendiente')
        if (error) throw error
        return NextResponse.json({ ok: true })
      }
      case 'reabrir': {
        const { data } = await admin.from('contable_extracto_lineas').select('estado, asiento_id').eq('id', id).single()
        const l = data as { estado: string; asiento_id: string | null } | null
        if (!l) return NextResponse.json({ error: 'No existe' }, { status: 404 })
        if (l.estado === 'asentada' && l.asiento_id) {
          const { error } = await admin.from('contable_asientos').delete().eq('id', l.asiento_id).eq('origen', 'extracto')
          if (error) return NextResponse.json({ error: error.message }, { status: 400 })
        }
        await admin.from('contable_extracto_lineas').update({ estado: 'pendiente', asiento_id: null, revisado_por: null, revisado_at: null }).eq('id', id)
        return NextResponse.json({ ok: true })
      }
      case 'reproponer': {
        const ext = String(b.extracto_id ?? '')
        if (!UUID.test(ext)) return NextResponse.json({ error: 'Extracto inválido' }, { status: 400 })
        await proponerExtracto(admin, ext)
        return NextResponse.json({ ok: true })
      }
      case 'borrar': {
        const ext = String(b.extracto_id ?? '')
        if (!UUID.test(ext)) return NextResponse.json({ error: 'Extracto inválido' }, { status: 400 })
        const { data } = await admin.from('contable_extracto_lineas').select('asiento_id').eq('extracto_id', ext).eq('estado', 'asentada')
        const ids = ((data ?? []) as { asiento_id: string | null }[]).map((x) => x.asiento_id).filter((x): x is string => !!x)
        if (ids.length) {
          const { error } = await admin.from('contable_asientos').delete().in('id', ids).eq('origen', 'extracto')
          if (error) return NextResponse.json({ error: error.message }, { status: 400 })
        }
        const { error } = await admin.from('contable_extractos').delete().eq('id', ext)
        if (error) throw error
        await logAudit(admin, { userId, userName: nombre, action: 'contable_extracto', module: 'contable', description: `Borró un extracto y ${ids.length} asientos suyos` })
        return NextResponse.json({ ok: true })
      }
      default:
        return NextResponse.json({ error: 'Acción desconocida' }, { status: 400 })
    }
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ error: 'Falta correr la migración 20261226_contable_automatico.sql' }, { status: 503 })
    console.error('[contable/bancos] POST', err)
    return NextResponse.json({ error: err instanceof Error ? err.message : 'No se pudo hacer' }, { status: 500 })
  }
}
