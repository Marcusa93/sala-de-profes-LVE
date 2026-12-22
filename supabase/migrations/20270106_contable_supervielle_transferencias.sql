-- ---------------------------------------------------------------------------
-- Banco Supervielle y a qué banco van las transferencias (Joaquín, 22/12)
-- ---------------------------------------------------------------------------
--   Cobros: las transferencias de Santa Fe entran a Supervielle y las de La 24
--   a Macro (cuenta corriente). Pagos a proveedores: salen de ICBC en los dos.
-- La regla de los pagos es aparte: su clave empieza con «pago:».
-- Se puede correr más de una vez. No pisa una regla ya cargada por una persona.
-- ---------------------------------------------------------------------------

begin;

insert into public.contable_cuentas (codigo, nombre, nivel, tipo, saldo_normal, imputable, centros, origen, observaciones, confianza)
select '1.1.1.15', 'Banco Supervielle cuenta corriente', 4, 'activo', 'D', true, '{administracion}'::text[],
       'Disponibilidades › Bancos (extracto)', 'Entran las transferencias de clientes de Santa Fe.', 'probable'
where not exists (select 1 from public.contable_cuentas where nombre ilike '%supervielle%');

do $$
declare
  v_supervielle uuid;
  v_macro uuid;
  v_icbc uuid;
begin
  select id into v_supervielle from public.contable_cuentas where nombre ilike '%supervielle%' and imputable and activa order by codigo limit 1;
  select cuenta_id into v_macro from public.contable_mapeos where tipo = 'cuenta' and clave = 'banco_macro';
  select cuenta_id into v_icbc from public.contable_mapeos where tipo = 'cuenta' and clave = 'banco_icbc';
  if v_supervielle is null or v_macro is null or v_icbc is null then
    raise exception 'Falta la cuenta de Supervielle, Macro o ICBC en el plan';
  end if;

  insert into public.contable_mapeos (tipo, clave, cuenta_id, origen, nota) values
    ('cuenta', 'banco_supervielle', v_supervielle, 'manual', null),
    ('medio_pago', 'santa_fe:transferencias', v_supervielle, 'manual', 'Cobros a clientes. Joaquín, 22/12'),
    ('medio_pago', 'la_24:transferencia', v_macro, 'manual', 'Cobros a clientes. Joaquín, 22/12'),
    ('medio_pago', 'pago:santa_fe:transferencias', v_icbc, 'manual', 'Pagos a proveedores. Joaquín, 22/12'),
    ('medio_pago', 'pago:la_24:transferencia', v_icbc, 'manual', 'Pagos a proveedores. Joaquín, 22/12')
  on conflict (tipo, clave) do nothing;
end $$;

commit;
