-- Club LVE — Estrellitas: auditoría automática y stock de lo que se canjea en El Kiosco.
-- Va después de 20261229_club_estrellitas.sql.

-- Productos de la carta que entrega cada opción del Kiosco (la caja elige cuál).
-- Al canjear se descuenta del stock de Fudo su receta (o el producto, si no tiene receta).
alter table public.club_kiosco add column if not exists menu_item_ids uuid[] not null default '{}';

-- Qué se descontó del stock en cada canje (para devolverlo si se anula y para auditar).
alter table public.club_estrellitas add column if not exists stock jsonb;

-- Último repaso completo de la auditoría (corre cada hora desde el pulso de Fudo).
alter table public.club_estrellitas_config add column if not exists auditoria_at timestamptz;

-- Alertas de la auditoría: una por anomalía (clave única, no se repiten).
create table if not exists public.club_estrellitas_alertas (
  id uuid primary key default gen_random_uuid(),
  clave text not null unique,
  regla text not null,
  gravedad text not null check (gravedad in ('alta', 'media', 'baja')),
  egresado_id uuid references public.egresados(id) on delete cascade,
  mov_id uuid references public.club_estrellitas(id) on delete set null,
  canje_id uuid references public.egresados_canjes(id) on delete set null,
  detalle text not null,
  estado text not null default 'abierta' check (estado in ('abierta', 'revisada', 'descartada')),
  nota text,
  revisado_por text,
  revisado_at timestamptz,
  created_at timestamptz not null default now()
);
create index if not exists club_estrellitas_alertas_abiertas on public.club_estrellitas_alertas (created_at desc) where estado = 'abierta';
alter table public.club_estrellitas_alertas enable row level security;

notify pgrst, 'reload schema';
