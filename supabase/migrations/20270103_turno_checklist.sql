-- ---------------------------------------------------------------------------
-- Checklist del turno (encargados) — Santa Fe
-- ---------------------------------------------------------------------------
-- Pedido de Marco (19/12/2026): los encargados no tienen un norte; las tareas
-- que se acuerdan en el grupo se dejan de hacer y las anomalías que detectan
-- los controles le llegan solo a Marco. Ahora:
--   turno_tareas_def: la lista fija (apertura, durante y cierre de cada turno,
--     y las de ciertos días). La editan los socios y Joaquín.
--   turno_tareas: lo de cada día y turno. origen 'fija' (sale de la lista),
--     'sistema' (la genera la app: producción sin confirmar, stock imposible,
--     precio o cantidad fuera de lo normal, algo por vencer, pedido web sin
--     preparar), 'externa' (la mandan los controles programados) o 'manual'
--     (la agrega el encargado, Joaquín o un socio). El encargado de turno la
--     asigna a alguien; queda quién, cuándo, el dato o la explicación.
--   vencimientos: fechas de vencimiento que carga el local (yogur, budines…).
--     Cuando algo está por vencer, sale la tarea de proponer una promo.
-- Escrituras: solo desde el servidor (rutas /api/turno, que validan el rol).
-- Solo agrega tablas: sin ellas la app funciona igual (el checklist no aparece).
-- ---------------------------------------------------------------------------

