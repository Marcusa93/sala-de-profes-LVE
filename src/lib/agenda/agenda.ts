// ---------------------------------------------------------------------------
// Agenda del mes: control de stock y aceite de la freidora
// ---------------------------------------------------------------------------
// Pedido de Joaquín (01/12): la planificación que hoy va en un papel pasa a la
// app. Cada día dice qué toca y a quién; a esa persona le aparece en «Lo de
// hoy» y le llega un aviso. Este archivo es compartido (cliente y servidor):
// nombres, permisos y cómo se arma una rotación.
// ---------------------------------------------------------------------------

export const AGENDA_TIPOS = {
  control_stock: { label: 'Control de stock', icono: '📋' },
  aceite: { label: 'Aceite de la freidora', icono: '🛢️' },
} as const

export type AgendaTipo = keyof typeof AGENDA_TIPOS
export type AgendaDetalle = 'cambio' | 'filtrado'

export const DETALLES_ACEITE: Record<AgendaDetalle, string> = {
  cambio: 'Cambio de aceite',
  filtrado: 'Filtrado de aceite',
}

export function esAgendaTipo(v: unknown): v is AgendaTipo {
  return typeof v === 'string' && v in AGENDA_TIPOS
}

export function esDetalleAceite(v: unknown): v is AgendaDetalle {
  return v === 'cambio' || v === 'filtrado'
}

/** Quiénes arman y cambian la agenda. El resto la ve y marca lo suyo. */
export const ROLES_ARMAN_AGENDA = ['socio', 'encargado', 'chef'] as const

export function puedeArmarAgenda(role: string | null | undefined): boolean {
  return !!role && (ROLES_ARMAN_AGENDA as readonly string[]).includes(role)
}

/** Horas de los avisos (hora Argentina). */
export const HORA_AVISO = '09:00'
export const HORA_ATRASO = '22:30'

export type AgendaTarea = {
  id: string
  fecha: string
  tipo: AgendaTipo
  detalle: AgendaDetalle | null
  asignado_a: string | null
  asignado_nombre: string | null
  estado: 'pendiente' | 'hecha'
  hecho_por: string | null
  hecho_por_nombre: string | null
  hecho_at: string | null
  litros_nuevos: number | null
  litros_descartados: number | null
  nota: string | null
}

/** «Control de stock», «Cambio de aceite» o «Filtrado de aceite». */
export function nombreTarea(t: { tipo: string; detalle?: string | null }): string {
  if (t.tipo === 'aceite' && esDetalleAceite(t.detalle)) return DETALLES_ACEITE[t.detalle]
  return esAgendaTipo(t.tipo) ? AGENDA_TIPOS[t.tipo].label : t.tipo
}

export function iconoTarea(t: { tipo: string }): string {
  return esAgendaTipo(t.tipo) ? AGENDA_TIPOS[t.tipo].icono : '📌'
}

export const FECHA_RE = /^\d{4}-\d{2}-\d{2}$/
export const MES_RE = /^\d{4}-(0[1-9]|1[0-2])$/

/** Días de la semana: 0 = domingo … 6 = sábado (como Date.getDay). */
export const DIAS_SEMANA = [
  { n: 1, corto: 'L', largo: 'lunes' },
  { n: 2, corto: 'M', largo: 'martes' },
  { n: 3, corto: 'Mi', largo: 'miércoles' },
  { n: 4, corto: 'J', largo: 'jueves' },
  { n: 5, corto: 'V', largo: 'viernes' },
  { n: 6, corto: 'S', largo: 'sábado' },
  { n: 0, corto: 'D', largo: 'domingo' },
] as const

export function diaDeSemana(fecha: string): number {
  return new Date(`${fecha}T12:00:00Z`).getUTCDay()
}

export function sumarDias(fecha: string, dias: number): string {
  const d = new Date(`${fecha}T12:00:00Z`)
  d.setUTCDate(d.getUTCDate() + dias)
  return d.toISOString().slice(0, 10)
}

export function diasEntre(desde: string, hasta: string): number {
  return Math.round((Date.parse(`${hasta}T12:00:00Z`) - Date.parse(`${desde}T12:00:00Z`)) / 86_400_000)
}

export function primerDiaDelMes(mes: string): string {
  return `${mes}-01`
}

export function ultimoDiaDelMes(mes: string): string {
  const [y, m] = mes.split('-').map(Number)
  const ultimo = new Date(Date.UTC(y, m, 0)).getUTCDate()
  return `${mes}-${String(ultimo).padStart(2, '0')}`
}

export function moverMes(mes: string, delta: number): string {
  const [y, m] = mes.split('-').map(Number)
  const d = new Date(Date.UTC(y, m - 1 + delta, 1))
  return d.toISOString().slice(0, 7)
}

/** Las fechas del mes que caen en esos días de la semana, en orden. */
export function fechasDelMes(mes: string, diasSemana: number[]): string[] {
  const out: string[] = []
  const fin = ultimoDiaDelMes(mes)
  for (let f = primerDiaDelMes(mes); f <= fin; f = sumarDias(f, 1)) {
    if (diasSemana.includes(diaDeSemana(f))) out.push(f)
  }
  return out
}

export type FilaRotacion = { fecha: string; asignado_a: string | null; detalle: AgendaDetalle | null }

/**
 * Arma la rotación de un mes: a cada fecha le toca la persona siguiente de la
 * lista, empezando por `empezarPor`.
 * Aceite: es cambio cada `cambioCada` semanas a partir de `primerCambio`, y
 * filtrado el resto. Si hay `quienCambia`, el cambio lo hace siempre esa
 * persona y la rotación queda para los filtrados (como en el papel de
 * diciembre: cambio Meli, filtrado Cami → Luis → Sofi).
 */
export function armarRotacion(p: {
  tipo: AgendaTipo
  fechas: string[]
  personas: string[]
  empezarPor?: string | null
  primerCambio?: string | null
  cambioCada?: number | null
  quienCambia?: string | null
}): FilaRotacion[] {
  let i = Math.max(0, p.empezarPor ? p.personas.indexOf(p.empezarPor) : 0)
  const siguiente = (): string | null => {
    if (p.personas.length === 0) return null
    const id = p.personas[i % p.personas.length]
    i++
    return id
  }
  return p.fechas.map((fecha) => {
    if (p.tipo !== 'aceite') return { fecha, asignado_a: siguiente(), detalle: null }
    const cada = Math.max(1, p.cambioCada ?? 4)
    const dif = p.primerCambio ? diasEntre(p.primerCambio, fecha) : -1
    const esCambio = dif >= 0 && dif % 7 === 0 && (dif / 7) % cada === 0
    if (esCambio) return { fecha, asignado_a: p.quienCambia || siguiente(), detalle: 'cambio' }
    return { fecha, asignado_a: siguiente(), detalle: 'filtrado' }
  })
}
