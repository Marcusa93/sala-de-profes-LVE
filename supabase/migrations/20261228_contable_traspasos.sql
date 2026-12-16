-- ---------------------------------------------------------------------------
-- Contable · movimientos entre cuentas (etapa 2 del pedido de Joaquín, 16/12)
-- ---------------------------------------------------------------------------
-- Plata que cambia de lugar sin que se gane ni se gaste nada: el efectivo de un
-- local a la caja principal, un depósito, una transferencia entre bancos.
-- Fudo no comparte los retiros de caja: por eso se cargan en la app.
--
-- Cada movimiento graba su asiento en el mismo paso (los dos o ninguno). No se
-- borra: se anula, que saca el asiento y deja escrito quién y cuándo.
--
-- Se lee y escribe solo desde el servidor (service role): RLS sin políticas.
-- ---------------------------------------------------------------------------

create table if not exists public.contable_traspasos (
  id uuid primary key default gen_random_uuid(),
  fecha date not null,
  desde_cuenta uuid not null references public.contable_cuentas(id) on delete restrict,
  hasta_cuenta uuid not null references public.contable_cuentas(id) on delete restrict,
  importe numeric(14, 2) not null check (importe > 0),
  -- El origen de su asiento: retiro de un local, depósito o cualquier otro
  origen text not null check (origen in ('cierre_caja', 'deposito', 'traspaso')),
  comprobante text,
  nota text,
  creado_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  anulado_at timestamptz,
  anulado_por uuid references public.profiles(id) on delete set null,
  anulado_motivo text,
  check (desde_cuenta <> hasta_cuenta)
);

create index if not exists contable_traspasos_fecha on public.contable_traspasos (fecha);

alter table public.contable_traspasos enable row level security;

-- p = { id, fecha, desde_cuenta, desde_centro, hasta_cuenta, hasta_centro,
--       importe, origen, descripcion, comprobante?, nota?, usuario }
create or replace function public.contable_registrar_traspaso(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid := coalesce((p->>'id')::uuid, gen_random_uuid());
  v_importe numeric := round((p->>'importe')::numeric, 2);
begin
  insert into contable_traspasos (id, fecha, desde_cuenta, hasta_cuenta, importe, origen, comprobante, nota, creado_por)
  values (v_id, (p->>'fecha')::date, (p->>'desde_cuenta')::uuid, (p->>'hasta_cuenta')::uuid, v_importe, p->>'origen',
          nullif(p->>'comprobante', ''), nullif(p->>'nota', ''), nullif(p->>'usuario', '')::uuid);
  -- Si el asiento no se puede grabar (mes cerrado, cuenta dada de baja), se deshace todo
  perform contable_registrar_asiento(jsonb_build_object(
    'fecha', p->>'fecha', 'descripcion', p->>'descripcion', 'origen', p->>'origen', 'origen_id', v_id::text,
    'comprobante', p->>'comprobante', 'usuario', p->>'usuario',
    'lineas', jsonb_build_array(
      jsonb_build_object('cuenta_id', p->>'hasta_cuenta', 'centro_costo', p->>'hasta_centro', 'debe', v_importe, 'detalle', p->>'nota'),
      jsonb_build_object('cuenta_id', p->>'desde_cuenta', 'centro_costo', p->>'desde_centro', 'haber', v_importe, 'detalle', p->>'nota')
    )));
  return v_id;
end;
$$;

create or replace function public.contable_anular_traspaso(p_id uuid, p_usuario uuid, p_motivo text)
returns void
language plpgsql
security definer
set search_path = public
as $$
declare
  t contable_traspasos;
begin
  update contable_traspasos
  set anulado_at = now(), anulado_por = p_usuario, anulado_motivo = nullif(p_motivo, '')
  where id = p_id and anulado_at is null
  returning * into t;
  if not found then
    raise exception 'Ese movimiento no existe o ya estaba anulado' using errcode = '22023';
  end if;
  if exists (
    select 1 from contable_extracto_lineas l
    join contable_asientos a on a.id = l.asiento_id
    where a.origen = t.origen and a.origen_id = t.id::text
  ) then
    raise exception 'Ya está conciliado con el extracto del banco: primero reabrí ese renglón en Bancos' using errcode = '22023';
  end if;
  delete from contable_asientos where origen = t.origen and origen_id = t.id::text;
end;
$$;

revoke all on function public.contable_registrar_traspaso(jsonb) from public, anon, authenticated;
revoke all on function public.contable_anular_traspaso(uuid, uuid, text) from public, anon, authenticated;
grant execute on function public.contable_registrar_traspaso(jsonb) to service_role;
grant execute on function public.contable_anular_traspaso(uuid, uuid, text) to service_role;
