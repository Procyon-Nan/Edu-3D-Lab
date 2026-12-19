import type { DeviceDefinition, PortSpec, Vec3 } from '@edu/contracts'
import { buildDepthModels } from '../src/modelHelpers'
import { deviceRef, visualRef } from '../src/refs'
import { elec, param } from '../src/device'
import { pose } from '../src/pose'

export const DIP_PITCH_M = 0.00254
export const DIP_ROW_SPACING_M = 0.00762
export const DIP_BODY_WIDTH_M = 0.00635
export const DIP_BODY_HEIGHT_M = 0.0033
export const DIP_BODY_STANDOFF_M = 0.0016
export const DIP_NOTCH_WIDTH_M = 0.0016
export const DIP_NOTCH_DEPTH_M = 0.0012

export function dipBodyLengthM(pinCount: number): number {
  return pinCount === 8 ? 0.0094 : 0.0193
}

/** DIP 引脚中心坐标：缺口位于局部 -Z 端，pin 1 在左上方，逆时针编号。 */
export function dipPinPosition(pinCount: number, pin: number): Vec3 {
  const perSide = pinCount / 2
  if (pin <= perSide) {
    return [-DIP_ROW_SPACING_M / 2, 0, (pin - 1 - (perSide - 1) / 2) * DIP_PITCH_M]
  }
  const index = pin - perSide - 1
  return [DIP_ROW_SPACING_M / 2, 0, ((perSide - 1) / 2 - index) * DIP_PITCH_M]
}

function dipPort(pinCount: number, pin: number, id: string, direction: PortSpec['direction']): PortSpec {
  return elec(id, pose(dipPinPosition(pinCount, pin)), direction)
}

function dipParameters(
  pinCount: number,
  bodyLengthM: number,
  massKg: number,
): DeviceDefinition['parameters'] {
  return {
    pinCount: param(pinCount, 'count'),
    leadPitchM: param(DIP_PITCH_M, 'm'),
    rowSpacingM: param(DIP_ROW_SPACING_M, 'm'),
    bodyLengthM: param(bodyLengthM, 'm'),
    bodyWidthM: param(DIP_BODY_WIDTH_M, 'm'),
    bodyHeightM: param(DIP_BODY_HEIGHT_M, 'm'),
    massKg: param(massKg, 'kg'),
  }
}

export const diode: DeviceDefinition = {
  ref: deviceRef('diode'),
  ports: [
    elec('anode', pose([-0.00508, 0, 0]), 'in'),
    elec('cathode', pose([0.00508, 0, 0]), 'out'),
  ],
  parts: [],
  visuals: [visualRef('diode')],
  parameters: {
    forwardVoltageV: param(0.65, 'V'),
    seriesResistanceOhm: param(2, 'Ω'),
    offResistanceOhm: param(1e9, 'Ω'),
    leadPitchM: param(0.01016, 'm'),
    bodyLengthM: param(0.004, 'm'),
    bodyDiameterM: param(0.0025, 'm'),
    massKg: param(0.0004, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'diode',
    electrical: 'diode',
  }),
  annotations: [
    { partPath: [], text: '小信号硅二极管：适用于整流、钳位和开关实验。' },
    { partPath: [], text: '色环标出阴极 cathode，另一端为阳极 anode。正向电流从阳极流向阴极。' },
    { partPath: [], text: '正向压降达到 0.65 V 后按 2 Ω 串联电阻计算，反向关断电阻为 1 GΩ。' },
  ],
}