create table if not exists public.turno_tareas_def (
  id             uuid        primary key default gen_random_uuid(),
  titulo         text        not null check (char_length(titulo) between 2 and 140),
  detalle        text,
  momento        text        not null default 'turno' check (momento in ('apertura', 'turno', 'cierre')),
  turno          text        not null default 'ambos' check (turno in ('manana', 'tarde', 'ambos', 'dia')),
  dias           smallint[],                    -- 0 = domingo … 6 = sábado; null = todos
  hora           text        check (hora is null or hora ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  pide           text        not null default 'check' check (pide in ('check', 'dato', 'nota')),
  pide_etiqueta  text,
  enlace_url     text,
  orden          int         not null default 100,
  activo         boolean     not null default true,
  created_at     timestamptz not null default now(),
  updated_at     timestamptz not null default now()
);
alter table public.turno_tareas_def enable row level security;

create table if not exists public.turno_tareas (
  id              uuid        primary key default gen_random_uuid(),
  fecha           date        not null,          -- día operativo (corte 06:00)
  turno           text        not null check (turno in ('manana', 'tarde', 'dia')),
  origen          text        not null check (origen in ('fija', 'sistema', 'externa', 'manual')),
  def_id          uuid        references public.turno_tareas_def(id) on delete set null,
  clave           text        not null unique,   -- evita duplicados (fija:def:fecha:turno, sis:tipo:ref:fecha…)
  tipo            text,                          -- sistema/externa: produccion, stock, precio, cantidad, vence, tienda, control…
  ref             text,
  momento         text        not null default 'turno' check (momento in ('apertura', 'turno', 'cierre')),
  titulo          text        not null,
  detalle         text,
  enlace_url      text,
  pide            text        not null default 'check' check (pide in ('check', 'dato', 'nota')),
  pide_etiqueta   text,
  orden           int         not null default 100,
  limite_at       timestamptz,
  estado          text        not null default 'pendiente'
                              check (estado in ('pendiente', 'asignada', 'hecha', 'no_se_pudo', 'resuelta')),
  asignado_a      uuid        references public.profiles(id) on delete set null,
  asignado_por    uuid        references public.profiles(id) on delete set null,
  asignado_at     timestamptz,
  hecho_por       uuid        references public.profiles(id) on delete set null,
  hecho_at        timestamptz,
  nota            text,                          -- explicación o motivo
  dato            text,                          -- lo que pide la tarea (ej. panes contados)
  aviso_at        timestamptz,                   -- «venció» ya avisado
  escalado_at     timestamptz,                   -- «sigue sin hacer» a encargados y Joaquín
  creado_por      uuid        references public.profiles(id) on delete set null,
  created_at      timestamptz not null default now(),
  updated_at      timestamptz not null default now()
);
create index if not exists turno_tareas_fecha on public.turno_tareas (fecha, turno);
create index if not exists turno_tareas_abiertas on public.turno_tareas (tipo, ref) where estado in ('pendiente', 'asignada');
create index if not exists turno_tareas_asignado on public.turno_tareas (asignado_a) where estado in ('pendiente', 'asignada');
alter table public.turno_tareas enable row level security;

create table if not exists public.vencimientos (
  id              uuid        primary key default gen_random_uuid(),
  stock_item_id   uuid        references public.stock_items(id) on delete set null,
  producto        text        not null check (char_length(producto) between 2 and 120),
  cantidad        numeric     check (cantidad is null or cantidad > 0),
  unidad          text,
  vence_el        date        not null,
  estado          text        not null default 'activo' check (estado in ('activo', 'promo_avisada', 'vendido', 'descartado')),
  nota            text,
  cargado_por     uuid        references public.profiles(id) on delete set null,
  avisado_por     uuid        references public.profiles(id) on delete set null,
  avisado_at      timestamptz,
  cerrado_por     uuid        references public.profiles(id) on delete set null,
  cerrado_at      timestamptz,
  created_at      timestamptz not null default now()
);
create index if not exists vencimientos_activos on public.vencimientos (vence_el) where estado in ('activo', 'promo_avisada');
alter table public.vencimientos enable row level security;

-- Lista inicial (sale de lo acordado en el grupo de Staff y con Joaquín, sep–dic 2026).
-- Cada socio la puede cambiar desde la app. Solo se carga si la lista está vacía.
insert into public.turno_tareas_def (titulo, detalle, momento, turno, dias, hora, pide, pide_etiqueta, enlace_url, orden)
select * from (values
  ('Arqueo de apertura', 'La caja abre con lo mismo que dejó el cierre anterior. Si no coincide, explicalo.', 'apertura', 'manana', null::smallint[], null, 'check', null, null, 10),
  ('PedidosYa abierta', 'Tablet funcionando, tienda abierta y todos los productos encendidos.', 'apertura', 'ambos', null, null, 'check', null, null, 20),
  ('Contar el pan al abrir', 'Brioche, hogaza y sin TACC: cuántos panes o fetas hay.', 'apertura', 'manana', null, null, 'dato', 'Pan contado', null, 30),
  ('Producción de la noche confirmada', 'En Lo de hoy · Cocina: confirmar lo que cargó producción (o rechazar con motivo).', 'apertura', 'manana', null, '10:00', 'check', null, '/cocina/lo-de-hoy', 40),
  ('Protocolos del turno asignados', 'Baños, tolva, descartables y leche: cada uno con nombre.', 'apertura', 'ambos', null, null, 'check', null, '/protocolos', 50),
  ('Delicia del día', 'Definirla y avisar al grupo del personal.', 'apertura', 'ambos', null, null, 'dato', 'Cuál es', null, 60),
  ('Vereda y salón listos', 'Mesas, vereda, música, luces y carta antes de abrir.', 'apertura', 'manana', null, '07:15', 'check', null, null, 70),
  ('Recibir el turno', 'Mesas abiertas, faltantes y lo que dejó pendiente el turno mañana.', 'apertura', 'tarde', null, null, 'check', null, null, 15),
  ('Mercadería recibida y cargada', 'Pesar, controlar contra el remito y la lista de precios, y cargar en Fudo con número de factura el mismo día. Si un precio no coincide, avisá.', 'turno', 'ambos', null, null, 'check', null, '/pedidos?step=camino', 110),
  ('Cargar vencimientos de lo recibido', 'Yogur, budines, lácteos y todo lo que traiga fecha: cargarla en el checklist.', 'turno', 'manana', null, '12:00', 'check', null, '/turno#vencimientos', 120),
  ('PedidosYa a mitad de turno', 'Sigue abierta y sin productos apagados.', 'turno', 'manana', null, '12:00', 'check', null, null, 130),
  ('PedidosYa a mitad de turno', 'Sigue abierta y sin productos apagados.', 'turno', 'tarde', null, '20:00', 'check', null, null, 131),
  ('Horneados registrados', 'Cada tanda horneada con «Lo hice». No hornear si sobran más de 10.', 'turno', 'ambos', null, null, 'check', null, '/cocina/horneado', 140),
  ('Vencidos dados de baja', 'Revisar heladeras y vitrina: lo vencido se da de baja y se carga como merma.', 'turno', 'manana', null, null, 'check', null, null, 150),
  ('Contar los horneados que sobraron', 'Medialuna, tortilla, bollito y chipá. Descartes con motivo.', 'cierre', 'ambos', null, null, 'dato', 'Cuántos quedaron', '/cocina/horneado', 210),
  ('Contar el pan al cierre', 'Brioche, hogaza y sin TACC, con los descartes.', 'cierre', 'ambos', null, null, 'dato', 'Pan contado', null, 220),
  ('Mesas cerradas en Fudo', 'Ninguna abierta, sin cuentas en $0 sin motivo y cada descuento con nombre.', 'cierre', 'ambos', null, null, 'check', null, null, 230),
  ('PedidosYa del turno en Fudo', 'Todos los pedidos de la app están cargados en Fudo.', 'cierre', 'ambos', null, null, 'check', null, null, 240),
  ('Compras y producción del turno cargadas', 'Lo que entró y lo que se produjo, en la app y en Fudo.', 'cierre', 'ambos', null, null, 'check', null, null, 250),
  ('Conteo de elaborados hecho', 'Cocina cuenta lo elaborado antes de irse.', 'cierre', 'ambos', null, null, 'check', null, '/cocina/elaborados?tab=contar', 260),
  ('Novedades del personal', 'Faltas, cambios de turno y llegadas tarde. Si no hubo, escribí «sin novedades».', 'cierre', 'ambos', null, null, 'nota', 'Novedades', null, 270),
  ('Traspaso al turno siguiente', 'Llaves, faltantes y lo que quedó pendiente.', 'cierre', 'ambos', null, null, 'nota', 'Qué queda', null, 280),
  ('Stock completo de todos los sectores', 'Conteo de jueves y domingo, en la hora de cierre.', 'cierre', 'tarde', '{0,4}', null, 'check', null, '/stock', 300),
  ('Pedido a Bruno (pastelería)', 'Miércoles para el jueves; viernes para el martes.', 'turno', 'manana', '{3,5}', '12:00', 'check', null, null, 310),
  ('Entrega de Bruno', 'Controlar lo que llegó y ver qué de lo anterior conviene mover con promo o box.', 'turno', 'manana', '{2,4}', '12:00', 'check', null, null, 320),
  ('Filtrar el aceite de la freidora', 'Y cambiarlo cada 2 o 3 semanas.', 'turno', 'manana', '{1}', null, 'check', null, '/agenda', 330),
  ('Limpieza profunda de cocina', null, 'turno', 'tarde', '{3}', null, 'check', null, null, 340),
  ('Pedido de bebidas', null, 'turno', 'manana', '{1}', '12:00', 'check', null, null, 350),
  ('Pedido a Alem 500', null, 'turno', 'manana', '{3}', '12:00', 'check', null, null, 360),
  ('Horarios de la semana que viene', 'Armados y revisados con Joaquín.', 'turno', 'dia', '{5}', '20:00', 'check', null, '/equipo/turnos', 370)
) as v(titulo, detalle, momento, turno, dias, hora, pide, pide_etiqueta, enlace_url, orden)
where not exists (select 1 from public.turno_tareas_def);
