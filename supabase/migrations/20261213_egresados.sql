-- ---------------------------------------------------------------------------
-- Egresados LVE: abanderados (influencers) y, más adelante, egresados por
-- suscripción. El padrón vive SOLO en la base de Santa Fe: la 24 lo consulta
-- por API (/api/egresados/sucursal/*). Todo con service_role: RLS activada y
-- sin políticas, nadie lo lee desde el navegador.
-- ---------------------------------------------------------------------------

create extension if not exists pgcrypto;

create table if not exists public.egresados (
  id uuid primary key default gen_random_uuid(),
  nombre text not null,
  email text not null,
  telefono text,
  instagram text,
  foto_path text,
  tipo text not null default 'abanderado' check (tipo in ('abanderado', 'egresado')),
  estado text not null default 'invitado' check (estado in ('invitado', 'activo', 'suspendido', 'baja')),
  motivo_estado text,
  vence_el date,
  qr_secreto text not null default encode(gen_random_bytes(32), 'hex'),
  notas text,
  creado_por uuid,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
create unique index if not exists egresados_email_unico on public.egresados (lower(email));

create table if not exists public.egresados_config (
  id int primary key default 1 check (id = 1),
  cupo int not null default 15,
  horas_contenido int not null default 48,
  vencidas_para_suspender int not null default 2,
  updated_at timestamptz not null default now()
);
insert into public.egresados_config (id) values (1) on conflict (id) do nothing;

-- Códigos de ingreso por email (6 dígitos, 10 minutos, 5 intentos)
create table if not exists public.egresados_codigos (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  codigo_hash text not null,
  expira_at timestamptz not null,
  intentos int not null default 0,
  usado boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists egresados_codigos_egresado on public.egresados_codigos (egresado_id, created_at desc);

-- Sesiones de "Mi libreta" (se guarda solo el sha-256 del token)
create table if not exists public.egresados_sesiones (
  token_hash text primary key,
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  expira_at timestamptz not null,
  created_at timestamptz not null default now()
);

-- Permiso del Director: un acompañante para una fecha
create table if not exists public.egresados_permisos (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  fecha date not null,
  acompanante text,
  nota text,
  autorizado_por text not null,
  usado boolean not null default false,
  created_at timestamptz not null default now()
);
create index if not exists egresados_permisos_fecha on public.egresados_permisos (egresado_id, fecha);

-- Canjes (lo que consumió, en qué sucursal y quién lo registró)
create table if not exists public.egresados_canjes (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  sucursal text not null check (sucursal in ('santa-fe', '24-de-septiembre')),
  tipo text not null check (tipo in ('carta', 'menu', 'cafe', 'producto', 'otro')),
  detalle text,
  monto numeric(12, 2) not null default 0,
  acompanante boolean not null default false,
  permiso_id uuid references public.egresados_permisos(id),
  registrado_por text not null,
  anulado boolean not null default false,
  anulado_por text,
  created_at timestamptz not null default now()
);
create index if not exists egresados_canjes_egresado on public.egresados_canjes (egresado_id, created_at desc);
create index if not exists egresados_canjes_fecha on public.egresados_canjes (created_at desc);

-- Contenido que debe subir después de cada consumo
create table if not exists public.egresados_contenidos (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  canje_id uuid references public.egresados_canjes(id) on delete set null,
  vence_at timestamptz not null,
  link text,
  enviado_at timestamptz,
  estado text not null default 'pendiente'
    check (estado in ('pendiente', 'enviado', 'aprobado', 'rechazado', 'vencido', 'perdonado')),
  nota text,
  revisado_por text,
  revisado_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists egresados_contenidos_estado on public.egresados_contenidos (estado, vence_at);
create index if not exists egresados_contenidos_egresado on public.egresados_contenidos (egresado_id, created_at desc);

-- Reglamento (contrato) versionado y aceptaciones
create table if not exists public.egresados_reglamentos (
  version int primary key,
  titulo text not null,
  texto text not null,
  hash text not null,
  creado_por text,
  created_at timestamptz not null default now()
);

create table if not exists public.egresados_aceptaciones (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  version int not null references public.egresados_reglamentos(version),
  hash text not null,
  nombre_firmado text not null,
  ip text,
  user_agent text,
  aceptado_at timestamptz not null default now()
);
create index if not exists egresados_aceptaciones_egresado on public.egresados_aceptaciones (egresado_id, aceptado_at desc);

alter table public.egresados enable row level security;
alter table public.egresados_config enable row level security;
alter table public.egresados_codigos enable row level security;
alter table public.egresados_sesiones enable row level security;
alter table public.egresados_permisos enable row level security;
alter table public.egresados_canjes enable row level security;
alter table public.egresados_contenidos enable row level security;
alter table public.egresados_reglamentos enable row level security;
alter table public.egresados_aceptaciones enable row level security;

-- Fotos de los abanderados (privado: se muestran con links firmados)
insert into storage.buckets (id, name, public)
values ('egresados', 'egresados', false)
on conflict (id) do nothing;
