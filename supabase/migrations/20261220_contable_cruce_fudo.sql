-- ---------------------------------------------------------------------------
-- Cruce de compras ARCA ↔ Fudo: lo que decide una persona (Joaquín, 10/12)
-- ---------------------------------------------------------------------------
-- El cruce se calcula solo cada vez (src/lib/contable/cruce.ts). Acá se
-- guarda únicamente lo que una persona decidió, para que no se pierda:
--   vinculo             esta compra de ARCA es este gasto de Fudo
--   no_vinculo          no son la misma compra (no se vuelve a sugerir)
--   arca_sin_fudo       esta compra de ARCA no va en Fudo (motivo)
--   fudo_sin_arca       este gasto de Fudo ya está revisado (motivo)
--   proveedor_sin_fudo  lo de este CUIT nunca se carga en Fudo (ej. alquiler)
-- Se lee y escribe solo desde el servidor (service role): RLS sin políticas.
-- ---------------------------------------------------------------------------

create table if not exists public.contable_cruce_fudo (
  id uuid primary key default gen_random_uuid(),
  tipo text not null check (tipo in ('vinculo', 'no_vinculo', 'arca_sin_fudo', 'fudo_sin_arca', 'proveedor_sin_fudo')),
  comprobante_id uuid references public.iva_comprobantes(id) on delete cascade,
  fudo_local text check (fudo_local in ('santa_fe', 'la_24')),
  fudo_expense_id text,
  cuit text,
  motivo text,
  creado_por uuid references public.profiles(id) on delete set null,
  created_at timestamptz not null default now(),
  constraint contable_cruce_fudo_campos check (
    (tipo in ('vinculo', 'no_vinculo') and comprobante_id is not null and fudo_local is not null and fudo_expense_id is not null)
    or (tipo = 'arca_sin_fudo' and comprobante_id is not null)
    or (tipo = 'fudo_sin_arca' and fudo_local is not null and fudo_expense_id is not null)
    or (tipo = 'proveedor_sin_fudo' and cuit is not null)
  )
);

-- Un gasto de Fudo va con una sola compra (o está revisado)
create unique index if not exists contable_cruce_fudo_gasto
  on public.contable_cruce_fudo (fudo_local, fudo_expense_id) where tipo in ('vinculo', 'fudo_sin_arca');
create unique index if not exists contable_cruce_fudo_compra
  on public.contable_cruce_fudo (comprobante_id) where tipo = 'arca_sin_fudo';
create unique index if not exists contable_cruce_fudo_rechazo
  on public.contable_cruce_fudo (comprobante_id, fudo_local, fudo_expense_id) where tipo = 'no_vinculo';
create unique index if not exists contable_cruce_fudo_cuit
  on public.contable_cruce_fudo (cuit) where tipo = 'proveedor_sin_fudo';
create index if not exists contable_cruce_fudo_comprobante on public.contable_cruce_fudo (comprobante_id);

alter table public.contable_cruce_fudo enable row level security;
