-- ---------------------------------------------------------------------------
-- Club LVE: canal directo con los socios y fidelización.
--   club_mensajes: mensajes que escribe el equipo (aviso al teléfono, mail o los dos),
--     para un grupo de socios, ahora o programados.
--   club_bandeja: lo que le llegó a cada socio (mensajes y avisos automáticos). Se ve en
--     su libreta aunque no tenga los avisos activados; leido_at cuenta las aperturas.
--   egresados.mail_baja: no quiere mails de novedades (los de su cuenta le siguen llegando).
--   egresados.referido_por: quién lo invitó (Traé un amigo).
--   club_estrellitas_config: premios por activar avisos, racha, amigo y sorpresa.
-- ---------------------------------------------------------------------------

create table if not exists public.club_mensajes (
  id uuid primary key default gen_random_uuid(),
  titulo text not null check (char_length(titulo) between 1 and 80),
  cuerpo text not null check (char_length(cuerpo) between 1 and 600),
  boton text,                                   -- texto del botón del mail (opcional)
  url text,                                     -- a dónde lleva (por defecto, la libreta)
  canal text not null default 'ambos' check (canal in ('push', 'mail', 'ambos')),
  segmento jsonb not null default '{"tipo":"todos"}'::jsonb,
  estado text not null default 'programado' check (estado in ('programado', 'enviando', 'enviado', 'cancelado')),
  programado_at timestamptz not null default now(),
  enviado_at timestamptz,
  destinatarios int not null default 0,
  push_ok int not null default 0,
  mail_ok int not null default 0,
  creado_por text,
  created_at timestamptz not null default now()
);
create index if not exists club_mensajes_pendientes on public.club_mensajes (programado_at) where estado = 'programado';
alter table public.club_mensajes enable row level security;

create table if not exists public.club_bandeja (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  mensaje_id uuid references public.club_mensajes(id) on delete set null,
  origen text not null default 'auto' check (origen in ('mensaje', 'auto')),
  clave text,
  titulo text not null,
  cuerpo text not null,
  url text,
  push boolean not null default false,
  mail boolean not null default false,
  leido_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists club_bandeja_persona on public.club_bandeja (egresado_id, created_at desc);
create index if not exists club_bandeja_mensaje on public.club_bandeja (mensaje_id) where mensaje_id is not null;
create unique index if not exists club_bandeja_unico on public.club_bandeja (egresado_id, mensaje_id) where mensaje_id is not null;
alter table public.club_bandeja enable row level security;

alter table public.egresados add column if not exists mail_baja boolean not null default false;
alter table public.egresados add column if not exists mail_baja_at timestamptz;
alter table public.egresados add column if not exists referido_por uuid references public.egresados(id) on delete set null;
create index if not exists egresados_referido_por on public.egresados (referido_por) where referido_por is not null;

alter table public.club_estrellitas_config add column if not exists premio_avisos int not null default 10;
alter table public.club_estrellitas_config add column if not exists racha_semanas int not null default 4;
alter table public.club_estrellitas_config add column if not exists premio_racha int not null default 20;
alter table public.club_estrellitas_config add column if not exists premio_amigo int not null default 25;
alter table public.club_estrellitas_config add column if not exists sorpresa_cada int not null default 10;
alter table public.club_estrellitas_config add column if not exists premio_sorpresa int not null default 10;

notify pgrst, 'reload schema';
