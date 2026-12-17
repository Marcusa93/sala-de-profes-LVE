-- Club LVE — Estrellitas: puntos del Club que se ganan comprando y se canjean en El Kiosco.
--
--   1 estrellita cada $1.000 pagados (venta de Fudo elegida en la caja, una sola vez por venta).
--   Multiplicador por plan: Recreo x1, Cuadro de Honor x1,5, Medalla de Oro x2.
--   Fin de semana (sábado y domingo) o mes del cumpleaños: el doble (no se suman entre sí).
--   25 de bienvenida. Vencen a los 12 meses de ganadas; los canjes gastan primero las más viejas.

-- Ajustes (una sola fila)
create table if not exists public.club_estrellitas_config (
  id int primary key default 1 check (id = 1),
  activo boolean not null default true,
  pesos_por_estrellita int not null default 1000 check (pesos_por_estrellita > 0),
  bienvenida int not null default 25 check (bienvenida >= 0),
  finde_doble boolean not null default true,
  cumple_doble boolean not null default true,
  vence_meses int not null default 12 check (vence_meses between 1 and 60),
  updated_at timestamptz not null default now()
);
insert into public.club_estrellitas_config (id) values (1) on conflict (id) do nothing;
alter table public.club_estrellitas_config enable row level security;

alter table public.club_planes add column if not exists multiplicador numeric(4,2) not null default 1;
update public.club_planes set multiplicador = 1.5 where id = 'premium' and multiplicador = 1;
update public.club_planes set multiplicador = 2 where id = 'gold' and multiplicador = 1;

-- El Kiosco: lo que se puede canjear
create table if not exists public.club_kiosco (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  descripcion text not null default '',
  estrellitas int not null check (estrellitas > 0),
  precio_ref numeric(12,2) not null default 0,   -- precio de carta, para medir cuánto cuesta el programa
  orden int not null default 0,
  activo boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.club_kiosco enable row level security;

insert into public.club_kiosco (nombre, descripcion, estrellitas, precio_ref, orden)
select * from (values
  ('Medialuna o empanada', 'Una medialuna (o de jamón y queso) o una empanada.', 50, 2500, 1),
  ('Café chico', 'Espresso, cortado, americano o lungo.', 90, 4500, 2),
  ('Latte o flat white', 'Con la leche que quieras.', 110, 5500, 3),
  ('Desayuno Clásico', 'El desayuno Clásico de la carta.', 150, 7500, 4),
  ('Tostado', 'Tostado de jamón y queso.', 300, 15000, 5)
) v(nombre, descripcion, estrellitas, precio_ref, orden)
where not exists (select 1 from public.club_kiosco);

-- Movimientos (libro de estrellitas). Las que se ganan guardan cuántas les quedan sin usar
-- (restantes) y cuándo vencen; los canjes van en negativo.
create table if not exists public.club_estrellitas (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  tipo text not null check (tipo in ('compra', 'bienvenida', 'extra', 'canje', 'ajuste')),
  cantidad int not null check (cantidad <> 0),
  restantes int not null default 0 check (restantes >= 0),
  vence_el date,
  fudo_sale_id text,
  monto numeric(12,2) not null default 0,       -- compra: lo que se tomó en cuenta · canje: precio de carta
  kiosco_id uuid references public.club_kiosco(id) on delete set null,
  canje_id uuid references public.egresados_canjes(id) on delete set null,
  detalle text,
  sucursal text,
  registrado_por text,
  anulado boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists club_estrellitas_egresado on public.club_estrellitas (egresado_id, created_at desc);
create index if not exists club_estrellitas_vivas on public.club_estrellitas (egresado_id, vence_el) where restantes > 0;
-- Una venta de Fudo suma una sola vez; la bienvenida, una sola vez por persona.
create unique index if not exists club_estrellitas_venta on public.club_estrellitas (fudo_sale_id) where tipo = 'compra' and not anulado;
create unique index if not exists club_estrellitas_bienvenida on public.club_estrellitas (egresado_id) where tipo = 'bienvenida';
alter table public.club_estrellitas enable row level security;

-- Canje en El Kiosco: nuevo tipo de consumo
alter table public.egresados_canjes drop constraint if exists egresados_canjes_tipo_check;
alter table public.egresados_canjes add constraint egresados_canjes_tipo_check
  check (tipo in ('carta', 'menu', 'cafe', 'producto', 'otro', 'bienvenida', 'cuarto', 'box', 'cumple', 'regalo', 'kiosco'));

-- Gasta estrellitas de forma atómica (las más viejas primero). Devuelve el saldo que queda.
-- Si no alcanzan, corta con el error 'sin_estrellitas'.
create or replace function public.club_gastar_estrellitas(
  p_egresado uuid,
  p_cantidad int,
  p_tipo text,
  p_detalle text,
  p_monto numeric,
  p_kiosco uuid,
  p_canje uuid,
  p_sucursal text,
  p_por text
) returns int
language plpgsql
security definer
set search_path = public
as $$
declare
  v_saldo int;
  v_falta int := p_cantidad;
  r record;
begin
  if p_cantidad is null or p_cantidad <= 0 then
    raise exception 'cantidad_invalida';
  end if;
  -- Bloquea a la persona: dos canjes al mismo tiempo no pueden gastar las mismas estrellitas.
  perform 1 from egresados where id = p_egresado for update;

  select coalesce(sum(restantes), 0) into v_saldo
  from club_estrellitas
  where egresado_id = p_egresado and restantes > 0 and not anulado
    and (vence_el is null or vence_el >= (now() at time zone 'America/Argentina/Buenos_Aires')::date);
  if v_saldo < p_cantidad then
    raise exception 'sin_estrellitas';
  end if;

  for r in
    select id, restantes from club_estrellitas
    where egresado_id = p_egresado and restantes > 0 and not anulado
      and (vence_el is null or vence_el >= (now() at time zone 'America/Argentina/Buenos_Aires')::date)
    order by vence_el nulls last, created_at
  loop
    exit when v_falta <= 0;
    if r.restantes <= v_falta then
      update club_estrellitas set restantes = 0 where id = r.id;
      v_falta := v_falta - r.restantes;
    else
      update club_estrellitas set restantes = r.restantes - v_falta where id = r.id;
      v_falta := 0;
    end if;
  end loop;

  insert into club_estrellitas (egresado_id, tipo, cantidad, restantes, detalle, monto, kiosco_id, canje_id, sucursal, registrado_por)
  values (p_egresado, p_tipo, -p_cantidad, 0, p_detalle, coalesce(p_monto, 0), p_kiosco, p_canje, p_sucursal, p_por);

  return v_saldo - p_cantidad;
end;
$$;
revoke all on function public.club_gastar_estrellitas(uuid, int, text, text, numeric, uuid, uuid, text, text) from public, anon, authenticated;
grant execute on function public.club_gastar_estrellitas(uuid, int, text, text, numeric, uuid, uuid, text, text) to service_role;

notify pgrst, 'reload schema';
