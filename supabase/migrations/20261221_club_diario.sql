-- Club LVE: café por día, foto del plan en cada canje y vista para cruzar datos.
alter table public.club_planes add column if not exists cafes_dia int not null default 0;  -- cafés gratis por día
alter table public.egresados_canjes add column if not exists plan text;                    -- plan al canjear
create index if not exists egresados_canjes_sucursal_fecha on public.egresados_canjes (sucursal, created_at desc);

-- Un canje por fila, listo para cruzar: quién, cuándo (hora argentina), dónde y con qué plan.
create or replace view public.club_canjes_detalle with (security_invoker = true) as
select
  c.id,
  c.created_at,
  (c.created_at at time zone 'America/Argentina/Buenos_Aires')::date as dia,
  extract(hour from c.created_at at time zone 'America/Argentina/Buenos_Aires')::int as hora,
  extract(isodow from c.created_at at time zone 'America/Argentina/Buenos_Aires')::int as dia_semana,
  c.sucursal,
  c.tipo,
  c.detalle,
  c.monto,
  c.plan,
  c.registrado_por,
  c.anulado,
  e.id as egresado_id,
  e.tipo as persona,
  e.nombre,
  e.dni,
  e.email,
  e.telefono
from public.egresados_canjes c
join public.egresados e on e.id = c.egresado_id;
revoke all on public.club_canjes_detalle from anon, authenticated;

notify pgrst, 'reload schema';
