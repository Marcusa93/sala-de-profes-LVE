-- ============================================================================
-- Contable · Órdenes de pago: aplicar anticipos y pagar facturas en partes
-- (Matías, 21/12; lo pidió Joaquín)
-- ============================================================================
-- 1. Anticipo aplicado: una orden puede usar el anticipo a favor del proveedor
--    (lo que se le pagó en órdenes anteriores como «Anticipo», antes de que
--    llegara la factura) para pagar facturas. Con plata se paga el resto. El
--    asiento (Proveedores a Anticipos a proveedores) lo arma el generador
--    (origen imputacion_anticipo) con la fecha anticipo_aplicado_el.
-- 2. Una factura se puede pagar en partes, en varias órdenes, mientras entre
--    todas no pasen lo que faltaba pagar.
--
-- Se puede correr más de una vez.
-- ============================================================================

alter table public.contable_ordenes_pago
  add column if not exists anticipo_aplicado numeric(14, 2) not null default 0,
  add column if not exists anticipo_aplicado_el date;

do $$
begin
  if not exists (select 1 from pg_constraint where conname = 'contable_ordenes_pago_anticipo_check') then
    alter table public.contable_ordenes_pago add constraint contable_ordenes_pago_anticipo_check
      check (anticipo_aplicado >= 0 and anticipo_aplicado <= total);
  end if;
  if not exists (select 1 from pg_constraint where conname = 'contable_ordenes_pago_anticipo_fecha_check') then
    alter table public.contable_ordenes_pago add constraint contable_ordenes_pago_anticipo_fecha_check
      check (estado <> 'pagada' or anticipo_aplicado = 0 or anticipo_aplicado_el is not null);
  end if;
end $$;

-- Anticipo a favor de un proveedor: lo pagado como anticipo en órdenes pagadas
-- menos lo aplicado. p_solo_pagadas: cuenta solo lo aplicado en órdenes pagadas
-- (si no, también lo que ya reservaron las que esperan autorización o pago).
-- p_sin: deja afuera una orden (la que se está pagando o deshaciendo).
create or replace function public.contable_anticipo_disponible(p_cuit text, p_solo_pagadas boolean, p_sin uuid default null)
returns numeric
language sql
stable
security definer
set search_path = public
as $$
  select coalesce((
           select sum(ol.importe)
           from contable_orden_lineas ol
           join contable_ordenes_pago o on o.id = ol.orden_id
           where o.cuit = p_cuit and o.estado = 'pagada' and ol.tipo = 'a_cuenta' and o.id is distinct from p_sin
         ), 0)
       - coalesce((
           select sum(o.anticipo_aplicado)
           from contable_ordenes_pago o
           where o.cuit = p_cuit and o.id is distinct from p_sin
             and (o.estado = 'pagada' or (not p_solo_pagadas and o.estado <> 'anulada'))
         ), 0)
$$;

-- Armar: p = { cuit, nombre, fecha, nota?, usuario, anticipo_aplicado?,
--   lineas: [{ tipo, ref?, fecha?, detalle, total?, pagado_antes?, importe }] }
create or replace function public.contable_armar_orden(p jsonb)
returns jsonb
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_numero bigint;
  v_total numeric;
  v_pasada text;
  v_anticipo numeric := round(coalesce(nullif(p->>'anticipo_aplicado', '')::numeric, 0), 2);
  v_disponible numeric;
