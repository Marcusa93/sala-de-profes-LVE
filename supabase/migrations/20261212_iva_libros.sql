-- ---------------------------------------------------------------------------
-- Libros de IVA (pedido de Marco, 09/12/2026)
-- ---------------------------------------------------------------------------
-- Una sola razón social para Santa Fe y la 24 (LA VIEJA ESCUELA S.A.S.): los
-- comprobantes salen de ARCA (Mis Comprobantes Emitidos y Recibidos) y se
-- suben por mes. Lo que no está en ARCA (notas de débito de los bancos) se
-- carga a mano, igual que las contribuciones del F.931, las retenciones y
-- los saldos del mes anterior.
-- Solo el servidor lee y escribe (service_role): RLS activo y sin políticas.
-- Lo ven y lo cargan las personas de app_settings 'operaciones_acceso'.
-- ---------------------------------------------------------------------------

create table if not exists public.iva_periodos (
  periodo date primary key check (extract(day from periodo) = 1),
  -- null = se toma del resultado del mes anterior
  saldo_tecnico_anterior numeric(14,2),
  saldo_libre_anterior numeric(14,2),
  retenciones numeric(14,2) not null default 0,
  restituciones numeric(14,2) not null default 0,
  contribuciones_ss numeric(14,2) not null default 0,
  -- lo que presentó el estudio, para comparar
  presentado jsonb,
  nota text,
  archivo_emitidos text,
  emitidos_at timestamptz,
  archivo_recibidos text,
  recibidos_at timestamptz,
  -- último cálculo (lo usa el mes siguiente y la lista de meses)
  resultado jsonb,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.iva_comprobantes (
  id uuid primary key default gen_random_uuid(),
  periodo date not null references public.iva_periodos(periodo) on delete cascade,
  libro text not null check (libro in ('ventas', 'compras')),
  origen text not null default 'arca' check (origen in ('arca', 'manual')),
  fecha date not null,
  tipo int not null,
  tipo_desc text,
  punto_venta int not null,
  numero bigint not null,
  numero_hasta bigint,
  cae text,
  doc_tipo int,
  -- CUIT o documento de la otra parte ('0' = consumidor final)
  doc_nro text not null default '0',
  denominacion text,
  moneda text,
  tipo_cambio numeric,
  neto_gravado numeric(14,2) not null default 0,
  no_gravado numeric(14,2) not null default 0,
  exento numeric(14,2) not null default 0,
  otros_tributos numeric(14,2) not null default 0,
  iva numeric(14,2) not null default 0,
  total numeric(14,2) not null default 0,
  alicuotas jsonb not null default '[]'::jsonb,
  -- fuera del libro: 'par' (factura anulada con NC), 'cero' ($0) o 'manual'
  excluido text check (excluido in ('par', 'cero', 'manual')),
  par_id uuid references public.iva_comprobantes(id) on delete set null,
  -- lo decidió una persona: la detección automática no lo cambia
  fijado boolean not null default false,
  nota text,
  creado_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (periodo, libro, tipo, punto_venta, numero, doc_nro)
);

create index if not exists iva_comprobantes_periodo on public.iva_comprobantes (periodo, libro);

alter table public.iva_periodos enable row level security;
alter table public.iva_comprobantes enable row level security;
