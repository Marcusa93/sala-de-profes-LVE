-- ---------------------------------------------------------------------------
-- Pagos parciales hechos en Fudo (Joaquín, 23/12/2026 — Oyambre, gasto 707)
-- ---------------------------------------------------------------------------
-- Un gasto pagado en parte sigue «impago» en Fudo, y Cuentas por pagar seguía
-- mostrando el total. Acá queda cuánto de cada recibo «a pagar» ya se pagó en
-- Fudo: lo que se debe es cost_total - pagado_fudo. Lo escribe solo
-- sincronizarPagosDesdeFudo (src/lib/compras/pagos-fudo.ts).
-- No cambia ningún saldo por sí sola: arranca en 0. Se puede correr dos veces.
-- ---------------------------------------------------------------------------

alter table public.stock_receipts
  add column if not exists pagado_fudo numeric(14,2) not null default 0;

comment on column public.stock_receipts.pagado_fudo is
  'Lo ya pagado en Fudo de un recibo que sigue «a pagar» (pago parcial). Se debe cost_total - pagado_fudo.';
