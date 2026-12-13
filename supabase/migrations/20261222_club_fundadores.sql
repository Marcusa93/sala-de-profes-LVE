-- Club LVE: socios fundadores (cupo por plan) y qué cafés entran en el café gratis.
alter table public.club_planes add column if not exists cupo int not null default 0;            -- 0 = sin tope
alter table public.club_planes add column if not exists cafe_detalle text not null default '';
alter table public.club_suscripciones add column if not exists fundador boolean not null default false;
notify pgrst, 'reload schema';
