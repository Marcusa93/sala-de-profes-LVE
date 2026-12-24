import { instanteDe } from '@/lib/attendance/jornada'
import { ventanaTurno } from '@/lib/turnos/rol-del-turno'

// ---------------------------------------------------------------------------
// Turno cortado: una persona puede tener más de un turno el mismo día
// ---------------------------------------------------------------------------
// 22/12/2026 (Joaquín): Lara hace 09–13 y 17–22, y varias pantallas mostraban
// un solo turno por día: ni ella ni los encargados veían el de la tarde, ni se
// notaba si faltaba cargarlo. Se usa igual en el servidor y en el navegador.
// ---------------------------------------------------------------------------

type Horario = { start_time: string; end_time: string }

export const porHora = <T extends { start_time: string }>(turnos: readonly T[]): T[] =>
  [...turnos].sort((a, b) => a.start_time.localeCompare(b.start_time))

/** "09:00–13:00" */
export const horario = (t: Horario) => `${t.start_time.slice(0, 5)}–${t.end_time.slice(0, 5)}`

/** "09:00–13:00 y 17:00–22:00" */
export const textoHorarios = (turnos: readonly Horario[]) => porHora(turnos).map(horario).join(' y ')

/**
 * El turno que corresponde a un fichaje: el que empieza más cerca de la entrada
 * (la misma regla que usan la liquidación y las horas de más). null si ese día
 * no tenía turno.
 */
export function turnoDelFichaje<T extends Horario>(turnos: readonly T[], fecha: string, entradaIso: string): T | null {
  const entrada = Date.parse(entradaIso)
  const distancia = (t: T) => Math.abs(ventanaTurno(fecha, t.start_time, t.end_time).inicio - entrada)
  return turnos.length ? turnos.reduce((a, b) => (distancia(b) < distancia(a) ? b : a)) : null
}

/** Se puede fichar antes de la hora: el mismo margen que usa cierrePrevisto (jornada.ts) */
const MARGEN_ENTRADA_MS = 2 * 3_600_000

/**
 * Los turnos que le quedan después del que está haciendo (o del que ya hizo).
 * El del fichaje es el último que empieza antes de la entrada, con 2 h de margen.
 */
export function turnosQueQuedan<T extends Horario & { shift_date: string }>(turnos: readonly T[], entradaIso: string, ahora = new Date()): T[] {
  const entrada = new Date(entradaIso).getTime()
  return porHora(turnos).filter((t) => {
    const inicio = instanteDe(t.shift_date, t.start_time.slice(0, 5)).getTime()
    let fin = instanteDe(t.shift_date, t.end_time.slice(0, 5)).getTime()
    if (fin <= inicio) fin += 86_400_000 // termina después de medianoche
    return inicio > entrada + MARGEN_ENTRADA_MS && fin > ahora.getTime()
  })
}
