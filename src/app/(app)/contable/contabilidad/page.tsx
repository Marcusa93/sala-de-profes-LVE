'use client'

import Link from 'next/link'
import useSWR from 'swr'
import {
  BellRing, BookOpen, BookText, CalendarCheck, FileSpreadsheet, FileText, GraduationCap, Landmark, LineChart, ListTree, MessageCircleQuestion, Scale, Sigma, Sparkles, Workflow,
} from 'lucide-react'
import { Sector } from '../_components/Sector'
import { fetcherIva } from '../../iva/_components/formato'
import { LECCION, type AprenderRespuesta } from '@/lib/contable/automatico'

// ---------------------------------------------------------------------------
// Contable · Contabilidad (Marco, 13/12 y 14/12)
// ---------------------------------------------------------------------------
// El plan de cuentas, los asientos y los reportes para el contador. Ningún
// asiento se carga a mano: cada noche se generan solos desde Fudo, Cuentas
// corrientes y ARCA. Las personas revisan, le enseñan al sistema y cierran el
// mes. Arriba, el consejo del día: lo próximo que conviene hacer o aprender.
// ---------------------------------------------------------------------------

function Consejo() {
  const { data } = useSWR<AprenderRespuesta>('/api/contable/aprender', fetcherIva, { revalidateOnFocus: false })
  const c = data?.consejo
  if (!c) return null
  const href = c.href ?? (c.leccion ? `/contable/contabilidad/aprender?leccion=${c.leccion}` : null)
  return (
    <div className="space-y-1.5 rounded-2xl bg-[#006d5a] p-3.5 text-white">
      <p className="flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-wider text-white/70"><Sparkles className="size-3.5" /> Para hoy</p>
      <p className="text-[13.5px] font-semibold leading-snug">{c.texto}</p>
      <div className="flex flex-wrap gap-3 text-[12px] font-bold">
        {href && <Link href={href} className="underline">Ir</Link>}
        {c.leccion && c.href && <Link href={`/contable/contabilidad/aprender?leccion=${c.leccion}`} className="underline text-white/80">Cómo se hace: {LECCION[c.leccion]?.titulo}</Link>}
      </div>
    </div>
  )
}

export default function ContabilidadPage() {
  return (
    <Sector
      titulo="Contabilidad"
      subtitulo="Asientos automáticos, revisión, cierre y reportes"
      icon={BookOpen}
      arriba={<Consejo />}
      partes={[
        { titulo: 'Aprender', descripcion: 'Lecciones cortas para Joaquín y el contador: cómo funciona, debe y haber, cómo enseñarle al sistema, conciliar, cerrar', icon: GraduationCap, href: '/contable/contabilidad/aprender' },
        { titulo: 'Automático', descripcion: 'Qué hizo el sistema anoche, el control diario y las reglas que aprendió. Acá se le enseña lo que no sabe', icon: Workflow, href: '/contable/contabilidad/automatico' },
        { titulo: 'Preguntale al contable', descripcion: 'Preguntas en castellano sobre los números o sobre conceptos. Responde solo con datos reales', icon: MessageCircleQuestion, href: '/contable/contabilidad/preguntar' },
        { titulo: 'Bancos', descripcion: 'Subí el extracto y se concilia solo lo que ya está asentado. Lo demás viene con propuesta', icon: Landmark, href: '/contable/contabilidad/bancos' },
        { titulo: 'Leer una factura', descripcion: 'Foto o PDF de una factura: se leen los datos y se cargan en IVA compras', icon: FileText, href: '/contable/contabilidad/facturas' },
        { titulo: 'Vencimientos', descripcion: 'Impuestos, préstamos, servicios y cheques diferidos, con aviso al celular', icon: BellRing, href: '/contable/contabilidad/vencimientos' },
        { titulo: 'Libro diario y ajustes', descripcion: 'Todos los asientos, con su origen y por qué. Ajustes del contador y lo que quedó sin imputar', icon: FileSpreadsheet, href: '/contable/contabilidad/diario' },
        { titulo: 'Sumas y saldos', descripcion: 'El balance de todas las cuentas: cuánto se movió y cuánto quedó, por centro de costo', icon: Sigma, href: '/contable/contabilidad/sumas' },
        { titulo: 'Libro mayor', descripcion: 'Todo lo que pasó en una cuenta, movimiento por movimiento, con el saldo que va quedando', icon: BookText, href: '/contable/contabilidad/mayor' },
        { titulo: 'Cierre del mes', descripcion: 'La lista de lo que falta. Con el mes cerrado no se puede tocar nada', icon: CalendarCheck, href: '/contable/contabilidad/cierre' },
        { titulo: 'Informe y resultados', descripcion: 'Estado de resultados por sucursal y el informe del mes para los socios', icon: LineChart, href: '/contable/contabilidad/informe' },
        { titulo: 'Plan de cuentas', descripcion: 'Las cuentas, los centros de costo y las cuentas de cada regla', icon: ListTree, href: '/contable/contabilidad/plan' },
        { titulo: 'Saldos iniciales', descripcion: 'El saldo de cada cuenta el día antes del arranque: el asiento de apertura', icon: Scale, href: '/contable/contabilidad/apertura' },
      ]}
    />
  )
}
