import type { MaterialSpec } from '../src/types'

function material(
  id: string,
  name: string,
  surface: MaterialSpec['surface'],
  baseColor: string,
  metalness: number,
  roughness: number,
  extra: Partial<Pick<
    MaterialSpec,
    'opacity' | 'clearcoat' | 'clearcoatRoughness' | 'emissive' | 'emissiveIntensity' | 'texture'
  >> = {},
): MaterialSpec {
  return {
    id,
    name,
    surface,
    baseColor,
    metalness,
    roughness,
    opacity: extra.opacity ?? 1,
    clearcoat: extra.clearcoat ?? 0,
    clearcoatRoughness: extra.clearcoatRoughness ?? roughness,
    emissive: extra.emissive ?? '#000000',
    emissiveIntensity: extra.emissiveIntensity ?? 0,
    texture: extra.texture ?? 'solid',
  }
}

export const materials: MaterialSpec[] = [
  material('fr4-green', 'FR-4 绿色阻焊 PCB', 'pcb', '#0b6b3a', 0.05, 0.48, {
    clearcoat: 0.25,
    clearcoatRoughness: 0.35,
    texture: 'matte',
  }),
  material('fr4-dark', 'FR-4 深色模块基板', 'pcb', '#16242d', 0.08, 0.45, {
    clearcoat: 0.2,
    clearcoatRoughness: 0.38,
  }),
  material('pcb-blue', '蓝色阻焊传感器 PCB', 'pcb', '#1557a6', 0.05, 0.46, {
    clearcoat: 0.22,
    clearcoatRoughness: 0.36,
  }),
  material('pcb-red', '红色阻焊驱动 PCB', 'pcb', '#a62a22', 0.05, 0.46, {
    clearcoat: 0.22,
    clearcoatRoughness: 0.36,
  }),
  material('pad-gold', 'ENIG 沉金焊盘', 'metal', '#d4af37', 1, 0.28, { texture: 'brushed' }),
  material('copper-bare', '裸铜导体', 'metal', '#b87333', 1, 0.32, { texture: 'brushed' }),
  material('aluminum-brushed', '拉丝铝合金', 'metal', '#b9bec4', 0.95, 0.34, { texture: 'brushed' }),
  material('steel-zinc', '镀锌钢', 'metal', '#87909a', 0.9, 0.42, { texture: 'brushed' }),
  material('steel-dark', '深色钢制紧固件', 'metal', '#3a3f44', 0.85, 0.5 ),
  material('brass-gold', '黄铜接线柱', 'metal', '#c9a13b', 1, 0.3 ),
  material('solder-silver', '焊锡', 'metal', '#c6ccd2', 0.95, 0.25 ),
  material('silkscreen-white', '白色丝印与标识', 'paper', '#f2f4f0', 0, 0.75 ),
  material('plastic-black', '黑色 ABS 塑料', 'plastic', '#1b1d20', 0, 0.52, {
    clearcoat: 0.08,
    clearcoatRoughness: 0.5,
  }),
  material('plastic-grey', '灰色 ABS 塑料', 'plastic', '#8c9298', 0, 0.56 ),
  material('plastic-white', '白色 ABS 塑料', 'plastic', '#e8e8e2', 0, 0.5 ),
  material('plastic-breadboard', '面包板白色基体', 'plastic', '#eeece4', 0, 0.62, { texture: 'matte' }),
  material('plastic-yellow', '黄色 POM 齿轮箱', 'plastic', '#e0b21a', 0, 0.48, {
    clearcoat: 0.12,
    clearcoatRoughness: 0.42,
  }),
  material('plastic-red', '红色 ABS 塑料', 'plastic', '#c8322c', 0, 0.5 ),
  material('plastic-blue', '蓝色 ABS 塑料', 'plastic', '#2459a8', 0, 0.5 ),
  material('plastic-orange', '橙色 ABS 塑料', 'plastic', '#d97724', 0, 0.5 ),
  material('plastic-green', '绿色 ABS 塑料', 'plastic', '#3b8c4a', 0, 0.5 ),
  material('rubber-black', '黑色丁腈橡胶', 'rubber', '#121314', 0, 0.88, { texture: 'tread' }),
  material('rubber-grey', '灰色防滑橡胶', 'rubber', '#4d5155', 0, 0.84 ),
  material('rubber-track-light', '浅灰赛道垫', 'rubber', '#c9cbc7', 0, 0.78, { texture: 'matte' }),
  material('acrylic-clear', '透明亚克力', 'acrylic', '#e8f2f2', 0, 0.18, {
    opacity: 0.35,
    clearcoat: 0.8,
    clearcoatRoughness: 0.12,
  }),
  material('acrylic-smoke', '烟色亚克力底盘', 'acrylic', '#2e3338', 0, 0.24, {
    opacity: 0.78,
    clearcoat: 0.7,
    clearcoatRoughness: 0.16,
  }),
  material('ceramic-tan', '金属膜电阻陶瓷体', 'lacquer', '#d4b47a', 0, 0.42, {
    clearcoat: 0.35,
    clearcoatRoughness: 0.28,
  }),
  material('band-brown', '色环棕色', 'lacquer', '#6b3e1d', 0, 0.45),
  material('band-orange', '色环橙色', 'lacquer', '#d76a1f', 0, 0.45),
  material('band-yellow', '色环黄色', 'lacquer', '#e6c42d', 0, 0.45),
  material('band-green', '色环绿色', 'lacquer', '#2f7d47', 0, 0.45),
  material('epoxy-black', '黑色环氧封装', 'plastic', '#17191c', 0, 0.4, {
    clearcoat: 0.18,
    clearcoatRoughness: 0.32,
  }),
  material('led-red', '红色 LED 环氧透镜', 'glass', '#d8241a', 0, 0.12, {
    opacity: 0.88,
    clearcoat: 1,
    clearcoatRoughness: 0.08,
    emissive: '#ff2a1a',
    emissiveIntensity: 0.15,
  }),
  material('emissive-red', '红色发光指示', 'glass', '#ff3b30', 0, 0.2, {
    emissive: '#ff2a1a',
    emissiveIntensity: 1.8,
  }),
  material('emissive-green', '绿色发光指示', 'glass', '#34d36b', 0, 0.2, {
    emissive: '#19d15a',
    emissiveIntensity: 1.6,
  }),
  material('emissive-blue', '蓝色发光指示', 'glass', '#4d8cff', 0, 0.2, {
    emissive: '#1c5fff',
    emissiveIntensity: 1.5,
  }),
  material('lcd-dark', '仪表深色面板', 'glass', '#142326', 0.05, 0.2, {
    clearcoat: 0.9,
    clearcoatRoughness: 0.08,
  }),
  material('display-text', '仪表发光字符', 'glass', '#7de0d0', 0, 0.4, {
    emissive: '#58c8bb',
    emissiveIntensity: 1.1,
  }),
  material('table-laminate', '实验台耐磨台面', 'lacquer', '#d6d2c8', 0, 0.64, { texture: 'matte' }),
  material('power-red', '红色接线端子护套', 'plastic', '#c62e27', 0, 0.44 ),
  material('power-black', '黑色接线端子护套', 'plastic', '#1f2226', 0, 0.48 ),
  material('power-green', '绿色接地端子护套', 'plastic', '#2f8a4a', 0, 0.48 ),
]

export const materialById: Record<string, MaterialSpec> = Object.fromEntries(
  materials.map((item) => [item.id, item]),
)
