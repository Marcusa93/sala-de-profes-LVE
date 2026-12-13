'use client'

import { useMemo, useRef, useState } from 'react'
import useSWR from 'swr'
import { toast } from 'sonner'
import { ListTree, Loader2, Plus, Search, Upload } from 'lucide-react'
import { cn } from '@/lib/utils'
import {
  CLAVES_CUENTA, NORMAL_DE_TIPO, REGLAS, TIPOS_CUENTA, codigoPadre, diaAnterior,
  type ClaveCuenta, type Cuenta, type NoDisponible, type PlanRespuesta, type ResumenImportacion, type TipoCuenta,
} from '@/lib/contable/plan'
import { BOTON, BOTON_SUAVE, INPUT, LABEL, TARJETA, enviarIva, fetcherIva } from '../../../iva/_components/formato'
import { Encabezado, Estado, SELECT, etiquetaCuenta } from '../_components/comun'

// ---------------------------------------------------------------------------
// Contabilidad · Plan de cuentas
// ---------------------------------------------------------------------------
// Cuentas (editables o subiendo el Excel), a qué cuenta va cada asiento
// automático, centros de costo y la fecha de arranque. Lo editan los socios y
// el contador; los demás con acceso a lo contable lo ven.
// ---------------------------------------------------------------------------

type Respuesta = PlanRespuesta | NoDisponible
type Tab = 'cuentas' | 'reglas' | 'centros' | 'config'
const URL_PLAN = '/api/contable/plan'

