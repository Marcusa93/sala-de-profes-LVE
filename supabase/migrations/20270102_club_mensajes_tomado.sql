-- Club: hora en que un envío tomó el mensaje. Un envío colgado vuelve a la cola
-- 15 minutos después de tomado (antes se medía desde la hora programada).
alter table public.club_mensajes add column if not exists tomado_at timestamptz;
update public.club_mensajes set tomado_at = coalesce(enviado_at, programado_at) where tomado_at is null and estado in ('enviando', 'enviado');
notify pgrst, 'reload schema';
