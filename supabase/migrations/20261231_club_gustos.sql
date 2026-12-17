-- Gustos del socio del Club (los cuenta en su libreta o los anota la caja):
-- favoritos de la carta, leche, dulce o salado y una nota. Con lo que pide en
-- Fudo, alimentan las sugerencias de El Kiosco ("te faltan X para tu cortado").
alter table public.egresados add column if not exists gustos jsonb not null default '{}'::jsonb;
