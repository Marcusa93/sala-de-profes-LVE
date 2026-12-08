import { format } from 'date-fns'
import { es } from 'date-fns/locale/es'
import type { AgendaTarea, AgendaTipo } from '@/lib/agenda/agenda'

export type Persona = { id: string; nombre: string; role: string }

/** Cómo terminó lo anterior: orden de la rotación, el último al que le tocó y el último cambio de aceite. */
export type Previa = { orden: string[]; ultimo: string | null; quien_cambia: string | null; ultimo_cambio: string | null }

export type AgendaMes = {
  disponible: boolean
  hoy: string
  mes: string
  yo: string
  puedeArmar: boolean
  tareas: AgendaTarea[]
  personas: Persona[]
  previas: Partial<Record<AgendaTipo, Previa>>
  precioLitro: number | null
}

export const fetcher = (url: string) => fetch(url).then((r) => (r.ok ? r.json() : null))

export function fechaDe(fecha: string): Date {
  return new Date(`${fecha}T12:00:00`)
}

/** «jueves 10/12» */
export function diaCorto(fecha: string): string {
  return format(fechaDe(fecha), "EEEE d/M", { locale: es })
}

/** «jueves 10 de diciembre» */
export function diaLargo(fecha: string): string {
  return format(fechaDe(fecha), "EEEE d 'de' MMMM", { locale: es })
}

export function nombreMes(mes: string): string {
  return format(fechaDe(`${mes}-01`), 'MMMM yyyy', { locale: es })
}

export function primerNombre(nombre: string | null | undefined): string {
  return (nombre ?? '').split(' ')[0] || 'Sin anotar'
}

export const fmtLitros = (n: number) => `${Number.isInteger(n) ? n : n.toLocaleString('es-AR', { maximumFractionDigits: 2 })} L`

export const fmtPesos = (n: number) => `$${Math.round(n).toLocaleString('es-AR')}`

export const INPUT = 'w-full rounded-xl border border-[#ebe6df] bg-[#faf8f5] px-3 py-2.5 text-sm text-[#3d2c24] focus:border-[#8b5e34] focus:outline-none'
export const LABEL = 'text-[10px] font-semibold uppercase tracking-wider text-[#a39e97]'
export const BOTON = 'flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#8b5e34] py-2.5 text-sm font-bold text-white active:scale-[0.98] disabled:opacity-50'
export const BOTON_SUAVE = 'flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#f3efe9] py-2.5 text-sm font-semibold text-[#7d6c64] active:scale-[0.98] disabled:opacity-50'
