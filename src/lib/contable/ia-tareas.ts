import { CONTEXTO_LVE, leerJSON, llamarIA, type ArchivoIA } from './ia'
import type { Cuenta } from './plan'
import type { FaltaRegla, Sugerencia } from './automatico'

// ---------------------------------------------------------------------------
// Tareas de la IA contable: sugerir, leer, responder, redactar
// ---------------------------------------------------------------------------
// Cada una devuelve datos que revisa una persona. Las cuentas que propone se
// validan contra el plan: si inventa un código, se descarta.
// ---------------------------------------------------------------------------

const listaCuentas = (cuentas: Cuenta[]) =>
  cuentas.filter((c) => c.imputable && c.activa).map((c) => `${c.codigo} ${c.nombre}`).join('\n')

const validar = (cuentas: Cuenta[], codigo: unknown): string | null => {
  const c = cuentas.find((x) => x.codigo === String(codigo ?? '').trim() && x.imputable && x.activa)
  return c?.id ?? null
}

const CONFIANZAS = ['alta', 'media', 'baja'] as const
const confianza = (x: unknown) => (CONFIANZAS.includes(x as 'alta') ? (x as 'alta' | 'media' | 'baja') : 'baja')

/** Sugiere la cuenta para lo que no tiene regla (medios, categorías, CUIT, conceptos) */
export async function sugerirReglas(cuentas: Cuenta[], faltan: FaltaRegla[], ejemplos: { tipo: string; clave: string; cuenta: string }[]): Promise<Map<string, Sugerencia>> {
  const out = new Map<string, Sugerencia>()
  if (!faltan.length) return out
  const { texto } = await llamarIA({
    sistema: `${CONTEXTO_LVE}
Sos el asistente del contador. Para cada cosa sin regla, proponé a qué cuenta imputable del plan va. Reglas:
- Medios de pago: de ventas o pagos en Fudo. Efectivo va a la caja del local; tarjetas a "a cobrar"; una transferencia va a un banco solo si el nombre lo dice; si no se sabe el banco, confianza baja. Si el medio no es plata real (consumo del personal, cortesías), proponé ignorar.
- Categorías de gasto de Fudo: la mercadería (alimentos, bebidas, insumos de cocina o barra) va a Bienes de cambio (1.1.4.x), no a gastos. Lo demás, al gasto 6.x que corresponda.
- Proveedores por CUIT: según el nombre del proveedor.
- Conceptos del banco: comisiones a gastos bancarios, impuesto ley 25413 a impuesto a los débitos y créditos, percepciones a la cuenta de percepciones, liquidaciones de tarjetas a tarjetas a cobrar.
Usá solo códigos de la lista. Si dudás, decilo con confianza baja. Motivo en una frase corta, en español simple.
Respondé SOLO JSON: [{"i": número, "codigo": "1.1.4.01" o null, "ignorar": true|false, "motivo": "...", "confianza": "alta|media|baja"}]`,
    usuario: `PLAN DE CUENTAS (imputables):
${listaCuentas(cuentas)}

REGLAS QUE YA EXISTEN (ejemplos de criterio):
${ejemplos.slice(0, 40).map((e) => `- ${e.tipo} «${e.clave}» → ${e.cuenta}`).join('\n') || '(ninguna)'}

SIN REGLA:
${faltan.map((f, i) => `${i}. [${f.tipo}] ${f.texto} — ${f.veces} vez/veces, $ ${Math.round(f.importe)}`).join('\n')}`,
    maxTokens: 3000,
  })
  const filas = leerJSON<{ i: number; codigo: string | null; ignorar?: boolean; motivo?: string; confianza?: string }[]>(texto)
  for (const f of filas) {
    const item = faltan[Number(f.i)]
    if (!item) continue
    const id = f.ignorar ? null : validar(cuentas, f.codigo)
    if (!f.ignorar && !id) continue
    out.set(`${item.tipo}|${item.clave}`, { cuenta_id: id, ignorar: !!f.ignorar, motivo: String(f.motivo ?? '').slice(0, 200), confianza: confianza(f.confianza) })
  }
  return out
}

export type LineaLeida = { fecha: string; concepto: string; importe: number; saldo: number | null }

