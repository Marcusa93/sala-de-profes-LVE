import type { SupabaseClient } from '@supabase/supabase-js'
import { leerGuardados } from './cuentas-servidor'
import { hoyAR } from './generador'
import type { ProximoVencimiento, TipoVencimiento, Vencimiento } from './automatico'

// ---------------------------------------------------------------------------
// Vencimientos: los cargados (únicos o mensuales) y los cheques diferidos
// ---------------------------------------------------------------------------

const DIA = 86_400_000
const dias = (a: string, b: string) => Math.round((Date.parse(`${b}T12:00:00Z`) - Date.parse(`${a}T12:00:00Z`)) / DIA)

/** El día del mes, sin pasarse del último (el 31 en febrero es el 28) */
function fechaDelMes(mes: string, dia: number) {
  const ultimo = new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 0)).getUTCDate()
  return `${mes}-${String(Math.min(dia, ultimo)).padStart(2, '0')}`
}
const mesSiguiente = (mes: string) => new Date(Date.UTC(Number(mes.slice(0, 4)), Number(mes.slice(5, 7)), 1)).toISOString().slice(0, 7)

/** La próxima fecha que falta pagar de un vencimiento (null: ya está hecho) */
export function proximaFecha(v: Pick<Vencimiento, 'fecha' | 'dia_mes' | 'hecho_hasta'>, hoy = hoyAR()): string | null {
  if (v.dia_mes) {
    // Después del último hecho; si nunca se marcó, el de este mes (aunque ya haya pasado)
    let mes = v.hecho_hasta ? v.hecho_hasta.slice(0, 7) : hoy.slice(0, 7)
    let f = fechaDelMes(mes, v.dia_mes)
    while (v.hecho_hasta && f <= v.hecho_hasta) {
      mes = mesSiguiente(mes)
      f = fechaDelMes(mes, v.dia_mes)
    }
    return f
  }
  if (!v.fecha) return null
  return v.hecho_hasta && v.hecho_hasta >= v.fecha ? null : v.fecha
}

export async function leerVencimientos(admin: SupabaseClient): Promise<Vencimiento[]> {
  const { data, error } = await admin.from('contable_vencimientos').select('id, titulo, tipo, fecha, dia_mes, monto, aviso_dias, hecho_hasta, nota, activo').order('created_at')
  if (error) throw error
  return ((data ?? []) as Vencimiento[]).map((v) => ({ ...v, monto: v.monto == null ? null : Number(v.monto) }))
}

/** Lo que vence en los próximos `horizonte` días (y lo vencido sin hacer) */
export async function proximosVencimientos(admin: SupabaseClient, horizonte = 45): Promise<ProximoVencimiento[]> {
  const hoy = hoyAR()
  const [venc, guardados] = await Promise.all([leerVencimientos(admin), leerGuardados(admin).catch(() => null)])
  const out: ProximoVencimiento[] = []
  for (const v of venc) {
    if (!v.activo) continue
    const f = proximaFecha(v, hoy)
    if (!f) continue
    const d = dias(hoy, f)
    if (d <= horizonte) out.push({ id: v.id, titulo: v.titulo, tipo: v.tipo as TipoVencimiento, fecha: f, monto: v.monto, dias: d, editable: true })
  }
  for (const m of guardados?.manuales ?? []) {
    if ((m.medio !== 'cheque' && m.medio !== 'echeq') || m.tipo !== 'pago' || (m.cheque_estado ?? 'pendiente') !== 'pendiente') continue
    const f = m.fecha_cobro ?? m.fecha
    const d = dias(hoy, f)
    if (d <= horizonte) {
      out.push({ id: `cheque:${m.id}`, titulo: `Cheque ${m.numero ?? ''} · CUIT ${m.cuit}${m.cuenta ? ` · ${m.cuenta}` : ''}`.replace('  ', ' '), tipo: 'cheque', fecha: f, monto: m.importe, dias: d, editable: false })
    }
  }
  return out.sort((a, b) => a.fecha.localeCompare(b.fecha))
}

/** Los que hay que avisar hoy: dentro de su aviso o vencidos */
export async function vencimientosParaAvisar(admin: SupabaseClient): Promise<ProximoVencimiento[]> {
  const [proximos, venc] = await Promise.all([proximosVencimientos(admin, 30), leerVencimientos(admin)])
  const aviso = new Map(venc.map((v) => [v.id, v.aviso_dias]))
  return proximos.filter((p) => p.dias <= (p.tipo === 'cheque' ? 2 : aviso.get(p.id) ?? 3))
}
