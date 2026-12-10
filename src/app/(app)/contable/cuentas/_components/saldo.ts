import { pesos } from '../../../iva/_components/formato'

/** Cómo se muestra un saldo: lo que se debe, «a favor» o «al día» */
export function textoSaldo(saldo: number) {
  if (Math.abs(saldo) < 0.01) return { txt: 'Al día', cls: 'text-[#006d5a]' }
  return saldo > 0 ? { txt: pesos(saldo), cls: 'text-[#3d2c24]' } : { txt: `${pesos(-saldo)} a favor`, cls: 'text-[#006d5a]' }
}
