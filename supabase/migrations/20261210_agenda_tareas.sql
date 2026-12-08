-- ---------------------------------------------------------------------------
-- Agenda: quién hace el control de stock y el aceite de la freidora cada día
-- ---------------------------------------------------------------------------
-- Pedido de Joaquín (01/12): la planificación del mes que hoy va en un papel
-- (control de stock lunes y jueves, cambio y filtrado de aceite los lunes)
-- pasa a la app, para que cada uno vea qué le toca y cuándo.
--
-- Una fila por tarea y día: fecha + tipo + a quién le toca.
--   tipo 'control_stock' → el control de stock (lleva 1:30 hs, no tiene hora)
--   tipo 'aceite'        → detalle 'cambio' o 'filtrado'; al marcarla hecha se
--                          anotan los litros de aceite nuevo y los que se tiraron
-- Avisos (cron de protocolos, cada 5 min): 09:00 «hoy te toca» a la persona;
-- 22:30 «no se hizo» si sigue pendiente.
-- Escrituras: solo desde el servidor (rutas /api/agenda, que validan el rol).
-- Solo agrega una tabla: sin ella la app funciona igual (la Agenda no aparece).
-- ---------------------------------------------------------------------------

create table if not exists public.agenda_tareas (
  id                 uuid        primary key default gen_random_uuid(),
  fecha              date        not null,
  tipo               text        not null,
  detalle            text,
  asignado_a         uuid        references public.profiles(id) on delete set null,
  estado             text        not null default 'pendiente' check (estado in ('pendiente', 'hecha')),
  hecho_por          uuid        references public.profiles(id) on delete set null,
  hecho_at           timestamptz,
  litros_nuevos      numeric     check (litros_nuevos is null or litros_nuevos >= 0),
  litros_descartados numeric     check (litros_descartados is null or litros_descartados >= 0),
  nota               text,
  aviso_at           timestamptz,   -- «hoy te toca» ya enviado
  atraso_at          timestamptz,   -- «no se hizo» ya enviado
  creado_por         uuid        references public.profiles(id) on delete set null,
  created_at         timestamptz not null default now(),
  updated_at         timestamptz not null default now(),
  unique (fecha, tipo)
);

comment on table public.agenda_tareas is 'Agenda del mes: control de stock y aceite de la freidora, por día y persona';
comment on column public.agenda_tareas.tipo is 'control_stock | aceite';
comment on column public.agenda_tareas.detalle is 'Aceite: cambio | filtrado. null en el control de stock';

create index if not exists agenda_tareas_asignado on public.agenda_tareas (asignado_a, fecha);

alter table public.agenda_tareas enable row level security;
drop policy if exists agenda_tareas_select on public.agenda_tareas;
create policy agenda_tareas_select on public.agenda_tareas for select to authenticated using (true);
