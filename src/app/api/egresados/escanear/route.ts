import { NextResponse } from 'next/server'
import { requireRolActivo } from '@/lib/tienda/auth'
import { nombreDe } from '@/lib/tienda/staff'
import { llamarCentral, modoEgresados, respuestaError, sucursalActual } from '@/lib/egresados/central'
import { db, ErrorEgresados, fichaPorId, leerPase, registrarCanje, verificarCodigo, type DatosCanje } from '@/lib/egresados/nucleo'
import { canjearKiosco, registrarStockCanje, sumarCompra, ventasParaSumar, type DatosVenta } from '@/lib/egresados/estrellitas'
import { cafeClubValido, descontarCafeClub, descontarCanjeKiosco, detalleCafe, lecheClubValida, type StockClub } from '@/lib/egresados/stock-club'
import { opcionesDeCanje, validarOpciones } from '@/lib/egresados/combos'
import { cartaParaGustos, guardarGustos } from '@/lib/egresados/gustos'
import type { CanjeResumen, Ficha } from '@/lib/egresados/tipos'

// ---------------------------------------------------------------------------
// /api/egresados/escanear — lo usa la caja en las dos sucursales.
// { accion: 'verificar', codigo }  → ficha (foto, nombre, qué le corresponde hoy)
// { accion: 'canje', pase, tipo, detalle?, monto?, acompanante?, cafe?, leche? } → registra
// Café: se elige cuál (cafe/leche) y se descuenta su receta del stock de ESTE
// local (su base y su Fudo). No se carga en Fudo como venta.
// { accion: 'ventas' } → últimas ventas de Fudo de ESTE local, para sumar estrellitas
// { accion: 'sumar', pase, venta: { id, elegible, fecha } } → suma estrellitas por esa venta
// { accion: 'opciones', producto, nombre } → grupos de opciones de Fudo del producto (combos como el Clásico)
// { accion: 'kiosco', pase, item, producto?, producto_nombre?, opciones? } → canje en El Kiosco: gasta
//   estrellitas y descuenta del stock de ESTE local (su Fudo) la receta del producto y de cada opción
// { accion: 'carta_gustos' } / { accion: 'gustos', pase, favoritos, leche, dulce_salado, nota } → lo que le
//   gusta, contado en el mostrador (solo Santa Fe: la carta de la 24 tiene otros ids)
// En la 24 se reenvía a Santa Fe (dueña del padrón), menos 'ventas', que lee su propio Fudo.
// ---------------------------------------------------------------------------

export const dynamic = 'force-dynamic'

const ROLES = ['socio', 'encargado', 'barista', 'runner'] as const

