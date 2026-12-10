-- Club LVE: planes mensuales para egresados (Gratis, Premium, Gold) cobrados
-- por suscripción de Mercado Pago (débito automático con tarjeta).
create table if not exists public.club_planes (
  id text primary key check (id in ('gratis', 'premium', 'gold')),
  nombre text not null,
  lema text not null default '',
  precio numeric(12,2) not null default 0,
  cafes_mes int not null default 0,          -- cafés en el salón por mes
  cuarto_mes int not null default 0,         -- cuartos de café para llevar por mes
  cuarto_detalle text not null default '',
  box_mes int not null default 0,            -- box dulce por mes
  descuento_cuarto int not null default 0,   -- % en cuartos de café
  descuento_salon int not null default 0,    -- % en la cuenta del salón
  extras text[] not null default '{}',       -- beneficios que no se cuentan (eventos, lanzamientos...)
  orden int not null default 0,
  activo boolean not null default true,
  updated_at timestamptz not null default now()
);
alter table public.club_planes enable row level security;

insert into public.club_planes (id, nombre, lema, precio, cafes_mes, cuarto_mes, cuarto_detalle, box_mes, descuento_cuarto, descuento_salon, extras, orden) values
  ('gratis', 'Recreo', 'Sumate gratis y empezá con un café invitado.', 0, 0, 0, '', 0, 10, 0,
   array['Café de bienvenida gratis', 'Invitación a eventos y catas', 'Novedades antes que nadie'], 1),
  ('premium', 'Cuadro de Honor', 'Tu café de todos los días, resuelto.', 22900, 4, 1, 'Café de la casa', 0, 15, 10,
   array['Invitación a eventos y catas', 'Probá primero los productos nuevos'], 2),
  ('gold', 'Medalla de Oro', 'Lo mejor de La Vieja Escuela, todos los meses.', 39900, 8, 1, 'Café de especialidad a elección', 1, 20, 15,
   array['Invitación a eventos con acompañante', 'Probá primero los productos nuevos', 'Regalo de cumpleaños'], 3)
on conflict (id) do nothing;

alter table public.egresados add column if not exists plan text not null default 'gratis';
alter table public.egresados add column if not exists plan_hasta date;
alter table public.egresados add column if not exists origen text not null default 'equipo';
alter table public.egresados add column if not exists terminos_at timestamptz;

create table if not exists public.club_suscripciones (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  plan text not null references public.club_planes(id),
  monto numeric(12,2) not null,
  mp_preapproval_id text unique,
  estado text not null default 'pendiente' check (estado in ('pendiente', 'activa', 'pausada', 'cancelada')),
  payer_email text,
  proximo_cobro timestamptz,
  ultimo_cobro timestamptz,
  cobros int not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create index if not exists club_suscripciones_egresado on public.club_suscripciones (egresado_id);
alter table public.club_suscripciones enable row level security;

create table if not exists public.club_pagos (
  id text primary key,                        -- id del cobro de Mercado Pago
  suscripcion_id uuid references public.club_suscripciones(id) on delete set null,
  egresado_id uuid references public.egresados(id) on delete set null,
  monto numeric(12,2) not null default 0,
  estado text not null,
  fecha timestamptz not null default now()
);
alter table public.club_pagos enable row level security;

-- Nuevos consumos: café de bienvenida, cuarto de café y box dulce del plan
alter table public.egresados_canjes drop constraint if exists egresados_canjes_tipo_check;
alter table public.egresados_canjes add constraint egresados_canjes_tipo_check
  check (tipo in ('carta', 'menu', 'cafe', 'producto', 'otro', 'bienvenida', 'cuarto', 'box'));

notify pgrst, 'reload schema';
