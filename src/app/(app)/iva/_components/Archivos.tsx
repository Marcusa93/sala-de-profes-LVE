'use client'

import { useRef, useState } from 'react'
import { toast } from 'sonner'
import { FileSpreadsheet, Upload } from 'lucide-react'
import { cn } from '@/lib/utils'
import type { PeriodoIva } from '@/lib/iva/tipos'
import { BOTON, enviarIva, TARJETA } from './formato'

// ---------------------------------------------------------------------------
// Subir Mis Comprobantes Emitidos y Recibidos de ARCA (se puede de a dos)
// ---------------------------------------------------------------------------

type Respuesta = { libro: 'ventas' | 'compras'; cantidad: number; nuevos: number; quitados: number; avisos: string[]; periodo: PeriodoIva }

const cuando = (iso: string) =>
  new Date(iso).toLocaleString('es-AR', { day: 'numeric', month: 'numeric', hour: '2-digit', minute: '2-digit', timeZone: 'America/Argentina/Buenos_Aires' })

function Estado({ titulo, archivo, at, cantidad }: { titulo: string; archivo: string | null; at: string | null; cantidad: number }) {
  return (
    <div className="flex items-start gap-2">
      <FileSpreadsheet className={cn('mt-0.5 size-4 shrink-0', archivo ? 'text-[#006d5a]' : 'text-[#c9c2b8]')} />
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-semibold text-[#3d2c24]">{titulo}</p>
        {archivo ? (
          <p className="truncate text-[11px] text-[#7d6c64]">
            {cantidad.toLocaleString('es-AR')} comprobantes · {archivo}
            {at ? ` · ${cuando(at)}` : ''}
          </p>
        ) : (
          <p className="text-[11px] font-semibold text-[#b0762a]">Falta subir</p>
        )}
      </div>
    </div>
  )
}

export function Archivos({ p, onCambio }: { p: PeriodoIva; onCambio: (p: PeriodoIva) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const [subiendo, setSubiendo] = useState(false)

  async function subir(files: FileList | null) {
    if (!files?.length) return
    setSubiendo(true)
    try {
      for (const f of Array.from(files)) {
        const fd = new FormData()
        fd.append('archivo', f)
        const r = await enviarIva<Respuesta>(`/api/iva/${p.periodo}/importar`, { method: 'POST', body: fd })
        if (!r.ok) {
          toast.error(`${f.name}: ${r.error}`, { duration: 9000 })
          continue
        }
        onCambio(r.data.periodo)
        const que = r.data.libro === 'ventas' ? 'Ventas (emitidos)' : 'Compras (recibidos)'
        toast.success(`${que}: ${r.data.cantidad.toLocaleString('es-AR')} comprobantes${r.data.quitados ? `. Se sacaron ${r.data.quitados} que ya no estaban en ARCA` : ''}`)
        for (const a of r.data.avisos) toast.message(a)
      }
    } finally {
      setSubiendo(false)
      if (ref.current) ref.current.value = ''
    }
  }

  return (
    <section className={TARJETA}>
      <p className="text-[13px] font-bold text-[#3d2c24]">Archivos de ARCA</p>
      <Estado titulo="Ventas · Mis Comprobantes Emitidos" archivo={p.datos.archivo_emitidos} at={p.datos.emitidos_at} cantidad={p.resumen.ventas.cantidad} />
      <Estado titulo="Compras · Mis Comprobantes Recibidos" archivo={p.datos.archivo_recibidos} at={p.datos.recibidos_at} cantidad={p.resumen.compras.cantidad - p.resumen.compras.manuales} />
      <input
        ref={ref}
        type="file"
        multiple
        accept=".xlsx,.xls,.csv,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet,application/vnd.ms-excel,text/csv"
        className="hidden"
        onChange={(e) => void subir(e.target.files)}
      />
      <button type="button" className={BOTON} disabled={subiendo} onClick={() => ref.current?.click()}>
        <Upload className="size-4" /> {subiendo ? 'Subiendo…' : p.datos.archivo_emitidos || p.datos.archivo_recibidos ? 'Subir de nuevo o el que falta' : 'Subir los archivos de ARCA'}
      </button>
      <p className="text-[10.5px] leading-snug text-[#a39e97]">
        ARCA → Mis Comprobantes → Emitidos y Recibidos, del 1 al último día del mes, en Excel o CSV. Se pueden elegir los dos juntos. Volver a subir uno reemplaza lo de ARCA y deja lo cargado a mano.
      </p>
    </section>
  )
}
