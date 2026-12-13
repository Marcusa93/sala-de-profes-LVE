-- ---------------------------------------------------------------------------
-- Contabilidad · Etapa 1: plan de cuentas, centros de costo y asientos
-- (Marco, 13/12, con el Excel Plan_de_Cuentas_LVE)
-- ---------------------------------------------------------------------------
-- Regla general: ningún asiento se carga a mano. Cada carga operativa genera
-- su asiento solo (src/lib/contable/asientos-servidor.ts). Las únicas
-- excepciones son el asiento de apertura (saldos iniciales) y los ajustes del
-- contador, que quedan marcados con su origen.
--
-- · contable_cuentas: el plan, editable (el contador cambia códigos y nombres
--   sin tocar programación). Las líneas apuntan al id, no al código.
-- · contable_centros_costo: Santa Fe, La 24, Producción, Administración.
-- · contable_mapeos: a qué cuenta va cada cosa. tipo 'cuenta' = las cuentas
--   que usan las reglas (ej. 'iva_credito' → 1.1.3.01); más adelante
--   'categoria_gasto' (categorías de Fudo) y 'medio_pago'.
-- · contable_asientos + contable_asiento_lineas: el libro diario.
-- · contable_sin_imputar: lo que no se pudo imputar (falta un mapeo).
-- · contable_registrar_asiento(jsonb): graba un asiento entero o nada, y
--   rechaza los que no balancean o usan cuentas no imputables.
--
-- Se lee y escribe solo desde el servidor (service role): RLS sin políticas.
-- ---------------------------------------------------------------------------

create table if not exists public.contable_centros_costo (
  id text primary key check (id ~ '^[a-z0-9_]{2,30}$'),
  nombre text not null,
  orden smallint not null default 0,
  activo boolean not null default true
);

insert into public.contable_centros_costo (id, nombre, orden) values
  ('santa_fe', 'Santa Fe', 1),
  ('la_24', 'La 24', 2),
  ('produccion', 'Producción', 3),
  ('administracion', 'Administración', 4)
on conflict (id) do nothing;

