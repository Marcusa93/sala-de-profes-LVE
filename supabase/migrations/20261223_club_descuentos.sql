-- Club LVE: condiciones del descuento del salón (también para llevar / solo en efectivo).
alter table public.club_planes add column if not exists descuento_llevar boolean not null default false;
alter table public.club_planes add column if not exists descuento_efectivo boolean not null default false;
notify pgrst, 'reload schema';
alter table public.club_planes add column if not exists descuento_cuarto_efectivo boolean not null default false;
