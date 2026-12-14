-- ---------------------------------------------------------------------------
-- Contabilidad automática (Marco, 14/12): lo que corre solo y lo que aprende
-- ---------------------------------------------------------------------------
-- 1. contable_mapeos aprende más cosas: medio de pago → cuenta, categoría de
--    Fudo → cuenta, CUIT de proveedor → cuenta y concepto del extracto → cuenta.
--    Cada regla dice si la cargó una persona, si la aprendió el sistema o si
--    vino sugerida, y cuántas veces se usó. Una regla puede decir «ignorar».
-- 2. Huella de los asientos automáticos: si al regenerar el asiento no cambió,
--    no se vuelve a grabar (no cambia su número).
-- 3. Controles, extractos bancarios, vencimientos, cierres, informes,
--    preguntas y lecciones vistas.
-- 4. Mes cerrado = no se toca: un trigger rechaza grabar, cambiar o borrar
--    asientos de un mes cerrado.
-- Todo con RLS sin políticas: se usa solo desde el servidor (service role).
-- ---------------------------------------------------------------------------

-- 1. Reglas que aprende el sistema ------------------------------------------

alter table public.contable_mapeos drop constraint if exists contable_mapeos_tipo_check;
alter table public.contable_mapeos add constraint contable_mapeos_tipo_check
  check (tipo in ('cuenta', 'categoria_gasto', 'medio_pago', 'cuit_proveedor', 'concepto_banco'));
alter table public.contable_mapeos alter column cuenta_id drop not null;
alter table public.contable_mapeos add column if not exists ignorar boolean not null default false;
alter table public.contable_mapeos add column if not exists origen text not null default 'manual';
alter table public.contable_mapeos add column if not exists veces integer not null default 0;
alter table public.contable_mapeos add column if not exists nota text;
alter table public.contable_mapeos drop constraint if exists contable_mapeos_origen_check;
alter table public.contable_mapeos add constraint contable_mapeos_origen_check check (origen in ('manual', 'aprendido', 'sugerido'));
alter table public.contable_mapeos drop constraint if exists contable_mapeos_destino_check;
alter table public.contable_mapeos add constraint contable_mapeos_destino_check check (ignorar or cuenta_id is not null);

-- Medios de pago de los dos Fudo (clave: local:medio en minúsculas y sin
-- tildes). Lo dudoso (transferencias, la cuenta Fiwind) no se sugiere: lo
-- enseña una persona la primera vez que aparece.
insert into public.contable_mapeos (tipo, clave, cuenta_id, ignorar, origen, nota)
select 'medio_pago', m.clave, c.id, m.ignorar, 'sugerido', m.nota
from (values
  ('santa_fe:efectivo', '1.1.1.01', false, null),
  ('la_24:efectivo', '1.1.1.02', false, null),
  ('santa_fe:efectivo pedidos ya', '1.1.1.01', false, 'PedidosYa pagado en efectivo: entra a la caja'),
  ('santa_fe:tarj. credito', '1.1.2.01', false, null),
  ('la_24:tarj. credito', '1.1.2.01', false, null),
  ('santa_fe:tarj. debito', '1.1.2.02', false, null),
  ('la_24:tarj. debito', '1.1.2.02', false, null),
  ('santa_fe:pedidos ya', '1.1.2.03', false, null),
  ('la_24:pedidos ya', '1.1.2.03', false, null),
  ('santa_fe:cta. cte.', '1.1.2.04', false, 'En ventas: el cliente queda debiendo'),
  ('la_24:cta. cte.', '1.1.2.04', false, 'En ventas: el cliente queda debiendo'),
  ('santa_fe:consumo personal-beneficio', null, true, 'Consumo del personal: no es venta. Va al costo en el cierre del mes'),
  ('santa_fe:consumo personal beneficio', null, true, 'Consumo del personal: no es venta. Va al costo en el cierre del mes'),
  ('la_24:consumo personal beneficio', null, true, 'Consumo del personal: no es venta. Va al costo en el cierre del mes')
) as m(clave, codigo, ignorar, nota)
left join public.contable_cuentas c on c.codigo = m.codigo
on conflict (tipo, clave) do nothing;

