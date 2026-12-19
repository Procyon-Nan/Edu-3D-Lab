import { inject, type InjectionKey } from 'vue'
import type { CircuitStore } from '../store'

export const STORE_KEY: InjectionKey<CircuitStore> = Symbol('circuit-lab-store')

export function useCircuitStore(): CircuitStore {
  const store = inject(STORE_KEY)
  if (store === undefined) {
    throw new Error('电路工具缺少共享状态上下文')
  }
  return store
}
