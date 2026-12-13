-- Club LVE: la cuenta queda asociada al DNI (una cuenta por persona).
alter table public.egresados add column if not exists dni text;
create unique index if not exists egresados_dni_unico on public.egresados (dni) where dni is not null and estado <> 'baja';