create table if not exists public.contable_cuentas (
  id uuid primary key default gen_random_uuid(),
  codigo text not null unique check (codigo ~ '^[0-9]+(\.[0-9]+)*$'),
  nombre text not null,
  nivel smallint not null check (nivel between 1 and 6),
  tipo text not null check (tipo in ('activo', 'pasivo', 'patrimonio_neto', 'resultado_positivo', 'resultado_negativo')),
  saldo_normal char(1) not null check (saldo_normal in ('D', 'H')),
  imputable boolean not null default false,
  -- Centros de costo donde se usa (el primero es el que se propone)
  centros text[] not null default '{}',
  origen text,
  observaciones text,
  -- Del Excel: seguro, probable o suponiendo (a validar con el contador)
  confianza text check (confianza in ('seguro', 'probable', 'suponiendo')),
  activa boolean not null default true,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

insert into public.contable_cuentas (codigo, nombre, nivel, tipo, saldo_normal, imputable, centros, origen, observaciones, confianza) values
  ('1', 'ACTIVO', 1, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.1', 'ACTIVO CORRIENTE', 2, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.1.1', 'Disponibilidades', 3, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.1.1.01', 'Caja Santa Fe', 4, 'activo', 'D', true, '{santa_fe}'::text[], 'Disponibilidades › Cajas de sucursal (cierre diario de Fudo)', 'Saldo = arqueo físico al cierre.', 'seguro'),
  ('1.1.1.02', 'Caja La 24', 4, 'activo', 'D', true, '{la_24}'::text[], 'Disponibilidades › Cajas de sucursal (cierre diario de Fudo)', null, 'seguro'),
  ('1.1.1.03', 'Caja principal (administración)', 4, 'activo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Caja principal', 'Recibe el efectivo de las cajas de sucursal; desde acá se paga o se deposita.', 'probable'),
  ('1.1.1.04', 'Fondo fijo / caja chica', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Disponibilidades › Caja principal', 'Solo si se usa un fondo fijo para gastos menores.', 'suponiendo'),
  ('1.1.1.10', 'Banco BBVA cuenta corriente', 4, 'activo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Bancos (extracto)', 'Acreditaciones Payway.', 'seguro'),
  ('1.1.1.11', 'Banco Macro cuenta corriente', 4, 'activo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Bancos (extracto)', 'Acreditaciones Payway.', 'seguro'),
  ('1.1.1.12', 'Banco ICBC cuenta corriente', 4, 'activo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Bancos (extracto)', 'Figura en Finanzas › Bancos y conciliación.', 'probable'),
  ('1.1.1.20', 'Billetera Mercado Pago', 4, 'activo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Billeteras', 'Confirmar si se usa.', 'suponiendo'),
  ('1.1.1.30', 'Valores a depositar (cheques de terceros)', 4, 'activo', 'D', true, '{administracion}'::text[], 'Finanzas › Cheques recibidos', null, 'probable'),
  ('1.1.2', 'Créditos por ventas', 3, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.1.2.01', 'Tarjetas de crédito a cobrar', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Ventas › Cobros a acreditar (Fudo → liquidación Payway)', 'Se cancela cuando acredita el banco.', 'seguro'),
  ('1.1.2.02', 'Tarjetas de débito a cobrar', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Ventas › Cobros a acreditar', 'Fudo hoy no separa débito de crédito en todos los casos.', 'probable'),
  ('1.1.2.03', 'PedidosYa a cobrar', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Ventas › Cobros a acreditar (liquidación PeYa)', 'Comisión 18% se registra al liquidar.', 'seguro'),
  ('1.1.2.04', 'Clientes en cuenta corriente', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Ventas › Cta. Cte. de Fudo', 'Medio de pago ''Cta. Cte.'' de Fudo.', 'seguro'),
  ('1.1.2.05', 'Tienda web a cobrar', 4, 'activo', 'D', true, '{santa_fe}'::text[], 'Ventas › Tienda web', null, 'probable'),
  ('1.1.3', 'Otros créditos', 3, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.1.3.01', 'IVA crédito fiscal', 4, 'activo', 'D', true, '{administracion}'::text[], 'Impositivo (facturas A recibidas de ARCA)', null, 'seguro'),
  ('1.1.3.02', 'IVA saldo técnico a favor', 4, 'activo', 'D', true, '{administracion}'::text[], 'Impositivo › Declaración', 'Hoy ≈ $1,9 M provisorio.', 'seguro'),
  ('1.1.3.03', 'IVA saldo de libre disponibilidad', 4, 'activo', 'D', true, '{administracion}'::text[], 'Impositivo › Declaración', null, 'seguro'),
  ('1.1.3.04', 'Retenciones y percepciones de IVA sufridas', 4, 'activo', 'D', true, '{administracion}'::text[], 'Impositivo › Cargar a mano / liquidaciones de tarjetas', null, 'probable'),
  ('1.1.3.05', 'Retenciones y percepciones de IIBB sufridas', 4, 'activo', 'D', true, '{administracion}'::text[], 'Impositivo / liquidaciones de tarjetas', null, 'probable'),
  ('1.1.3.06', 'Retenciones de Ganancias sufridas', 4, 'activo', 'D', true, '{administracion}'::text[], 'Liquidaciones de tarjetas', null, 'probable'),
  ('1.1.3.07', 'Anticipos a proveedores', 4, 'activo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Compras › Órdenes de pago sin factura', 'Pagos adelantados antes de recibir la factura.', 'probable'),
  ('1.1.3.08', 'Adelantos al personal', 4, 'activo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Disponibilidades (pago) → se descuenta en sueldos', null, 'probable'),
  ('1.1.4', 'Bienes de cambio', 3, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.1.4.01', 'Mercadería — cocina', 4, 'activo', 'D', true, '{santa_fe,la_24,produccion}'::text[], 'Compras (facturas) + conteo de fin de mes', 'Se valoriza al costo sin IVA.', 'seguro'),
  ('1.1.4.02', 'Mercadería — cafetería y bebidas', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras + conteo de fin de mes', null, 'seguro'),
  ('1.1.4.03', 'Descartables y packaging', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras + conteo de fin de mes', 'Si el contador prefiere, se imputan directo a gasto (6.3.06).', 'probable'),
  ('1.1.4.04', 'Elaborados y pre-producto', 4, 'activo', 'D', true, '{produccion}'::text[], 'Sala de Profes › Producción (validada)', 'Pollo deshebrado, focaccias, masas, etc.', 'probable'),
  ('1.2', 'ACTIVO NO CORRIENTE', 2, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.2.1', 'Bienes de uso', 3, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.2.1.01', 'Equipamiento de cocina', 4, 'activo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Compras (factura marcada como bien de uso)', 'Hornos, heladeras, selladora, etc.', 'probable'),
  ('1.2.1.02', 'Equipamiento de cafetería', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras (bien de uso)', 'Máquinas de café, molinos.', 'probable'),
  ('1.2.1.03', 'Muebles y útiles', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras (bien de uso)', null, 'probable'),
  ('1.2.1.04', 'Instalaciones y mejoras en locales de terceros', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras (bien de uso)', 'Obra del deck, piso, instalación eléctrica.', 'probable'),
  ('1.2.1.05', 'Equipos de computación', 4, 'activo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Compras (bien de uso)', null, 'probable'),
  ('1.2.1.90', '(−) Amortizaciones acumuladas', 4, 'activo', 'H', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Asiento manual del contador', 'Regularizadora: saldo acreedor.', 'seguro'),
  ('1.2.2', 'Otros activos no corrientes', 3, 'activo', 'D', false, '{}'::text[], null, null, null),
  ('1.2.2.01', 'Depósitos en garantía', 4, 'activo', 'D', true, '{santa_fe,la_24}'::text[], 'Carga manual', 'Garantías de alquiler.', 'suponiendo'),
  ('2', 'PASIVO', 1, 'pasivo', 'H', false, '{}'::text[], null, null, null),
  ('2.1', 'PASIVO CORRIENTE', 2, 'pasivo', 'H', false, '{}'::text[], null, null, null),
  ('2.1.1', 'Deudas comerciales', 3, 'pasivo', 'H', false, '{}'::text[], null, null, null),
  ('2.1.1.01', 'Proveedores', 4, 'pasivo', 'H', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Compras › Cuentas corrientes (con subcuenta por proveedor)', 'Una subcuenta por CUIT; nunca ''varios''.', 'seguro'),
  ('2.1.1.02', 'Cheques diferidos emitidos (incl. e-cheq)', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Finanzas › Cheques emitidos', 'Se cancela cuando debita el banco.', 'seguro'),
  ('2.1.1.03', 'Tarjeta corporativa a pagar', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Finanzas › Tarjeta de la empresa', null, 'probable'),
  ('2.1.2', 'Deudas sociales', 3, 'pasivo', 'H', false, '{}'::text[], null, null, null),
  ('2.1.2.01', 'Sueldos a pagar', 4, 'pasivo', 'H', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Liquidación mensual de sueldos', null, 'seguro'),
  ('2.1.2.02', 'Cargas sociales a pagar (F.931)', 4, 'pasivo', 'H', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Liquidación mensual (F.931)', null, 'seguro'),
  ('2.1.2.03', 'Sindicato a pagar', 4, 'pasivo', 'H', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Liquidación mensual', 'Confirmar convenio aplicable con el contador.', 'suponiendo'),
  ('2.1.2.04', 'Provisión SAC y vacaciones', 4, 'pasivo', 'H', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Asiento manual del contador', null, 'probable'),
  ('2.1.3', 'Deudas fiscales', 3, 'pasivo', 'H', false, '{}'::text[], null, null, null),
  ('2.1.3.01', 'IVA débito fiscal', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Impositivo (ventas facturadas, ARCA Emitidos)', null, 'seguro'),
  ('2.1.3.02', 'IVA a pagar', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Impositivo › Declaración', 'Solo cuando el saldo da a pagar.', 'seguro'),
  ('2.1.3.03', 'Ingresos Brutos a pagar (DGR Tucumán)', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Impositivo › Cargar a mano', 'Régimen a confirmar con el contador.', 'suponiendo'),
  ('2.1.3.04', 'Tasas municipales a pagar', 4, 'pasivo', 'H', true, '{santa_fe,la_24}'::text[], 'Impositivo › Cargar a mano', null, 'probable'),
  ('2.1.3.05', 'Impuesto a las Ganancias a pagar', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Asiento manual del contador', null, 'probable'),
  ('2.1.3.06', 'Planes de pago fiscales', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Carga manual', null, 'suponiendo'),
  ('2.1.4', 'Deudas financieras', 3, 'pasivo', 'H', false, '{}'::text[], null, null, null),
  ('2.1.4.01', 'Préstamos bancarios', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Finanzas › Préstamos', null, 'probable'),
  ('2.1.4.02', 'Descubierto bancario', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Disponibilidades › Bancos', 'Solo si un banco queda en negativo.', 'probable'),
  ('2.1.5', 'Otras deudas', 3, 'pasivo', 'H', false, '{}'::text[], null, null, null),
  ('2.1.5.01', 'Cuentas particulares de socios', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Disponibilidades (retiros/aportes) + pedidos de socios', 'Retiros y gastos personales pagados por la empresa. Saldo puede ser deudor.', 'probable'),
  ('2.1.5.02', 'Señas de clientes (eventos y alquiler del espacio)', 4, 'pasivo', 'H', true, '{santa_fe,la_24}'::text[], 'Ventas › Eventos', 'La seña es deuda hasta que se hace el evento.', 'probable'),
  ('2.1.5.03', 'Propinas cobradas a distribuir', 4, 'pasivo', 'H', true, '{santa_fe,la_24}'::text[], 'Ventas (propinas con tarjeta)', 'Solo si se cobran propinas con tarjeta.', 'suponiendo'),
  ('3', 'PATRIMONIO NETO', 1, 'patrimonio_neto', 'H', false, '{}'::text[], null, null, null),
  ('3.1', 'Capital social', 4, 'patrimonio_neto', 'H', true, '{}'::text[], 'Contador (estatuto de LA VIEJA ESCUELA S.A.S.)', null, 'seguro'),
  ('3.2', 'Aportes irrevocables', 4, 'patrimonio_neto', 'H', true, '{}'::text[], 'Contador', null, 'probable'),
  ('3.3', 'Reserva legal', 4, 'patrimonio_neto', 'H', true, '{}'::text[], 'Contador', null, 'probable'),
  ('3.4', 'Resultados no asignados', 4, 'patrimonio_neto', 'H', true, '{}'::text[], 'Contador (saldo inicial al último balance)', null, 'probable'),
  ('3.5', 'Resultado del ejercicio', 4, 'patrimonio_neto', 'H', true, '{}'::text[], 'Cierre de ejercicio (automático)', null, 'probable'),
  ('4', 'INGRESOS', 1, 'resultado_positivo', 'H', false, '{}'::text[], null, null, null),
  ('4.1', 'Ventas', 2, 'resultado_positivo', 'H', false, '{}'::text[], null, null, null),
  ('4.1.01', 'Ventas salón', 4, 'resultado_positivo', 'H', true, '{santa_fe,la_24}'::text[], 'Fudo (ventas netas de IVA, sin PeYa)', null, 'seguro'),
  ('4.1.02', 'Ventas take away', 4, 'resultado_positivo', 'H', true, '{santa_fe,la_24}'::text[], 'Fudo (categoría/canal take away)', 'Separar solo si Fudo lo distingue.', 'probable'),
  ('4.1.03', 'Ventas PedidosYa', 4, 'resultado_positivo', 'H', true, '{santa_fe,la_24}'::text[], 'Fudo (medio de pago Pedidos Ya)', 'Se registra la venta bruta; la comisión va a 6.3.01.', 'seguro'),
  ('4.1.04', 'Ventas tienda web', 4, 'resultado_positivo', 'H', true, '{santa_fe}'::text[], 'Sala de Profes › Tienda web', null, 'probable'),
  ('4.1.05', 'Eventos y alquiler del espacio', 4, 'resultado_positivo', 'H', true, '{santa_fe,la_24}'::text[], 'Ventas › Eventos', 'Cumpleaños, eventos de fin de año.', 'probable'),
  ('4.2', 'Otros ingresos', 2, 'resultado_positivo', 'H', false, '{}'::text[], null, null, null),
  ('4.2.01', 'Descuentos obtenidos', 4, 'resultado_positivo', 'H', true, '{administracion}'::text[], 'Compras (NC de proveedores)', null, 'probable'),
  ('4.2.02', 'Intereses ganados', 4, 'resultado_positivo', 'H', true, '{administracion}'::text[], 'Bancos (extracto)', null, 'probable'),
  ('4.2.03', 'Otros ingresos', 4, 'resultado_positivo', 'H', true, '{administracion}'::text[], 'Carga manual', 'Detallar siempre el concepto.', 'probable'),
  ('5', 'COSTO DE VENTAS', 1, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('5.1', 'CMV cocina', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion}'::text[], 'Cierre mensual: stock inicial + compras − stock final', 'Con conteo físico, no con el stock de Fudo.', 'seguro'),
  ('5.2', 'CMV cafetería y bebidas', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Cierre mensual: stock inicial + compras − stock final', null, 'seguro'),
  ('5.3', 'Descartables y packaging consumidos', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Cierre mensual (o directo de compras)', null, 'probable'),
  ('5.4', 'Mermas y desperdicios registrados', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Fudo › Registrar desperdicio / Sala de Profes', 'Separado del CMV para medirlo.', 'probable'),
  ('5.5', 'Diferencias de inventario', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Cierre mensual (conteo vs sistema)', 'Ej.: 25 empanadas de carne faltantes en Santa Fe.', 'probable'),
  ('6', 'GASTOS', 1, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('6.1', 'Personal', 2, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('6.1.01', 'Sueldos y jornales', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Liquidación mensual', null, 'seguro'),
  ('6.1.02', 'Cargas sociales', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Liquidación mensual (F.931)', null, 'seguro'),
  ('6.1.03', 'Personal eventual y extras', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Disponibilidades (pago)', 'Turnos sueltos, eventos.', 'probable'),
  ('6.1.04', 'Consumo del personal (a costo)', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Fudo (medio ''Consumo Personal-Beneficio'')', 'Se valoriza al costo de receta, no al precio.', 'probable'),
  ('6.1.05', 'Uniformes y capacitación', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Compras', null, 'probable'),
  ('6.2', 'Locales', 2, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('6.2.01', 'Alquileres', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras / órdenes de pago', null, 'probable'),
  ('6.2.02', 'Energía eléctrica', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.2.03', 'Gas', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.2.04', 'Agua', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.2.05', 'Internet y telefonía', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.2.06', 'Mantenimiento y reparaciones', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Compras', 'Lo que no aumenta la vida útil; si la aumenta, va a 1.2.1.', 'probable'),
  ('6.2.07', 'Limpieza e higiene', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.2.08', 'Fumigación y control de plagas', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.2.09', 'Seguridad', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.3', 'Comercialización', 2, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('6.3.01', 'Comisiones PedidosYa', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Liquidación PeYa', '18% fijo por 6 meses.', 'seguro'),
  ('6.3.02', 'Comisiones de tarjetas', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Liquidación Payway', null, 'seguro'),
  ('6.3.03', 'Marketing y publicidad', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.3.04', 'Diseño e imprenta', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.3.05', 'Promociones y eventos propios', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.4', 'Administración', 2, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('6.4.01', 'Honorarios profesionales', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Compras', 'Contador, abogado.', 'probable'),
  ('6.4.02', 'Sistemas y software', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Compras', 'Fudo, Sala de Profes.', 'probable'),
  ('6.4.03', 'Gastos bancarios', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Bancos (extracto, notas de débito)', 'Las ND bancarias también van al IVA compras.', 'seguro'),
  ('6.4.04', 'Librería y papelería', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Compras', null, 'probable'),
  ('6.4.05', 'Seguros', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Compras', null, 'probable'),
  ('6.4.06', 'Fletes, movilidad y envíos', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Compras', 'Uber, envíos de producción a La 24.', 'probable'),
  ('6.5', 'Impuestos y tasas', 2, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('6.5.01', 'Ingresos Brutos', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Impositivo', null, 'probable'),
  ('6.5.02', 'Tasas municipales', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24}'::text[], 'Impositivo', null, 'probable'),
  ('6.5.03', 'Impuesto a los débitos y créditos bancarios', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Bancos (extracto)', null, 'probable'),
  ('6.5.04', 'Otros impuestos', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Impositivo', null, 'probable'),
  ('6.6', 'Financieros', 2, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('6.6.01', 'Intereses y recargos pagados', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Bancos / planes de pago', null, 'probable'),
  ('6.7', 'Amortizaciones', 2, 'resultado_negativo', 'D', false, '{}'::text[], null, null, null),
  ('6.7.01', 'Amortización bienes de uso', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Asiento manual del contador', null, 'seguro'),
  -- Cuentas que están en el balance al 31/05/2026 y no en el Excel
  ('1.1.1.13', 'Banco Macro cuenta especial', 4, 'activo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Bancos (extracto)', 'Está en el balance al 31/05/2026.', 'probable'),
  ('1.1.1.14', 'Banco ICBC cuenta especial en dólares', 4, 'activo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Bancos (extracto)', 'Al tipo de cambio comprador del Banco Nación. Balance al 31/05/2026.', 'probable'),
  ('1.1.3.09', 'Impuesto a los débitos y créditos a computar', 4, 'activo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Bancos (extracto)', 'Pago a cuenta de Ganancias. En el balance al 31/05/2026 es un crédito.', 'probable'),
  ('1.1.3.10', 'IIBB saldo a favor', 4, 'activo', 'D', true, '{administracion}'::text[], 'Impositivo', 'Balance al 31/05/2026.', 'probable'),
  ('2.1.2.05', 'Salud pública a pagar', 4, 'pasivo', 'H', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Liquidación mensual de sueldos', 'Impuesto provincial a la salud pública. Balance al 31/05/2026.', 'probable'),
  ('2.1.3.07', 'IVA pendiente de cómputo', 4, 'pasivo', 'H', true, '{administracion}'::text[], 'Impositivo', 'Balance al 31/05/2026.', 'probable'),
  ('2.1.4.03', '(−) Intereses no devengados de préstamos', 4, 'pasivo', 'D', true, '{administracion}'::text[], 'Finanzas › Préstamos', 'Regularizadora: saldo deudor.', 'probable'),
  ('3.6', 'Ajuste de capital', 4, 'patrimonio_neto', 'H', true, '{}'::text[], 'Contador', 'Reexpresión del capital por inflación. Balance al 31/05/2026.', 'seguro'),
  ('4.1.06', 'Servicios de capacitación', 4, 'resultado_positivo', 'H', true, '{administracion}'::text[], 'Facturación en ARCA', 'Hasta febrero de 2026 todos los ingresos fueron de capacitación.', 'probable'),
  ('6.5.05', 'Impuesto a los sellos', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Impositivo', null, 'probable'),
  ('6.5.06', 'Impuesto a la salud pública', 4, 'resultado_negativo', 'D', true, '{santa_fe,la_24,produccion,administracion}'::text[], 'Liquidación mensual de sueldos', null, 'probable'),
  ('6.6.02', 'Diferencias de cambio', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Disponibilidades › Bancos', 'Puede dar ganancia (saldo acreedor).', 'probable'),
  ('6.6.03', 'Resultado por exposición a la inflación (RECPAM)', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Asiento manual del contador', 'Ajuste por inflación. Puede dar ganancia.', 'seguro'),
  ('6.8', 'Impuesto a las ganancias del ejercicio', 4, 'resultado_negativo', 'D', true, '{administracion}'::text[], 'Asiento manual del contador (cierre)', null, 'seguro')

on conflict (codigo) do nothing;

create table if not exists public.contable_mapeos (
  tipo text not null check (tipo in ('cuenta', 'categoria_gasto', 'medio_pago')),
  clave text not null,
  cuenta_id uuid not null references public.contable_cuentas(id) on delete restrict,
  centro_costo text references public.contable_centros_costo(id),
  updated_by uuid references public.profiles(id) on delete set null,
  updated_at timestamptz not null default now(),
  primary key (tipo, clave)
);

-- Las cuentas que usan las reglas de los asientos automáticos
insert into public.contable_mapeos (tipo, clave, cuenta_id)
select 'cuenta', m.clave, c.id
from (values
  ('caja_santa_fe', '1.1.1.01'), ('caja_la_24', '1.1.1.02'), ('caja_principal', '1.1.1.03'),
  ('banco_bbva', '1.1.1.10'), ('banco_macro', '1.1.1.11'), ('banco_icbc', '1.1.1.12'),
  ('mercado_pago', '1.1.1.20'), ('valores_a_depositar', '1.1.1.30'),
  ('tarjetas_credito_a_cobrar', '1.1.2.01'), ('tarjetas_debito_a_cobrar', '1.1.2.02'),
  ('pedidosya_a_cobrar', '1.1.2.03'), ('clientes_cta_cte', '1.1.2.04'), ('tienda_web_a_cobrar', '1.1.2.05'),
  ('iva_credito', '1.1.3.01'), ('iva_saldo_tecnico', '1.1.3.02'), ('iva_libre_disponibilidad', '1.1.3.03'),
  ('retenciones_iva', '1.1.3.04'), ('retenciones_iibb', '1.1.3.05'), ('retenciones_ganancias', '1.1.3.06'),
  ('anticipos_proveedores', '1.1.3.07'), ('adelantos_personal', '1.1.3.08'),
  ('mercaderia_cocina', '1.1.4.01'), ('mercaderia_cafeteria', '1.1.4.02'), ('descartables', '1.1.4.03'),
  ('proveedores', '2.1.1.01'), ('cheques_diferidos', '2.1.1.02'), ('tarjeta_corporativa', '2.1.1.03'),
  ('sueldos_a_pagar', '2.1.2.01'), ('cargas_sociales_a_pagar', '2.1.2.02'), ('sindicato_a_pagar', '2.1.2.03'),
  ('iva_debito', '2.1.3.01'), ('iva_a_pagar', '2.1.3.02'),
  ('cuentas_socios', '2.1.5.01'), ('senas_clientes', '2.1.5.02'),
  ('resultados_no_asignados', '3.4'),
  ('ventas_salon', '4.1.01'), ('ventas_take_away', '4.1.02'), ('ventas_pedidosya', '4.1.03'),
  ('ventas_tienda_web', '4.1.04'), ('ventas_eventos', '4.1.05'), ('otros_ingresos', '4.2.03'),
  ('cmv_cocina', '5.1'), ('cmv_cafeteria', '5.2'), ('descartables_consumidos', '5.3'),
  ('mermas', '5.4'), ('diferencias_inventario', '5.5'),
  ('sueldos', '6.1.01'), ('cargas_sociales', '6.1.02'), ('consumo_personal', '6.1.04'),
  ('comisiones_pedidosya', '6.3.01'), ('comisiones_tarjetas', '6.3.02'),
  ('gastos_bancarios', '6.4.03'), ('impuesto_debitos_creditos', '6.5.03')
) as m(clave, codigo)
join public.contable_cuentas c on c.codigo = m.codigo
on conflict (tipo, clave) do nothing;

create table if not exists public.contable_asientos (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  fecha date not null,
  descripcion text not null,
  -- Módulo que lo generó: 'apertura', 'ajuste_contador', 'venta_dia', 'factura_compra'…
  origen text not null check (origen ~ '^[a-z0-9_]{2,40}$'),
  -- Lo que lo generó (gasto de Fudo, cierre de caja…): con él se regenera sin duplicar
  origen_id text,
  comprobante text,
  created_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create unique index if not exists contable_asientos_origen
  on public.contable_asientos (origen, origen_id)
  where origen_id is not null;
create index if not exists contable_asientos_fecha on public.contable_asientos (fecha);

create table if not exists public.contable_asiento_lineas (
  id bigint generated always as identity primary key,
  asiento_id uuid not null references public.contable_asientos(id) on delete cascade,
  cuenta_id uuid not null references public.contable_cuentas(id) on delete restrict,
  centro_costo text not null references public.contable_centros_costo(id),
  debe numeric(14, 2) not null default 0 check (debe >= 0),
  haber numeric(14, 2) not null default 0 check (haber >= 0),
  -- Subcuenta: el CUIT del proveedor, el banco, el socio…
  subcuenta text,
  detalle text,
  check ((debe > 0) <> (haber > 0))
);

create index if not exists contable_asiento_lineas_asiento on public.contable_asiento_lineas (asiento_id);
create index if not exists contable_asiento_lineas_cuenta on public.contable_asiento_lineas (cuenta_id);

create table if not exists public.contable_sin_imputar (
  id bigint generated always as identity primary key,
  origen text not null,
  origen_id text not null,
  fecha date not null,
  motivo text not null,
  datos jsonb,
  created_at timestamptz not null default now(),
  unique (origen, origen_id)
);

alter table public.contable_centros_costo enable row level security;
alter table public.contable_cuentas enable row level security;
alter table public.contable_mapeos enable row level security;
alter table public.contable_asientos enable row level security;
alter table public.contable_asiento_lineas enable row level security;
alter table public.contable_sin_imputar enable row level security;

-- Graba un asiento entero o nada. Si trae origen_id, reemplaza el anterior del
-- mismo origen (así una carga que se corrige regenera su asiento).
-- p = { fecha, descripcion, origen, origen_id?, comprobante?, usuario?,
--       lineas: [{ cuenta_id, centro_costo, debe?, haber?, subcuenta?, detalle? }] }
create or replace function public.contable_registrar_asiento(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_debe numeric := 0;
  v_haber numeric := 0;
  v_n int := 0;
  l jsonb;
  c record;
begin
  if coalesce(p->>'origen', '') = '' or coalesce(p->>'fecha', '') = '' or coalesce(p->>'descripcion', '') = '' then
    raise exception 'Faltan la fecha, la descripción o el origen del asiento' using errcode = '22023';
  end if;
  if p->>'origen_id' is not null then
    delete from contable_asientos where origen = p->>'origen' and origen_id = p->>'origen_id';
  end if;
  insert into contable_asientos (fecha, descripcion, origen, origen_id, comprobante, created_by)
  values ((p->>'fecha')::date, p->>'descripcion', p->>'origen', p->>'origen_id', nullif(p->>'comprobante', ''), nullif(p->>'usuario', '')::uuid)
  returning id into v_id;

  for l in select value from jsonb_array_elements(coalesce(p->'lineas', '[]'::jsonb)) loop
    select id, codigo, nombre, imputable, activa into c from contable_cuentas where id = (l->>'cuenta_id')::uuid;
    if not found then
      raise exception 'Una de las cuentas del asiento no existe' using errcode = '22023';
    end if;
    if not c.imputable or not c.activa then
      raise exception 'La cuenta % % no es imputable o está dada de baja', c.codigo, c.nombre using errcode = '22023';
    end if;
    insert into contable_asiento_lineas (asiento_id, cuenta_id, centro_costo, debe, haber, subcuenta, detalle)
    values (v_id, c.id, l->>'centro_costo', round(coalesce((l->>'debe')::numeric, 0), 2), round(coalesce((l->>'haber')::numeric, 0), 2),
            nullif(l->>'subcuenta', ''), nullif(l->>'detalle', ''));
    v_debe := v_debe + round(coalesce((l->>'debe')::numeric, 0), 2);
    v_haber := v_haber + round(coalesce((l->>'haber')::numeric, 0), 2);
    v_n := v_n + 1;
  end loop;

  if v_n < 2 then
    raise exception 'Un asiento lleva al menos dos renglones' using errcode = '22023';
  end if;
  if v_debe <> v_haber then
    raise exception 'El asiento no balancea: debe % y haber %', v_debe, v_haber using errcode = '22023';
  end if;
  return v_id;
end;
$$;

revoke all on function public.contable_registrar_asiento(jsonb) from public, anon, authenticated;
grant execute on function public.contable_registrar_asiento(jsonb) to service_role;

-- Fecha de arranque (saldos iniciales al día anterior) y quiénes cargan los
-- ajustes del contador, además de los socios. Se propone el 01/06/2026: el
-- último balance cerrado y auditado es al 31/05/2026 (ejercicio N° 2). Se
-- cambia desde la pantalla.
insert into public.app_settings (key, value)
values ('contable_config', jsonb_build_object('fecha_arranque', '2026-06-01', 'contador_ids', '[]'::jsonb))
on conflict (key) do nothing;

