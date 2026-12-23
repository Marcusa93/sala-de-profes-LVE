// ---------------------------------------------------------------------------
// Una sola unidad por producto: kilos, litros o unidades. Nada de gramos.
// ---------------------------------------------------------------------------
// Cada producto se cuenta en su unidad (la de Fudo): kg, l o unidad. El
// 25/11/2026 se vio que en cocina contaban en gramos productos que van en
// kilos (las notas decían "800gr", "gramos"): Ternera 1 kg → 800 kg, granola
// 0,86 kg → 800 kg, tomate deshidratado → 300 kg. Ese número va también a
// Fudo, así que se ensuciaba el stock de los dos lados y las mermas daban
// millones de pesos falsos.
//
// Si un conteo en kg o l es 20 veces más grande que lo que había (o que el
// mínimo), casi seguro está en gramos o mililitros: se frena y se pregunta.
// Si de verdad es así (llegó mucha mercadería), se confirma y se guarda.
//
// Lo que va por unidad tiene el mismo problema («Milanesa cruda 1700», nota
// «1700kg»; 15/12/2026: 41 → 3100), pero ahí no se puede calcular cuántas eran:
// se frena desde 100 unidades y se pide el número de nuevo.
// ---------------------------------------------------------------------------

export type DudaUnidad = {
  /** Lo que sería si estaba en gramos / mililitros. null: va por unidad y no se puede calcular */
  sugerido: number | null
  mensaje: string
}

const num = (n: number) => n.toLocaleString('es-AR', { maximumFractionDigits: 3 })

/** Nombre de la unidad para mostrar al lado del número */
export function nombreUnidad(unidad: string): string {
  const u = unidad.toLowerCase()
  if (u === 'kg') return 'kilos'
  if (u === 'l') return 'litros'
  return 'unidades'
}

export function dudaDeUnidad(nombre: string, unidad: string, nuevo: number, actual: number | null | undefined, minimo: number | null | undefined): DudaUnidad | null {
  const u = unidad.toLowerCase()
  const porPeso = u === 'kg' || u === 'l'
  if (!Number.isFinite(nuevo) || nuevo < (porPeso ? 20 : 100)) return null
  if (!porPeso) {
    // Un stock negativo no dice cuánto había: cuenta como cero.
    const habiaU = Math.max(Number(actual ?? 0), Number(minimo ?? 0), 0)
    if (habiaU > 0 ? nuevo < 20 * habiaU : nuevo < 200) return null
    const habia = Number(actual ?? 0) > 0 ? ` El sistema tenía ${num(Number(actual))}.` : ''
    return { sugerido: null, mensaje: `¿${num(nuevo)} unidades de ${nombre}?${habia} Se cuenta por unidad, no en gramos ni mililitros.` }
  }
  const ref = Math.max(Math.abs(Number(actual ?? 0)), Number(minimo ?? 0))
  const raro = ref > 0 ? nuevo >= 20 * ref : nuevo >= 50
  if (!raro) return null
  const sugerido = Math.round(nuevo) / 1000
  const chica = u === 'kg' ? 'gramos' : 'mililitros'
  return {
    sugerido,
    mensaje: `¿${num(nuevo)} ${u} de ${nombre}? Todo se cuenta en ${nombreUnidad(u)}: ${num(nuevo)} ${chica} son ${num(sugerido)} ${u}.`,
  }
}