export const npn: DeviceDefinition = {
  ref: deviceRef('npn'),
  ports: [
    elec('B', pose([-0.00254, 0, 0]), 'in'),
    elec('C', pose([0, 0, 0]), 'in'),
    elec('E', pose([0.00254, 0, 0]), 'out'),
  ],
  parts: [],
  visuals: [visualRef('npn')],
  parameters: {
    currentGain: param(100, 'ratio'),
    baseEmitterVoltageV: param(0.7, 'V'),
    saturationVoltageV: param(0.2, 'V'),
    baseResistanceOhm: param(50, 'Ω'),
    leadPitchM: param(0.00254, 'm'),
    bodyWidthM: param(0.0032, 'm'),
    bodyHeightM: param(0.0048, 'm'),
    bodyDepthM: param(0.0042, 'm'),
    massKg: param(0.0002, 'kg'),
  },
  models: buildDepthModels({
    behavior: 'npn',
    electrical: 'npn',
  }),
  annotations: [
    { partPath: [], text: 'NPN 三极管：TO-92 平面封装，平面一侧印有 BCE 引脚顺序与 NPN 标识。' },
    { partPath: [], text: '面向平面，左起依次为基极 B、集电极 C、发射极 E。支路电流取流入集电极的方向。' },
    { partPath: [], text: '改变基极电流，观察截止、放大和饱和三个工作区。默认电流增益 100，基极发射极压降 0.7 V，饱和压降 0.2 V。' },
  ],
}

export const opamp: DeviceDefinition = {
  ref: deviceRef('opamp'),
  ports: [
    dipPort(8, 3, 'IN+', 'in'),
    dipPort(8, 2, 'IN-', 'in'),
    dipPort(8, 6, 'OUT', 'out'),
    dipPort(8, 7, 'V+', 'in'),
    dipPort(8, 4, 'V-', 'in'),
  ],
  parts: [],
  visuals: [visualRef('opamp')],
  parameters: {
    openLoopGain: param(100000, 'V/V'),
    outputResistanceOhm: param(10, 'Ω'),
    ...dipParameters(8, dipBodyLengthM(8), 0.0005),
  },
  models: buildDepthModels({
    behavior: 'opamp',
    electrical: 'opamp',
  }),
  annotations: [
    { partPath: [], text: '运算放大器：IN+ 为同相输入，IN− 为反相输入，OUT 为输出。支路电流取流出 OUT 的方向。' },
    { partPath: [], text: '开环增益为 100000，输出电阻为 10 Ω。输出电压受正负电源轨限幅。' },
    { partPath: [], text: '基础档内置 ±12 V 电源。标准档和进阶档将 V+ 接正电源、V− 接负电源。' },
  ],
}

const logicChipNotes = [
  { partPath: [], text: '基础档内置 3.3 V 电源。标准档和进阶档将 VCC 接电源正端、GND 接地。' },
  { partPath: [], text: '输入阈值为供电电压的一半，默认输出电阻为 25 Ω。可用逻辑分析仪同时观察输入与输出。' },
]

export const logicGate: DeviceDefinition = {
  ref: deviceRef('logic-gate'),
  ports: [
    dipPort(14, 1, 'A', 'in'),
    dipPort(14, 2, 'B', 'in'),
    dipPort(14, 3, 'Y', 'out'),
    dipPort(14, 14, 'VCC', 'in'),
    dipPort(14, 7, 'GND', 'passive'),
  ],
  parts: [],
  visuals: [visualRef('logic-gate')],
  parameters: {
    gate: {
      value: 'and',
      options: [
        { value: 'and', label: '与门 AND' },
        { value: 'or', label: '或门 OR' },
        { value: 'not', label: '非门 NOT' },
        { value: 'nand', label: '与非门 NAND' },
        { value: 'nor', label: '或非门 NOR' },
        { value: 'xor', label: '异或门 XOR' },
        { value: 'xnor', label: '同或门 XNOR' },
      ],
    },
    outputResistanceOhm: param(25, 'Ω'),
    ...dipParameters(14, dipBodyLengthM(14), 0.001),
  },
  models: buildDepthModels({
    behavior: 'logic-gate',
    electrical: 'logic-gate',
  }),
  annotations: [
    { partPath: [], text: '逻辑门：DIP-14 封装，带缺口与 1 脚圆点，引脚间距 2.54 mm。A、B 为输入，Y 为输出，VCC 接正电源、GND 接地。' },
    { partPath: [], text: '在控制参数中切换七种逻辑门。非门只用输入 A，B 可留空。' },
    ...logicChipNotes,
  ],
}

