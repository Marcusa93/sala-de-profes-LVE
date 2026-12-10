-- ---------------------------------------------------------------------------
-- Cuentas corrientes de proveedores (Joaquín, 10/12)
-- ---------------------------------------------------------------------------
-- El saldo de cada proveedor se calcula (src/lib/contable/cuentas.ts):
--   saldo al 30/11 (lo pasa Joaquín, conciliado con cada proveedor)
--   + facturas y notas de débito de ARCA (iva_comprobantes, libro compras)
--   − notas de crédito de ARCA
--   − pagos hechos en Fudo (los dos locales; la «Cta. Cte.» de Fudo es deuda,
--     no pago)
--   − pagos que no pasan por Fudo (cheques de ICBC, transferencias directas)
--   ± ajustes
-- Acá se guarda solo lo que no está en ARCA ni en Fudo. Se lee y escribe solo
-- desde el servidor (service role): RLS sin políticas.
-- ---------------------------------------------------------------------------

create table if not exists public.contable_proveedores (
  cuit text primary key check (cuit ~ '^[0-9]{11}$'),
  nombre text not null,
  -- En la lista de cuentas corrientes (los que se pagan a plazo)
  en_cuenta_corriente boolean not null default true,
  -- Saldo conciliado con el proveedor a esa fecha; lo de después se calcula
  saldo_inicial numeric(14, 2),
  saldo_al date not null default '2026-11-30',
  -- Proveedores de Fudo ('local:id', ej. 'santa_fe:12') unidos a mano a este
  -- CUIT, y los que la app había unido sola y no son
  fudo_vinculados text[] not null default '{}',
  fudo_excluidos text[] not null default '{}',
  nota text,
  updated_by uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table if not exists public.contable_movimientos (
  id uuid primary key default gen_random_uuid(),
  cuit text not null references public.contable_proveedores(cuit) on delete restrict,
  -- pago: baja la deuda (importe positivo); ajuste: positivo la sube, negativo la baja
  tipo text not null check (tipo in ('pago', 'ajuste')),
  fecha date not null,
  importe numeric(14, 2) not null check (importe <> 0),
  medio text check (medio in ('transferencia', 'cheque', 'echeq', 'efectivo', 'otro')),
  -- Banco o cuenta de donde salió (ICBC, BBVA, Macro…)
  cuenta text,
  -- Número de cheque o de operación
  numero text,
  -- Cheques: desde cuándo se pueden cobrar
  fecha_cobro date,
  nota text,
  creado_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint contable_movimientos_pago_positivo check (tipo <> 'pago' or importe > 0)
);

create index if not exists contable_movimientos_cuit_fecha on public.contable_movimientos (cuit, fecha);

alter table public.contable_proveedores enable row level security;
alter table public.contable_movimientos enable row level security;
