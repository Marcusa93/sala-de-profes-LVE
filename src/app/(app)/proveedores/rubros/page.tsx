'use client'

import { useCallback, useEffect, useMemo, useState } from 'react'
import Link from 'next/link'
import { ChevronLeft, Loader2 } from 'lucide-react'
import { toast } from 'sonner'
import { FadeIn } from '@/components/ui/motion'
import { useProfileContext } from '@/lib/hooks/use-profile'
import { isSocio } from '@/lib/roles'
import { ETIQUETA_GRUPO, grupoDeRubro, type GrupoRubro } from '@/lib/compras/mercaderia'

// ---------------------------------------------------------------------------
// /proveedores/rubros — ponerle rubro a cada proveedor, de una sola vez.
// El food cost real cuenta solo las compras de mercadería (y las de
// proveedores sin rubro, hasta que se les ponga uno). Ver
// src/lib/compras/mercaderia.ts.
// ---------------------------------------------------------------------------

type Rubro = { valor: string; etiqueta: string; grupo: GrupoRubro }
type Proveedor = { id: string; nombre: string; rubro: string; grupo: GrupoRubro; gasto: number; vinculado: boolean }
type Datos = {
  dias: number
  gastosOk: boolean
  rubros: Rubro[]
  proveedores: Proveedor[]
  sinCargar: { nombre: string; gasto: number }[]
  sinProveedor: number
}

const COLOR_GRUPO: Record<GrupoRubro, string> = {
  mercaderia: '#006d5a',
  sin_rubro: '#d4943a',
  descartables: '#8b5e34',
  otros_gastos: '#a39e97',
}

function pesos(n: number) {
  return `$${Math.round(n).toLocaleString('es-AR')}`
}

export default function RubrosProveedoresPage() {
  const { profile, loading: profileLoading } = useProfileContext()
  const [datos, setDatos] = useState<Datos | null>(null)
  const [loading, setLoading] = useState(true)
  const [guardando, setGuardando] = useState<string | null>(null)
  const [verSinCompras, setVerSinCompras] = useState(false)

  const cargar = useCallback(async () => {
    setLoading(true)
    try {
      const res = await fetch('/api/proveedores/rubros', { cache: 'no-store' })
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? 'No se pudieron cargar los proveedores')
      setDatos(await res.json())
    } catch (err) {
      toast.error(err instanceof Error ? err.message : 'No se pudieron cargar los proveedores')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => { void cargar() }, [cargar])

  async function cambiarRubro(p: Proveedor, rubro: string) {
    if (!datos || rubro === p.rubro) return
    const anterior = datos
    setDatos({
      ...datos,
      proveedores: datos.proveedores.map((x) => (x.id === p.id ? { ...x, rubro, grupo: grupoDeRubro(rubro) } : x)),
    })
    setGuardando(p.id)
    try {
      const res = await fetch('/api/proveedores/rubros', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ id: p.id, rubro }),
      })
      if (!res.ok) throw new Error((await res.json().catch(() => ({})))?.error ?? 'No se pudo guardar')
    } catch (err) {
      setDatos(anterior)
      toast.error(err instanceof Error ? err.message : 'No se pudo guardar')
    } finally {
      setGuardando(null)
    }
  }

  // Totales del período por grupo (lo de proveedores no cargados o sin
  // proveedor cuenta como sin rubro, igual que en el food cost)
  const totales = useMemo(() => {
    const t: Record<GrupoRubro, number> = { mercaderia: 0, sin_rubro: 0, descartables: 0, otros_gastos: 0 }
    if (!datos) return t
    for (const p of datos.proveedores) t[p.grupo] += p.gasto
    for (const s of datos.sinCargar) t.sin_rubro += s.gasto
    t.sin_rubro += datos.sinProveedor
    return t
  }, [datos])

  const conCompras = datos?.proveedores.filter((p) => p.gasto > 0) ?? []
  const sinCompras = datos?.proveedores.filter((p) => p.gasto <= 0) ?? []

  if (!profileLoading && !isSocio(profile?.role)) {
    return (
      <div className="rounded-2xl bg-white p-6 text-center shadow-sm ring-1 ring-[#ebe6df]">
        <p className="text-[14px] text-[#3d2c24]">Esta pantalla es solo para socios.</p>
      </div>
    )
  }

  return (
    <div className="space-y-5">
      <FadeIn>
        <Link href="/proveedores" className="mb-1 flex items-center gap-1 text-[11px] text-[#a39e97] active:opacity-60">
          <ChevronLeft className="size-3.5" />
          Proveedores
        </Link>
        <h2 className="font-display text-xl tracking-tight text-[#3d2c24]">Rubro de cada proveedor</h2>
        <p className="mt-1 text-[12px] text-[#a39e97]">
          El food cost real cuenta solo las compras de mercadería. Los proveedores sin rubro se cuentan como
          mercadería hasta que se les ponga uno; descartables y otros gastos (mantenimiento, sueldos, limpieza,
          servicios) no se cuentan.
        </p>
      </FadeIn>

      {loading || !datos ? (
        <div className="flex items-center justify-center py-16 text-muted-foreground">
          <Loader2 className="mr-2 size-5 animate-spin" /> Cargando proveedores…
        </div>
      ) : (
        <FadeIn>
          <div className="space-y-4">
            {!datos.gastosOk && (
              <p className="rounded-xl bg-[#fdf6ec] px-3 py-2 text-[11px] text-[#d4943a]">
                No se pudieron leer los gastos de Fudo: los montos aparecen en cero.
              </p>
            )}

            <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(['mercaderia', 'sin_rubro', 'descartables', 'otros_gastos'] as GrupoRubro[]).map((g) => (
                <div key={g} className="rounded-xl bg-white px-3 py-2.5 shadow-sm ring-1 ring-[#ebe6df]">
                  <span className="text-[9px] font-semibold uppercase tracking-wider" style={{ color: COLOR_GRUPO[g] }}>
                    {ETIQUETA_GRUPO[g]}
                  </span>
                  <p className="mt-0.5 text-[15px] font-bold tabular-nums text-[#3d2c24]">{pesos(totales[g])}</p>
                </div>
              ))}
            </div>
            <p className="text-[10px] text-[#a39e97]">Compras cargadas en Fudo en los últimos {datos.dias} días.</p>

            <ListaProveedores
              proveedores={conCompras}
              rubros={datos.rubros}
              guardando={guardando}
              onCambiar={cambiarRubro}
            />

            {datos.sinCargar.length > 0 && (
              <div className="rounded-2xl bg-white p-4 shadow-sm ring-1 ring-[#ebe6df]">
                <p className="text-[12px] font-semibold text-[#3d2c24]">Proveedores de Fudo que no están en la app</p>
                <p className="mt-0.5 text-[11px] text-[#a39e97]">
                  Se cuentan como sin rubro. Para ponerles rubro, primero hay que vincularlos en Proveedores.
                </p>
                <ul className="mt-2 divide-y divide-[#f3efe9]">
                  {datos.sinCargar.map((s) => (
                    <li key={s.nombre} className="flex items-center justify-between py-1.5 text-[12px]">
                      <span className="text-[#3d2c24]">{s.nombre}</span>
                      <span className="tabular-nums text-[#a39e97]">{pesos(s.gasto)}</span>
                    </li>
                  ))}
                </ul>
              </div>
            )}

            {sinCompras.length > 0 && (
              <div>
                <button
                  type="button"
                  onClick={() => setVerSinCompras((v) => !v)}
                  className="text-[12px] font-semibold text-[#006d5a]"
                >
                  {verSinCompras ? 'Ocultar' : 'Ver'} {sinCompras.length} proveedores sin compras en {datos.dias} días
                </button>
                {verSinCompras && (
                  <div className="mt-2">
                    <ListaProveedores
                      proveedores={sinCompras}
                      rubros={datos.rubros}
                      guardando={guardando}
                      onCambiar={cambiarRubro}
                    />
                  </div>
                )}
              </div>
            )}
          </div>
        </FadeIn>
      )}
    </div>
  )
}