-- Categorías de gasto de Fudo (clave: la categoría en minúsculas y sin
-- tildes; vale para los dos locales). La mercadería va a Bienes de cambio:
-- el costo (CMV) sale en el cierre con el conteo de stock.
insert into public.contable_mapeos (tipo, clave, cuenta_id, origen)
select 'categoria_gasto', m.clave, c.id, 'sugerido'
from (values
  ('almacen', '1.1.4.01'), ('carniceria', '1.1.4.01'), ('verduleria', '1.1.4.01'), ('panaderia', '1.1.4.01'),
  ('pasteleria', '1.1.4.01'), ('empanadas', '1.1.4.01'), ('supermercado', '1.1.4.01'), ('insumos', '1.1.4.01'),
  ('productos sin tacc', '1.1.4.01'), ('sin tacc', '1.1.4.01'), ('mermeladas', '1.1.4.01'), ('helados', '1.1.4.02'),
  ('lacteos', '1.1.4.02'), ('cafe', '1.1.4.02'), ('productos de infusion', '1.1.4.02'), ('bebidas alcoholicas', '1.1.4.02'),
  ('bebidas no alcoholicas', '1.1.4.02'), ('hielo', '1.1.4.02'), ('agua', '1.1.4.02'),
  ('descartables', '1.1.4.03'),
  ('alquiler', '6.2.01'), ('alquiler de maquina de soda', '6.2.01'),
  ('luz', '6.2.02'), ('servicio de luz', '6.2.02'), ('gas', '6.2.03'), ('servicio de gas', '6.2.03'),
  ('internet', '6.2.05'), ('telefono', '6.2.05'),
  ('mantenimiento y arreglos', '6.2.06'), ('arreglo y mantenimiento', '6.2.06'), ('bazar y elementos de cocina', '6.2.06'),
  ('bazar', '6.2.06'), ('vajilla', '6.2.06'),
  ('articulos de limpieza', '6.2.07'), ('art de limpieza', '6.2.07'), ('limpieza y manutencion', '6.2.07'),
  ('fumigacion', '6.2.08'), ('seguridad', '6.2.09'),
  ('marketing y publicidad', '6.3.03'), ('imagen', '6.3.04'),
  ('servicios contables', '6.4.01'), ('software', '6.4.02'), ('libreria', '6.4.04'), ('articulos de oficina', '6.4.04'),
  ('flete', '6.4.06'), ('flete/envio/uber', '6.4.06'), ('gastos de movilidad', '6.4.06'),
  ('sueldos', '6.1.01'), ('comida para el personal', '6.1.04'), ('ropa de trabajo', '6.1.05'),
  ('viaticos empleados', '6.1.03'), ('adelanto sueldo empleados', '1.1.3.08'),
  ('permisos- tramites', '6.5.02'), ('botiquin', '6.1.05'), ('farmacia', '6.1.05')
) as m(clave, codigo)
join public.contable_cuentas c on c.codigo = m.codigo
on conflict (tipo, clave) do nothing;

-- 2. Huella de los asientos automáticos -------------------------------------

alter table public.contable_asientos add column if not exists huella text;

-- 3. Tablas nuevas ----------------------------------------------------------

-- Cada corrida de lo automático (generar asientos, control, cruce mensual)
create table if not exists public.contable_corridas (
  id bigint generated always as identity primary key,
  tipo text not null check (tipo in ('generar', 'control', 'cruce', 'vencimientos', 'informe')),
  periodo date,
  resultado jsonb not null default '{}'::jsonb,
  hecho_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);
create index if not exists contable_corridas_tipo on public.contable_corridas (tipo, created_at desc);

-- Extractos bancarios subidos y sus renglones
create table if not exists public.contable_extractos (
  id uuid primary key default gen_random_uuid(),
  banco text not null,
  archivo text not null,
  desde date,
  hasta date,
  subido_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now()
);

