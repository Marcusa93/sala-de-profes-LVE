-- ---------------------------------------------------------------------------
-- Contable · órdenes de pago (etapa 3 del pedido de Joaquín, 21/12)
-- ---------------------------------------------------------------------------
-- «Qué facturas se pagan, con qué medio, quién arma y quién autoriza: el pago
-- cancela la deuda y sale de caja, banco o cheque.»
--
--   armada      alguien eligió las facturas de un proveedor y el importe
--   autorizada  un socio (otro que el que la armó) dijo que se paga
--   pagada      se cargó con qué se pagó: uno o más pagos en
--               contable_movimientos (orden_id), que bajan la cuenta corriente,
--               entran al control de cheques y generan su asiento
--   anulada     no se paga (solo antes de pagarla)
--
-- Una factura está en una sola orden que no esté anulada. Las facturas de Fudo
-- se guardan como 'local:id' con lo que Fudo ya tenía pagado al armar la orden:
-- una vez pagada, los pagos que se carguen después en Fudo para esa factura no
-- se cuentan (ya los cuenta la orden). Así no se paga dos veces en las cuentas
-- aunque en Fudo se cambie la «Cta. Cte.» por el pago real.
--
-- Se lee y escribe solo desde el servidor (service role): RLS sin políticas.
-- ---------------------------------------------------------------------------

create table if not exists public.contable_ordenes_pago (
  id uuid primary key default gen_random_uuid(),
  numero bigint generated always as identity unique,
  cuit text not null references public.contable_proveedores(cuit) on delete restrict,
  fecha date not null,
  total numeric(14, 2) not null check (total > 0),
  estado text not null default 'armada' check (estado in ('armada', 'autorizada', 'pagada', 'anulada')),
  nota text,
  creado_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  autorizado_por uuid references public.profiles(id) on delete set null,
  autorizado_at timestamptz,
  pagado_por uuid references public.profiles(id) on delete set null,
  pagado_at timestamptz,
  anulado_por uuid references public.profiles(id) on delete set null,
  anulado_at timestamptz,
  anulado_motivo text,
  check (estado not in ('autorizada', 'pagada') or autorizado_at is not null),
  check (estado <> 'pagada' or pagado_at is not null),
  check (estado <> 'anulada' or anulado_at is not null)
);

create index if not exists contable_ordenes_pago_estado on public.contable_ordenes_pago (estado, created_at desc);
create index if not exists contable_ordenes_pago_cuit on public.contable_ordenes_pago (cuit);

create table if not exists public.contable_orden_lineas (
  id bigint generated always as identity primary key,
  orden_id uuid not null references public.contable_ordenes_pago(id) on delete cascade,
  -- fudo: un gasto ('santa_fe:123'); arca: una factura (id de iva_comprobantes);
  -- a_cuenta: un pago sin factura
  tipo text not null check (tipo in ('fudo', 'arca', 'a_cuenta')),
  ref text,
  fecha date,
  detalle text not null,
  -- Total de la factura y lo que Fudo ya tenía pagado al armar la orden
  total numeric(14, 2),
  pagado_antes numeric(14, 2) not null default 0 check (pagado_antes >= 0),
  importe numeric(14, 2) not null check (importe > 0),
  check ((tipo = 'a_cuenta') = (ref is null))
);

create index if not exists contable_orden_lineas_orden on public.contable_orden_lineas (orden_id);
create index if not exists contable_orden_lineas_ref on public.contable_orden_lineas (tipo, ref) where ref is not null;

-- Los pagos de una orden
alter table public.contable_movimientos
  add column if not exists orden_id uuid references public.contable_ordenes_pago(id) on delete restrict;

create index if not exists contable_movimientos_orden on public.contable_movimientos (orden_id) where orden_id is not null;

alter table public.contable_ordenes_pago enable row level security;
alter table public.contable_orden_lineas enable row level security;