const norm = (s: string) => s.normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase()
const post = (body: unknown) => enviarIva<{ ok: true }>(URL_PLAN, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
const fechaLarga = (f: string) => f.split('-').reverse().join('/')

// ---------------------------------------------------------------------------
// Editor de una cuenta
// ---------------------------------------------------------------------------

type Borrador = { id?: string; codigo: string; nombre: string; tipo: TipoCuenta; saldo_normal: 'D' | 'H'; imputable: boolean; centros: string[]; observaciones: string; activa: boolean }

function EditorCuenta({ inicial, d, alTerminar }: { inicial: Borrador; d: PlanRespuesta; alTerminar: (recargar: boolean) => void }) {
  const [b, setB] = useState(inicial)
  const [guardando, setGuardando] = useState(false)
  const usada = !!b.id && d.usadas.includes(b.id)
  const set = <K extends keyof Borrador>(k: K, v: Borrador[K]) => setB((x) => ({ ...x, [k]: v }))

  async function guardar() {
    setGuardando(true)
    const r = await post({ accion: 'guardar_cuenta', ...b })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success('Cuenta guardada')
    alTerminar(true)
  }
  async function borrar() {
    if (!b.id || !confirm(`¿Borrar la cuenta ${b.codigo} ${b.nombre}?`)) return
    setGuardando(true)
    const r = await post({ accion: 'borrar_cuenta', id: b.id })
    setGuardando(false)
    if (!r.ok) return void toast.error(r.error)
    toast.success('Cuenta borrada')
    alTerminar(true)
  }

  return (
    <div className="space-y-2.5 rounded-xl bg-[#faf8f5] p-3 ring-1 ring-[#ebe6df]">
      <div className="grid grid-cols-[110px_1fr] gap-2">
        <label className="space-y-1"><span className={LABEL}>Código</span><input className={INPUT} value={b.codigo} inputMode="decimal" onChange={(e) => set('codigo', e.target.value.replace(/[^0-9.]/g, ''))} /></label>
        <label className="space-y-1"><span className={LABEL}>Nombre</span><input className={INPUT} value={b.nombre} onChange={(e) => set('nombre', e.target.value)} /></label>
      </div>
      <div className="grid grid-cols-2 gap-2">
        <label className="space-y-1">
          <span className={LABEL}>Tipo</span>
          <select className={SELECT} value={b.tipo} onChange={(e) => { const t = e.target.value as TipoCuenta; setB((x) => ({ ...x, tipo: t, saldo_normal: NORMAL_DE_TIPO[t] })) }}>
            {Object.entries(TIPOS_CUENTA).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
        </label>
        <label className="space-y-1">
          <span className={LABEL}>Saldo normal</span>
          <select className={SELECT} value={b.saldo_normal} onChange={(e) => set('saldo_normal', e.target.value as 'D' | 'H')}>
            <option value="D">Deudor (D)</option>
            <option value="H">Acreedor (H)</option>
          </select>
        </label>
      </div>
      <label className="flex items-center gap-2 text-[13px] text-[#3d2c24]">
        <input type="checkbox" checked={b.imputable} disabled={usada && b.imputable} onChange={(e) => set('imputable', e.target.checked)} />
        Imputable (recibe asientos){usada && <span className="text-[11px] text-[#a39e97]">· ya tiene asientos</span>}
      </label>
      {b.imputable && (
        <div className="space-y-1">
          <span className={LABEL}>Centros de costo donde se usa</span>
          <div className="flex flex-wrap gap-1.5">
            {d.centros.filter((c) => c.activo).map((c) => {
              const on = b.centros.includes(c.id)
              return (
                <button key={c.id} type="button" onClick={() => set('centros', on ? b.centros.filter((x) => x !== c.id) : [...b.centros, c.id])}
                  className={cn('rounded-full px-2.5 py-1 text-[11.5px] font-semibold ring-1', on ? 'bg-[#006d5a] text-white ring-[#006d5a]' : 'bg-white text-[#7d6c64] ring-[#ebe6df]')}>
                  {c.nombre}
                </button>
              )
            })}
          </div>
        </div>
      )}
      <label className="space-y-1 block"><span className={LABEL}>Observaciones</span><input className={INPUT} value={b.observaciones} onChange={(e) => set('observaciones', e.target.value)} /></label>
      {b.id && (
        <label className="flex items-center gap-2 text-[13px] text-[#3d2c24]">
          <input type="checkbox" checked={!b.activa} onChange={(e) => set('activa', !e.target.checked)} />
          Dada de baja (no recibe asientos nuevos)
        </label>
      )}
      <div className="grid grid-cols-2 gap-2">
        <button className={BOTON_SUAVE} onClick={() => alTerminar(false)} disabled={guardando}>Cancelar</button>
        <button className={BOTON} onClick={guardar} disabled={guardando}>{guardando ? <Loader2 className="size-4 animate-spin" /> : 'Guardar'}</button>
      </div>
      {b.id && !usada && <button className="w-full text-center text-[12px] font-semibold text-[#ea504c]" onClick={borrar} disabled={guardando}>Borrar la cuenta</button>}
    </div>
  )
}

// ---------------------------------------------------------------------------
// Subir el Excel
// ---------------------------------------------------------------------------

function SubirExcel({ alTerminar }: { alTerminar: () => void }) {
  const input = useRef<HTMLInputElement>(null)
  const [archivo, setArchivo] = useState<File | null>(null)
  const [resumen, setResumen] = useState<ResumenImportacion | null>(null)
  const [cargando, setCargando] = useState(false)

  async function enviar(f: File, confirmar: boolean) {
    setCargando(true)
    const form = new FormData()
    form.append('archivo', f)
    if (confirmar) form.append('confirmar', '1')
    const r = await enviarIva<ResumenImportacion>('/api/contable/plan/importar', { method: 'POST', body: form })
    setCargando(false)
    if (!r.ok) return void toast.error(r.error)
    setResumen(r.data)
    if (r.data.aplicado) {
      toast.success('Plan actualizado')
      alTerminar()
    }
  }

  return (
    <section className={TARJETA}>
      <p className="text-[13px] font-bold text-[#3d2c24]">Subir el plan en Excel</p>
      <p className="text-[11.5px] leading-snug text-[#7d6c64]">
        Con columnas «Código», «Cuenta», «Tipo», «Saldo normal», «Imputable» y «Centro de costo», como Plan_de_Cuentas_LVE. Primero se muestra qué cambia; las cuentas que no están en el archivo no se tocan.
      </p>
      <input ref={input} type="file" accept=".xlsx,.xls" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) { setArchivo(f); setResumen(null); void enviar(f, false) } e.target.value = '' }} />
      <button className={BOTON_SUAVE} onClick={() => input.current?.click()} disabled={cargando}>
        {cargando ? <Loader2 className="size-4 animate-spin" /> : <Upload className="size-4" />} {archivo ? archivo.name : 'Elegir archivo'}
      </button>
      {resumen && (
        <div className="space-y-1.5 text-[12px] text-[#3d2c24]">
          <p><b>{resumen.nuevas.length}</b> cuentas nuevas{resumen.nuevas.length ? `: ${resumen.nuevas.slice(0, 12).join(', ')}${resumen.nuevas.length > 12 ? '…' : ''}` : ''}</p>
          <p><b>{resumen.cambian.length}</b> con cambios{resumen.cambian.length ? `: ${resumen.cambian.slice(0, 8).map((c) => `${c.codigo} (${c.campos.join(', ')})`).join('; ')}${resumen.cambian.length > 8 ? '…' : ''}` : ''}</p>
          <p><b>{resumen.iguales}</b> iguales</p>
          {resumen.noEstan.length > 0 && <p className="text-[#9a6418]">No están en el archivo y siguen igual: {resumen.noEstan.join(', ')}</p>}
          {resumen.protegidas.length > 0 && <p className="text-[#9a6418]">Tienen asientos y siguen imputables: {resumen.protegidas.join(', ')}</p>}
          {!resumen.aplicado && archivo && (resumen.nuevas.length > 0 || resumen.cambian.length > 0) && (
            <button className={BOTON} onClick={() => enviar(archivo, true)} disabled={cargando}>Aplicar los cambios</button>
          )}
          {resumen.aplicado && <p className="font-semibold text-[#006d5a]">Aplicado.</p>}
        </div>
      )}
    </section>
  )
}

