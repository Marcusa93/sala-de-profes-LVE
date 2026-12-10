-- Redes de los abanderados y conexión con el Instagram de LVE (Unified Login de Meta).
-- Todo se lee y escribe desde el servidor con la service role: RLS prendido y sin políticas.

-- TikTok del abanderado (Instagram ya existe en egresados.instagram)
alter table public.egresados add column if not exists tiktok text;

-- Conexión con la cuenta de Instagram de LVE (una sola fila). El token nunca va al navegador.
create table if not exists public.instagram_conexion (
  id int primary key default 1 check (id = 1),
  account_id text not null,          -- id de la cuenta profesional (rutas de la API y entry.id del webhook)
  account_name text,                 -- @usuario
  access_token text not null,
  expires_at timestamptz,            -- null = no vence
  conectado_por uuid,
  estado text not null default 'vigente' check (estado in ('vigente', 'rechazada', 'error')),
  error text,
  revisado_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table public.instagram_conexion enable row level security;

-- Tarjeta de cada red (foto, seguidores, seguidos, publicaciones). Se refresca cada unas horas.
create table if not exists public.egresados_redes (
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  red text not null check (red in ('instagram', 'tiktok')),
  usuario text not null,
  nombre text,
  foto_url text,
  seguidores int,
  seguidos int,
  publicaciones int,
  profesional boolean,
  error text,
  actualizado_at timestamptz not null default now(),
  primary key (egresado_id, red)
);
alter table public.egresados_redes enable row level security;

-- Menciones a LVE: historias (webhook de mensajes), publicaciones (webhook de menciones o lectura del perfil).
create table if not exists public.instagram_menciones (
  id text primary key,               -- 'historia:<mid>' | 'media:<media_id>'
  tipo text not null check (tipo in ('historia', 'publicacion')),
  usuario text,
  igsid text,
  egresado_id uuid references public.egresados(id) on delete set null,
  contenido_id uuid references public.egresados_contenidos(id) on delete set null,
  media_path text,                   -- copia de la historia en el bucket 'egresados' (la original dura 24 h)
  media_tipo text,
  permalink text,
  texto text,
  me_gusta int,
  comentarios int,
  publicado_at timestamptz,
  recibido_at timestamptz not null default now()
);
alter table public.instagram_menciones enable row level security;
create index if not exists instagram_menciones_egresado on public.instagram_menciones (egresado_id, publicado_at desc);
create index if not exists instagram_menciones_usuario on public.instagram_menciones (lower(usuario), recibido_at desc);

-- Resultado de la revisión automática de cada link
alter table public.egresados_contenidos add column if not exists verificacion jsonb;
alter table public.egresados_contenidos add column if not exists mencion_id text;

notify pgrst, 'reload schema';
