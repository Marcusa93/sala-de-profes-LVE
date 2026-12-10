-- ---------------------------------------------------------------------------
-- Control de cheques emitidos (Joaquín, 10/12: «no importa la cantidad de
-- emitidos, sino el control»)
-- ---------------------------------------------------------------------------
-- Un cheque (o e-cheq) es un pago de contable_movimientos con medio 'cheque' o
-- 'echeq'. Acá se agrega su estado:
--   pendiente: entregado, todavía no salió la plata del banco
--   debitado:  el banco ya lo pagó (cheque_debitado_el)
--   anulado:   se anuló o lo rechazó el banco: no cuenta como pago y la deuda
--              con el proveedor vuelve (cheque_motivo)
-- Los cheques de antes del saldo inicial del proveedor (ya incluidos en ese
-- saldo) se cargan igual, solo para el control: la cuenta corriente no los suma.
-- ---------------------------------------------------------------------------

alter table public.contable_movimientos
  add column if not exists cheque_estado text,
  add column if not exists cheque_debitado_el date,
  add column if not exists cheque_motivo text,
  add column if not exists cheque_estado_por uuid references public.profiles(id) on delete set null,
  add column if not exists cheque_estado_at timestamptz;

-- Los cheques que ya se hayan cargado quedan por debitar
update public.contable_movimientos
set cheque_estado = 'pendiente'
where medio in ('cheque', 'echeq') and cheque_estado is null;

alter table public.contable_movimientos
  drop constraint if exists contable_movimientos_cheque_estado,
  add constraint contable_movimientos_cheque_estado check (
    case when medio in ('cheque', 'echeq') then cheque_estado in ('pendiente', 'debitado', 'anulado') else cheque_estado is null end
  ),
  drop constraint if exists contable_movimientos_cheque_debitado,
  add constraint contable_movimientos_cheque_debitado check (cheque_debitado_el is null or cheque_estado = 'debitado'),
  drop constraint if exists contable_movimientos_cheque_debitado_fecha,
  add constraint contable_movimientos_cheque_debitado_fecha check (cheque_estado is distinct from 'debitado' or cheque_debitado_el is not null);

create index if not exists contable_movimientos_cheques
  on public.contable_movimientos (cheque_estado, fecha_cobro)
  where cheque_estado is not null;