create table if not exists public.contable_extracto_lineas (
  id bigint generated always as identity primary key,
  extracto_id uuid not null references public.contable_extractos(id) on delete cascade,
  n integer not null,
  fecha date not null,
  concepto text not null,
  -- Positivo: entra plata al banco. Negativo: sale.
  importe numeric(14, 2) not null,
  saldo numeric(14, 2),
  estado text not null default 'pendiente' check (estado in ('pendiente', 'conciliada', 'asentada', 'ignorada')),
  asiento_id uuid references public.contable_asientos(id) on delete set null,
  -- Lo que propone el sistema: { cuenta_id, centro_costo, motivo, fuente: 'regla'|'ia', confianza }
  propuesta jsonb,
  revisado_por uuid references public.profiles(id) on delete set null,
  revisado_at timestamptz,
  unique (extracto_id, n)
);
create index if not exists contable_extracto_lineas_estado on public.contable_extracto_lineas (estado);

-- Vencimientos: impuestos, cheques, préstamos, servicios
create table if not exists public.contable_vencimientos (
  id uuid primary key default gen_random_uuid(),
  titulo text not null,
  tipo text not null default 'otro' check (tipo in ('impuesto', 'prestamo', 'servicio', 'sueldos', 'otro')),
  -- Una sola vez (fecha) o todos los meses (dia_mes)
  fecha date,
  dia_mes integer check (dia_mes between 1 and 31),
  monto numeric(14, 2),
  aviso_dias integer not null default 3 check (aviso_dias between 0 and 30),
  -- Hasta qué vencimiento está hecho (para los mensuales, el último pagado)
  hecho_hasta date,
  nota text,
  activo boolean not null default true,
  creado_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  check (fecha is not null or dia_mes is not null)
);

-- Cierres de mes: con el mes cerrado no se graba ni se borra nada
create table if not exists public.contable_cierres (
  periodo date primary key check (extract(day from periodo) = 1),
  cerrado_por uuid references public.profiles(id) on delete set null,
  cerrado_at timestamptz not null default now(),
  checklist jsonb,
  nota text
);

-- Informe mensual para los socios
create table if not exists public.contable_informes (
  periodo date primary key check (extract(day from periodo) = 1),
  texto text not null,
  datos jsonb not null default '{}'::jsonb,
  modelo text,
  created_at timestamptz not null default now()
);

-- Preguntas al contable (para mejorar las respuestas y armar las frecuentes)
create table if not exists public.contable_preguntas (
  id bigint generated always as identity primary key,
  user_id uuid references public.profiles(id) on delete set null,
  pregunta text not null,
  respuesta text not null,
  util boolean,
  created_at timestamptz not null default now()
);

-- Lecciones vistas por cada persona
create table if not exists public.contable_aprendizaje (
  user_id uuid not null references public.profiles(id) on delete cascade,
  leccion text not null,
  visto_at timestamptz not null default now(),
  primary key (user_id, leccion)
);

alter table public.contable_corridas enable row level security;
alter table public.contable_extractos enable row level security;
alter table public.contable_extracto_lineas enable row level security;
alter table public.contable_vencimientos enable row level security;
alter table public.contable_cierres enable row level security;
alter table public.contable_informes enable row level security;
alter table public.contable_preguntas enable row level security;
alter table public.contable_aprendizaje enable row level security;

-- 4. Mes cerrado: no se toca ------------------------------------------------

create or replace function public.contable_mes_abierto()
returns trigger
language plpgsql
set search_path = public
as $$
declare
  v_fecha date;
begin
  if tg_op = 'DELETE' then
    v_fecha := old.fecha;
  else
    v_fecha := new.fecha;
  end if;
  if exists (select 1 from contable_cierres where periodo = date_trunc('month', v_fecha)::date) then
    raise exception 'El mes % está cerrado: no se puede grabar ni borrar asientos de ese mes', to_char(v_fecha, 'MM/YYYY') using errcode = '22023';
  end if;
  if tg_op = 'UPDATE' and old.fecha <> new.fecha
     and exists (select 1 from contable_cierres where periodo = date_trunc('month', old.fecha)::date) then
    raise exception 'El mes % está cerrado', to_char(old.fecha, 'MM/YYYY') using errcode = '22023';
  end if;
  if tg_op = 'DELETE' then
    return old;
  end if;
  return new;