begin
  -- De a una: dos personas no pueden usar la misma factura ni el mismo anticipo a la vez
  perform pg_advisory_xact_lock(hashtext('contable_ordenes_pago'));

  -- Una factura puede estar en varias órdenes (pagos en partes), pero entre
  -- todas no pueden pasar lo que faltaba pagar cuando se armó la primera
  select string_agg(n.detalle, ', ') into v_pasada
  from (
    select x->>'tipo' as tipo, x->>'ref' as ref, max(x->>'detalle') as detalle, max(nullif(x->>'total', '')::numeric) as total,
           min(coalesce(nullif(x->>'pagado_antes', '')::numeric, 0)) as pagado_antes, sum(round((x->>'importe')::numeric, 2)) as importe
    from jsonb_array_elements(coalesce(p->'lineas', '[]'::jsonb)) x
    where coalesce(x->>'ref', '') <> ''
    group by 1, 2
  ) n
  cross join lateral (
    select coalesce(sum(ol.importe), 0) as usado, min(ol.pagado_antes) as pagado_antes
    from contable_orden_lineas ol
    join contable_ordenes_pago o on o.id = ol.orden_id and o.estado <> 'anulada'
    where ol.tipo = n.tipo and ol.ref = n.ref
  ) e
  where n.total is not null
    and e.usado + n.importe > n.total - least(coalesce(e.pagado_antes, n.pagado_antes), n.pagado_antes) + 0.01;
  if v_pasada is not null then
    raise exception 'Se pasa de lo que falta pagar (ya está en otra orden de pago): %', v_pasada using errcode = '22023';
  end if;

  select coalesce(sum(round((x->>'importe')::numeric, 2)), 0) into v_total
  from jsonb_array_elements(coalesce(p->'lineas', '[]'::jsonb)) x;

  if v_anticipo < 0 then
    raise exception 'El anticipo aplicado no puede ser negativo' using errcode = '22023';
  end if;
  if v_anticipo > 0 then
    if exists (select 1 from jsonb_array_elements(coalesce(p->'lineas', '[]'::jsonb)) x where x->>'tipo' = 'a_cuenta') then
      raise exception 'Una orden no puede dar un anticipo y aplicar otro a la vez' using errcode = '22023';
    end if;
    if v_anticipo > v_total then
      raise exception 'El anticipo aplicado (%) no puede ser más que las facturas (%)', v_anticipo, v_total using errcode = '22023';
    end if;
    v_disponible := contable_anticipo_disponible(p->>'cuit', false, null);
    if v_anticipo > v_disponible + 0.005 then
      raise exception 'El anticipo a favor de este proveedor es de %', greatest(v_disponible, 0) using errcode = '22023';
    end if;
  end if;

  insert into contable_proveedores (cuit, nombre, updated_by)
  values (p->>'cuit', coalesce(nullif(p->>'nombre', ''), p->>'cuit'), nullif(p->>'usuario', '')::uuid)
  on conflict (cuit) do nothing;

  insert into contable_ordenes_pago (cuit, fecha, total, anticipo_aplicado, nota, creado_por)
  values (p->>'cuit', (p->>'fecha')::date, v_total, v_anticipo, nullif(p->>'nota', ''), nullif(p->>'usuario', '')::uuid)
  returning id, numero into v_id, v_numero;

  insert into contable_orden_lineas (orden_id, tipo, ref, fecha, detalle, total, pagado_antes, importe)
  select v_id, x->>'tipo', nullif(x->>'ref', ''), nullif(x->>'fecha', '')::date, x->>'detalle',
         nullif(x->>'total', '')::numeric, coalesce(nullif(x->>'pagado_antes', '')::numeric, 0), round((x->>'importe')::numeric, 2)
  from jsonb_array_elements(p->'lineas') x;

  return jsonb_build_object('id', v_id, 'numero', v_numero);
end;
$$;