// ---------------------------------------------------------------------------
// Pantalla
// ---------------------------------------------------------------------------

export default function PlanDeCuentasPage() {
  const { data, error, isLoading, mutate } = useSWR<Respuesta>(URL_PLAN, fetcherIva, { revalidateOnFocus: false })
  const [tab, setTab] = useState<Tab>('cuentas')
  const [buscar, setBuscar] = useState('')
  const [editando, setEditando] = useState<string | null>(null)
  const [subiendo, setSubiendo] = useState(false)
  const [config, setConfig] = useState<{ fecha: string; contadores: string[] } | null>(null)
  const [centroNuevo, setCentroNuevo] = useState('')

  const d = data && data.disponible ? data : null
  const porId = useMemo(() => new Map((d?.cuentas ?? []).map((c) => [c.id, c])), [d])
  const profundidad = useMemo(() => {
    const m = new Map<string, number>()
    if (!d) return m
    const codigos = d.cuentas.map((c) => c.codigo)
    for (const c of d.cuentas) {
      let n = 0
      let p = codigoPadre(c.codigo, codigos)
      while (p) { n++; p = codigoPadre(p, codigos) }
      m.set(c.id, n)
    }
    return m
  }, [d])

  const encabezado = <Encabezado titulo="Plan de cuentas" subtitulo="La Vieja Escuela S.A.S." icon={ListTree} />
  if (!d) return <Estado encabezado={encabezado} cargando={isLoading && !data} error={error} noDisponible={data && !data.disponible ? data.error : null} />

  const q = norm(buscar.trim())
  const lista = q ? d.cuentas.filter((c) => c.codigo.startsWith(q) || norm(c.nombre).includes(q)) : d.cuentas
  const imputables = d.cuentas.filter((c) => c.imputable && c.activa)
  const aValidar = d.cuentas.filter((c) => c.confianza === 'suponiendo' && c.activa).length
  const recargar = () => void mutate()

  const nueva = (): Borrador => ({ codigo: '', nombre: '', tipo: 'resultado_negativo', saldo_normal: 'D', imputable: true, centros: [], observaciones: '', activa: true })
  const desde = (c: Cuenta): Borrador => ({ id: c.id, codigo: c.codigo, nombre: c.nombre, tipo: c.tipo, saldo_normal: c.saldo_normal, imputable: c.imputable, centros: c.centros, observaciones: c.observaciones ?? '', activa: c.activa })

  async function guardarClave(clave: ClaveCuenta, cuentaId: string) {
    const r = await post({ accion: 'guardar_clave', clave, cuenta_id: cuentaId })
    if (!r.ok) return void toast.error(r.error)
    toast.success('Guardado')
    recargar()
  }
  async function guardarCentro(id: string, nombre: string, activo: boolean) {
    const r = await post({ accion: 'guardar_centro', id, nombre, activo })
    if (!r.ok) return void toast.error(r.error)
    recargar()
  }
  const cfg = config ?? { fecha: d.config.fecha_arranque, contadores: d.config.contador_ids }
  async function guardarConfig() {
    const r = await post({ accion: 'guardar_config', fecha_arranque: cfg.fecha, ...(d!.esSocio ? { contador_ids: cfg.contadores } : {}) })
    if (!r.ok) return void toast.error(r.error)
    toast.success('Guardado')
    setConfig(null)
    recargar()
  }

  const TABS: { id: Tab; txt: string }[] = [
    { id: 'cuentas', txt: 'Cuentas' },
    { id: 'reglas', txt: 'Automáticos' },
    { id: 'centros', txt: 'Centros' },
    { id: 'config', txt: 'Arranque' },
  ]

  const cuentaDeClave = (k: ClaveCuenta) => { const id = d.claves[k]; return id ? porId.get(id) : undefined }

  return (
    <div className="mx-auto max-w-lg space-y-4 pb-32">
      {encabezado}

      <section className={TARJETA}>
        <p className="text-[12px] text-[#3d2c24]">
          <b>{d.cuentas.length}</b> cuentas, <b>{imputables.length}</b> imputables. Arranque: <b>{fechaLarga(d.config.fecha_arranque)}</b> (saldos iniciales al {fechaLarga(diaAnterior(d.config.fecha_arranque))}).
        </p>
        {aValidar > 0 && <p className="rounded-xl bg-[#fdf3e3] px-3 py-2 text-[11.5px] text-[#9a6418]">{aValidar} cuentas marcadas «a validar con el contador».</p>}
        {!d.esContador && <p className="text-[11.5px] text-[#7d6c64]">Lo editan los socios y el contador.</p>}
      </section>

      <div className="flex gap-1 rounded-2xl bg-[#f3efe9] p-1">
        {TABS.map((t) => (
          <button key={t.id} onClick={() => setTab(t.id)} className={cn('flex-1 rounded-xl py-2 text-[12.5px] font-semibold', tab === t.id ? 'bg-white text-[#3d2c24] shadow-sm' : 'text-[#7d6c64]')}>{t.txt}</button>
        ))}
      </div>

      {tab === 'cuentas' && (
        <>
          {d.esContador && (
            <div className="grid grid-cols-2 gap-2">
              <button className={BOTON_SUAVE} onClick={() => { setEditando('nueva'); setSubiendo(false) }}><Plus className="size-4" /> Agregar cuenta</button>
              <button className={BOTON_SUAVE} onClick={() => { setSubiendo((x) => !x); setEditando(null) }}><Upload className="size-4" /> Subir Excel</button>
            </div>
          )}
          {subiendo && <SubirExcel alTerminar={recargar} />}
          {editando === 'nueva' && <EditorCuenta inicial={nueva()} d={d} alTerminar={(r) => { setEditando(null); if (r) recargar() }} />}
          <label className="relative block">
            <Search className="absolute left-3 top-1/2 size-4 -translate-y-1/2 text-[#a39e97]" />
            <input className={cn(INPUT, 'pl-9')} placeholder="Buscar por código o nombre" value={buscar} onChange={(e) => setBuscar(e.target.value)} />
          </label>
          <ul className="space-y-1">
            {lista.map((c) => (
              <li key={c.id}>
                {editando === c.id ? (
                  <EditorCuenta inicial={desde(c)} d={d} alTerminar={(r) => { setEditando(null); if (r) recargar() }} />
                ) : (
                  <button
                    disabled={!d.esContador}
                    onClick={() => setEditando(c.id)}
                    style={{ paddingLeft: `${10 + (q ? 0 : (profundidad.get(c.id) ?? 0) * 12)}px` }}
                    className={cn('flex w-full items-start gap-2 rounded-xl py-2 pr-3 text-left', c.imputable ? 'bg-white ring-1 ring-[#f3efe9]' : 'bg-transparent', !c.activa && 'opacity-50')}
                  >
                    <span className={cn('w-[62px] shrink-0 font-mono text-[11.5px] tabular-nums', c.imputable ? 'text-[#7d6c64]' : 'font-bold text-[#3d2c24]')}>{c.codigo}</span>
                    <span className="min-w-0 flex-1">
                      <span className={cn('block text-[12.5px] leading-snug', c.imputable ? 'text-[#3d2c24]' : 'font-bold uppercase tracking-wide text-[#3d2c24]')}>{c.nombre}</span>
                      {c.imputable && (c.origen || c.observaciones) && <span className="block text-[10.5px] leading-snug text-[#a39e97]">{[c.origen, c.observaciones].filter(Boolean).join(' · ')}</span>}
                    </span>
                    <span className="flex shrink-0 flex-col items-end gap-0.5">
                      {c.imputable && <span className="text-[10px] font-bold text-[#a39e97]">{c.saldo_normal}</span>}
                      {c.confianza === 'suponiendo' && <span className="rounded-full bg-[#fdf3e3] px-1.5 text-[9.5px] font-bold text-[#9a6418]">a validar</span>}
                      {!c.activa && <span className="rounded-full bg-[#f3efe9] px-1.5 text-[9.5px] font-bold text-[#7d6c64]">de baja</span>}
                    </span>
                  </button>
                )}
              </li>
            ))}
          </ul>
        </>
      )}

      {tab === 'reglas' && (
        <>
          <section className={TARJETA}>
            <p className="text-[12px] leading-snug text-[#7d6c64]">
              Cada carga operativa genera su asiento sola. Las reglas usan estas cuentas; si se cambia una, los asientos nuevos van a la cuenta nueva. Hoy solo corren los ajustes del contador: las demás reglas arrancan con su etapa.
            </p>
          </section>
          <ul className="space-y-2">
            {REGLAS.map((r) => (
              <li key={r.id} className={TARJETA}>
                <div className="flex items-start gap-2">
                  <p className="min-w-0 flex-1 text-[13px] font-bold leading-snug text-[#3d2c24]">{r.movimiento}</p>
                  <span className={cn('shrink-0 rounded-full px-2 py-0.5 text-[10px] font-bold', r.etapa <= 1 ? 'bg-[#006d5a]/10 text-[#006d5a]' : 'bg-[#f3efe9] text-[#7d6c64]')}>{r.etapa <= 1 ? 'Activa' : `Etapa ${r.etapa}`}</span>
                </div>
                <p className="text-[11px] text-[#a39e97]">{r.fuente} · {r.frecuencia}</p>
                {(['debe', 'haber'] as const).map((lado) => (r[lado].length > 0 || r.variable?.[lado]) && (
                  <div key={lado} className="text-[11.5px] leading-snug text-[#3d2c24]">
                    <span className="font-bold uppercase text-[#7d6c64]">{lado}: </span>
                    {r[lado].map((k) => { const c = cuentaDeClave(k); return c ? `${c.codigo} ${c.nombre}` : `${CLAVES_CUENTA[k]} (sin cuenta)` }).concat(r.variable?.[lado] ? [r.variable[lado]!] : []).join(' · ')}
                  </div>
                ))}
                {r.nota && <p className="text-[11px] italic leading-snug text-[#7d6c64]">{r.nota}</p>}
              </li>
            ))}
          </ul>
          <section className={TARJETA}>
            <p className="text-[13px] font-bold text-[#3d2c24]">A qué cuenta va cada cosa</p>
            <ul className="space-y-2">
              {(Object.keys(CLAVES_CUENTA) as ClaveCuenta[]).map((k) => (
                <li key={k} className="space-y-1">
                  <span className={LABEL}>{CLAVES_CUENTA[k]}</span>
                  {d.esContador ? (
                    <select className={cn(SELECT, !d.claves[k] && 'border-[#ea504c]')} value={d.claves[k] ?? ''} onChange={(e) => e.target.value && guardarClave(k, e.target.value)}>
                      {!d.claves[k] && <option value="">Sin cuenta: elegí una</option>}
                      {imputables.map((c) => <option key={c.id} value={c.id}>{etiquetaCuenta(c)}</option>)}
                    </select>
                  ) : (
                    <p className="text-[12.5px] text-[#3d2c24]">{cuentaDeClave(k) ? etiquetaCuenta(cuentaDeClave(k)!) : 'Sin cuenta'}</p>
                  )}
                </li>
              ))}
            </ul>
          </section>
        </>
      )}

      {tab === 'centros' && (
        <section className={TARJETA}>
          <p className="text-[12px] leading-snug text-[#7d6c64]">Cada renglón de un asiento lleva su centro de costo. Administración y Producción se prorratean entre los locales en el estado de resultados.</p>
          <ul className="space-y-1.5">
            {d.centros.map((c) => (
              <li key={c.id} className="flex items-center gap-2">
                <span className={cn('flex-1 text-[13px] font-semibold text-[#3d2c24]', !c.activo && 'opacity-50')}>{c.nombre}</span>
                {d.esContador && (
                  <button className="text-[11.5px] font-semibold text-[#7d6c64]" onClick={() => guardarCentro(c.id, c.nombre, !c.activo)}>{c.activo ? 'Dar de baja' : 'Reactivar'}</button>
                )}
              </li>
            ))}
          </ul>
          {d.esContador && (
            <div className="flex gap-2">
              <input className={INPUT} placeholder="Centro nuevo" value={centroNuevo} onChange={(e) => setCentroNuevo(e.target.value)} />
              <button
                className="shrink-0 rounded-xl bg-[#006d5a] px-4 text-sm font-bold text-white disabled:opacity-50"
                disabled={!centroNuevo.trim()}
                onClick={() => {
                  const id = norm(centroNuevo.trim()).replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '').slice(0, 30)
                  if (id.length < 2) return void toast.error('Nombre muy corto')
                  void guardarCentro(id, centroNuevo.trim(), true).then(() => setCentroNuevo(''))
                }}
              >
                Agregar
              </button>
            </div>
          )}
        </section>
      )}

      {tab === 'config' && (
        <section className={TARJETA}>
          <label className="block space-y-1">
            <span className={LABEL}>Fecha de arranque</span>
            <input type="date" className={INPUT} value={cfg.fecha} disabled={!d.esContador} onChange={(e) => setConfig({ ...cfg, fecha: e.target.value })} />
          </label>
          <p className="text-[11.5px] leading-snug text-[#7d6c64]">
            Desde ese día cada carga genera su asiento. Los saldos iniciales son al día anterior ({fechaLarga(diaAnterior(cfg.fecha || d.config.fecha_arranque))}). La define el contador con Joaquín: último balance cerrado o 30/11/2026.
          </p>
          <div className="space-y-1">
            <span className={LABEL}>Cargan ajustes y editan el plan</span>
            <p className="text-[11.5px] text-[#7d6c64]">Los socios siempre. Además, el contador que elijan los socios (tiene que tener acceso a lo contable).</p>
            <ul className="space-y-1">
              {d.personas.filter((p) => !p.socio).map((p) => (
                <li key={p.id}>
                  <label className="flex items-center gap-2 text-[13px] text-[#3d2c24]">
                    <input type="checkbox" disabled={!d.esSocio} checked={cfg.contadores.includes(p.id)}
                      onChange={(e) => setConfig({ ...cfg, contadores: e.target.checked ? [...cfg.contadores, p.id] : cfg.contadores.filter((x) => x !== p.id) })} />
                    {p.nombre}
                  </label>
                </li>
              ))}
              {d.personas.filter((p) => !p.socio).length === 0 && <li className="text-[12px] text-[#a39e97]">Nadie más tiene acceso a lo contable.</li>}
            </ul>
          </div>
          {d.esContador && <button className={BOTON} onClick={guardarConfig} disabled={!config}>Guardar</button>}
        </section>
      )}
    </div>
  )
}
