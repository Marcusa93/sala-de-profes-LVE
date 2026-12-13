import * as XLSX from 'xlsx'
import { CODIGO, NORMAL_DE_TIPO, type Confianza, type SaldoNormal, type TipoCuenta } from './plan'

// ---------------------------------------------------------------------------
// Lectura del Excel del plan de cuentas (como Plan_de_Cuentas_LVE.xlsx)
// ---------------------------------------------------------------------------
// Busca la hoja con la fila de títulos «Código | Cuenta | …» y lee cada cuenta.
// Las columnas se reconocen por el título, no por la posición: el contador
// puede agregar, sacar o mover columnas.
// ---------------------------------------------------------------------------

export type CuentaExcel = {
  codigo: string
  nombre: string
  nivel: number
  tipo: TipoCuenta
  saldo_normal: SaldoNormal
  imputable: boolean
  centros: string[]
  origen: string | null
  observaciones: string | null
  confianza: Confianza | null
}

const norm = (v: unknown) => String(v ?? '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase().trim()

function tipoDe(v: unknown): TipoCuenta | null {
  const t = norm(v)
  if (t.startsWith('activo')) return 'activo'
  if (t.startsWith('pasivo')) return 'pasivo'
  if (t.startsWith('patrimonio')) return 'patrimonio_neto'
  if (t.includes('+') || t.startsWith('ingreso') || t.includes('positivo')) return 'resultado_positivo'
  if (t.includes('−') || t.includes('-') || t.startsWith('egreso') || t.startsWith('gasto') || t.startsWith('costo') || t.includes('negativo')) return 'resultado_negativo'
  return null
}

const CENTROS: Record<string, string> = { 'santa fe': 'santa_fe', 'la 24': 'la_24', produccion: 'produccion', administracion: 'administracion' }

export class ErrorPlanExcel extends Error {}

export function leerPlanExcel(buf: Buffer): CuentaExcel[] {
  let wb: XLSX.WorkBook
  try {
    wb = XLSX.read(buf, { type: 'buffer', raw: true, cellDates: false })
  } catch {
    throw new ErrorPlanExcel('No se pudo abrir el archivo. Tiene que ser un Excel (.xlsx).')
  }
  for (const nombre of wb.SheetNames) {
    const filas = XLSX.utils.sheet_to_json<unknown[]>(wb.Sheets[nombre], { header: 1, defval: null, raw: true, blankrows: false })
    const iTitulos = filas.findIndex((f) => f.some((c) => norm(c) === 'codigo') && f.some((c) => norm(c) === 'cuenta'))
    if (iTitulos < 0) continue
    const titulos = filas[iTitulos].map(norm)
    const col = (...nombres: string[]) => titulos.findIndex((t) => nombres.some((n) => t.startsWith(n)))
    const c = {
      codigo: col('codigo'), nombre: col('cuenta'), nivel: col('nivel'), tipo: col('tipo'), saldo: col('saldo normal'),
      imputable: col('imputable'), centro: col('centro'), origen: col('origen'), obs: col('observacion'), confianza: col('confianza'),
    }
    if (c.tipo < 0) throw new ErrorPlanExcel(`La hoja «${nombre}» no tiene la columna «Tipo».`)
    const cuentas: CuentaExcel[] = []
    const vistos = new Set<string>()
    for (const f of filas.slice(iTitulos + 1)) {
      const codigo = String(f[c.codigo] ?? '').trim()
      const tipo = tipoDe(f[c.tipo])
      if (!CODIGO.test(codigo) || !tipo) continue
      if (vistos.has(codigo)) throw new ErrorPlanExcel(`El código ${codigo} está dos veces.`)
      vistos.add(codigo)
      const nombreCuenta = String(f[c.nombre] ?? '').trim()
      if (!nombreCuenta) throw new ErrorPlanExcel(`La cuenta ${codigo} no tiene nombre.`)
      const saldo = String(f[c.saldo] ?? '').trim().toUpperCase()
      const texto = (i: number) => (i >= 0 ? String(f[i] ?? '').trim() || null : null)
      const conf = norm(f[c.confianza]).replace(/[[\]]/g, '')
      const nivel = Number(f[c.nivel])
      cuentas.push({
        codigo,
        nombre: nombreCuenta.slice(0, 200),
        nivel: Number.isInteger(nivel) && nivel >= 1 && nivel <= 6 ? nivel : Math.min(codigo.split('.').length, 6),
        tipo,
        saldo_normal: saldo === 'D' || saldo === 'H' ? saldo : NORMAL_DE_TIPO[tipo],
        imputable: ['si', 'sí', 'x', 'true', '1'].includes(norm(f[c.imputable])),
        centros: (texto(c.centro) ?? '').split('/').map((x) => CENTROS[norm(x)]).filter(Boolean),
        origen: texto(c.origen)?.slice(0, 300) ?? null,
        observaciones: texto(c.obs)?.slice(0, 500) ?? null,
        confianza: conf === 'seguro' || conf === 'probable' || conf === 'suponiendo' ? conf : null,
      })
    }
    if (!cuentas.length) throw new ErrorPlanExcel(`La hoja «${nombre}» no tiene cuentas debajo de los títulos.`)
    return cuentas
  }
  throw new ErrorPlanExcel('No encontré la hoja del plan: tiene que tener una fila de títulos con «Código» y «Cuenta».')
}