export const dFlipFlop: DeviceDefinition = {
  ref: deviceRef('d-flip-flop'),
  ports: [
    dipPort(14, 2, 'D', 'in'),
    dipPort(14, 3, 'CLK', 'in'),
    dipPort(14, 5, 'Q', 'out'),
    dipPort(14, 6, 'QN', 'out'),
    dipPort(14, 14, 'VCC', 'in'),
    dipPort(14, 7, 'GND', 'passive'),
  ],
  parts: [],
  visuals: [visualRef('d-flip-flop')],
  parameters: {
    initialQ: param(false),
    outputResistanceOhm: param(25, 'Ω'),
    ...dipParameters(14, dipBodyLengthM(14), 0.001),
  },
  models: buildDepthModels({
    behavior: 'd-flip-flop',
    electrical: 'd-flip-flop',
  }),
  annotations: [
    { partPath: [], text: 'D 触发器：DIP-14 封装，带缺口与 1 脚圆点，引脚间距 2.54 mm。D 为数据输入，CLK 为时钟输入，Q 与 QN 为互补输出，VCC 接正电源、GND 接地。' },
    { partPath: [], text: 'CLK 上升沿锁存 D 到 Q，QN 输出 Q 的反相。默认上电时 Q 为低电平，QN 为高电平。' },
    ...logicChipNotes,
  ],
}

export const counter2Bit: DeviceDefinition = {
  ref: deviceRef('counter-2bit'),
  ports: [
    dipPort(14, 1, 'CLK', 'in'),
    dipPort(14, 2, 'RST', 'in'),
    dipPort(14, 3, 'Q0', 'out'),
    dipPort(14, 4, 'Q1', 'out'),
    dipPort(14, 14, 'VCC', 'in'),
    dipPort(14, 7, 'GND', 'passive'),
  ],
  parts: [],
  visuals: [visualRef('counter-2bit')],
  parameters: {
    outputResistanceOhm: param(25, 'Ω'),
    ...dipParameters(14, dipBodyLengthM(14), 0.001),
  },
  models: buildDepthModels({
    behavior: 'counter-2bit',
    electrical: 'counter-2bit',
  }),
  annotations: [
    { partPath: [], text: '二位二进制计数器：DIP-14 封装，带缺口与 1 脚圆点，引脚间距 2.54 mm。CLK 为上升沿时钟输入，RST 为高电平异步复位输入，Q0 为低位输出、Q1 为高位输出，VCC 接正电源、GND 接地。' },
    { partPath: [], text: '每个 CLK 上升沿计数加一，按 00→01→10→11→00 循环。RST 高电平时异步复位为 00，初始输出 Q1Q0=00。' },
    ...logicChipNotes,
  ],
}

export const decoder2To4: DeviceDefinition = {
  ref: deviceRef('decoder-2to4'),
  ports: [
    dipPort(14, 1, 'A0', 'in'),
    dipPort(14, 2, 'A1', 'in'),
    dipPort(14, 3, 'Y0', 'out'),
    dipPort(14, 4, 'Y1', 'out'),
    dipPort(14, 5, 'Y2', 'out'),
    dipPort(14, 6, 'Y3', 'out'),
    dipPort(14, 14, 'VCC', 'in'),
    dipPort(14, 7, 'GND', 'passive'),
  ],
  parts: [],
  visuals: [visualRef('decoder-2to4')],
  parameters: {
    outputResistanceOhm: param(25, 'Ω'),
    ...dipParameters(14, dipBodyLengthM(14), 0.001),
  },
  models: buildDepthModels({
    behavior: 'decoder-2to4',
    electrical: 'decoder-2to4',
  }),
  annotations: [
    { partPath: [], text: '二转四译码器：DIP-14 封装，带缺口与 1 脚圆点，引脚间距 2.54 mm。A0 为地址低位、A1 为地址高位，Y0–Y3 为四路输出，VCC 接正电源、GND 接地。' },
    { partPath: [], text: '地址 A1A0 为 00、01、10、11 时分别选中 Y0、Y1、Y2、Y3，选中一路输出高电平，其余三路输出低电平。' },
    ...logicChipNotes,
  ],
}
