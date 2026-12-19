import type { DisplayTierSpec } from '../src/types'

export const displayTiers: DisplayTierSpec[] = [
  {
    id: 'low',
    detail: 'low',
    shadows: false,
    maxTextureSize: 512,
    pixelRatioCap: 1,
    labelDensity: 'essential',
    maxLodTriangles: 12000,
    description: '集显机房最低画质：保留板形、轮轴、探头、极性与指示灯，关闭接触阴影与细微标识。',
  },
  {
    id: 'medium',
    detail: 'medium',
    shadows: true,
    maxTextureSize: 1024,
    pixelRatioCap: 1.5,
    labelDensity: 'standard',
    maxLodTriangles: 45000,
    description: '标准画质：保留芯片、接插件、主要丝印与接触阴影，适配普通机房集显 PC。',
  },
  {
    id: 'high',
    detail: 'high',
    shadows: true,
    maxTextureSize: 2048,
    pixelRatioCap: 2,
    labelDensity: 'all',
    maxLodTriangles: 120000,
    description: '高画质：显示完整引脚丝印、刻度、色环、元件标识与柔和接触阴影。',
  },
]

export const displayConfig = {
  assetId: 'display-config',
  version: '1.0.0',
  source: 'assets/materials/display.ts#displayConfig',
  tiers: displayTiers,
  materialLibrary: 'assets/materials/materials.ts#materials',
  visualLibrary: 'assets/materials/visuals.ts#visualModels',
  policy: {
    computeIndependence: 'LOD 与画质切换仅调整可见几何和标识，端口、碰撞体、采样与求解模型不变。',
    labelOcclusion: '悬停标注避让相邻引脚与当前选中对象。',
    indicatorState: '指示灯颜色与亮度由仿真帧中的绑定信号驱动，切换 LOD 不清除状态。',
  },
} as const
