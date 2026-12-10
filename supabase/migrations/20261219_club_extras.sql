-- Club LVE: cumpleaños, regalo por permanencia, Escuela de Baristas (cursos y
-- eventos con inscripción) y registro de bajas (botón de baja, Res. 316/2018).
alter table public.egresados add column if not exists cumple date;            -- solo importa día y mes
alter table public.egresados add column if not exists ultima_visita_at timestamptz;

alter table public.club_planes add column if not exists cumple text not null default '';
alter table public.club_planes add column if not exists regalo text not null default '';
alter table public.club_planes add column if not exists regalo_mes int not null default 0;  -- desde qué cobro se entrega

update public.club_planes set cumple = 'Café de cumpleaños' where id = 'gratis' and cumple = '';
update public.club_planes set cumple = 'Desayuno de cumpleaños' where id = 'premium' and cumple = '';
update public.club_planes set cumple = 'Desayuno de cumpleaños para dos', regalo = 'Prensa francesa LVE', regalo_mes = 3,
  extras = array['Cursos de la Escuela de Baristas sin cargo', 'Invitación a eventos con acompañante', 'Probá primero los productos nuevos']
  where id = 'gold' and regalo = '';
update public.club_planes set extras = array['Descuento en cursos de la Escuela de Baristas', 'Invitación a eventos y catas', 'Probá primero los productos nuevos']
  where id = 'premium' and not ('Descuento en cursos de la Escuela de Baristas' = any(extras));

alter table public.egresados_canjes drop constraint if exists egresados_canjes_tipo_check;
alter table public.egresados_canjes add constraint egresados_canjes_tipo_check
  check (tipo in ('carta', 'menu', 'cafe', 'producto', 'otro', 'bienvenida', 'cuarto', 'box', 'cumple', 'regalo'));

create table if not exists public.club_eventos (
  id uuid primary key default gen_random_uuid(),
  tipo text not null default 'curso' check (tipo in ('curso', 'cata', 'evento')),
  titulo text not null,
  descripcion text not null default '',
  fecha timestamptz not null,
  duracion_min int not null default 90,
  sucursal text not null default 'santa-fe' check (sucursal in ('santa-fe', '24-de-septiembre')),
  cupo int not null default 10,
  precio numeric(12,2) not null default 0,          -- plan Gratis
  precio_premium numeric(12,2) not null default 0,
  precio_gold numeric(12,2) not null default 0,
  publicado boolean not null default true,
  avisado_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.club_eventos enable row level security;

create table if not exists public.club_inscripciones (
  evento_id uuid not null references public.club_eventos(id) on delete cascade,
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  precio numeric(12,2) not null default 0,
  asistio boolean,
  created_at timestamptz not null default now(),
  primary key (evento_id, egresado_id)
);
alter table public.club_inscripciones enable row level security;

create table if not exists public.club_bajas (
  numero text primary key,                          -- código de la gestión que se le manda a la persona
  egresado_id uuid references public.egresados(id) on delete set null,
  plan text,
  arrepentimiento boolean not null default false,    -- dentro de los 10 días: se reintegra todo
  motivo text,
  reintegrado_at timestamptz,
  created_at timestamptz not null default now()
);
alter table public.club_bajas enable row level security;

notify pgrst, 'reload schema';