end;
$$;

drop trigger if exists contable_asientos_mes_abierto on public.contable_asientos;
create trigger contable_asientos_mes_abierto
  before insert or update or delete on public.contable_asientos
  for each row execute function public.contable_mes_abierto();

-- El motor de asientos guarda la huella (lo demás, igual que en 20261224)
create or replace function public.contable_registrar_asiento(p jsonb)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_id uuid;
  v_debe numeric := 0;
  v_haber numeric := 0;
  v_n int := 0;
  l jsonb;
  c record;
begin
  if coalesce(p->>'origen', '') = '' or coalesce(p->>'fecha', '') = '' or coalesce(p->>'descripcion', '') = '' then
    raise exception 'Faltan la fecha, la descripción o el origen del asiento' using errcode = '22023';
  end if;
  if p->>'origen_id' is not null then
    delete from contable_asientos where origen = p->>'origen' and origen_id = p->>'origen_id';
  end if;
  insert into contable_asientos (fecha, descripcion, origen, origen_id, comprobante, created_by, huella)
  values ((p->>'fecha')::date, p->>'descripcion', p->>'origen', p->>'origen_id', nullif(p->>'comprobante', ''), nullif(p->>'usuario', '')::uuid, nullif(p->>'huella', ''))
  returning id into v_id;

  for l in select value from jsonb_array_elements(coalesce(p->'lineas', '[]'::jsonb)) loop
    select id, codigo, nombre, imputable, activa into c from contable_cuentas where id = (l->>'cuenta_id')::uuid;
    if not found then
      raise exception 'Una de las cuentas del asiento no existe' using errcode = '22023';
    end if;
    if not c.imputable or not c.activa then
      raise exception 'La cuenta % % no es imputable o está dada de baja', c.codigo, c.nombre using errcode = '22023';
    end if;
    insert into contable_asiento_lineas (asiento_id, cuenta_id, centro_costo, debe, haber, subcuenta, detalle)
    values (v_id, c.id, l->>'centro_costo', round(coalesce((l->>'debe')::numeric, 0), 2), round(coalesce((l->>'haber')::numeric, 0), 2),
            nullif(l->>'subcuenta', ''), nullif(l->>'detalle', ''));
    v_debe := v_debe + round(coalesce((l->>'debe')::numeric, 0), 2);
    v_haber := v_haber + round(coalesce((l->>'haber')::numeric, 0), 2);
    v_n := v_n + 1;
  end loop;

  if v_n < 2 then
    raise exception 'Un asiento lleva al menos dos renglones' using errcode = '22023';
  end if;
  if v_debe <> v_haber then
    raise exception 'El asiento no balancea: debe % y haber %', v_debe, v_haber using errcode = '22023';
  end if;
  return v_id;
end;
$$;

revoke all on function public.contable_registrar_asiento(jsonb) from public, anon, authenticated;
grant execute on function public.contable_registrar_asiento(jsonb) to service_role;

-- Sumas por cuenta y centro entre dos fechas (mayor, sumas y saldos, resultados)
create or replace function public.contable_sumas(p_desde date, p_hasta date)
returns table (cuenta_id uuid, centro_costo text, debe numeric, haber numeric)
language sql
stable
security definer
set search_path = public
as $$
  select l.cuenta_id, l.centro_costo, sum(l.debe), sum(l.haber)
  from contable_asiento_lineas l
  join contable_asientos a on a.id = l.asiento_id
  where a.fecha between p_desde and p_hasta
  group by l.cuenta_id, l.centro_costo
$$;

revoke all on function public.contable_sumas(date, date) from public, anon, authenticated;
grant execute on function public.contable_sumas(date, date) to service_role;
