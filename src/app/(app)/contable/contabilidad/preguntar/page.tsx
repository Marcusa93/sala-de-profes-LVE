'use client'

import { useState } from 'react'
import { toast } from 'sonner'
import { Loader2, MessageCircleQuestion, Send, ThumbsDown, ThumbsUp } from 'lucide-react'
import { cn } from '@/lib/utils'
import { enviarIva } from '../../../iva/_components/formato'
import { Ayuda, Encabezado } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Preguntale al contable
// ---------------------------------------------------------------------------
// Preguntas sobre los números (responde con lo que calcula el sistema) o sobre
// conceptos (lo explica con ejemplos del bar). Cada respuesta se puede marcar
// como útil: se guarda para mejorar las respuestas.
// ---------------------------------------------------------------------------

type Mensaje = { pregunta: string; respuesta: string; id: number | null; util?: boolean }

const EJEMPLOS = [
  '¿Cómo vamos este mes contra el anterior?',
  '¿Cuánto le debemos a los proveedores y a quiénes?',
  '¿En qué se gastó más este mes?',
  '¿Qué es el IVA crédito fiscal?',
  '¿Qué tengo que hacer antes de cerrar el mes?',
  '¿Por qué la mercadería no aparece como gasto?',
]

export default function PreguntarPage() {
  const [mensajes, setMensajes] = useState<Mensaje[]>([])
  const [texto, setTexto] = useState('')
  const [pensando, setPensando] = useState(false)

  async function preguntar(p: string) {
    const pregunta = p.trim()
    if (!pregunta || pensando) return
    setPensando(true)
    setTexto('')
    const r = await enviarIva<{ ok: true; respuesta: string; id: number | null }>('/api/contable/preguntar', {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ pregunta, historial: mensajes.slice(-4).map((m) => ({ pregunta: m.pregunta, respuesta: m.respuesta })) }),
    })
    setPensando(false)
    if (!r.ok) {
      setTexto(pregunta)
      return void toast.error(r.error)
    }
    setMensajes((m) => [...m, { pregunta, respuesta: r.data.respuesta, id: r.data.id }])
  }

  async function marcar(i: number, util: boolean) {
    const m = mensajes[i]
    if (!m.id) return
    setMensajes((ms) => ms.map((x, j) => (j === i ? { ...x, util } : x)))
    await enviarIva('/api/contable/preguntar', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ accion: 'util', id: m.id, util }) })
  }

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-40">
      <Encabezado titulo="Preguntale al contable" subtitulo="Sobre los números o sobre cómo funciona" icon={MessageCircleQuestion} />
      <Ayuda leccion="preguntar" />

      {!mensajes.length && (
        <div className="flex flex-wrap gap-1.5">
          {EJEMPLOS.map((e) => (
            <button key={e} onClick={() => preguntar(e)} className="rounded-full bg-white px-3 py-1.5 text-[12px] text-[#3d2c24] ring-1 ring-[#ebe6df] active:bg-[#faf8f5]">{e}</button>
          ))}
        </div>
      )}

      <ul className="space-y-3">
        {mensajes.map((m, i) => (
          <li key={i} className="space-y-1.5">
            <p className="ml-10 rounded-2xl rounded-br-sm bg-[#006d5a] px-3 py-2 text-[13px] text-white">{m.pregunta}</p>
            <div className="mr-6 space-y-1.5 rounded-2xl rounded-bl-sm bg-white px-3 py-2 ring-1 ring-[#ebe6df]">
              <p className="whitespace-pre-wrap text-[13px] leading-snug text-[#3d2c24]">{m.respuesta}</p>
              {m.id && (
                <div className="flex items-center gap-2 text-[11px] text-[#a39e97]">
                  ¿Te sirvió?
                  <button aria-label="Sí" onClick={() => marcar(i, true)} className={cn('p-1', m.util === true && 'text-[#006d5a]')}><ThumbsUp className="size-3.5" /></button>
                  <button aria-label="No" onClick={() => marcar(i, false)} className={cn('p-1', m.util === false && 'text-[#c2410c]')}><ThumbsDown className="size-3.5" /></button>
                </div>
              )}
            </div>
          </li>
        ))}
        {pensando && <li className="flex items-center gap-2 text-[12px] text-[#7d6c64]"><Loader2 className="size-4 animate-spin" /> Mirando los números…</li>}
      </ul>

      <form onSubmit={(e) => { e.preventDefault(); preguntar(texto) }} className="fixed inset-x-0 bottom-20 z-10 mx-auto flex max-w-lg gap-2 px-4">
        <input value={texto} onChange={(e) => setTexto(e.target.value)} placeholder="Escribí tu pregunta…" className="min-w-0 flex-1 rounded-xl border border-[#ebe6df] bg-white px-3 py-2.5 text-sm shadow-sm focus:border-[#006d5a] focus:outline-none" />
        <button aria-label="Preguntar" disabled={pensando || !texto.trim()} className="rounded-xl bg-[#006d5a] px-3 text-white disabled:opacity-50"><Send className="size-4" /></button>
      </form>
    </div>
  )
}
