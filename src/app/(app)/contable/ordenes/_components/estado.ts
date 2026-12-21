import type { EstadoOrden } from '@/lib/contable/ordenes'

export const COLOR_ESTADO: Record<EstadoOrden, string> = {
  armada: 'bg-[#fdf3e3] text-[#9a6418]',
  autorizada: 'bg-[#006d5a]/10 text-[#006d5a]',
  pagada: 'bg-[#f3efe9] text-[#7d6c64]',
  anulada: 'bg-[#fef2f2] text-[#ea504c]',
}
