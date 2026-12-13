import { pesos } from '../../../iva/_components/formato'

/**
 * Cómo se muestra un saldo, siempre diciendo de quién es:
 * positivo = se lo debemos al proveedor (saldo a favor del proveedor);
 * negativo = pagamos de más (saldo a favor nuestro).
 */
export function textoSaldo(saldo: number) {
  if (Math.abs(saldo) < 0.01) return { txt: 'Al día', titulo: 'Saldo', cls: 'text-[#006d5a]' }
  return saldo > 0
    ? { txt: pesos(saldo), titulo: 'Le debemos (a favor del proveedor)', cls: 'text-[#3d2c24]' }
    : { txt: `${pesos(-saldo)} a favor nuestro`, titulo: 'Saldo a favor nuestro', cls: 'text-[#006d5a]' }
}
