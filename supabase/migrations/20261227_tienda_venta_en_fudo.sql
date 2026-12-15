-- Tienda web: la venta cobrada se carga a mano en Fudo.
-- Requiere 20261212_tienda_stock_fudo.sql. Se puede correr más de una vez.
--
-- La API de Fudo no deja crear ventas: alguien la carga en la caja y Fudo baja
-- el stock solo. Si además lo bajaba la app, se descontaba dos veces.
--
-- tienda_ventas.fudo_cargada_at:  cuándo el equipo marcó «Ya la cargué en Fudo».
-- tienda_ventas.fudo_cargada_por: quién lo marcó.
-- Con estas columnas la app deja de descontar stock al cobrar; sin ellas sigue
-- como antes (se puede publicar el código antes de correr esto).

alter table public.tienda_ventas
  add column if not exists fudo_cargada_at  timestamptz,
  add column if not exists fudo_cargada_por uuid references public.profiles(id) on delete set null;

-- Cobradas que faltan cargar (aviso en /tienda y unidades reservadas en la web).
create index if not exists tienda_ventas_sin_cargar_en_fudo
  on public.tienda_ventas (pagado_at)
  where pagado_at is not null and fudo_cargada_at is null and estado <> 'cancelado';

notify pgrst, 'reload schema';