/** Lee los movimientos de un extracto (PDF, imagen o texto de un Excel/CSV) */
export async function leerExtractoIA(p: { archivo?: ArchivoIA; texto?: string; banco: string }): Promise<{ desde: string | null; hasta: string | null; lineas: LineaLeida[] }> {
  const { texto } = await llamarIA({
    sistema: `Leés extractos bancarios argentinos (${p.banco}). Devolvé cada movimiento, en orden, sin saltear ninguno y sin inventar.
- fecha en formato AAAA-MM-DD.
- importe en pesos: positivo si entra plata (crédito, depósito, acreditación), negativo si sale (débito, pago, comisión, impuesto).
- saldo: el saldo después del movimiento si figura, si no null.
- concepto: el texto del movimiento tal cual (sin el importe).
No incluyas saldos iniciales ni finales como movimientos.
Respondé SOLO JSON: {"desde": "AAAA-MM-DD"|null, "hasta": "AAAA-MM-DD"|null, "lineas": [{"fecha": "...", "concepto": "...", "importe": -1234.56, "saldo": 1000.00}]}`,
    usuario: p.texto ? `EXTRACTO:\n${p.texto.slice(0, 120_000)}` : 'Leé el extracto adjunto.',
    archivos: p.archivo ? [p.archivo] : undefined,
    maxTokens: 32000,
    temperatura: 0,
  })
  const j = leerJSON<{ desde?: string | null; hasta?: string | null; lineas?: { fecha?: string; concepto?: string; importe?: number | string; saldo?: number | string | null }[] }>(texto)
  const FECHA = /^\d{4}-\d{2}-\d{2}$/
  const lineas = (j.lineas ?? [])
    .map((l) => ({
      fecha: String(l.fecha ?? ''),
      concepto: String(l.concepto ?? '').trim().slice(0, 300),
      importe: Math.round(Number(l.importe) * 100) / 100,
      saldo: l.saldo == null || l.saldo === '' ? null : Math.round(Number(l.saldo) * 100) / 100,
    }))
    .filter((l) => FECHA.test(l.fecha) && l.concepto && Number.isFinite(l.importe) && l.importe !== 0)
    .map((l) => ({ ...l, saldo: l.saldo != null && Number.isFinite(l.saldo) ? l.saldo : null }))
  return { desde: j.desde && FECHA.test(j.desde) ? j.desde : lineas[0]?.fecha ?? null, hasta: j.hasta && FECHA.test(j.hasta) ? j.hasta : lineas.at(-1)?.fecha ?? null, lineas }
}

/** Propone la cuenta de cada renglón del banco que no coincide con nada asentado */
export async function proponerLineasIA(cuentas: Cuenta[], banco: string, lineas: { id: number; fecha: string; concepto: string; importe: number }[]): Promise<Map<number, { cuenta_id: string; motivo: string; confianza: 'alta' | 'media' | 'baja' }>> {
  const out = new Map<number, { cuenta_id: string; motivo: string; confianza: 'alta' | 'media' | 'baja' }>()
  for (let i = 0; i < lineas.length; i += 60) {
    const lote = lineas.slice(i, i + 60)
    const { texto } = await llamarIA({
      sistema: `${CONTEXTO_LVE}
Para cada movimiento del banco ${banco}, proponé la contrapartida: la cuenta del plan que NO es el banco. Ejemplos: comisión o mantenimiento → Gastos bancarios; IVA de la comisión → IVA crédito fiscal; impuesto ley 25413 / débitos y créditos → Impuesto a los débitos y créditos; percepción IIBB o IVA → la cuenta de percepciones; acreditación de tarjetas (Prisma, Fiserv, Payway, Visa, Master) → Tarjetas a cobrar; depósito en efectivo → Caja principal; transferencia a un proveedor → Proveedores; transferencia de un socio o a un socio → Cuentas particulares de socios; PedidosYa → PedidosYa a cobrar.
Usá solo códigos de la lista. Motivo en una frase corta.
Respondé SOLO JSON: [{"id": número, "codigo": "...", "motivo": "...", "confianza": "alta|media|baja"}]`,
      usuario: `PLAN (imputables):\n${listaCuentas(cuentas)}\n\nMOVIMIENTOS:\n${lote.map((l) => `${l.id} | ${l.fecha} | ${l.concepto} | ${l.importe}`).join('\n')}`,
      maxTokens: 4000,
    })
    for (const f of leerJSON<{ id: number; codigo: string; motivo?: string; confianza?: string }[]>(texto)) {
      const id = validar(cuentas, f.codigo)
      if (id && lote.some((l) => l.id === Number(f.id))) out.set(Number(f.id), { cuenta_id: id, motivo: String(f.motivo ?? '').slice(0, 200), confianza: confianza(f.confianza) })
    }
  }
  return out
}

export type FacturaLeida = {
  fecha: string | null
  tipo: number | null
  tipo_desc: string | null
  punto_venta: number | null
  numero: number | null
  cuit: string | null
  denominacion: string | null
  neto: number | null
  alicuota: number | null
  iva: number | null
  no_gravado: number | null
  exento: number | null
  percepciones: number | null
  total: number | null
  dudas: string[]
}

