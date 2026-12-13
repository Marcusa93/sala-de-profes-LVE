import { NextResponse } from 'next/server'
import { logAudit } from '@/lib/audit'
import { ErrorPlanExcel, leerPlanExcel, type CuentaExcel } from '@/lib/contable/plan-excel'
import type { ResumenImportacion } from '@/lib/contable/plan'
import { MENSAJE_FALTA_PLAN, cuentasUsadas, faltaTablaPlan, leerCuentas, sesionContable, soloContador } from '@/lib/contable/plan-servidor'

// ---------------------------------------------------------------------------
// POST /api/contable/plan/importar   (multipart: archivo, confirmar=1)
// ---------------------------------------------------------------------------
// Lee el Excel del plan de cuentas. Sin confirmar devuelve qué cambiaría;
// con confirmar=1 lo aplica: agrega las cuentas nuevas y actualiza las que ya
// están (por código). Las que no están en el archivo no se tocan: se listan
// para que el contador decida si darlas de baja. Una cuenta con asientos no
// deja de ser imputable aunque el archivo lo diga.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const MAX_BYTES = 5 * 1024 * 1024
const CAMPOS = ['nombre', 'nivel', 'tipo', 'saldo_normal', 'imputable', 'centros', 'origen', 'observaciones', 'confianza'] as const

export async function POST(request: Request) {
  try {
    const auth = await sesionContable()
    if (auth.response) return auth.response
    const { admin, userId, nombre: quien, esContador } = auth.sesion
    if (!esContador) return soloContador()

    const form = await request.formData().catch(() => null)
    const archivo = form?.get('archivo')
    if (!archivo || typeof archivo === 'string') return NextResponse.json({ error: 'Falta el archivo' }, { status: 400 })
    if (archivo.size > MAX_BYTES) return NextResponse.json({ error: 'El archivo es muy grande (máximo 5 MB)' }, { status: 400 })
    const confirmar = form?.get('confirmar') === '1'

    let leidas: CuentaExcel[]
    try {
      leidas = leerPlanExcel(Buffer.from(await archivo.arrayBuffer()))
    } catch (err) {
      if (err instanceof ErrorPlanExcel) return NextResponse.json({ error: err.message }, { status: 400 })
      throw err
    }

    const [actuales, usadas] = await Promise.all([leerCuentas(admin), cuentasUsadas(admin)])
    const porCodigo = new Map(actuales.map((c) => [c.codigo, c]))
    const usadasSet = new Set(usadas)
    const r: ResumenImportacion = { nuevas: [], cambian: [], iguales: 0, noEstan: [], protegidas: [], aplicado: false }
    const cambios: { id: string | null; fila: CuentaExcel }[] = []

    for (const l of leidas) {
      const a = porCodigo.get(l.codigo)
      const fila = { ...l }
      if (a && usadasSet.has(a.id) && !l.imputable) {
        fila.imputable = true
        r.protegidas.push(l.codigo)
      }
      if (!a) {
        r.nuevas.push(l.codigo)
        cambios.push({ id: null, fila })
        continue
      }
      const campos = CAMPOS.filter((k) => JSON.stringify(a[k] ?? null) !== JSON.stringify(fila[k] ?? null))
      if (campos.length) {
        r.cambian.push({ codigo: l.codigo, campos })
        cambios.push({ id: a.id, fila })
      } else r.iguales++
    }
    const enArchivo = new Set(leidas.map((l) => l.codigo))
    r.noEstan = actuales.filter((c) => !enArchivo.has(c.codigo) && c.activa).map((c) => c.codigo)

    if (confirmar && cambios.length) {
      const ahora = new Date().toISOString()
      for (const c of cambios) {
        const fila = { ...c.fila, updated_by: userId, updated_at: ahora }
        const { error } = c.id ? await admin.from('contable_cuentas').update(fila).eq('id', c.id) : await admin.from('contable_cuentas').insert(fila)
        if (error) throw error
      }
      r.aplicado = true
      await logAudit(admin, {
        userId, userName: quien, action: 'contable_plan_importar', module: 'contable',
        description: `Importó el plan de cuentas (${archivo.name}): ${r.nuevas.length} nuevas, ${r.cambian.length} con cambios`,
      })
    }
    return NextResponse.json(r)
  } catch (err) {
    if (faltaTablaPlan(err)) return NextResponse.json({ error: MENSAJE_FALTA_PLAN }, { status: 409 })
    console.error('[contable/plan/importar]', err)
    return NextResponse.json({ error: 'No se pudo importar el plan' }, { status: 500 })
  }
}
