import type { DeviceDefinition } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import { param } from '../src/device'
import { breadboardPorts } from '../src/breadboard'

export const breadboard830: DeviceDefinition = {
  ref: deviceRef('breadboard-830'),
  ports: breadboardPorts(),
  parts: [],
  visuals: [visualRef('breadboard-830')],
  parameters: {
    widthMm: param(165, 'mm'),
    depthMm: param(55, 'mm'),
    heightMm: param(8.5, 'mm'),
    pitchMm: param(2.54, 'mm'),
    columns: param(63, 'count'),
    terminalRowsPerHalf: param(5, 'count'),
    powerRails: param(4, 'count'),
    holesPerRail: param(50, 'count'),
    totalTiePoints: param(830, 'count'),
    contactResistanceOhm: param(0.02, 'Ω'),
    currentRatingA: param(1, 'A'),
    massKg: param(0.1, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'breadboard',
    electrical: 'breadboard',
    mechanical: 'breadboard',
  }),
  annotations: [
    { partPath: [], text: '830 孔面包板：中央凹槽两侧各 5 行（a–e 与 f–j），每列同侧 5 孔内部导通；63 列间距 2.54 mm。' },
    { partPath: [], text: '上下各两条电源母线（顶正/顶负、底正/底负），每条 50 孔，在第 25 与 26 孔之间分为左右两段独立导通组。' },
    { partPath: [], text: '端点命名：端接区为 a1–j63；电源母线为 rail-top-pos-1..50、rail-top-neg-1..50、rail-bottom-pos-1..50、rail-bottom-neg-1..50。' },
  ],
}