-- Pagar: p = { id, usuario, fecha_anticipo?, pagos: [{ fecha, importe, medio, cuenta?, numero?, fecha_cobro?, nota? }] }
-- Los pagos suman justo lo que queda después del anticipo aplicado (puede ser 0).
create or replace function public.contable_pagar_orden(p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o contable_ordenes_pago;
  v_suma numeric;
  v_fecha_anticipo date;
begin
  perform pg_advisory_xact_lock(hashtext('contable_ordenes_pago'));
  select * into o from contable_ordenes_pago where id = (p->>'id')::uuid for update;
  if not found then
    raise exception 'Esa orden de pago no existe' using errcode = '22023';
  end if;
  if o.estado <> 'autorizada' then
    raise exception 'La orden de pago N° % no está para pagar: está %', o.numero, o.estado using errcode = '22023';
  end if;
  select coalesce(sum(round((x->>'importe')::numeric, 2)), 0) into v_suma from jsonb_array_elements(coalesce(p->'pagos', '[]'::jsonb)) x;
  if v_suma <> o.total - o.anticipo_aplicado then
    raise exception 'Los pagos suman % y hay que pagar %', v_suma, o.total - o.anticipo_aplicado using errcode = '22023';
  end if;
  if o.anticipo_aplicado > 0 then
    if contable_anticipo_disponible(o.cuit, true, o.id) < o.anticipo_aplicado - 0.005 then
      raise exception 'El anticipo que usa esta orden ya no está a favor (se deshizo o se usó en otra): anulala y armala de nuevo' using errcode = '22023';
    end if;
    v_fecha_anticipo := coalesce(
      nullif(p->>'fecha_anticipo', '')::date,
      (select max((x->>'fecha')::date) from jsonb_array_elements(coalesce(p->'pagos', '[]'::jsonb)) x),
      (now() at time zone 'America/Argentina/Buenos_Aires')::date
    );
  end if;

  insert into contable_movimientos (cuit, tipo, fecha, importe, medio, cuenta, numero, fecha_cobro, nota, creado_por, cheque_estado, orden_id)
  select o.cuit, 'pago', (x->>'fecha')::date, round((x->>'importe')::numeric, 2), x->>'medio', nullif(x->>'cuenta', ''), nullif(x->>'numero', ''),
         nullif(x->>'fecha_cobro', '')::date, concat_ws(' · ', 'Orden de pago N° ' || o.numero, nullif(x->>'nota', '')),
         nullif(p->>'usuario', '')::uuid, case when x->>'medio' in ('cheque', 'echeq') then 'pendiente' end, o.id
  from jsonb_array_elements(coalesce(p->'pagos', '[]'::jsonb)) x;

  update contable_ordenes_pago
  set estado = 'pagada', pagado_por = nullif(p->>'usuario', '')::uuid, pagado_at = now(), anticipo_aplicado_el = v_fecha_anticipo
  where id = o.id;
end;
$$;

-- Deshacer el pago (se cargó mal): borra sus pagos y sus asientos y la orden
-- vuelve a «autorizada». No se puede si un cheque ya se debitó, si un pago ya
-- está conciliado con el extracto, si es de un mes cerrado o si su anticipo ya
-- se aplicó en otra orden pagada.
create or replace function public.contable_deshacer_pago_orden(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o contable_ordenes_pago;
begin
  perform pg_advisory_xact_lock(hashtext('contable_ordenes_pago'));
  select * into o from contable_ordenes_pago where id = p_id for update;
  if not found or o.estado <> 'pagada' then
    raise exception 'Esa orden de pago no está pagada' using errcode = '22023';
  end if;
  if exists (select 1 from contable_movimientos m where m.orden_id = o.id and m.cheque_estado = 'debitado') then
    raise exception 'Uno de los cheques ya se debitó: primero cambialo en Cheques' using errcode = '22023';
  end if;
  if exists (
    select 1 from contable_movimientos m
    join contable_asientos a on a.origen = 'pago_proveedor' and a.origen_id = m.id::text
    join contable_extracto_lineas l on l.asiento_id = a.id
    where m.orden_id = o.id
  ) then
    raise exception 'Ya está conciliado con el extracto del banco: primero reabrí ese renglón en Bancos' using errcode = '22023';
  end if;
  if exists (select 1 from contable_orden_lineas where orden_id = o.id and tipo = 'a_cuenta')
     and contable_anticipo_disponible(o.cuit, true, o.id) < -0.005 then
    raise exception 'El anticipo de esta orden ya se aplicó en otra orden pagada: primero deshacé esa' using errcode = '22023';
  end if;
  -- Si el mes está cerrado, el trigger de asientos lo rechaza y no se borra nada
  delete from contable_asientos a
  using contable_movimientos m
  where m.orden_id = o.id and a.origen in ('pago_proveedor', 'debito_cheque') and a.origen_id = m.id::text;
  delete from contable_asientos where origen = 'imputacion_anticipo' and origen_id = o.id::text;
  delete from contable_movimientos where orden_id = o.id;
  update contable_ordenes_pago set estado = 'autorizada', pagado_por = null, pagado_at = null, anticipo_aplicado_el = null where id = o.id;
end;
$$;

revoke all on function public.contable_anticipo_disponible(text, boolean, uuid) from public, anon, authenticated;
revoke all on function public.contable_armar_orden(jsonb) from public, anon, authenticated;
revoke all on function public.contable_pagar_orden(jsonb) from public, anon, authenticated;
revoke all on function public.contable_deshacer_pago_orden(uuid) from public, anon, authenticated;
grant execute on function public.contable_anticipo_disponible(text, boolean, uuid) to service_role;
grant execute on function public.contable_armar_orden(jsonb) to service_role;
grant execute on function public.contable_pagar_orden(jsonb) to service_role;
grant execute on function public.contable_deshacer_pago_orden(uuid) to service_role;
