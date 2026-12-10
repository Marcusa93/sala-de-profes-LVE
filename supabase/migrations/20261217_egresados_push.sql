-- Avisos push a la libreta (web app instalada) de abanderados y egresados.
create table if not exists public.egresados_push (
  id uuid primary key default gen_random_uuid(),
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  endpoint text not null unique,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  ultimo_ok_at timestamptz
);
create index if not exists egresados_push_egresado on public.egresados_push (egresado_id);
alter table public.egresados_push enable row level security;

-- Avisos ya mandados (para no repetir los recordatorios automáticos)
create table if not exists public.egresados_avisos (
  egresado_id uuid not null references public.egresados(id) on delete cascade,
  clave text not null,
  enviado_at timestamptz not null default now(),
  primary key (egresado_id, clave)
);
alter table public.egresados_avisos enable row level security;

notify pgrst, 'reload schema';