/** Lee una factura (foto o PDF): los datos para cargarla en IVA compras */
export async function leerFacturaIA(archivo: ArchivoIA): Promise<FacturaLeida> {
  const { texto } = await llamarIA({
    sistema: `Leés facturas argentinas recibidas por La Vieja Escuela (CUIT receptor 30718913663). Extraé los datos del EMISOR y los importes. No inventes: lo que no se lee, null, y explicalo en "dudas".
Código de tipo de ARCA: 1 Factura A, 2 Nota de débito A, 3 Nota de crédito A, 6 Factura B, 7 ND B, 8 NC B, 11 Factura C, 12 ND C, 13 NC C, 51 Factura M.
Respondé SOLO JSON: {"fecha":"AAAA-MM-DD","tipo":1,"tipo_desc":"Factura A","punto_venta":3,"numero":6771,"cuit":"30xxxxxxxxx","denominacion":"...","neto":0,"alicuota":21,"iva":0,"no_gravado":0,"exento":0,"percepciones":0,"total":0,"dudas":["..."]}`,
    usuario: 'Leé la factura adjunta.',
    archivos: [archivo],
    maxTokens: 1500,
    temperatura: 0,
  })
  const j = leerJSON<Record<string, unknown>>(texto)
  const num = (x: unknown) => (x == null || x === '' || !Number.isFinite(Number(x)) ? null : Math.round(Number(x) * 100) / 100)
  const ent = (x: unknown) => (x == null || !Number.isInteger(Number(x)) ? null : Number(x))
  return {
    fecha: typeof j.fecha === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(j.fecha) ? j.fecha : null,
    tipo: ent(j.tipo),
    tipo_desc: typeof j.tipo_desc === 'string' ? j.tipo_desc : null,
    punto_venta: ent(j.punto_venta),
    numero: ent(j.numero),
    cuit: typeof j.cuit === 'string' ? j.cuit.replace(/\D/g, '').slice(0, 11) || null : null,
    denominacion: typeof j.denominacion === 'string' ? j.denominacion.slice(0, 200) : null,
    neto: num(j.neto),
    alicuota: num(j.alicuota),
    iva: num(j.iva),
    no_gravado: num(j.no_gravado),
    exento: num(j.exento),
    percepciones: num(j.percepciones),
    total: num(j.total),
    dudas: Array.isArray(j.dudas) ? j.dudas.map(String).slice(0, 6) : [],
  }
}

/** Responde una pregunta con los datos que arma el sistema (nunca con números propios) */
export async function responderIA(pregunta: string, contexto: string, historial: { pregunta: string; respuesta: string }[]): Promise<string> {
  const { texto } = await llamarIA({
    sistema: `${CONTEXTO_LVE}
Sos el contador virtual de la empresa. Te consultan Joaquín (Jefe de Operaciones, no es contador) y el contador del estudio.
- Respondé en español rioplatense, simple y concreto, sin markdown pesado ni emojis. Máximo ~200 palabras salvo que pidan detalle.
- Usá SOLO los números de los DATOS. Si un dato no está, decí que no está y dónde se carga. Nunca inventes ni estimes montos.
- Si la pregunta es de concepto (qué es el debe, qué es el IVA crédito), explicalo con un ejemplo del propio bar.
- Si sirve, terminá con una línea "Para ver más: <pantalla>" (Libro diario, Automático, Bancos, Cierre, Informe, Vencimientos).
- Para decisiones fiscales o legales, aclarar que lo confirma el contador del estudio.`,
    usuario: `DATOS DE LA CONTABILIDAD:
${contexto}

${historial.length ? `CONVERSACIÓN ANTERIOR:\n${historial.map((h) => `P: ${h.pregunta}\nR: ${h.respuesta}`).join('\n')}\n\n` : ''}PREGUNTA: ${pregunta}`,
    maxTokens: 1200,
    temperatura: 0.2,
  })
  return texto
}

/** Redacta el informe del mes para los socios sobre el estado de resultados ya calculado */
export async function redactarInformeIA(datos: string): Promise<{ texto: string; modelo: string }> {
  return llamarIA({
    sistema: `${CONTEXTO_LVE}
Escribí el informe mensual para los socios con los DATOS (estado de resultados por sucursal, mes anterior, pendientes). Estructura, en texto plano con guiones:
1) Resultado del mes en una frase, por sucursal.
2) Ventas: cuánto y cómo se compara con el mes anterior.
3) En qué se fue la plata: los 5 gastos más grandes.
4) Alertas: lo que no cierra o falta (CMV sin asentar, cosas sin imputar, bancos sin conciliar).
5) Tres recomendaciones concretas.
Usá solo los números de los datos, redondeados a miles ($ 1,2 M, $ 350 mil). Sin markdown, sin emojis, máximo 350 palabras. Si falta el CMV, avisá que el resultado está sobreestimado.`,
    usuario: datos,
    maxTokens: 1500,
    temperatura: 0.3,
  })
}