export async function POST(request: Request) {
  const auth = await requireRolActivo(ROLES)
  if (auth.response) return auth.response
  const b = ((await request.json().catch(() => null)) ?? {}) as Record<string, unknown>
  try {
    const central = modoEgresados() === 'central'
    if (b.accion === 'verificar') {
      const codigo = String(b.codigo ?? '')
      const ficha = central ? await verificarCodigo(codigo) : (await llamarCentral<{ ficha: Ficha }>('verificar', { codigo })).ficha
      return NextResponse.json({ ficha })
    }
    if (b.accion === 'canje') {
      const quien = (await nombreDe(db(), auth.user.id)) ?? 'Equipo'
      const cafe = b.tipo === 'cafe' ? cafeClubValido(b.cafe) : null
      if (b.tipo === 'cafe' && b.cafe != null && !cafe) throw new ErrorEgresados('Elegí qué café tomó.')
      const leche = cafe ? lecheClubValida(b.leche) : null
      const datos: DatosCanje = {
        pase: String(b.pase ?? ''),
        tipo: b.tipo as DatosCanje['tipo'],
        detalle: cafe ? detalleCafe(cafe, leche) : typeof b.detalle === 'string' ? b.detalle : null,
        monto: Number(b.monto ?? 0),
        acompanante: b.acompanante === true,
      }
      const r = central
        ? await registrarCanje(datos, sucursalActual(), quien)
        : await llamarCentral<{ ficha: Ficha; canje: CanjeResumen }>('canje', { ...datos, registrado_por: quien })
      let stock: StockClub | null = null
      if (cafe) {
        stock = await descontarCafeClub(db(), { canjeId: r.canje.id, cafe, leche, persona: r.ficha.nombre, userId: auth.user.id })
      }
      return NextResponse.json({ ...r, stock })
    }
    if (b.accion === 'ventas') {
      return NextResponse.json({ ventas: await ventasParaSumar(sucursalActual(), central ? db() : null) }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (b.accion === 'carta_gustos' || b.accion === 'gustos') {
      if (!central) throw new ErrorEgresados('Los gustos se anotan desde Santa Fe o desde su libreta.', 409, 'no_disponible')
      if (b.accion === 'carta_gustos') return NextResponse.json({ carta: await cartaParaGustos() })
      const id = leerPase(String(b.pase ?? ''))
      await guardarGustos(id, b)
      return NextResponse.json({ ficha: await fichaPorId(id) })
    }
    if (b.accion === 'opciones') {
      const grupos = await opcionesDeCanje(db(), typeof b.producto === 'string' ? b.producto : null, typeof b.nombre === 'string' ? b.nombre : null)
      return NextResponse.json({ grupos }, { headers: { 'Cache-Control': 'no-store' } })
    }
    if (b.accion === 'sumar' || b.accion === 'kiosco') {
      const quien = (await nombreDe(db(), auth.user.id)) ?? 'Equipo'
      const pase = String(b.pase ?? '')
      const v = (b.venta ?? {}) as Record<string, unknown>
      const venta: DatosVenta = { id: String(v.id ?? ''), elegible: Number(v.elegible ?? 0), fecha: String(v.fecha ?? '') }
      const producto = typeof b.producto === 'string' && b.producto ? b.producto : null
      if (b.accion === 'sumar') {
        if (!central) return NextResponse.json(await llamarCentral('sumar', { pase, venta, registrado_por: quien }))
        const r = await sumarCompra(pase, venta, sucursalActual(), quien)
        return NextResponse.json({ ...r, ficha: await fichaPorId(r.egresado_id) })
      }
      // Combo: las opciones se validan con las reglas de Fudo ANTES de gastar estrellitas.
      const productoNombre = typeof b.producto_nombre === 'string' ? b.producto_nombre.slice(0, 120) : null
      const opciones = await validarOpciones(db(), producto, productoNombre, b.opciones)
      const textoOpciones = opciones.map((x) => (x.cantidad > 1 ? `${x.cantidad} ${x.nombre}` : x.nombre)).join(', ')
      type Canje = { egresado_id: string; canje_id: string; item: { nombre: string }; producto: { id: string; nombre: string } | null; saldo: number; ficha: Ficha }
      const r: Canje = central
        ? await canjearKiosco(pase, String(b.item ?? ''), producto, sucursalActual(), quien, textoOpciones).then(async (x) => ({ ...x, ficha: await fichaPorId(x.egresado_id) }))
        : await llamarCentral<Canje>('kiosco', { pase, item: b.item, producto, opciones_texto: textoOpciones, registrado_por: quien })
      // Stock: se descuenta acá, en el Fudo de este local (como el café del Club)
      const stock = await descontarCanjeKiosco(db(), {
        canjeId: r.canje_id,
        menuItemId: central ? (r.producto?.id ?? null) : null,
        nombre: r.producto?.nombre ?? r.item.nombre,
        persona: r.ficha.nombre,
        opciones,
        userId: auth.user.id,
      })
      const datos = { egresado_id: r.egresado_id, item: stock.producto ?? r.producto?.nombre ?? r.item.nombre, por: quien }
      if (central) await registrarStockCanje(r.canje_id, stock, datos)
      else await llamarCentral('kiosco_stock', { canje_id: r.canje_id, stock, ...datos }).catch(() => null)
      return NextResponse.json({ ...r, stock })
    }
    throw new ErrorEgresados('Acción desconocida.')
  } catch (e) {
    return respuestaError(e)
  }
}
