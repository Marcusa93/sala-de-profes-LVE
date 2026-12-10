import type { SupabaseClient } from '@supabase/supabase-js'
import { esCheque, SALDO_AL_INICIAL } from './cuentas'
import type { Cheque, ChequesRespuesta } from './cheques'
import { leerGuardados } from './cuentas-servidor'

// ---------------------------------------------------------------------------
// Control de cheques — lado servidor (lib/contable/cheques)
// ---------------------------------------------------------------------------

const DIA = 86_400_000
export const hoyAR = () => new Date(Date.now() - 3 * 3600_000).toISOString().slice(0, 10)
const sumarDias = (f: string, n: number) => new Date(Date.parse(`${f}T12:00:00Z`) + n * DIA).toISOString().slice(0, 10)

/** Proveedores de las compras de ARCA del último año (CUIT y nombre) */
async function proveedoresArca(admin: SupabaseClient): Promise<Map<string, string>> {
  const nombres = new Map<string, string>()
  const desde = sumarDias(hoyAR(), -400)
  for (let i = 0; ; i += 1000) {
    const { data, error } = await admin
      .from('iva_comprobantes')
      .select('doc_nro, denominacion')
      .eq('libro', 'compras')
      .gte('fecha', desde)
      .order('fecha', { ascending: false })
      .order('id')
      .range(i, i + 999)
    if (error) throw error
    for (const d of (data ?? []) as { doc_nro: string | null; denominacion: string | null }[]) {
      if (d.doc_nro && /^\d{11}$/.test(d.doc_nro) && !nombres.has(d.doc_nro)) nombres.set(d.doc_nro, d.denominacion ?? d.doc_nro)
    }
    if (!data || data.length < 1000) break
  }
  return nombres
}

export async function armarCheques(admin: SupabaseClient): Promise<ChequesRespuesta> {
  const [{ guardados, manuales, sinTabla, sinCheques }, arca] = await Promise.all([leerGuardados(admin), proveedoresArca(admin)])
  const guardado = new Map(guardados.map((g) => [g.cuit, g]))
  const nombre = (cuit: string) => guardado.get(cuit)?.nombre ?? arca.get(cuit) ?? cuit

  const cheques: Cheque[] = manuales
    .filter((m) => m.tipo === 'pago' && esCheque(m.medio))
    .map((m): Cheque => ({
      id: m.id,
      cuit: m.cuit,
      proveedor: nombre(m.cuit),
      medio: m.medio === 'echeq' ? 'echeq' : 'cheque',
      cuenta: m.cuenta,
      numero: m.numero,
      emitido: m.fecha,
      cobro: m.fecha_cobro ?? m.fecha,
      importe: m.importe,
      estado: m.cheque_estado ?? 'pendiente',
      debitadoEl: m.cheque_debitado_el,
      motivo: m.cheque_motivo,
      nota: m.nota,
      dentroDelSaldo: m.fecha <= (guardado.get(m.cuit)?.saldo_al ?? SALDO_AL_INICIAL),
    }))
    .sort((a, b) => a.cobro.localeCompare(b.cobro) || a.proveedor.localeCompare(b.proveedor, 'es'))

  const lista = new Map<string, string>()
  for (const g of guardados) lista.set(g.cuit, g.nombre)
  for (const [cuit, n] of arca) if (!lista.has(cuit)) lista.set(cuit, n)
  const proveedores = [...lista].map(([cuit, n]) => ({ cuit, nombre: n })).sort((a, b) => a.nombre.localeCompare(b.nombre, 'es'))

  return { disponible: true, cheques, proveedores, hoy: hoyAR(), sinTabla, sinCheques }
}
