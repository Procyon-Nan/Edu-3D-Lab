import type { DeviceDefinition } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import { param } from '../src/device'

export const lineTrackMat: DeviceDefinition = {
  ref: deviceRef('line-track-mat'),
  ports: [],
  parts: [],
  visuals: [visualRef('line-track-mat')],
  parameters: {
    matLengthM: param(2.0, 'm'),
    matWidthM: param(1.2, 'm'),
    matThicknessM: param(0.002, 'm'),
    lineWidthM: param(0.018, 'm'),
    straightLengthM: param(0.8, 'm'),
    arcRadiusM: param(0.28, 'm'),
    surfaceReflectance: param(0.85),
    lineReflectance: param(0.08),
    startX: param(-0.4, 'm'),
    startZ: param(0.28, 'm'),
    startHeadingRad: param(Math.PI / 2, 'rad'),
    centerlineLengthM: param(1.6 + 2 * Math.PI * 0.28, 'm'),
    massKg: param(0.8, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'line-track',
    mechanical: 'line-track',
  }),
  annotations: [
    { partPath: [], text: '2.0 × 1.2 m 浅灰赛道垫，黑色 18 mm 宽闭合跑道线：两条 0.8 m 直线（z=±0.28 m）与半径 0.28 m 的两端半圆组成。' },
    { partPath: [], text: '表面反射率约 0.85，黑线反射率约 0.08；机器人起点位于 (-0.4, 0, 0.28) m，沿 +X 方向出发。' },
  ],
}