-- Armar: p = { cuit, nombre, fecha, nota?, usuario,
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
  v_repetida text;
begin
  -- De a una: dos personas no pueden poner la misma factura en dos órdenes
  perform pg_advisory_xact_lock(hashtext('contable_ordenes_pago'));

  select string_agg(distinct o.numero::text, ', ') into v_repetida
  from jsonb_array_elements(coalesce(p->'lineas', '[]'::jsonb)) x
  join contable_orden_lineas ol on ol.tipo = x->>'tipo' and ol.ref = x->>'ref'
  join contable_ordenes_pago o on o.id = ol.orden_id and o.estado <> 'anulada'
  where coalesce(x->>'ref', '') <> '';
  if v_repetida is not null then
    raise exception 'Alguna de esas facturas ya está en la orden de pago N° %', v_repetida using errcode = '22023';
  end if;

  select coalesce(sum(round((x->>'importe')::numeric, 2)), 0) into v_total
  from jsonb_array_elements(coalesce(p->'lineas', '[]'::jsonb)) x;

  insert into contable_proveedores (cuit, nombre, updated_by)
  values (p->>'cuit', coalesce(nullif(p->>'nombre', ''), p->>'cuit'), nullif(p->>'usuario', '')::uuid)
  on conflict (cuit) do nothing;

  insert into contable_ordenes_pago (cuit, fecha, total, nota, creado_por)
  values (p->>'cuit', (p->>'fecha')::date, v_total, nullif(p->>'nota', ''), nullif(p->>'usuario', '')::uuid)
  returning id, numero into v_id, v_numero;

  insert into contable_orden_lineas (orden_id, tipo, ref, fecha, detalle, total, pagado_antes, importe)
  select v_id, x->>'tipo', nullif(x->>'ref', ''), nullif(x->>'fecha', '')::date, x->>'detalle',
         nullif(x->>'total', '')::numeric, coalesce(nullif(x->>'pagado_antes', '')::numeric, 0), round((x->>'importe')::numeric, 2)
  from jsonb_array_elements(p->'lineas') x;

  return jsonb_build_object('id', v_id, 'numero', v_numero);
end;
$$;

-- Pagar: p = { id, usuario, pagos: [{ fecha, importe, medio, cuenta?, numero?, fecha_cobro?, nota? }] }
-- Los pagos tienen que sumar justo el total de la orden.
create or replace function public.contable_pagar_orden(p jsonb)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o contable_ordenes_pago;
  v_suma numeric;
begin
  select * into o from contable_ordenes_pago where id = (p->>'id')::uuid for update;
  if not found then
    raise exception 'Esa orden de pago no existe' using errcode = '22023';
  end if;
  if o.estado <> 'autorizada' then
    raise exception 'La orden de pago N° % no está para pagar: está %', o.numero, o.estado using errcode = '22023';
  end if;
  select coalesce(sum(round((x->>'importe')::numeric, 2)), 0) into v_suma from jsonb_array_elements(coalesce(p->'pagos', '[]'::jsonb)) x;
  if v_suma <> o.total then
    raise exception 'Los pagos suman % y la orden es por %', v_suma, o.total using errcode = '22023';
  end if;

  insert into contable_movimientos (cuit, tipo, fecha, importe, medio, cuenta, numero, fecha_cobro, nota, creado_por, cheque_estado, orden_id)
  select o.cuit, 'pago', (x->>'fecha')::date, round((x->>'importe')::numeric, 2), x->>'medio', nullif(x->>'cuenta', ''), nullif(x->>'numero', ''),
         nullif(x->>'fecha_cobro', '')::date, concat_ws(' · ', 'Orden de pago N° ' || o.numero, nullif(x->>'nota', '')),
         nullif(p->>'usuario', '')::uuid, case when x->>'medio' in ('cheque', 'echeq') then 'pendiente' end, o.id
  from jsonb_array_elements(p->'pagos') x;

  update contable_ordenes_pago set estado = 'pagada', pagado_por = nullif(p->>'usuario', '')::uuid, pagado_at = now() where id = o.id;
end;
$$;

-- Deshacer el pago (se cargó mal): borra sus pagos y sus asientos y la orden
-- vuelve a «autorizada». No se puede si un cheque ya se debitó, si un pago ya
-- está conciliado con el extracto o si es de un mes cerrado.
create or replace function public.contable_deshacer_pago_orden(p_id uuid)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  o contable_ordenes_pago;
begin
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
  -- Si el mes está cerrado, el trigger de asientos lo rechaza y no se borra nada
  delete from contable_asientos a
  using contable_movimientos m
  where m.orden_id = o.id and a.origen in ('pago_proveedor', 'debito_cheque') and a.origen_id = m.id::text;
  delete from contable_movimientos where orden_id = o.id;
  update contable_ordenes_pago set estado = 'autorizada', pagado_por = null, pagado_at = null where id = o.id;
end;
$$;

revoke all on function public.contable_armar_orden(jsonb) from public, anon, authenticated;
revoke all on function public.contable_pagar_orden(jsonb) from public, anon, authenticated;
revoke all on function public.contable_deshacer_pago_orden(uuid) from public, anon, authenticated;
grant execute on function public.contable_armar_orden(jsonb) to service_role;
grant execute on function public.contable_pagar_orden(jsonb) to service_role;
grant execute on function public.contable_deshacer_pago_orden(uuid) to service_role;
