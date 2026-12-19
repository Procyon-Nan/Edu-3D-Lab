import type { ProductId } from '@edu/contracts'
import type { ProductModule } from '@edu/workbench'

export type ProductLoader = () => Promise<ProductModule>

export const productLoaders: Record<ProductId, ProductLoader> = {
  'circuit-lab': () => import('@edu/circuit-lab').then((module) => module.product),
  'robot-lab': () => import('@edu/robot-lab').then((module) => module.product),
  'microblocks-lab': () =>
    import('@edu/microblocks-lab').then((module) => module.product),
  'esp32-lab': async () => {
    const [board, circuit] = await Promise.all([import('@edu/esp32-lab'), import('@edu/circuit-lab')])
    return circuit.withBoardWiring(board.product)
  },
  'industrial-lab': () =>
    import('@edu/industrial-lab').then((module) => module.product),
  course: () => import('@edu/course').then((module) => module.product),
}

export function loadProduct(id: ProductId): Promise<ProductModule> {
  return productLoaders[id]()
}