function ListaProveedores({
  proveedores,
  rubros,
  guardando,
  onCambiar,
}: {
  proveedores: Proveedor[]
  rubros: Rubro[]
  guardando: string | null
  onCambiar: (p: Proveedor, rubro: string) => void
}) {
  if (proveedores.length === 0) return null
  return (
    <ul className="divide-y divide-[#f3efe9] overflow-hidden rounded-2xl bg-white shadow-sm ring-1 ring-[#ebe6df]">
      {proveedores.map((p) => {
        const conocido = rubros.some((r) => r.valor === p.rubro)
        return (
          <li key={p.id} className="flex items-center gap-3 px-4 py-2.5">
            <div className="min-w-0 flex-1">
              <p className="truncate text-[13px] font-semibold text-[#3d2c24]">{p.nombre}</p>
              <p className="text-[11px] tabular-nums text-[#a39e97]">
                {p.gasto > 0 ? pesos(p.gasto) : 'Sin compras'}
                {!p.vinculado && ' · sin vincular con Fudo'}
              </p>
            </div>
            {guardando === p.id && <Loader2 className="size-4 shrink-0 animate-spin text-[#a39e97]" />}
            <select
              value={p.rubro}
              onChange={(e) => onCambiar(p, e.target.value)}
              disabled={guardando === p.id}
              aria-label={`Rubro de ${p.nombre}`}
              className="w-44 shrink-0 rounded-xl border border-[#ebe6df] bg-[#faf8f5] px-2 py-1.5 text-[12px] text-[#3d2c24]"
              style={{ color: COLOR_GRUPO[p.grupo] }}
            >
              {!conocido && <option value={p.rubro}>{p.rubro}</option>}
              {rubros.map((r) => (
                <option key={r.valor} value={r.valor}>{r.etiqueta}</option>
              ))}
            </select>
          </li>
        )
      })}
    </ul>
  )
}
