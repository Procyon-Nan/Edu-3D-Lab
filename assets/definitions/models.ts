import type { AssetRef, Depth, Vec3 } from '@edu/contracts'
import type {
  BehaviorModelSpec,
  BreadboardNetSpec,
  ElectricalModelSpec,
  MechanicalJointSpec,
  MechanicalModelSpec,
  ModelAsset,
  TerminalSpec,
} from '../src/types'
import { assetRef, modelAssetId } from '../src/refs'
import { breadboardNets, breadboardPorts } from '../src/breadboard'
import { ESP32_PIN_DEFINITIONS } from '../src/esp32Pins'
import { pose } from '../src/pose'

const DEPTHS: Depth[] = ['basic', 'standard', 'advanced']
const deg = (value: number) => (value * Math.PI) / 180

export const behaviors: Array<ModelAsset<BehaviorModelSpec>> = []
export const electricals: Array<ModelAsset<ElectricalModelSpec>> = []
export const mechanicals: Array<ModelAsset<MechanicalModelSpec>> = []

type BehaviorBody = Omit<BehaviorModelSpec, 'assetId' | 'depth'>
type ElectricalBody = Omit<ElectricalModelSpec, 'assetId' | 'depth'>
type MechanicalBody = Omit<MechanicalModelSpec, 'assetId' | 'depth'>

function addBehavior(family: string, make: (depth: Depth) => BehaviorBody): void {
  for (const depth of DEPTHS) {
    const body = make(depth)
    behaviors.push({
      assetId: modelAssetId('behavior', family, depth),
      depth,
      family,
      kind: 'behavior',
      payload: { ...body, assetId: modelAssetId('behavior', family, depth), depth },
      source: `assets/definitions/models.ts#behavior-${family}-${depth}`,
    })
  }
}

function addElectrical(family: string, make: (depth: Depth) => ElectricalBody): void {
  for (const depth of DEPTHS) {
    const body = make(depth)
    electricals.push({
      assetId: modelAssetId('electrical', family, depth),
      depth,
      family,
      kind: 'electrical',
      payload: { ...body, assetId: modelAssetId('electrical', family, depth), depth },
      source: `assets/definitions/models.ts#electrical-${family}-${depth}`,
    })
  }
}

function addMechanical(family: string, make: (depth: Depth) => MechanicalBody): void {
  for (const depth of DEPTHS) {
    const body = make(depth)
    mechanicals.push({
      assetId: modelAssetId('mechanical', family, depth),
      depth,
      family,
      kind: 'mechanical',
      payload: { ...body, assetId: modelAssetId('mechanical', family, depth), depth },
      source: `assets/definitions/models.ts#mechanical-${family}-${depth}`,
    })
  }
}

function terminal(
  portId: string,
  role: TerminalSpec['role'],
  extra: Partial<Omit<TerminalSpec, 'portId' | 'role'>> = {},
): TerminalSpec {
  const item: TerminalSpec = { portId, role }
  if (extra.polarity) item.polarity = extra.polarity
  if (extra.nominalVoltageV !== undefined) item.nominalVoltageV = extra.nominalVoltageV
  if (extra.description) item.description = extra.description
  return item
}

function jointSpec(
  id: string,
  kind: MechanicalJointSpec['kind'],
  bodyA: string,
  bodyB: string,
  axis: Vec3,
  anchor: Vec3,
  extra: Partial<Omit<MechanicalJointSpec, 'id' | 'kind' | 'bodyA' | 'bodyB' | 'axis' | 'anchor'>> = {},
): MechanicalJointSpec {
  const joint: MechanicalJointSpec = { id, kind, bodyA, bodyB, axis, anchor }
  if (extra.portA) joint.portA = extra.portA
  if (extra.portB) joint.portB = extra.portB
  if (extra.limits) joint.limits = extra.limits
  if (extra.maxEffortN !== undefined) joint.maxEffortN = extra.maxEffortN
  if (extra.damping !== undefined) joint.damping = extra.damping
  return joint
}

/* ---------------------------------- ESP32 ---------------------------------- */

const esp32Terminals: TerminalSpec[] = ESP32_PIN_DEFINITIONS.map((pin) => {
  if (pin.kind === 'power') return terminal(pin.id, 'power-positive', { polarity: 'positive' })
  if (pin.kind === 'ground') return terminal(pin.id, 'ground', { polarity: 'negative' })
  if (pin.kind === 'enable') return terminal(pin.id, 'signal', { description: '芯片复位使能输入' })
  return terminal(pin.id, 'signal', {
    polarity: 'bidirectional',
    description: `${pin.label} ${pin.capabilities.note ?? '通用输入输出'}`,
  })
})

const esp32PinMap = Object.fromEntries(
  ESP32_PIN_DEFINITIONS.map((pin) => [pin.id, { label: pin.label, ...pin.capabilities }]),
)

addBehavior('esp32', (depth) => ({
  name: 'esp32-devkit-gpio',
  model: {
    basic: 'board-gpio-basic',
    standard: 'board-gpio-peripherals',
    advanced: 'board-gpio-timed-peripherals',
  }[depth],
  kind: 'board',
  inputs: ['program.pinRead', 'program.adcRead', 'program.i2cTransfer', 'program.spiTransfer'],
  outputs: ['pin.levelV', 'pwm.duty', 'i2c.response', 'serial.text'],
  data: {
    hardware: 'ESP32-DevKitC V4',
    module: 'ESP32-WROOM-32',
    languages: ['blocks', 'micropython', 'arduino'],
    gpioLogicV: 3.3,
    maxGpioVoltageV: 3.3,
    strappingPins: ['IO0', 'IO2', 'IO5', 'IO12', 'IO15'],
    inputOnlyPins: ['IO34', 'IO35', 'IO36', 'IO39'],
    defaultI2c: { sda: 'IO21', scl: 'IO22' },
    defaultSpi: { mosi: 'IO23', miso: 'IO19', sck: 'IO18', cs: 'IO5' },
    defaultUart: { uart0: { tx: 'IO1', rx: 'IO3' }, uart2: { tx: 'IO17', rx: 'IO16' } },
    simulation:
      {
        basic: { mode: 'digital-io-and-pwm-basic', adcMode: 'threshold', pwmResolutionBits: 10, timerTickUs: 1000 },
        standard: { mode: 'adc-pwm-peripherals', adcResolutionBits: 12, pwmResolutionBits: 16, pwmDefaultFrequencyHz: 1000, i2cClockHz: 100000 },
        advanced: {
              mode: 'timed-interrupt-peripherals',
              cpuMHz: 240,
              adcResolutionBits: 12,
              pwmResolutionBits: 16,
              pwmDefaultFrequencyHz: 1000,
              pwmChannels: 16,
              interrupts: ['gpio-edge', 'timer', 'i2c', 'uart'],
              dma: true,
            },
      }[depth],
  },
}))

addElectrical('esp32', (depth) => ({
  name: 'esp32-devkit-electrical',
  model: { basic: 'esp32-ideal-io', standard: 'esp32-adc-pwm', advanced: 'esp32-timed-peripherals' }[depth],
  kind: 'board',
  terminals: esp32Terminals,
  parameters: {
    ioVoltageV: 3.3,
    usbInputV: 5,
    minUsbInputV: 4.75,
    maxUsbInputV: 5.5,
    flashSizeMB: 4,
    crystalMHz: 40,
    adcResolutionBits: 12,
    pwmResolutionBits: 16,
    max3v3RailCurrentMa: 600,
  },
  data: {
    pinMap: esp32PinMap,
    adc: { resolutionBits: 12, channels: { ADC1: 8, ADC2: 10 }, attenuationDbOptions: [0, 2.5, 6, 11], inputOnlyPins: ['IO34', 'IO35', 'IO36', 'IO39'] },
    pwm: { controller: 'LEDC', channels: 16, resolutionBits: 16, frequencyRangeHz: [1, 40000] },
    buses: { i2c: { defaultSda: 'IO21', defaultScl: 'IO22' }, spi: { mosi: 'IO23', miso: 'IO19', sck: 'IO18', cs: 'IO5' }, uart: { uart0: ['IO1', 'IO3'], uart2: ['IO17', 'IO16'] } },
    usbUart: { bridge: 'CP2102N', port: 'usb' },
    depthMode:
      {
        basic: 'ideal-3v3-logic',
        standard: 'quantized-adc-and-pwm',
        advanced: 'quantized-adc-pwm-with-edge-timing',
      }[depth],
  },
}))

function esp32Colliders(depth: Depth): MechanicalModelSpec['colliders'] {
  const shapes: MechanicalModelSpec['colliders'] = [
    { id: 'board', shape: { kind: 'box', size: [0.028, 0.0016, 0.0544] }, local: pose([0, -0.0008, 0]) },
  ]
  if (depth === 'basic') return shapes
  shapes.push(
    { id: 'header-left', shape: { kind: 'box', size: [0.00254, 0.0085, 0.04826] }, local: pose([-0.0127, 0.00425, 0]) },
    { id: 'header-right', shape: { kind: 'box', size: [0.00254, 0.0085, 0.04826] }, local: pose([0.0127, 0.00425, 0]) },
  )
  if (depth === 'advanced') {
    shapes.push(
      { id: 'wroom-shield', shape: { kind: 'box', size: [0.014, 0.0036, 0.0165] }, local: pose([0, 0.0044, -0.0115]) },
      { id: 'usb', shape: { kind: 'box', size: [0.008, 0.0032, 0.006] }, local: pose([0, 0.0016, 0.0272]) },
    )
  }
  return shapes
}

addMechanical('esp32', (depth) => ({
  name: 'esp32-devkit-board-body',
  model: 'esp32-devkit-rigid-board',
  kind: 'board',
  massKg: 0.01,
  static: false,
  centerOfMass: [0, 0.003, 0],
  inertiaKgm2: [3.2e-6, 6.8e-6, 2.5e-6],
  materialProperties: { friction: 0.55, restitution: 0.05 },
  colliders: esp32Colliders(depth),
  joints: [],
  data: { mountPort: 'mount', mountPlaneSizeM: [0.026, 0.05] },
}))

/* -------------------------------- Breadboard ------------------------------- */

const breadboardPortsList = breadboardPorts()
const breadboardNetsList: BreadboardNetSpec[] = breadboardNets()

addBehavior('breadboard', (depth) => ({
  name: 'breadboard-tiepoint-grid',
  model: {
    basic: 'breadboard-continuity',
    standard: 'breadboard-contact-network',
    advanced: 'breadboard-parasitic-network',
  }[depth],
  kind: 'breadboard',
  inputs: ['lead.insert', 'lead.remove'],
  outputs: ['net.continuity'],
  data: {
    columns: 63,
    terminalRowsPerHalf: 5,
    powerRails: 4,
    holesPerRail: 50,
    pitchM: 0.00254,
    portCount: breadboardPortsList.length,
    netCount: breadboardNetsList.length,
    contactResistanceOhm: depth === 'basic' ? 0 : 0.02,
    maxCurrentPerContactA: 1,
    powerRailSplitAt: 25,
  },
}))

addElectrical('breadboard', (depth) => ({
  name: 'breadboard-electrical-network',
  model: {
    basic: 'breadboard-tie-nets',
    standard: 'breadboard-resistive-nets',
    advanced: 'breadboard-resistive-parasitic-nets',
  }[depth],
  kind: 'breadboard',
  terminals: breadboardPortsList.map((port) => terminal(port.id, 'passive')),
  parameters: {
    pitchM: 0.00254,
    contactResistanceOhm: 0.02,
    currentRatingA: 1,
    terminalColumns: 63,
    railHoles: 50,
  },
  data: {
    nets: breadboardNetsList,
    terminalGroupsPerColumn: 2,
    railSplit: { halfLengthHoles: 25 },
    parasiticCapacitanceF: depth === 'advanced' ? 2.5e-12 : 0,
    depthMode: {
      basic: 'ideal-short-groups',
      standard: 'series-contact-resistance',
      advanced: 'contact-resistance-and-parasitic',
    }[depth],
  },
}))

addMechanical('breadboard', () => ({
  name: 'breadboard-body',
  model: 'breadboard-static-slab',
  kind: 'static-body',
  massKg: 0.1,
  static: true,
  centerOfMass: [0, -0.00425, 0],
  materialProperties: { friction: 0.6, restitution: 0.05 },
  colliders: [{ id: 'body', shape: { kind: 'box', size: [0.165, 0.0085, 0.055] }, local: pose([0, -0.00425, 0]) }],
  joints: [],
  data: { topSurfaceLocalY: 0 },
}))

/* --------------------------------- Resistor -------------------------------- */

addBehavior('resistor', (depth) => ({
  name: 'resistor-passive',
  model: { basic: 'resistor-continuity', standard: 'resistor-ohm', advanced: 'resistor-ohm-thermal' }[depth],
  kind: 'passive',
  inputs: ['voltage.node1ToNode2V'],
  outputs: ['currentA', 'powerW'],
  data: {
    propagation: 'instantaneous',
    resistanceSource: 'device.parameters.resistanceOhm',
    toleranceSource: 'device.parameters.tolerancePercent',
    powerRatingSource: 'device.parameters.powerW',
    depthMode: depth,
  },
}))

addElectrical('resistor', (depth) => ({
  name: 'resistor-electrical',
  model: { basic: 'resistor-basic', standard: 'resistor-linear', advanced: 'resistor-linear-thermal' }[depth],
  kind: 'resistor',
  terminals: [terminal('node1', 'passive'), terminal('node2', 'passive')],
  parameters: {
    resistanceSource: 'device.parameters.resistanceOhm',
    toleranceSource: 'device.parameters.tolerancePercent',
    powerRatingW: 0.25,
    tempCoeffPpmPerK: 100,
  },
  data:
    {
      basic: { mode: 'continuity-with-resistance', conductanceS: '1 / device.parameters.resistanceOhm', voltageDrop: 'I * R' },
      standard: { mode: 'linear-resistor', equation: 'I = (V1 - V2) / R', resistanceKey: 'device.parameters.resistanceOhm' },
      advanced: {
            mode: 'linear-resistor-thermal',
            equation: 'R(T) = R25 * (1 + tempCoeffPpmPerK * 1e-6 * (T - 298.15))',
            thermalResistanceKPerW: 200,
            maxPowerW: 0.25,
          },
    }[depth],
}))

/* --------------------------------- Capacitor -------------------------------- */

addBehavior('capacitor', (depth) => ({
  name: 'capacitor-energy-storage',
  model: {
    basic: 'capacitor-charge-intro',
    standard: 'capacitor-linear-transient',
    advanced: 'capacitor-linear-transient-adaptive',
  }[depth],
  kind: 'capacitor',
  inputs: ['voltage.node1ToNode2V'],
  outputs: ['currentA', 'voltage.node1ToNode2V', 'chargeC', 'energyJ'],
  data: {
    propagation: 'dynamic',
    polarity: 'non-polarized',
    capacitanceSource: 'device.parameters.capacitanceF',
    initialVoltageSource: 'device.parameters.initialVoltageV',
    constitutiveLaw: 'i = C * dv/dt',
    depthMode: {
      basic: { mode: 'open-terminal-intro', capacitanceSource: 'device.parameters.capacitanceF' },
      standard: { mode: 'ideal-capacitor-transient', integration: 'trapezoidal' },
      advanced: { mode: 'ideal-capacitor-adaptive-transient', integration: 'trapezoidal-adaptive-substep' },
    }[depth],
  },
}))

addElectrical('capacitor', (depth) => ({
  name: 'capacitor-two-terminal',
  model: {
    basic: 'capacitor-open-basic',
    standard: 'capacitor-linear',
    advanced: 'capacitor-linear-transient',
  }[depth],
  kind: 'capacitor',
  terminals: [terminal('node1', 'passive'), terminal('node2', 'passive')],
  parameters: {
    capacitanceSource: 'device.parameters.capacitanceF',
    initialVoltageSource: 'device.parameters.initialVoltageV',
    capacitanceRangeF: [1e-9, 0.1],
    polarity: 'non-polarized',
  },
  data: {
    modelFamily: 'non-polarized film box capacitor',
    terminals: ['node1', 'node2'],
    depthMode: {
      basic: { mode: 'open-terminal', chargeStorage: false },
      standard: { mode: 'linear-capacitor', stateVSource: 'device.parameters.initialVoltageV' },
      advanced: { mode: 'linear-capacitor-transient', stateVSource: 'device.parameters.initialVoltageV' },
    }[depth],
  },
}))

addMechanical('capacitor', () => ({
  name: 'capacitor-film-box-body',
  model: 'film-box-capacitor-rigid-body',
  kind: 'rigid-body',
  massKg: 0.003,
  static: false,
  centerOfMass: [0, 0, 0],
  inertiaKgm2: [1.36e-8, 2.384e-8, 2.176e-8],
  materialProperties: { friction: 0.5, restitution: 0.05 },
  colliders: [
    {
      id: 'body',
      shape: { kind: 'box', size: [0.008, 0.0048, 0.0056] },
      local: pose([0, 0, 0]),
    },
  ],
  joints: [],
  data: {
    leadPitchM: 0.01016,
    bodySizeM: [0.008, 0.0048, 0.0056],
    polarity: 'non-polarized',
  },
}))

/* --------------------------------- Inductor --------------------------------- */

addBehavior('inductor', (depth) => ({
  name: 'inductor-magnetic-storage',
  model: {
    basic: 'inductor-continuity-intro',
    standard: 'inductor-linear-transient',
    advanced: 'inductor-linear-transient-adaptive',
  }[depth],
  kind: 'inductor',
  inputs: ['voltage.node1ToNode2V'],
  outputs: ['currentA', 'voltage.node1ToNode2V', 'fluxLinkageWb', 'energyJ'],
  data: {
    propagation: 'dynamic',
    polarity: 'non-polarized',
    inductanceSource: 'device.parameters.inductanceH',
    initialCurrentSource: 'device.parameters.initialCurrentA',
    constitutiveLaw: 'v = L * di/dt',
    depthMode: {
      basic: { mode: 'open-terminal-intro', inductanceSource: 'device.parameters.inductanceH' },
      standard: { mode: 'ideal-inductor-transient', integration: 'trapezoidal' },
      advanced: { mode: 'ideal-inductor-adaptive-transient', integration: 'trapezoidal-adaptive-substep' },
    }[depth],
  },
}))

addElectrical('inductor', (depth) => ({
  name: 'inductor-two-terminal',
  model: {
    basic: 'inductor-open-basic',
    standard: 'inductor-linear',
    advanced: 'inductor-linear-transient',
  }[depth],
  kind: 'inductor',
  terminals: [terminal('node1', 'passive'), terminal('node2', 'passive')],
  parameters: {
    inductanceSource: 'device.parameters.inductanceH',
    initialCurrentSource: 'device.parameters.initialCurrentA',
  },
  data: {
    modelFamily: 'axial copper-wire inductor with ferrite core',
    terminals: ['node1', 'node2'],
    depthMode: {
      basic: { mode: 'open-terminal', magneticStorage: false },
      standard: { mode: 'linear-inductor', stateISource: 'device.parameters.initialCurrentA' },
      advanced: { mode: 'linear-inductor-transient', stateISource: 'device.parameters.initialCurrentA' },
    }[depth],
  },
}))

addMechanical('inductor', () => ({
  name: 'inductor-axial-coil-body',
  model: 'axial-inductor-rigid-body',
  kind: 'rigid-body',
  massKg: 0.002,
  static: false,
  centerOfMass: [0, 0, 0],
  inertiaKgm2: [4.3e-9, 9.4e-9, 9.4e-9],
  materialProperties: { friction: 0.5, restitution: 0.05 },
  colliders: [
    {
      id: 'coil',
      shape: { kind: 'cylinder', radius: 0.00207, height: 0.0066, axis: 'x' },
      local: pose([0, 0, 0]),
    },
  ],
  joints: [],
  data: {
    leadPitchM: 0.01016,
    bodyLengthM: 0.0066,
    coilDiameterM: 0.00414,
  },
}))

/* ---------------------------------- Switch ---------------------------------- */

addBehavior('switch', (depth) => ({
  name: 'spst-toggle-switch',
  model: {
    basic: 'switch-continuity-basic',
    standard: 'switch-on-resistance',
    advanced: 'switch-on-resistance-transient',
  }[depth],
  kind: 'switch',
  inputs: ['closed'],
  outputs: ['closed', 'conductanceS'],
  data: {
    topology: 'single-pole-single-throw',
    closedSource: 'device.parameters.closed or initial.deviceState.closed',
    onResistanceSource: 'device.parameters.onResistanceOhm',
    handleAxisLocal: [0, 0, 1],
    handleAngleOpenRad: Math.PI / 8,
    handleAngleClosedRad: -Math.PI / 8,
    depthMode: {
      basic: { mode: 'ideal-continuity' },
      standard: { mode: 'resistive-contact', onResistanceSource: 'device.parameters.onResistanceOhm' },
      advanced: { mode: 'resistive-contact-dynamic', onResistanceSource: 'device.parameters.onResistanceOhm' },
    }[depth],
  },
}))

addElectrical('switch', (depth) => ({
  name: 'spst-switch-electrical',
  model: {
    basic: 'switch-ideal-contact',
    standard: 'switch-resistive-contact',
    advanced: 'switch-resistive-contact-transient',
  }[depth],
  kind: 'switch',
  terminals: [terminal('node1', 'passive'), terminal('node2', 'passive')],
  parameters: {
    closedSource: 'device.parameters.closed',
    onResistanceSource: 'device.parameters.onResistanceOhm',
    contactResistanceOhm: 0.01,
  },
  data: {
    topology: 'single-pole-single-throw',
    terminals: ['node1', 'node2'],
    closedDefault: false,
    onResistanceDefaultOhm: 0.01,
    depthMode: {
      basic: { mode: 'controlled-resistor', closedStateSource: 'device.parameters.closed' },
      standard: { mode: 'controlled-resistor', deadResistanceSource: 'device.parameters.onResistanceOhm' },
      advanced: { mode: 'controlled-resistor-transient', deadResistanceSource: 'device.parameters.onResistanceOhm' },
    }[depth],
  },
}))

addMechanical('switch', () => ({
  name: 'spst-toggle-switch-body',
  model: 'spst-toggle-switch-rigid-body',
  kind: 'rigid-body',
  massKg: 0.002,
  static: false,
  centerOfMass: [0, 0, 0],
  inertiaKgm2: [8.45e-9, 1.589e-8, 1.389e-8],
  materialProperties: { friction: 0.5, restitution: 0.05 },
  colliders: [
    {
      id: 'body',
      shape: { kind: 'box', size: [0.008, 0.0044, 0.0056] },
      local: pose([0, 0, 0]),
    },
  ],
  joints: [
    jointSpec('handle', 'revolute', 'body', 'handle', [0, 0, 1], [0, 0.0038, 0], {
      limits: { min: -Math.PI / 8, max: Math.PI / 8 },
      damping: 0.01,
    }),
  ],
  data: {
    leadPitchM: 0.01016,
    bodySizeM: [0.008, 0.0044, 0.0056],
    handleAxisLocal: [0, 0, 1],
    handlePivotLocal: [0, 0.0038, 0],
    handleAngleOpenRad: Math.PI / 8,
    handleAngleClosedRad: -Math.PI / 8,
    closedSource: 'device.parameters.closed',
    manualControl: true,
  },
}))

/* ------------------------------- Potentiometer ------------------------------ */

addBehavior('potentiometer', (depth) => ({
  name: 'potentiometer-rotary',
  model: {
    basic: 'potentiometer-position-basic',
    standard: 'potentiometer-divider',
    advanced: 'potentiometer-calibrated-divider',
  }[depth],
  kind: 'potentiometer',
  inputs: ['knobAngleRad'],
  outputs: ['wiperRatio', 'wiperVoltageV'],
  data: {
    taper: 'linear',
    rotationRangeRad: deg(300),
    positionSource: 'initial.deviceState.position or mechanical joint knob normalized to rotationRangeRad',
    wiperRatioFormula: 'clamp(position, 0, 1)',
    depthMode: depth,
  },
}))

addElectrical('potentiometer', (depth) => ({
  name: 'potentiometer-three-terminal',
  model: {
    basic: 'potentiometer-resistor-basic',
    standard: 'potentiometer-voltage-divider',
    advanced: 'potentiometer-divider-parasitic',
  }[depth],
  kind: 'potentiometer',
  terminals: [terminal('end-a', 'passive'), terminal('wiper', 'signal', { polarity: 'bidirectional' }), terminal('end-b', 'passive')],
  parameters: {
    totalResistanceOhm: 10000,
    tolerancePercent: 20,
    powerRatingW: 0.05,
    rotationRangeDeg: 300,
  },
  data: {
    modelFamily: 'B10K linear rotary potentiometer',
    endToEnd: ['end-a', 'end-b'],
    wiperTerminal: 'wiper',
    wiperRatio: 'clamp(position, 0, 1)',
    depthMode:
      {
        basic: 'variable-resistance-basic',
        standard: 'ideal-three-terminal-divider',
        advanced: 'three-terminal-divider-with-wiper-resistance',
      }[depth],
  },
}))

addMechanical('potentiometer', () => ({
  name: 'potentiometer-body-knob',
  model: 'rotary-potentiometer-rigid-body',
  kind: 'rigid-body',
  massKg: 0.02,
  static: false,
  centerOfMass: [0, 0, 0.002],
  inertiaKgm2: [1.2e-6, 1.6e-6, 1.2e-6],
  materialProperties: { friction: 0.5, restitution: 0.05 },
  colliders: [
    { id: 'body', shape: { kind: 'box', size: [0.0095, 0.012, 0.006] }, local: pose([0, 0, -0.003]) },
    { id: 'knob', shape: { kind: 'cylinder', radius: 0.01, height: 0.01, axis: 'z' }, local: pose([0, 0, 0.008]) },
  ],
  joints: [jointSpec('knob', 'revolute', 'body', 'knob', [0, 0, 1], [0, 0, 0.003], { portA: 'knob', limits: { min: 0, max: deg(300) }, damping: 0.002 })],
  data: { knobPort: 'knob', rotationAxisLocal: [0, 0, 1], rotationRangeRad: deg(300), manualControl: true },
}))

/* ----------------------------------- LED ----------------------------------- */

addBehavior('led', (depth) => ({
  name: 'led-indicator-model',
  model: {
    basic: 'led-switch-basic',
    standard: 'led-current-brightness',
    advanced: 'led-shockley-optical',
  }[depth],
  kind: 'led-indicator',
  inputs: ['anodeCathodeVoltageV', 'forwardCurrentA'],
  outputs: ['brightnessNormalized', 'emissiveIntensity'],
  data: {
    forwardVoltageSource: 'device.parameters.forwardVoltageV',
    maxCurrentSource: 'device.parameters.maxForwardCurrentA',
    peakWavelengthSource: 'device.parameters.peakWavelengthNm',
    signConvention: 'anode positive relative to cathode conducts forward current',
    depthMode:
      {
        basic: { mode: 'on-off', thresholdCurrentA: 0.002, onBrightness: 1 },
        standard: { mode: 'linearized-brightness', brightnessFormula: 'clamp((I - 0) / maxForwardCurrentA, 0, 1)', atForwardVoltageV: 2.0 },
        advanced: { mode: 'shockley-optical', saturationCurrentA: 1e-20, idealityFactor: 1.8, seriesResistanceOhm: 8, junctionCapacitanceF: 1e-11, temperatureK: 298.15 },
      }[depth],
  },
}))

addElectrical('led', (depth) => ({
  name: 'led-electrical',
  model: { basic: 'led-diode-basic', standard: 'led-piecewise-diode', advanced: 'led-shockley-diode' }[depth],
  kind: 'led',
  terminals: [terminal('anode', 'passive', { polarity: 'positive' }), terminal('cathode', 'passive', { polarity: 'negative' })],
  parameters: {
    forwardVoltageV: 'device.parameters.forwardVoltageV',
    maxForwardCurrentA: 'device.parameters.maxForwardCurrentA',
    seriesResistanceOhm: 10,
  },
  data:
    {
      basic: { mode: 'ideal-diode', forwardVoltageV: 'device.parameters.forwardVoltageV', reverseBlocking: true },
      standard: { mode: 'piecewise-linear-diode', forwardVoltageV: 'device.parameters.forwardVoltageV', seriesResistanceOhm: 10, maxForwardCurrentA: 'device.parameters.maxForwardCurrentA' },
      advanced: { mode: 'shockley-diode-led', saturationCurrentA: 1e-20, idealityFactor: 1.8, seriesResistanceOhm: 8, junctionCapacitanceF: 1e-11, forwardVoltageV: 'device.parameters.forwardVoltageV' },
    }[depth],
}))

/* ------------------------------- Bench supply ------------------------------ */

addBehavior('bench-supply', (depth) => ({
  name: 'bench-power-supply',
  model: {
    basic: 'supply-fixed-setpoint',
    standard: 'supply-cv-current-limit',
    advanced: 'supply-cv-cc-dynamic',
  }[depth],
  kind: 'power-supply',
  inputs: ['outputEnabled', 'setVoltageV', 'setCurrentLimitA'],
  outputs: ['outputVoltageV', 'outputCurrentA', 'mode'],
  data: {
    setVars: { voltage: 'initial.deviceState.setVoltageV', currentLimit: 'initial.deviceState.setCurrentLimitA', outputEnabled: 'initial.deviceState.outputEnabled' },
    depthMode:
      {
        basic: { model: 'ideal-setpoint', currentLimit: false },
        standard: { model: 'constant-voltage-current-limit', crossover: 'when I_load >= currentLimit output folds back to limit current' },
        advanced: { model: 'constant-voltage-current-limit-dynamic', loadRegulationOhm: 0.05, rippleMvRms: 2, transientRecoveryMs: 2 },
      }[depth],
  },
}))

addElectrical('bench-supply', (depth) => ({
  name: 'bench-power-supply-electrical',
  model: {
    basic: 'ideal-dc-source',
    standard: 'dc-source-current-limited',
    advanced: 'dc-source-cvcc',
  }[depth],
  kind: 'dc-source',
  terminals: [
    terminal('+', 'power-positive', { polarity: 'positive', description: '红接线柱输出正端' }),
    terminal('-', 'power-negative', { polarity: 'negative', description: '黑接线柱输出负端' }),
    terminal('gnd', 'ground', { description: '绿接线柱保护地' }),
  ],
  parameters: {
    maxVoltageV: 30,
    maxCurrentA: 3,
    internalResistanceOhm: 0.05,
    rippleMvRms: 2,
  },
  data: {
    setVoltageKey: 'initial.deviceState.setVoltageV',
    setCurrentLimitKey: 'initial.deviceState.setCurrentLimitA',
    outputEnabledKey: 'initial.deviceState.outputEnabled',
    depthMode:
      {
        basic: 'ideal-voltage-source-ignoring-current-limit',
        standard: 'voltage-source-with-current-limit',
        advanced: 'voltage-source-cvcc-with-ripple-and-recovery',
      }[depth],
  },
}))

addMechanical('bench-supply', () => ({
  name: 'bench-power-supply-body',
  model: 'bench-power-supply-static-body',
  kind: 'static-body',
  massKg: 3.2,
  static: true,
  centerOfMass: [0, 0.078, 0],
  materialProperties: { friction: 0.6, restitution: 0.02 },
  colliders: [{ id: 'enclosure', shape: { kind: 'box', size: [0.22, 0.14, 0.3] }, local: pose([0, 0.078, 0]) }],
  joints: [],
  data: {},
}))

/* ----------------------------- Signal generator ---------------------------- */

addBehavior('signal-generator', () => ({
  name: 'signal-generator',
  model: 'signal-generator-waveform',
  kind: 'signal-generator',
  inputs: ['waveform', 'frequencyHz', 'amplitudeV', 'offsetV', 'outputEnabled'],
  outputs: ['outputVoltageV'],
  data: { amplitudeDefinition: 'peak', waveformValues: ['sine', 'square', 'triangle'] },
}))

addElectrical('signal-generator', () => ({
  name: 'signal-generator-electrical',
  model: 'signal-generator-ideal-voltage-source',
  kind: 'signal-generator',
  terminals: [
    terminal('OUT', 'signal', { polarity: 'positive', description: '相对于 GND 的波形输出端' }),
    terminal('GND', 'ground', { polarity: 'negative', description: '参考地' }),
  ],
  parameters: { internalResistanceOhm: 0 },
  data: { positiveTerminal: 'OUT', referenceTerminal: 'GND' },
}))

addMechanical('signal-generator', () => ({
  name: 'signal-generator-body',
  model: 'signal-generator-static-body',
  kind: 'static-body',
  massKg: 1.2,
  static: true,
  centerOfMass: [0, 0.048, 0],
  materialProperties: { friction: 0.6, restitution: 0.02 },
  colliders: [{ id: 'enclosure', shape: { kind: 'box', size: [0.16, 0.084, 0.19] }, local: pose([0, 0.048, 0]) }],
  joints: [],
  data: {},
}))

/* ------------------------------- Battery pack ------------------------------ */

addBehavior('battery-pack', (depth) => ({
  name: 'battery-pack-4aa',
  model: {
    basic: 'battery-ideal',
    standard: 'battery-internal-resistance',
    advanced: 'battery-discharge-curve',
  }[depth],
  kind: 'battery',
  inputs: ['dischargeCurrentA'],
  outputs: ['terminalVoltageV', 'stateOfCharge'],
  data: {
    nominalVoltageV: 6,
    chemistry: 'alkaline',
    cellSeries: 4,
    depthMode:
      {
        basic: { internalResistanceOhm: 0, capacityMah: 2000 },
        standard: { internalResistanceOhm: 0.3, capacityMah: 2000, equation: 'V = V_oc - I * R_internal' },
        advanced: { internalResistanceOhm: 0.3, capacityMah: 2000, cutoffVoltageV: 4.0, cellCurve: '1.5V -> 1.2V per cell' },
      }[depth],
  },
}))

addElectrical('battery-pack', (depth) => ({
  name: 'battery-pack-electrical',
  model: {
    basic: 'battery-ideal-source',
    standard: 'battery-source-resistance',
    advanced: 'battery-source-soc',
  }[depth],
  kind: 'battery',
  terminals: [terminal('+', 'power-positive', { polarity: 'positive' }), terminal('-', 'power-negative', { polarity: 'negative' })],
  parameters: { nominalVoltageV: 6, internalResistanceOhm: 0.3, capacityMah: 2000, cellCount: 4, maxDischargeA: 2 },
  data: {
    depthMode:
      {
        basic: 'ideal-6v-source',
        standard: 'ideal-source-with-internal-resistance',
        advanced: 'soc-dependent-source-with-internal-resistance',
      }[depth],
  },
}))

addMechanical('battery-pack', () => ({
  name: 'battery-pack-body',
  model: 'battery-pack-rigid-box',
  kind: 'rigid-body',
  massKg: 0.12,
  static: false,
  centerOfMass: [0, 0.016, 0],
  inertiaKgm2: [6e-5, 1e-4, 6e-5],
  materialProperties: { friction: 0.55, restitution: 0.05 },
  colliders: [{ id: 'holder', shape: { kind: 'box', size: [0.06, 0.032, 0.054] }, local: pose([0, 0.016, 0]) }],
  joints: [],
  data: { terminalsLocal: { '+': [0.018, 0.016, 0.032], '-': [-0.018, 0.016, 0.032] } },
}))

/* ---------------------------------- Motors --------------------------------- */

addBehavior('dc-motor', (depth) => ({
  name: 'dc-motor-shared',
  model: {
    basic: 'dc-motor-kinematic',
    standard: 'dc-motor-electromechanical',
    advanced: 'dc-motor-coupled',
  }[depth],
  kind: 'dc-motor',
  inputs: {
    basic: ['terminalVoltageV'],
    standard: ['terminalVoltageV', 'shaftLoadTorqueNm'],
    advanced: ['terminalVoltageV', 'shaftAngularVelocityRadPerS', 'backEmfV'],
  }[depth],
  outputs: {
    basic: ['shaftAngularVelocityRadPerS', 'shaftTorqueNm'],
    standard: ['shaftAngularVelocityRadPerS', 'shaftTorqueNm', 'windingCurrentA'],
    advanced: ['shaftTorqueNm', 'windingCurrentA', 'backEmfV'],
  }[depth],
  data: {
    sharedBehaviorVersion: '1.0.0',
    signConvention: {
      electrical: 'M+ 相对 M- 为正电压时，电流从 M+ 流入绕组',
      mechanical: '局部 +Z 轴正向为输出轴正向；正电流产生绕 +Z 的正转矩，绕 +Z 的正角速度产生阻碍电流的反电动势',
      coupling: 'tau = Kt * i，e = Ke * omega',
    },
    parameterKeys: ['ratedVoltageV', 'noLoadSpeedRpm', 'noLoadCurrentA', 'stallTorqueNm', 'windingResistanceOhm', 'backEmfConstantVsPerRad', 'torqueConstantNmPerA', 'rotorInertiaKgm2'],
    depthMode:
      {
        basic: { model: 'kinematic-voltage-speed', gainFormula: 'omega = (V - I0*R) / Ke', torqueFromCurrent: false, backEmfFeedback: false },
        standard: { model: 'winding-resistance-and-load', torqueFromCurrent: true, backEmfFeedback: false, loadReaction: true, maxStallTimeS: 0.2 },
        advanced: { model: 'coupled-dc-motor', torqueFromCurrent: true, backEmfFeedback: true, motorCoupling: true, sampleChannel: 'windingCurrentA', torqueChannel: 'shaftTorqueNm', speedChannel: 'shaftAngularVelocityRadPerS' },
      }[depth],
  },
}))

addElectrical('dc-motor', (depth) => ({
  name: 'dc-motor-winding',
  model: {
    basic: 'dc-motor-basic-branch',
    standard: 'dc-motor-resistive-branch',
    advanced: 'dc-motor-back-emf-branch',
  }[depth],
  kind: 'dc-motor',
  terminals: [terminal('M+', 'motor-positive', { polarity: 'positive' }), terminal('M-', 'motor-negative', { polarity: 'negative' })],
  parameters: {
    ratedVoltageSource: 'device.parameters.ratedVoltageV',
    windingResistanceSource: 'device.parameters.windingResistanceOhm',
    backEmfConstantSource: 'device.parameters.backEmfConstantVsPerRad',
    windingInductanceSource: 'device.parameters.windingInductanceH',
  },
  data: {
    polarity: { positive: 'M+', negative: 'M-' },
    branchModel:
      {
        basic: { kind: 'voltage-dependent-speed-load', windingResistanceFactor: 1, backEmfFeedback: false },
        standard: { kind: 'series-r-l', backEmfFeedback: false, windingResistanceSource: 'device.parameters.windingResistanceOhm', windingInductanceH: 0.0005 },
        advanced: {
              kind: 'series-r-l-with-back-emf',
              backEmfFeedback: true,
              backEmfSignal: 'backEmfV',
              sampleChannel: 'windingCurrentA',
              windingResistanceSource: 'device.parameters.windingResistanceOhm',
              windingInductanceH: 0.0005,
              coupling: 'tau = Kt * i; e = Ke * omega',
            },
      }[depth],
  },
}))

function motorMechanical(
  family: string,
  spec: {
    massKg: number
    centerOfMass: Vec3
    inertiaKgm2: Vec3
    gearbox: { size: Vec3; position: Vec3 }
    can: { radius: number; height: number; position: Vec3 }
    shaft: { radius: number; height: number; position: Vec3 }
    shaftTip: Vec3
    gearRatio: number
    rotorInertiaKgm2: number
    damping: number
    noLoadSpeedRpm: number
    stallTorqueNm: number
  },
): void {
  addMechanical(family, (depth) => ({
    name: `${family}-rotor-assembly`,
    model: 'dc-motor-housing-and-output-shaft',
    kind: 'motor',
    massKg: spec.massKg,
    static: false,
    centerOfMass: spec.centerOfMass,
    inertiaKgm2: spec.inertiaKgm2,
    materialProperties: { friction: 0.5, restitution: 0.08 },
    colliders: [
      { id: 'gearbox', shape: { kind: 'box', size: spec.gearbox.size }, local: pose(spec.gearbox.position) },
      { id: 'motor-can', shape: { kind: 'cylinder', radius: spec.can.radius, height: spec.can.height, axis: 'z' }, local: pose(spec.can.position) },
      ...(depth === 'advanced'
        ? [{ id: 'output-shaft', shape: { kind: 'cylinder' as const, radius: spec.shaft.radius, height: spec.shaft.height, axis: 'z' as const }, local: pose(spec.shaft.position) }]
        : []),
    ],
    joints: [
      jointSpec('shaft', 'revolute', 'housing', 'output-shaft', [0, 0, 1], spec.shaftTip, {
        portA: 'mount',
        portB: 'shaft',
        damping: spec.damping,
      }),
    ],
    data: {
      housingBody: 'housing',
      outputBody: 'output-shaft',
      outputPort: 'shaft',
      mountPort: 'mount',
      shaftAxisLocal: [0, 0, 1],
      shaftTipLocal: spec.shaftTip,
      gearRatio: spec.gearRatio,
      rotorInertiaKgm2: spec.rotorInertiaKgm2,
      viscousDampingNmsRad: spec.damping,
      noLoadSpeedRpm: spec.noLoadSpeedRpm,
      stallTorqueNm: spec.stallTorqueNm,
      backEmfCoupling: depth === 'advanced',
    },
  }))
}

motorMechanical('dc-motor-tt', {
  massKg: 0.055,
  centerOfMass: [0, 0, -0.028],
  inertiaKgm2: [3.2e-6, 3.2e-6, 1.4e-6],
  gearbox: { size: [0.046, 0.036, 0.022], position: [0, 0, -0.011] },
  can: { radius: 0.012, height: 0.032, position: [0, 0, -0.038] },
  shaft: { radius: 0.00275, height: 0.014, position: [0, 0, 0.007] },
  shaftTip: [0, 0, 0.014],
  gearRatio: 48,
  rotorInertiaKgm2: 1.5e-6,
  damping: 2.5e-6,
  noLoadSpeedRpm: 200,
  stallTorqueNm: 0.078,
})

motorMechanical('dc-motor-n20', {
  massKg: 0.012,
  centerOfMass: [0, 0, -0.02],
  inertiaKgm2: [5e-7, 5e-7, 2e-7],
  gearbox: { size: [0.012, 0.01, 0.018], position: [0, 0, -0.009] },
  can: { radius: 0.005, height: 0.015, position: [0, 0, -0.0255] },
  shaft: { radius: 0.0015, height: 0.012, position: [0, 0, 0.006] },
  shaftTip: [0, 0, 0.012],
  gearRatio: 30,
  rotorInertiaKgm2: 2.2e-7,
  damping: 6e-7,
  noLoadSpeedRpm: 300,
  stallTorqueNm: 0.04,
})

/* ---------------------------------- Wheel ---------------------------------- */

addBehavior('wheel', (depth) => ({
  name: 'rubber-wheel',
  model: {
    basic: 'wheel-kinematic',
    standard: 'wheel-coulomb-contact',
    advanced: 'wheel-combined-slip',
  }[depth],
  kind: 'wheel',
  inputs: ['hubAngularVelocityRadPerS', 'normalForceN'],
  outputs: ['linearSpeedMps', 'slipRatio'],
  data: {
    radiusM: 'device.parameters.diameterM / 2',
    widthM: 'device.parameters.widthM',
    axisLocal: 'x',
    depthMode:
      {
        basic: { slip: 'none', speedEquation: 'v = omega * r' },
        standard: { slip: 'coulomb-clamped', staticFriction: 0.9, kineticFriction: 0.75, speedEquation: 'v = omega * r' },
        advanced: { slip: 'combined-slip', staticFriction: 0.9, kineticFriction: 0.75, rollingResistance: 0.015 },
      }[depth],
  },
}))

addMechanical('wheel', () => ({
  name: 'rubber-drive-wheel',
  model: 'wheel-rigid-cylinder',
  kind: 'wheel',
  massKg: 0.032,
  static: false,
  centerOfMass: [0, 0, 0],
  inertiaKgm2: [1.7e-5, 1.7e-5, 1.7e-5],
  materialProperties: { friction: 0.9, restitution: 0.05 },
  colliders: [{ id: 'tire', shape: { kind: 'cylinder', radius: 0.0325, height: 0.026, axis: 'x' }, local: pose([0, 0, 0]), friction: 0.9 }],
  joints: [],
  data: {
    hubPort: 'hub',
    axleAxisLocal: [1, 0, 0],
    diameterM: 0.065,
    widthM: 0.026,
    tireMaterial: 'rubber',
    rollingResistance: 0.015,
  },
}))

/* ------------------------------ Drive module ------------------------------- */

addBehavior('drive-module', (depth) => ({
  name: 'robot-drive-module',
  model: {
    basic: 'drive-module-basic',
    standard: 'drive-module-transmission',
    advanced: 'drive-module-coupled',
  }[depth],
  kind: 'drive-module',
  inputs: ['motorTerminalVoltageV'],
  outputs: ['wheelAngularVelocityRadPerS', 'wheelTorqueNm'],
  data: {
    moduleAxleAxisLocal: [1, 0, 0],
    shaftOutwardPositiveX: true,
    parts: { motor: 'motor', wheel: 'wheel' },
    preinstalledJoint: 'wheel fixed to motor shaft port',
    depthMode: depth,
  },
}))

addMechanical('drive-module', () => ({
  name: 'robot-drive-module-bracket',
  model: 'drive-module-bracket-body',
  kind: 'drive-module',
  massKg: 0.018,
  static: false,
  centerOfMass: [-0.018, 0.021, 0],
  inertiaKgm2: [2e-6, 2e-6, 2e-6],
  materialProperties: { friction: 0.5, restitution: 0.05 },
  colliders: [
    { id: 'motor-bracket', shape: { kind: 'box', size: [0.032, 0.003, 0.042] }, local: pose([-0.018, 0.021, 0]) },
    { id: 'bracket-side-left', shape: { kind: 'box', size: [0.003, 0.022, 0.03] }, local: pose([-0.033, 0.01, -0.012]) },
    { id: 'bracket-side-right', shape: { kind: 'box', size: [0.003, 0.022, 0.03] }, local: pose([-0.033, 0.01, 0.012]) },
  ],
  joints: [],
  data: { mountPort: 'mount', motorPart: 'motor', wheelPart: 'wheel', axleAxisLocal: [1, 0, 0] },
}))

/* -------------------------- TCRT5000 line sensor --------------------------- */

addBehavior('tcrt5000', (depth) => ({
  name: 'tcrt5000-reflectance-sensor',
  model: {
    basic: 'reflectance-threshold',
    standard: 'reflectance-analog-calibrated',
    advanced: 'reflectance-analog-dynamic',
  }[depth],
  kind: 'reflectance-sensor',
  inputs: ['surfaceReflectance', 'supplyVoltageV'],
  outputs: ['aoVoltageV', 'doLogic'],
  data: {
    channel: 'TC-RT5000 reflective optical sensor',
    mountingFacingAxisLocal: [0, -1, 0],
    emitterPeakWavelengthNm: 950,
    sensingDistanceM: 0.008,
    beamWidthM: 0.004,
    depthMode:
      {
        basic: { mode: 'threshold', thresholdReflectance: 0.45, lowReflectanceMeansLine: true, aoVoltageV: '0.05 if line else 3.1' },
        standard: {
              mode: 'linear-clamped-voltage',
              darkReflectance: 0.08,
              lightReflectance: 0.85,
              darkVoltageV: 0.35,
              lightVoltageV: 2.95,
              minOutputV: 0.05,
              maxOutputV: 3.1,
              formula: 'V_ao = clamp(0.35 + (reflectance - 0.08) / (0.85 - 0.08) * (2.95 - 0.35), 0.05, 3.1)',
            },
        advanced: {
              mode: 'linear-clamped-voltage-dynamic',
              darkReflectance: 0.08,
              lightReflectance: 0.85,
              darkVoltageV: 0.35,
              lightVoltageV: 2.95,
              responseTimeUs: 15,
              noiseRmsMv: 8,
              temperatureCoefficientPctPerC: -0.2,
              comparatorPullupOhm: 10000,
            },
      }[depth],
  },
}))

addElectrical('tcrt5000', (depth) => ({
  name: 'tcrt5000-electrical',
  model: {
    basic: 'sensor-module-basic',
    standard: 'sensor-module-analog',
    advanced: 'sensor-module-analog-dynamic',
  }[depth],
  kind: 'sensor-module',
  terminals: [
    terminal('vcc', 'power-positive', { polarity: 'positive', nominalVoltageV: 3.3 }),
    terminal('gnd', 'ground', { polarity: 'negative' }),
    terminal('do', 'signal', { polarity: 'bidirectional', description: 'LM393 数字比较输出，低反射输出高电平' }),
    terminal('ao', 'analog', { polarity: 'bidirectional', description: '反射率对应模拟电压 0.05–3.1 V' }),
  ],
  parameters: { supplyMinV: 3.3, supplyMaxV: 5, supplyCurrentMa: 20, emitterCurrentMa: 20, outputMaxCurrentMa: 15 },
  data: {
    moduleModel: 'TCRT5000 4-pin reflective sensor breakout',
    signalMap: { reflectance: { '0.08': 0.35, '0.85': 2.95 }, darkThreshold: 0.45 },
    depthMode:
      {
        basic: 'ideal-threshold-3v3-logic',
        standard: 'linear-analog-output-and-open-collector-do',
        advanced: 'dynamic-analog-output-open-collector-do-with-pullup',
      }[depth],
  },
}))

addMechanical('tcrt5000', () => ({
  name: 'tcrt5000-module-body',
  model: 'tcrt5000-pcb-sensor',
  kind: 'sensor',
  massKg: 0.004,
  static: false,
  centerOfMass: [0, -0.002, 0.002],
  inertiaKgm2: [4e-7, 4e-7, 4e-7],
  materialProperties: { friction: 0.4, restitution: 0.05 },
  colliders: [
    { id: 'pcb', shape: { kind: 'box', size: [0.0102, 0.0016, 0.032] }, local: pose([0, -0.0008, 0]) },
    { id: 'sensor-housing', shape: { kind: 'box', size: [0.006, 0.004, 0.008] }, local: pose([0, -0.0036, 0.008]) },
  ],
  joints: [],
  data: {
    mountPort: 'mount',
    emitterFaceLocal: [0, -0.006, 0.008],
    sensingAxisLocal: [0, -1, 0],
    portLocals: {
      vcc: [-0.00381, 0.009, -0.013],
      gnd: [-0.00127, 0.009, -0.013],
      do: [0.00127, 0.009, -0.013],
      ao: [0.00381, 0.009, -0.013],
    },
  },
}))

/* -------------------------------- TB6612FNG -------------------------------- */

addBehavior('tb6612', (depth) => ({
  name: 'tb6612fng-dual-h-bridge',
  model: {
    basic: 'h-bridge-basic',
    standard: 'h-bridge-tb6612fng',
    advanced: 'h-bridge-tb6612fng-dynamic',
  }[depth],
  kind: 'motor-driver',
  inputs: ['PWMA', 'AIN1', 'AIN2', 'PWMB', 'BIN1', 'BIN2', 'STBY', 'VM', 'VCC'],
  outputs: ['AO1', 'AO2', 'BO1', 'BO2'],
  data: {
    channels: {
      A: { pwm: 'PWMA', in1: 'AIN1', in2: 'AIN2', out1: 'AO1', out2: 'AO2' },
      B: { pwm: 'PWMB', in1: 'BIN1', in2: 'BIN2', out1: 'BO1', out2: 'BO2' },
    },
    truthTable: [
      { in1: 0, in2: 0, output: 'coast' },
      { in1: 1, in2: 0, output: 'forward' },
      { in1: 0, in2: 1, output: 'reverse' },
      { in1: 1, in2: 1, output: 'short-brake' },
    ],
    standby: { pin: 'STBY', activeHigh: true },
    depthMode:
      {
        basic: { mode: 'direction-and-speed-basic', pwmScaling: 'linear' },
        standard: { mode: 'truth-table-with-current-limit', vmRangeV: [2.5, 13.5], vccRangeV: [2.7, 5.5], continuousCurrentA: 1.2, peakCurrentA: 3.2, pwmMaxHz: 100000 },
        advanced: { mode: 'truth-table-with-dynamics', deadTimeNs: 200, outputOnResistanceOhm: 0.5, thermalShutdownC: 170, currentLimit: true },
      }[depth],
  },
}))

const tb6612Terminals: TerminalSpec[] = [
  terminal('VM', 'power-positive', { polarity: 'positive', nominalVoltageV: 6, description: '电机电源 2.5–13.5 V' }),
  terminal('VCC', 'power-positive', { polarity: 'positive', nominalVoltageV: 3.3, description: '逻辑电源 2.7–5.5 V' }),
  terminal('GND-1', 'ground', { polarity: 'negative' }),
  terminal('AO1', 'motor-positive', { polarity: 'bidirectional', description: 'A 路 H 桥输出 1' }),
  terminal('AO2', 'motor-negative', { polarity: 'bidirectional', description: 'A 路 H 桥输出 2' }),
  terminal('BO2', 'motor-negative', { polarity: 'bidirectional', description: 'B 路 H 桥输出 2' }),
  terminal('BO1', 'motor-positive', { polarity: 'bidirectional', description: 'B 路 H 桥输出 1' }),
  terminal('GND-2', 'ground', { polarity: 'negative' }),
  terminal('PWMA', 'pwm', { polarity: 'bidirectional', description: 'A 路 PWM 速度输入' }),
  terminal('AIN2', 'signal', { polarity: 'bidirectional', description: 'A 路方向输入 2' }),
  terminal('AIN1', 'signal', { polarity: 'bidirectional', description: 'A 路方向输入 1' }),
  terminal('STBY', 'enable', { polarity: 'bidirectional', description: '高电平使能，低电平待机' }),
  terminal('BIN1', 'signal', { polarity: 'bidirectional', description: 'B 路方向输入 1' }),
  terminal('BIN2', 'signal', { polarity: 'bidirectional', description: 'B 路方向输入 2' }),
  terminal('PWMB', 'pwm', { polarity: 'bidirectional', description: 'B 路 PWM 速度输入' }),
  terminal('GND-3', 'ground', { polarity: 'negative' }),
]

addElectrical('tb6612', (depth) => ({
  name: 'tb6612fng-electrical',
  model: {
    basic: 'motor-driver-basic',
    standard: 'motor-driver-tb6612fng',
    advanced: 'motor-driver-tb6612fng-dynamic',
  }[depth],
  kind: 'motor-driver',
  terminals: tb6612Terminals,
  parameters: {
    vmMinV: 2.5,
    vmMaxV: 13.5,
    vccMinV: 2.7,
    vccMaxV: 5.5,
    continuousCurrentA: 1.2,
    peakCurrentA: 3.2,
    pwmMaxHz: 100000,
    rdsOnOhm: 0.5,
  },
  data: {
    model: 'TB6612FNG',
    logicInputHighMinV: 2.0,
    logicInputLowMaxV: 0.8,
    channelMap: {
      A: { pwm: 'PWMA', in1: 'AIN1', in2: 'AIN2', out1: 'AO1', out2: 'AO2' },
      B: { pwm: 'PWMB', in1: 'BIN1', in2: 'BIN2', out1: 'BO1', out2: 'BO2' },
    },
    standbyPin: 'STBY',
    depthMode:
      {
        basic: 'ideal-switch',
        standard: 'pwm-truth-table-with-current-limit',
        advanced: 'pwm-truth-table-with-deadtime-and-thermal',
      }[depth],
  },
}))

addMechanical('tb6612', () => ({
  name: 'tb6612fng-board-body',
  model: 'tb6612fng-pcb',
  kind: 'board',
  massKg: 0.005,
  static: false,
  centerOfMass: [0, 0.001, 0],
  inertiaKgm2: [3e-7, 6e-7, 3e-7],
  materialProperties: { friction: 0.5, restitution: 0.05 },
  colliders: [
    { id: 'pcb', shape: { kind: 'box', size: [0.02032, 0.0016, 0.02032] }, local: pose([0, -0.0008, 0]) },
    { id: 'header-left', shape: { kind: 'box', size: [0.00254, 0.0085, 0.02032] }, local: pose([-0.00889, 0.00425, 0]) },
    { id: 'header-right', shape: { kind: 'box', size: [0.00254, 0.0085, 0.02032] }, local: pose([0.00889, 0.00425, 0]) },
  ],
  joints: [],
  data: { mountPort: 'mount' },
}))

/* ----------------------------- Tracking robot ------------------------------ */

addBehavior('tracking-robot', (depth) => ({
  name: 'tracking-robot-chassis',
  model: {
    basic: 'differential-drive-kinematic',
    standard: 'differential-drive-contact',
    advanced: 'differential-drive-coupled',
  }[depth],
  kind: 'chassis',
  inputs: ['leftMotorVoltageV', 'rightMotorVoltageV', 'surfaceReflectanceLeft', 'surfaceReflectanceRight'],
  outputs: ['bodyPose', 'leftWheelAngularVelocityRadPerS', 'rightWheelAngularVelocityRadPerS', 'sensors'],
  data: {
    driveLayout: 'two-wheel-differential-with-rear-caster',
    wheelTrackM: 0.116,
    wheelRadiusM: 0.0325,
    sensorBaselineM: 0.05,
    totalMassKg: 0.38,
    programmableBoardPartPath: ['controller'],
    programmableBoardBehavior: 'behavior-esp32',
    depthMode:
      {
        basic: { model: 'kinematic', collision: false, sensors: 'digital', motorBackEmf: false },
        standard: { model: 'rigid-contact', collision: true, groundFriction: 0.8, sensors: 'analog', motorBackEmf: false },
        advanced: { model: 'coupled-dynamics', collision: true, motorBackEmf: true, payloadAndSlip: true, sensors: 'analog' },
      }[depth],
  },
}))

addMechanical('tracking-robot', (depth) => ({
  name: 'tracking-robot-chassis-body',
  model: 'two-wheel-chassis-rigid-body',
  kind: 'rigid-body',
  massKg: 0.18,
  static: false,
  centerOfMass: [0, 0.045, -0.01],
  inertiaKgm2: [0.00042, 0.00076, 0.00042],
  materialProperties: { friction: 0.65, restitution: 0.05 },
  colliders:
    depth === 'basic'
      ? [
          { id: 'chassis', shape: { kind: 'box', size: [0.086, 0.004, 0.15] }, local: pose([0, 0.052, 0]) },
          { id: 'caster', shape: { kind: 'sphere', radius: 0.012 }, local: pose([0, 0.012, -0.058]) },
        ]
      : [
          { id: 'chassis', shape: { kind: 'box', size: [0.086, 0.004, 0.15] }, local: pose([0, 0.052, 0]) },
          { id: 'front-bumper', shape: { kind: 'box', size: [0.076, 0.012, 0.003] }, local: pose([0, 0.04, 0.074]) },
          { id: 'caster', shape: { kind: 'sphere', radius: 0.012 }, local: pose([0, 0.012, -0.058]) },
          ...(depth === 'advanced'
            ? [{ id: 'standoff-fl' as const, shape: { kind: 'cylinder' as const, radius: 0.0025, height: 0.02, axis: 'y' as const }, local: pose([-0.034, 0.044, 0.06]) }]
            : []),
        ],
  joints: [],
  data: {
    wheelTrackM: 0.116,
    wheelRadiusM: 0.0325,
    sensorBaselineM: 0.05,
    driveLeftPart: 'drive-left',
    driveRightPart: 'drive-right',
    controllerPart: 'controller',
    sensorParts: ['sensor-left', 'sensor-right'],
    rootMounts: [
      'mount-drive-left',
      'mount-drive-right',
      'mount-controller',
      'mount-driver',
      'mount-battery',
      'mount-sensor-left',
      'mount-sensor-right',
    ],
  },
}))

/* -------------------------------- Line track ------------------------------- */

const trackPath = {
  kind: 'closed-stadium',
  coordinatePlane: 'local XZ',
  matSizeM: [2.0, 1.2],
  lineWidthM: 0.018,
  straightSegments: [
    { a: [-0.4, 0.28], b: [0.4, 0.28] },
    { a: [0.4, -0.28], b: [-0.4, -0.28] },
  ],
  arcs: [
    { center: [0.4, 0], radius: 0.28, startAngleRad: -Math.PI / 2, endAngleRad: Math.PI / 2 },
    { center: [-0.4, 0], radius: 0.28, startAngleRad: Math.PI / 2, endAngleRad: (3 * Math.PI) / 2 },
  ],
  startPositionLocal: [-0.4, 0, 0.28],
  startHeadingYawRad: Math.PI / 2,
  centerlineLengthM: 1.6 + 2 * Math.PI * 0.28,
}

addBehavior('line-track', (depth) => ({
  name: 'line-track-reflectance-surface',
  model: {
    basic: 'line-surface-binary',
    standard: 'line-surface-analog',
    advanced: 'line-surface-calibrated',
  }[depth],
  kind: 'track',
  inputs: ['probeWorldPosition', 'probeAxis'],
  outputs: ['surfaceReflectance', 'isOnLine'],
  data: {
    surfaceReflectance: 0.85,
    lineReflectance: 0.08,
    lineWidthM: 0.018,
    path: trackPath,
    depthMode:
      {
        basic: { mode: 'binary', lineThreshold: 0.35 },
        standard: { mode: 'continuous-reflectance', edgeSoftnessM: 0.0015 },
        advanced: { mode: 'calibrated-reflectance', edgeSoftnessM: 0.0015, wearNoisePct: 2, ambientLightLuxRange: [100, 1000] },
      }[depth],
  },
}))

addMechanical('line-track', () => ({
  name: 'line-track-mat-body',
  model: 'line-track-static-mat',
  kind: 'track',
  massKg: 0.8,
  static: true,
  centerOfMass: [0, -0.001, 0],
  materialProperties: { friction: 0.8, restitution: 0.03 },
  colliders: [{ id: 'mat', shape: { kind: 'box', size: [2.0, 0.002, 1.2] }, local: pose([0, -0.001, 0]) }],
  joints: [],
  data: { topSurfaceLocalY: 0, path: trackPath },
}))

/* --------------------------------- Conveyor -------------------------------- */

addBehavior('conveyor', (depth) => ({
  name: 'belt-conveyor-1000',
  model: { basic: 'conveyor-on-off', standard: 'conveyor-kinematic', advanced: 'conveyor-loaded' }[depth],
  kind: 'conveyor',
  inputs: ['motorTerminalVoltageV', 'loadMassKg'],
  outputs: ['beltSpeedMps', 'beltPositionM', 'motorShaftAngularVelocityRadPerS'],
  data: {
    beltLengthM: 1.0,
    beltWidthM: 0.3,
    beltTopLocalY: 0.12,
    transportDirectionLocal: [1, 0, 0],
    drumRadiusM: 0.02,
    maxSpeedMps: 0.3,
    driveMotorPart: 'drive-motor',
    detectionZoneLocal: { x: 0.28, z: 0, widthM: 0.12 },
    depthMode:
      {
        basic: { model: 'on-off', speedSource: 'sign of motor voltage', defaultSpeedMps: 0.15 },
        standard: { model: 'kinematic-belt', equation: 'v_belt = clamp(omega_motor * drumRadiusM, -maxSpeedMps, maxSpeedMps)' },
        advanced: { model: 'loaded-belt', maxLoadKg: 2.0, slipAtOverload: true, motorTorqueReaction: true },
      }[depth],
  },
}))

addMechanical('conveyor', (depth) => ({
  name: 'conveyor-frame-body',
  model: 'belt-conveyor-static-frame',
  kind: 'conveyor',
  massKg: 12,
  static: true,
  centerOfMass: [0, 0.08, 0],
  materialProperties: { friction: 0.65, restitution: 0.04 },
  colliders: [
    { id: 'belt-surface', shape: { kind: 'box', size: [1.0, 0.012, 0.3] }, local: pose([0, 0.114, 0]) },
    { id: 'side-rail-front', shape: { kind: 'box', size: [1.0, 0.04, 0.02] }, local: pose([0, 0.115, 0.16]) },
    { id: 'side-rail-rear', shape: { kind: 'box', size: [1.0, 0.04, 0.02] }, local: pose([0, 0.115, -0.16]) },
    ...(depth === 'basic'
      ? []
      : [
          { id: 'leg-fl', shape: { kind: 'box' as const, size: [0.04, 0.12, 0.04] as Vec3 }, local: pose([-0.45, 0.06, 0.14]) },
          { id: 'leg-fr', shape: { kind: 'box' as const, size: [0.04, 0.12, 0.04] as Vec3 }, local: pose([0.45, 0.06, 0.14]) },
          { id: 'leg-bl', shape: { kind: 'box' as const, size: [0.04, 0.12, 0.04] as Vec3 }, local: pose([-0.45, 0.06, -0.14]) },
          { id: 'leg-br', shape: { kind: 'box' as const, size: [0.04, 0.12, 0.04] as Vec3 }, local: pose([0.45, 0.06, -0.14]) },
        ]),
  ],
  joints: [],
  data: {
    beltSurfaceLocalY: 0.12,
    beltWidthM: 0.3,
    beltLengthM: 1.0,
    sensorMountLocal: [0.28, 0.174, 0],
    driveMotorPart: 'drive-motor',
    motorMountPort: 'motor-mount',
    sensorMountPort: 'sensor-mount',
    baseMountPort: 'base-mount',
  },
}))

/* ------------------------------- Color sensor ------------------------------ */

addBehavior('color-sensor', (depth) => ({
  name: 'tcs34725-color-sensor',
  model: {
    basic: 'color-classifier',
    standard: 'color-sensor-rgbc',
    advanced: 'color-sensor-rgbc-ir-compensated',
  }[depth],
  kind: 'color-sensor',
  inputs: ['i2c.readRegister', 'surfaceColor'],
  outputs: ['rgbaClear', 'classifiedColor', 'interrupt'],
  data: {
    i2cAddress: '0x29',
    detectionDistanceM: 0.012,
    fieldOfViewDeg: 40,
    classes: {
      red: { rgb: [0.78, 0.12, 0.1], label: 'red' },
      blue: { rgb: [0.12, 0.2, 0.72], label: 'blue' },
      none: { rgb: [0.18, 0.18, 0.18], label: 'none' },
    },
    depthMode:
      {
        basic: { mode: 'nearest-class', decisionMargin: 0.25 },
        standard: { mode: 'rgba-clear-raw', gainOptions: [1, 4, 16, 60], integrationTimeMsOptions: [2.4, 24, 50, 101, 154, 700], whiteBalance: [1, 1, 1] },
        advanced: { mode: 'rgba-clear-ir-compensated', gainOptions: [1, 4, 16, 60], integrationTimeMsOptions: [2.4, 24, 50, 101, 154, 700], irCompensation: true, interruptThreshold: true, illuminant: 'integrated-white-led' },
      }[depth],
  },
}))

addElectrical('color-sensor', (depth) => ({
  name: 'tcs34725-breakout-electrical',
  model: {
    basic: 'i2c-sensor-basic',
    standard: 'i2c-sensor-tcs34725',
    advanced: 'i2c-sensor-tcs34725-ir',
  }[depth],
  kind: 'sensor-module',
  terminals: [
    terminal('vcc', 'power-positive', { polarity: 'positive', nominalVoltageV: 3.3 }),
    terminal('gnd', 'ground', { polarity: 'negative' }),
    terminal('sda', 'signal', { polarity: 'bidirectional', description: 'I²C 数据' }),
    terminal('scl', 'signal', { polarity: 'bidirectional', description: 'I²C 时钟' }),
    terminal('int', 'signal', { polarity: 'bidirectional', description: '中断输出，低有效' }),
    terminal('led', 'signal', { polarity: 'bidirectional', description: '板载白光 LED 驱动/供电脚' }),
  ],
  parameters: { supplyMinV: 3.3, supplyMaxV: 5, logicVoltageV: 3.3, i2cAddressHex: '0x29', activeCurrentMa: 0.33, ledDriveCurrentMa: 15 },
  data: {
    model: 'TCS34725 breakout',
    i2cAddress: '0x29',
    registers: ['ENABLE', 'ATIME', 'CONTROL', 'ID', 'STATUS', 'CDATAL', 'CDATAH', 'RDATAL', 'RDATAH', 'GDATAL', 'GDATAH', 'BDATAL', 'BDATAH'],
    pinMap: { sda: 'IO21', scl: 'IO22' },
    depthMode:
      {
        basic: 'i2c-classification',
        standard: 'i2c-register-rgbc',
        advanced: 'i2c-register-rgbc-with-interrupt-and-ir',
      }[depth],
  },
}))

addMechanical('color-sensor', () => ({
  name: 'tcs34725-board-body',
  model: 'tcs34725-pcb',
  kind: 'sensor',
  massKg: 0.003,
  static: false,
  centerOfMass: [0, 0, 0],
  inertiaKgm2: [2e-7, 4e-7, 2e-7],
  materialProperties: { friction: 0.45, restitution: 0.05 },
  colliders: [
    { id: 'pcb', shape: { kind: 'box', size: [0.02032, 0.0016, 0.02032] }, local: pose([0, -0.0008, 0]) },
    { id: 'header', shape: { kind: 'box', size: [0.018, 0.0085, 0.00254] }, local: pose([0, 0.00425, -0.009]) },
  ],
  joints: [],
  data: { mountPort: 'mount', sensingAxisLocal: [0, -1, 0], emitterLocal: [0, -0.0021, 0.0065] },
}))

/* ----------------------------------- Servo --------------------------------- */

addBehavior('servo-sg90', (depth) => ({
  name: 'sg90-micro-servo',
  model: {
    basic: 'servo-position-basic',
    standard: 'servo-rate-limited',
    advanced: 'servo-dynamic-stall',
  }[depth],
  kind: 'servo',
  inputs: ['pwmPulseWidthUs', 'supplyVoltageV'],
  outputs: ['hornAngleRad', 'currentA', 'torqueNm'],
  data: {
    pwmFrequencyHz: 50,
    pulseRangeUs: [500, 2400],
    mechanicalRangeDeg: [-90, 90],
    pulseToAngle: 'angleRad = ((pulseUs - 1500) / 900) * (pi / 2), clamped to [-pi/2, pi/2]',
    depthMode:
      {
        basic: { mode: 'instant-position', torqueLimitNm: 0.176 },
        standard: { mode: 'rate-limited-position', speedSecPer60Deg: 0.1, deadBandUs: 5, torqueLimitNm: 0.176 },
        advanced: { mode: 'dynamic-servo', speedRadPerS: 10.472, stallTorqueNm: 0.176, operatingVoltageV: [4.8, 6.0], stallCurrentA: 0.65, positionNoiseDeg: 0.5 },
      }[depth],
  },
}))

addElectrical('servo-sg90', (depth) => ({
  name: 'sg90-electrical',
  model: {
    basic: 'servo-control-input',
    standard: 'servo-supply-and-pwm',
    advanced: 'servo-supply-pwm-stall',
  }[depth],
  kind: 'servo',
  terminals: [
    terminal('5v', 'power-positive', { polarity: 'positive', nominalVoltageV: 5 }),
    terminal('gnd', 'ground', { polarity: 'negative' }),
    terminal('pwm', 'pwm', { polarity: 'bidirectional', description: '50 Hz 控制脉冲 500–2400 µs' }),
  ],
  parameters: { operatingMinV: 4.8, operatingMaxV: 6.0, pwmFrequencyHz: 50, pulseMinUs: 500, pulseMaxUs: 2400, idleCurrentMa: 5, runningCurrentMa: 120, stallCurrentA: 0.65 },
  data: {
    wireOrder: ['gnd', '5v', 'pwm'],
    depthMode:
      {
        basic: 'ideal-control-input',
        standard: 'supply-with-running-current',
        advanced: 'supply-with-running-and-stall-current',
      }[depth],
  },
}))

addMechanical('servo-sg90', () => ({
  name: 'sg90-body-horn',
  model: 'sg90-rigid-body-with-horn',
  kind: 'servo',
  massKg: 0.009,
  static: false,
  centerOfMass: [0, 0.011, 0],
  inertiaKgm2: [9e-7, 9e-7, 9e-7],
  materialProperties: { friction: 0.45, restitution: 0.05 },
  colliders: [
    { id: 'body', shape: { kind: 'box', size: [0.0228, 0.0225, 0.0122] }, local: pose([0, 0.01125, 0]) },
    { id: 'ears', shape: { kind: 'box', size: [0.032, 0.0025, 0.0122] }, local: pose([0, 0.015, 0]) },
  ],
  joints: [jointSpec('horn', 'revolute', 'housing', 'horn', [0, 1, 0], [0, 0.029, 0], { portA: 'mount', portB: 'horn', limits: { min: -Math.PI / 2, max: Math.PI / 2 } })],
  data: { hornPort: 'horn', mountPort: 'mount', rotationAxisLocal: [0, 1, 0], angleRangeRad: [-Math.PI / 2, Math.PI / 2], speedRadPerS: 10.472 },
}))

/* ----------------------------------- Arm ----------------------------------- */

addBehavior('robot-arm', (depth) => ({
  name: 'robot-arm-4dof-root',
  model: {
    basic: 'arm-kinematic-basic',
    standard: 'arm-kinematic-limits',
    advanced: 'arm-dynamics-servo',
  }[depth],
  kind: 'robot-arm',
  inputs: ['pwm-base', 'pwm-shoulder', 'pwm-elbow', 'pwm-gripper'],
  outputs: ['jointAnglesRad', 'gripperOpeningM', 'endEffectorPose'],
  data: {
    dof: 4,
    joints: [
      { channel: 'pwm-base', jointId: 'joint-base', axisLocal: [0, 1, 0], limitsRad: [-Math.PI / 2, Math.PI / 2] },
      { channel: 'pwm-shoulder', jointId: 'joint-shoulder', axisLocal: [1, 0, 0], limitsRad: [deg(-20), deg(80)] },
      { channel: 'pwm-elbow', jointId: 'joint-elbow', axisLocal: [1, 0, 0], limitsRad: [0, deg(135)] },
      { channel: 'pwm-gripper', jointId: 'gripper', axisLocal: [0, 0, 1], limitsM: [0, 0.04] },
    ],
    linkLengthsM: { baseToShoulder: 0.07, upperArm: 0.16, forearm: 0.14, gripper: 0.06 },
    reachM: 0.42,
    payloadKg: 0.2,
    depthMode:
      {
        basic: { dynamics: false, collision: false, servoRateLimit: false },
        standard: { dynamics: false, collision: true, servoRateLimit: true, servoMaxSpeedRadPerS: 10.472 },
        advanced: { dynamics: true, collision: true, servoModel: 'servo-sg90', gravity: 9.81, payloadCoupling: true },
      }[depth],
  },
}))

addElectrical('robot-arm', (depth) => ({
  name: 'robot-arm-servo-interface',
  model: {
    basic: 'arm-servo-inputs',
    standard: 'arm-servo-interface',
    advanced: 'arm-servo-interface-dynamic',
  }[depth],
  kind: 'arm-controller',
  terminals: [
    terminal('pwm-base', 'pwm', { polarity: 'bidirectional' }),
    terminal('pwm-shoulder', 'pwm', { polarity: 'bidirectional' }),
    terminal('pwm-elbow', 'pwm', { polarity: 'bidirectional' }),
    terminal('pwm-gripper', 'pwm', { polarity: 'bidirectional' }),
    terminal('5v', 'power-positive', { polarity: 'positive', nominalVoltageV: 5 }),
    terminal('gnd', 'ground', { polarity: 'negative' }),
  ],
  parameters: { servoCount: 4, pwmFrequencyHz: 50, pulseMinUs: 500, pulseMaxUs: 2400, supplyVoltageV: 5 },
  data: {
    servos: [
      { channel: 'pwm-base', joint: 'base', limitsDeg: [-90, 90] },
      { channel: 'pwm-shoulder', joint: 'shoulder', limitsDeg: [-20, 80] },
      { channel: 'pwm-elbow', joint: 'elbow', limitsDeg: [0, 135] },
      { channel: 'pwm-gripper', joint: 'gripper', limitsM: [0, 0.04] },
    ],
    logicHighMinV: 2.0,
    depthMode:
      {
        basic: 'ideal-servo-inputs',
        standard: 'servo-inputs-with-running-current',
        advanced: 'servo-inputs-with-running-and-stall-current',
      }[depth],
  },
}))

addMechanical('robot-arm', () => ({
  name: 'robot-arm-base-body',
  model: 'robot-arm-base-static-joint',
  kind: 'arm-base',
  massKg: 0.32,
  static: false,
  centerOfMass: [0, 0.018, 0],
  inertiaKgm2: [0.0008, 0.0011, 0.0008],
  materialProperties: { friction: 0.5, restitution: 0.05 },
  colliders: [
    { id: 'base-plate', shape: { kind: 'cylinder', radius: 0.085, height: 0.012, axis: 'y' }, local: pose([0, 0.006, 0]) },
    { id: 'base-housing', shape: { kind: 'cylinder', radius: 0.045, height: 0.026, axis: 'y' }, local: pose([0, 0.025, 0]) },
  ],
  joints: [jointSpec('joint-base', 'revolute', 'base', 'turntable', [0, 1, 0], [0, 0.04, 0], { portA: 'turntable-mount', portB: 'mount-base', limits: { min: -Math.PI / 2, max: Math.PI / 2 }, damping: 0.002 })],
  data: { baseMountPort: 'base-mount', reachM: 0.42, jointBindings: { base: 'joint-base', shoulder: 'joint-shoulder', elbow: 'joint-elbow', gripper: 'gripper' } },
}))

addBehavior('arm-link', (depth) => ({
  name: 'robot-arm-link',
  model: {
    basic: 'arm-link-rigid-basic',
    standard: 'arm-link-rigid',
    advanced: 'arm-link-rigid-dynamic',
  }[depth],
  kind: 'arm-link',
  inputs: ['parentJointAngleRad'],
  outputs: ['linkPose', 'jointReactionTorqueNm'],
  data: {
    geometrySource: 'device.parameters',
    depthMode:
      {
        basic: { inertia: 'point-mass-at-tip' },
        standard: { inertia: 'rigid-box', jointLimitEnforcement: true },
        advanced: { inertia: 'rigid-box', jointDamping: 0.002, gravityReaction: true },
      }[depth],
  },
}))

function linkMechanical(
  family: string,
  spec: {
    name: string
    massKg: number
    centerOfMass: Vec3
    inertiaKgm2: Vec3
    colliders: MechanicalModelSpec['colliders']
    joints: MechanicalJointSpec[]
    data: Record<string, unknown>
  },
): void {
  addMechanical(family, () => ({
    name: spec.name,
    model: 'arm-link-rigid-body',
    kind: 'jointed-link',
    massKg: spec.massKg,
    static: false,
    centerOfMass: spec.centerOfMass,
    inertiaKgm2: spec.inertiaKgm2,
    materialProperties: { friction: 0.45, restitution: 0.05 },
    colliders: spec.colliders,
    joints: spec.joints,
    data: spec.data,
  }))
}

linkMechanical('arm-turntable', {
  name: 'arm-turntable-link',
  massKg: 0.12,
  centerOfMass: [0, 0.035, 0],
  inertiaKgm2: [0.00012, 0.00016, 0.00012],
  colliders: [
    { id: 'disc', shape: { kind: 'cylinder', radius: 0.045, height: 0.012, axis: 'y' }, local: pose([0, 0.006, 0]) },
    { id: 'column', shape: { kind: 'box', size: [0.032, 0.058, 0.026] }, local: pose([0, 0.041, 0]) },
    { id: 'shoulder-hub', shape: { kind: 'cylinder', radius: 0.018, height: 0.04, axis: 'x' }, local: pose([0, 0.07, 0]) },
  ],
  joints: [jointSpec('joint-shoulder', 'revolute', 'turntable', 'upper-arm', [1, 0, 0], [0, 0.07, 0], { portA: 'shoulder-mount', portB: 'mount-base', limits: { min: deg(-20), max: deg(80) }, damping: 0.002 })],
  data: { mountBasePort: 'mount-base', shoulderMountPort: 'shoulder-mount', childPart: 'upper-arm' },
})

linkMechanical('arm-upper-link', {
  name: 'arm-upper-link-body',
  massKg: 0.08,
  centerOfMass: [0, 0, 0.08],
  inertiaKgm2: [0.00018, 0.00018, 0.00004],
  colliders: [
    { id: 'shoulder-hub', shape: { kind: 'cylinder', radius: 0.018, height: 0.036, axis: 'x' }, local: pose([0, 0, 0]) },
    { id: 'beam', shape: { kind: 'box', size: [0.022, 0.014, 0.126] }, local: pose([0, 0, 0.08]) },
    { id: 'elbow-hub', shape: { kind: 'cylinder', radius: 0.016, height: 0.032, axis: 'x' }, local: pose([0, 0, 0.16]) },
  ],
  joints: [jointSpec('joint-elbow', 'revolute', 'upper-arm', 'forearm', [1, 0, 0], [0, 0, 0.16], { portA: 'elbow-mount', portB: 'mount-base', limits: { min: 0, max: deg(135) }, damping: 0.002 })],
  data: { mountBasePort: 'mount-base', elbowMountPort: 'elbow-mount', childPart: 'forearm', lengthM: 0.16 },
})

linkMechanical('arm-forearm-link', {
  name: 'arm-forearm-link-body',
  massKg: 0.05,
  centerOfMass: [0, 0, 0.07],
  inertiaKgm2: [0.00008, 0.00008, 0.00002],
  colliders: [
    { id: 'elbow-hub', shape: { kind: 'cylinder', radius: 0.016, height: 0.032, axis: 'x' }, local: pose([0, 0, 0]) },
    { id: 'beam', shape: { kind: 'box', size: [0.018, 0.012, 0.11] }, local: pose([0, 0, 0.07]) },
    { id: 'wrist-hub', shape: { kind: 'cylinder', radius: 0.014, height: 0.028, axis: 'x' }, local: pose([0, 0, 0.14]) },
  ],
  joints: [jointSpec('joint-wrist', 'fixed', 'forearm', 'gripper', [0, 0, 1], [0, 0, 0.14], { portA: 'gripper-mount', portB: 'mount-base' })],
  data: { mountBasePort: 'mount-base', gripperMountPort: 'gripper-mount', childPart: 'gripper', lengthM: 0.14 },
})

linkMechanical('arm-gripper', {
  name: 'arm-gripper-body',
  massKg: 0.035,
  centerOfMass: [0, 0, 0.03],
  inertiaKgm2: [0.00003, 0.00003, 0.00002],
  colliders: [
    { id: 'housing', shape: { kind: 'box', size: [0.034, 0.022, 0.028] }, local: pose([0, 0, 0.014]) },
    { id: 'jaw-left', shape: { kind: 'box', size: [0.007, 0.016, 0.042] }, local: pose([-0.015, 0, 0.045]) },
    { id: 'jaw-right', shape: { kind: 'box', size: [0.007, 0.016, 0.042] }, local: pose([0.015, 0, 0.045]) },
  ],
  joints: [],
  data: { mountBasePort: 'mount-base', openingRangeM: [0, 0.04], jawAxisLocal: [1, 0, 0], gripZoneLocal: { center: [0, 0, 0.052], halfExtents: [0.011, 0.008, 0.02] } },
})

/* -------------------------------- Workpieces ------------------------------- */

addBehavior('workpiece', (depth) => ({
  name: 'sorting-workpiece',
  model: {
    basic: 'workpiece-kinematic',
    standard: 'workpiece-rigid',
    advanced: 'workpiece-rigid-optical',
  }[depth],
  kind: 'workpiece',
  inputs: ['externalForce'],
  outputs: ['pose', 'contactEvents', 'surfaceColor'],
  data: {
    opticalColorSource: 'device.parameters.opticalColor',
    sizeM: [0.04, 0.04, 0.04],
    depthMode:
      {
        basic: { massMode: 'kinematic-on-conveyor', friction: 0.5 },
        standard: { massSource: 'device.parameters.massKg', friction: 0.5, restitution: 0.1 },
        advanced: { massSource: 'device.parameters.massKg', friction: 0.5, restitution: 0.1, contactEvents: ['enter', 'leave'], opticalReflectance: 0.6 },
      }[depth],
  },
}))

addMechanical('workpiece', () => ({
  name: 'workpiece-cube-40mm',
  model: 'rigid-cube-40mm',
  kind: 'rigid-body',
  massKg: 0.06,
  static: false,
  centerOfMass: [0, 0.02, 0],
  inertiaKgm2: [1.6e-5, 1.6e-5, 1.6e-5],
  materialProperties: { friction: 0.5, restitution: 0.1 },
  colliders: [{ id: 'cube', shape: { kind: 'box', size: [0.04, 0.04, 0.04] }, local: pose([0, 0.02, 0]), friction: 0.5, restitution: 0.1 }],
  joints: [],
  data: { sizeM: [0.04, 0.04, 0.04], graspable: true },
}))

/* ---------------------------------- Bins ----------------------------------- */

addBehavior('sorting-bin', (depth) => ({
  name: 'sorting-bin-zone',
  model: {
    basic: 'bin-containment-basic',
    standard: 'bin-placement-zone',
    advanced: 'bin-process-count',
  }[depth],
  kind: 'sorting-bin',
  inputs: ['workpiecePose', 'workpieceColor'],
  outputs: ['occupancy', 'lastPlacementColor', 'placementCount'],
  data: {
    capacity: 5,
    acceptedColorSource: 'device.parameters.acceptedColor',
    interiorM: [0.174, 0.05, 0.114],
    depthMode:
      {
        basic: { detection: 'center-inside-box' },
        standard: { detection: 'full-interior-blocks', placementMarginM: 0.015, countOnlyMatchingColor: true },
        advanced: { detection: 'contact-enter-leave', placementMarginM: 0.015, resetOnStop: true, overflowEvent: true },
      }[depth],
  },
}))

addMechanical('sorting-bin', () => ({
  name: 'sorting-bin-container',
  model: 'open-top-bin-static',
  kind: 'container',
  massKg: 1.2,
  static: true,
  centerOfMass: [0, 0.02, 0],
  materialProperties: { friction: 0.55, restitution: 0.08 },
  colliders: [
    { id: 'bottom', shape: { kind: 'box', size: [0.18, 0.004, 0.12] }, local: pose([0, 0.002, 0]) },
    { id: 'wall-front', shape: { kind: 'box', size: [0.18, 0.05, 0.003] }, local: pose([0, 0.027, 0.0585]) },
    { id: 'wall-back', shape: { kind: 'box', size: [0.18, 0.05, 0.003] }, local: pose([0, 0.027, -0.0585]) },
    { id: 'wall-left', shape: { kind: 'box', size: [0.003, 0.05, 0.114] }, local: pose([-0.0885, 0.027, 0]) },
    { id: 'wall-right', shape: { kind: 'box', size: [0.003, 0.05, 0.114] }, local: pose([0.0885, 0.027, 0]) },
  ],
  joints: [],
  data: { interiorHalfExtentsM: [0.087, 0.05, 0.057], placementZoneLocalCenter: [0, 0.03, 0] },
}))

/* --------------------------------- Table ----------------------------------- */

addBehavior('table', (depth) => ({
  name: 'industrial-workbench',
  model: {
    basic: 'work-surface-basic',
    standard: 'work-surface-mounts',
    advanced: 'work-surface-instrumented',
  }[depth],
  kind: 'work-surface',
  inputs: [],
  outputs: [],
  data: {
    surfaceLocalY: 0.75,
    topSizeM: [1.2, 0.6],
    mountPorts: ['mount-conveyor', 'mount-arm', 'mount-bin-red', 'mount-bin-blue'],
    depthMode:
      {
        basic: { friction: 0.6 },
        standard: { friction: 0.6, loadCapacityKg: 50, mountSnap: true },
        advanced: { friction: 0.6, loadCapacityKg: 50, mountSnap: true, vibrationDamping: true },
      }[depth],
  },
}))

addMechanical('table', () => ({
  name: 'industrial-workbench-body',
  model: 'workbench-static-frame',
  kind: 'static-body',
  massKg: 28,
  static: true,
  centerOfMass: [0, 0.45, 0],
  materialProperties: { friction: 0.6, restitution: 0.02 },
  colliders: [
    { id: 'tabletop', shape: { kind: 'box', size: [1.2, 0.03, 0.6] }, local: pose([0, 0.735, 0]) },
    { id: 'leg-fl', shape: { kind: 'box', size: [0.04, 0.72, 0.04] }, local: pose([-0.56, 0.36, 0.26]) },
    { id: 'leg-fr', shape: { kind: 'box', size: [0.04, 0.72, 0.04] }, local: pose([0.56, 0.36, 0.26]) },
    { id: 'leg-bl', shape: { kind: 'box', size: [0.04, 0.72, 0.04] }, local: pose([-0.56, 0.36, -0.26]) },
    { id: 'leg-br', shape: { kind: 'box', size: [0.04, 0.72, 0.04] }, local: pose([0.56, 0.36, -0.26]) },
  ],
  joints: [],
  data: { topSurfaceLocalY: 0.75, mountPorts: ['mount-conveyor', 'mount-arm', 'mount-bin-red', 'mount-bin-blue'] },
}))

/* ------------------- Electronics: D40 teaching components ------------------ */

const D42_INVALID_INPUT_POLICY =
  'D42: 漏接、悬空或无效信号与供电保持无效并给出定位诊断，不以 0 V 作为有效输入或结果'
const LOGIC_INTERNAL_SUPPLY_V = 3.3
const LOGIC_OUTPUT_RESISTANCE_OHM = 25
const OPAMP_INTERNAL_POSITIVE_SUPPLY_V = 12
const OPAMP_INTERNAL_NEGATIVE_SUPPLY_V = -12

function digitalChannels(portIds: string[]): Record<string, string> {
  return Object.fromEntries(portIds.map((portId) => [portId, `digital:<part>:${portId}`]))
}

function logicSupplyData(depth: Depth): Record<string, unknown> {
  if (depth === 'basic') {
    return {
      mode: 'internal',
      voltageV: LOGIC_INTERNAL_SUPPLY_V,
      referencePort: 'GND',
      powerPinsRequireWiring: false,
      thresholdV: LOGIC_INTERNAL_SUPPLY_V / 2,
    }
  }
  return {
    mode: 'external',
    powerPinsRequireWiring: true,
    requiredPorts: ['VCC', 'GND'],
    threshold: 'VCC / 2',
    missingSupplyDiagnostic: 'VCC 或 GND 漏接、悬空或供电无效时报告供电缺失诊断，不将缺失供电按 0 V 处理',
  }
}

function logicElectricalParameters(depth: Depth): Record<string, unknown> {
  return {
    outputResistanceOhm: 'device.parameters.outputResistanceOhm',
    thresholdRatio: 0.5,
    internalSupplyV: LOGIC_INTERNAL_SUPPLY_V,
    powerPinsRequireWiring: depth !== 'basic',
  }
}

addBehavior('diode', (depth) => ({
  name: 'diode-behavior',
  model: {
    basic: 'diode-piecewise-linear-basic',
    standard: 'diode-piecewise-linear',
    advanced: 'diode-piecewise-linear-iterative',
  }[depth],
  kind: 'diode',
  inputs: ['anodeCathodeVoltageV'],
  outputs: ['forwardCurrentA', 'conducting'],
  data: {
    model: 'piecewise-linear',
    forwardVoltageV: 0.65,
    seriesResistanceOhm: 2,
    offResistanceOhm: 1e9,
    parameterSources: {
      forwardVoltageV: 'device.parameters.forwardVoltageV',
      seriesResistanceOhm: 'device.parameters.seriesResistanceOhm',
      offResistanceOhm: 'device.parameters.offResistanceOhm',
    },
    conduction: 'V(anode) - V(cathode) >= forwardVoltageV',
    currentChannel: 'current:branch:<part>',
    currentDirection: 'anode -> cathode',
    brightness: 'none',
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'piecewise-linear-basic',
      standard: 'piecewise-linear',
      advanced: 'piecewise-linear-iterative',
    }[depth],
  },
}))

addElectrical('diode', (depth) => ({
  name: 'diode-electrical',
  model: {
    basic: 'diode-piecewise-linear-basic',
    standard: 'diode-piecewise-linear',
    advanced: 'diode-piecewise-linear-iterative',
  }[depth],
  kind: 'diode',
  terminals: [
    terminal('anode', 'passive', { polarity: 'positive', description: '阳极，正向电流流入' }),
    terminal('cathode', 'passive', { polarity: 'negative', description: '阴极，正向电流流出' }),
  ],
  parameters: {
    forwardVoltageV: 'device.parameters.forwardVoltageV',
    seriesResistanceOhm: 'device.parameters.seriesResistanceOhm',
    offResistanceOhm: 'device.parameters.offResistanceOhm',
  },
  data: {
    model: 'piecewise-linear',
    defaults: { forwardVoltageV: 0.65, seriesResistanceOhm: 2, offResistanceOhm: 1e9 },
    forwardBranch: 'V(anode) - V(cathode) = forwardVoltageV + I * seriesResistanceOhm',
    reverseBranch: 'I = (V(anode) - V(cathode)) / offResistanceOhm',
    currentChannel: 'current:branch:<part>',
    currentSign: 'anode-to-cathode positive',
    independentCurrent: true,
    brightness: 'none',
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'piecewise-linear-basic',
      standard: 'piecewise-linear',
      advanced: 'piecewise-linear-iterative',
    }[depth],
  },
}))

addBehavior('npn', (depth) => ({
  name: 'npn-behavior',
  model: {
    basic: 'npn-regions-basic',
    standard: 'npn-regions-piecewise',
    advanced: 'npn-regions-piecewise-iterative',
  }[depth],
  kind: 'npn',
  inputs: ['baseEmitterVoltageV', 'collectorEmitterVoltageV'],
  outputs: ['region', 'collectorCurrentA', 'baseCurrentA', 'emitterCurrentA'],
  data: {
    model: 'npn-three-region-teaching',
    regions: ['cutoff', 'active', 'saturation'],
    regionConditions: {
      cutoff: 'V_BE < baseEmitterVoltageV',
      active: 'V_BE >= baseEmitterVoltageV && V_CE >= saturationVoltageV',
      saturation: 'V_BE >= baseEmitterVoltageV && V_CE < saturationVoltageV',
    },
    currentGain: 100,
    baseEmitterVoltageV: 0.7,
    saturationVoltageV: 0.2,
    baseResistanceOhm: 50,
    parameterSources: {
      currentGain: 'device.parameters.currentGain',
      baseEmitterVoltageV: 'device.parameters.baseEmitterVoltageV',
      saturationVoltageV: 'device.parameters.saturationVoltageV',
      baseResistanceOhm: 'device.parameters.baseResistanceOhm',
    },
    currentChannel: 'current:branch:<part>',
    measuredCurrent: 'collector-inflow-current',
    collectorInflowChannel: 'current:branch:<part>',
    currentDirection: 'collector inflow positive, emitter outflow positive',
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'regions-basic',
      standard: 'regions-piecewise',
      advanced: 'regions-piecewise-iterative',
    }[depth],
  },
}))

addElectrical('npn', (depth) => ({
  name: 'npn-electrical',
  model: {
    basic: 'npn-regions-basic',
    standard: 'npn-regions-piecewise',
    advanced: 'npn-regions-piecewise-iterative',
  }[depth],
  kind: 'npn',
  terminals: [
    terminal('B', 'signal', { polarity: 'positive', description: '基极控制输入' }),
    terminal('C', 'signal', { polarity: 'positive', description: '集电极，集电极电流流入' }),
    terminal('E', 'signal', { polarity: 'negative', description: '发射极，电流流出' }),
  ],
  parameters: {
    currentGain: 'device.parameters.currentGain',
    baseEmitterVoltageV: 'device.parameters.baseEmitterVoltageV',
    saturationVoltageV: 'device.parameters.saturationVoltageV',
    baseResistanceOhm: 'device.parameters.baseResistanceOhm',
  },
  data: {
    model: 'npn-three-region-teaching',
    defaults: { currentGain: 100, baseEmitterVoltageV: 0.7, saturationVoltageV: 0.2, baseResistanceOhm: 50 },
    regions: ['cutoff', 'active', 'saturation'],
    regionConditions: {
      cutoff: 'V_BE < baseEmitterVoltageV',
      active: 'V_BE >= baseEmitterVoltageV && V_CE >= saturationVoltageV',
      saturation: 'V_BE >= baseEmitterVoltageV && V_CE < saturationVoltageV',
    },
    currentChannel: 'current:branch:<part>',
    measuredCurrent: 'collector-inflow-current',
    collectorInflowChannel: 'current:branch:<part>',
    currentSign: 'collector-to-emitter inflow positive',
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'regions-basic',
      standard: 'regions-piecewise',
      advanced: 'regions-piecewise-iterative',
    }[depth],
  },
}))

function opampSupplyData(depth: Depth): Record<string, unknown> {
  if (depth === 'basic') {
    return {
      mode: 'internal',
      positiveRailV: OPAMP_INTERNAL_POSITIVE_SUPPLY_V,
      negativeRailV: OPAMP_INTERNAL_NEGATIVE_SUPPLY_V,
      powerPinsRequireWiring: false,
    }
  }
  return {
    mode: 'external',
    powerPinsRequireWiring: true,
    requiredPorts: ['V+', 'V-'],
    missingSupplyDiagnostic: 'V+ 或 V- 漏接、悬空或供电无效时报告供电缺失诊断，不将缺失供电按 0 V 处理',
  }
}

addBehavior('opamp', (depth) => ({
  name: 'opamp-behavior',
  model: {
    basic: 'opamp-rail-limited-internal-supply',
    standard: 'opamp-rail-limited-external-supply',
    advanced: 'opamp-rail-limited-external-supply-iterative',
  }[depth],
  kind: 'opamp',
  inputs: ['inPlusVoltageV', 'inMinusVoltageV', 'positiveSupplyV', 'negativeSupplyV'],
  outputs: ['outputVoltageV', 'outputCurrentA', 'railLimited'],
  data: {
    model: 'rail-limited-opamp',
    openLoopGain: 100000,
    outputResistanceOhm: 10,
    outputRelation: 'Vout = clamp(openLoopGain * (V(IN+) - V(IN-)), V-, V+) with outputResistanceOhm in series',
    parameterSources: {
      openLoopGain: 'device.parameters.openLoopGain',
      outputResistanceOhm: 'device.parameters.outputResistanceOhm',
    },
    supply: opampSupplyData(depth),
    currentChannel: 'current:branch:<part>',
    measuredCurrent: 'output-source-current',
    outputSourceCurrentChannel: 'current:branch:<part>',
    currentSign: 'current flowing out of OUT is positive',
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'rail-limited-internal-supply',
      standard: 'rail-limited-external-supply',
      advanced: 'rail-limited-external-supply-iterative',
    }[depth],
  },
}))

addElectrical('opamp', (depth) => ({
  name: 'opamp-electrical',
  model: {
    basic: 'opamp-rail-limited-internal-supply',
    standard: 'opamp-rail-limited-external-supply',
    advanced: 'opamp-rail-limited-external-supply-iterative',
  }[depth],
  kind: 'opamp',
  terminals: [
    terminal('IN+', 'signal', { polarity: 'positive', description: '同相输入' }),
    terminal('IN-', 'signal', { polarity: 'negative', description: '反相输入' }),
    terminal('OUT', 'signal', { polarity: 'positive', description: '输出，流出电流为正' }),
    terminal('V+', 'power-positive', { polarity: 'positive', description: '正电源轨' }),
    terminal('V-', 'power-negative', { polarity: 'negative', description: '负电源轨' }),
  ],
  parameters: {
    openLoopGain: 'device.parameters.openLoopGain',
    outputResistanceOhm: 'device.parameters.outputResistanceOhm',
    internalPositiveSupplyV: OPAMP_INTERNAL_POSITIVE_SUPPLY_V,
    internalNegativeSupplyV: OPAMP_INTERNAL_NEGATIVE_SUPPLY_V,
  },
  data: {
    model: 'rail-limited-opamp',
    defaults: { openLoopGain: 100000, outputResistanceOhm: 10 },
    outputRelation: 'Vout = clamp(openLoopGain * (V(IN+) - V(IN-)), V-, V+) with outputResistanceOhm in series',
    supply: opampSupplyData(depth),
    currentChannel: 'current:branch:<part>',
    measuredCurrent: 'output-source-current',
    outputSourceCurrentChannel: 'current:branch:<part>',
    currentSign: 'current flowing out of OUT is positive',
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'rail-limited-internal-supply',
      standard: 'rail-limited-external-supply',
      advanced: 'rail-limited-external-supply-iterative',
    }[depth],
  },
}))

const logicGateOptions = ['and', 'or', 'not', 'nand', 'nor', 'xor', 'xnor'] as const
const logicGateTruth = {
  and: 'Y = A & B',
  or: 'Y = A | B',
  not: 'Y = !A; B unused',
  nand: 'Y = !(A & B)',
  nor: 'Y = !(A | B)',
  xor: 'Y = A ^ B',
  xnor: 'Y = !(A ^ B)',
}

addBehavior('logic-gate', (depth) => ({
  name: 'logic-gate-behavior',
  model: {
    basic: 'logic-gate-basic',
    standard: 'logic-gate-external-supply',
    advanced: 'logic-gate-external-supply-timed',
  }[depth],
  kind: 'logic-gate',
  inputs: ['A', 'B'],
  outputs: ['Y'],
  data: {
    model: 'combinational-logic-gate',
    gateParameter: 'device.parameters.gate',
    gateOptions: [...logicGateOptions],
    defaultGate: 'and',
    notIgnoredInput: 'B',
    truth: logicGateTruth,
    digitalChannels: digitalChannels(['A', 'B', 'Y']),
    digitalChannelPattern: 'digital:<part>:<PORT>',
    nodeInteraction: 'real electrical nodes with digital board, signal generator, power supply and external circuits',
    powerPortsExcludedFromDigitalChannels: ['VCC', 'GND'],
    outputResistanceOhm: LOGIC_OUTPUT_RESISTANCE_OHM,
    threshold: 'VCC / 2',
    supply: logicSupplyData(depth),
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'internal-3v3-supply',
      standard: 'external-supply',
      advanced: 'external-supply-timed',
    }[depth],
  },
}))

addElectrical('logic-gate', (depth) => ({
  name: 'logic-gate-electrical',
  model: {
    basic: 'logic-gate-basic',
    standard: 'logic-gate-external-supply',
    advanced: 'logic-gate-external-supply-timed',
  }[depth],
  kind: 'logic-gate',
  terminals: [
    terminal('A', 'signal', { polarity: 'positive', description: '逻辑输入 A' }),
    terminal('B', 'signal', { polarity: 'positive', description: '逻辑输入 B（gate=not 时不使用）' }),
    terminal('Y', 'signal', { polarity: 'positive', description: '逻辑输出 Y' }),
    terminal('VCC', 'power-positive', { polarity: 'positive', nominalVoltageV: LOGIC_INTERNAL_SUPPLY_V, description: '逻辑电源输入' }),
    terminal('GND', 'ground', { polarity: 'negative', description: '逻辑地' }),
  ],
  parameters: logicElectricalParameters(depth),
  data: {
    model: 'combinational-logic-gate',
    gateParameter: 'device.parameters.gate',
    gateOptions: [...logicGateOptions],
    defaultGate: 'and',
    notIgnoredInput: 'B',
    truth: logicGateTruth,
    digitalChannels: digitalChannels(['A', 'B', 'Y']),
    digitalChannelPattern: 'digital:<part>:<PORT>',
    nodeInteraction: 'real electrical nodes with digital board, signal generator, power supply and external circuits',
    powerPortsExcludedFromDigitalChannels: ['VCC', 'GND'],
    outputResistanceOhm: LOGIC_OUTPUT_RESISTANCE_OHM,
    threshold: 'VCC / 2',
    supply: logicSupplyData(depth),
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'internal-3v3-supply',
      standard: 'external-supply',
      advanced: 'external-supply-timed',
    }[depth],
  },
}))

addBehavior('d-flip-flop', (depth) => ({
  name: 'd-flip-flop-behavior',
  model: {
    basic: 'd-flip-flop-basic',
    standard: 'd-flip-flop-external-supply',
    advanced: 'd-flip-flop-external-supply-timed',
  }[depth],
  kind: 'd-flip-flop',
  inputs: ['D', 'CLK'],
  outputs: ['Q', 'QN'],
  data: {
    model: 'rising-edge-d-flip-flop',
    trigger: 'CLK rising edge',
    initialQParameter: 'device.parameters.initialQ',
    defaultInitialQ: false,
    outputsComplementary: 'QN = !Q',
    digitalChannels: digitalChannels(['D', 'CLK', 'Q', 'QN']),
    digitalChannelPattern: 'digital:<part>:<PORT>',
    nodeInteraction: 'real electrical nodes with digital board, signal generator, power supply and external circuits',
    powerPortsExcludedFromDigitalChannels: ['VCC', 'GND'],
    outputResistanceOhm: LOGIC_OUTPUT_RESISTANCE_OHM,
    threshold: 'VCC / 2',
    supply: logicSupplyData(depth),
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'internal-3v3-supply',
      standard: 'external-supply',
      advanced: 'external-supply-timed',
    }[depth],
  },
}))

addElectrical('d-flip-flop', (depth) => ({
  name: 'd-flip-flop-electrical',
  model: {
    basic: 'd-flip-flop-basic',
    standard: 'd-flip-flop-external-supply',
    advanced: 'd-flip-flop-external-supply-timed',
  }[depth],
  kind: 'd-flip-flop',
  terminals: [
    terminal('D', 'signal', { polarity: 'positive', description: '数据输入 D' }),
    terminal('CLK', 'signal', { polarity: 'positive', description: '时钟输入 CLK，上升沿触发' }),
    terminal('Q', 'signal', { polarity: 'positive', description: '同相输出 Q' }),
    terminal('QN', 'signal', { polarity: 'positive', description: '反相输出 QN' }),
    terminal('VCC', 'power-positive', { polarity: 'positive', nominalVoltageV: LOGIC_INTERNAL_SUPPLY_V, description: '逻辑电源输入' }),
    terminal('GND', 'ground', { polarity: 'negative', description: '逻辑地' }),
  ],
  parameters: {
    ...logicElectricalParameters(depth),
    initialQ: 'device.parameters.initialQ',
  },
  data: {
    model: 'rising-edge-d-flip-flop',
    trigger: 'CLK rising edge',
    initialQParameter: 'device.parameters.initialQ',
    defaultInitialQ: false,
    outputsComplementary: 'QN = !Q',
    digitalChannels: digitalChannels(['D', 'CLK', 'Q', 'QN']),
    digitalChannelPattern: 'digital:<part>:<PORT>',
    nodeInteraction: 'real electrical nodes with digital board, signal generator, power supply and external circuits',
    powerPortsExcludedFromDigitalChannels: ['VCC', 'GND'],
    outputResistanceOhm: LOGIC_OUTPUT_RESISTANCE_OHM,
    threshold: 'VCC / 2',
    supply: logicSupplyData(depth),
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'internal-3v3-supply',
      standard: 'external-supply',
      advanced: 'external-supply-timed',
    }[depth],
  },
}))

addBehavior('counter-2bit', (depth) => ({
  name: 'counter-2bit-behavior',
  model: {
    basic: 'counter-2bit-basic',
    standard: 'counter-2bit-external-supply',
    advanced: 'counter-2bit-external-supply-timed',
  }[depth],
  kind: 'counter-2bit',
  inputs: ['CLK', 'RST'],
  outputs: ['Q0', 'Q1'],
  data: {
    model: '2-bit-binary-counter',
    clockTrigger: 'CLK rising edge increments count',
    sequence: ['00', '01', '10', '11'],
    reset: 'asynchronous active-high RST resets to 00',
    initialCount: 0,
    bitOrder: { Q0: 'LSB', Q1: 'MSB' },
    digitalChannels: digitalChannels(['CLK', 'RST', 'Q0', 'Q1']),
    digitalChannelPattern: 'digital:<part>:<PORT>',
    nodeInteraction: 'real electrical nodes with digital board, signal generator, power supply and external circuits',
    powerPortsExcludedFromDigitalChannels: ['VCC', 'GND'],
    outputResistanceOhm: LOGIC_OUTPUT_RESISTANCE_OHM,
    threshold: 'VCC / 2',
    supply: logicSupplyData(depth),
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'internal-3v3-supply',
      standard: 'external-supply',
      advanced: 'external-supply-timed',
    }[depth],
  },
}))

addElectrical('counter-2bit', (depth) => ({
  name: 'counter-2bit-electrical',
  model: {
    basic: 'counter-2bit-basic',
    standard: 'counter-2bit-external-supply',
    advanced: 'counter-2bit-external-supply-timed',
  }[depth],
  kind: 'counter-2bit',
  terminals: [
    terminal('CLK', 'signal', { polarity: 'positive', description: '计数时钟输入，上升沿递增' }),
    terminal('RST', 'signal', { polarity: 'positive', description: '异步复位输入，高电平有效' }),
    terminal('Q0', 'signal', { polarity: 'positive', description: '计数输出低位 Q0' }),
    terminal('Q1', 'signal', { polarity: 'positive', description: '计数输出高位 Q1' }),
    terminal('VCC', 'power-positive', { polarity: 'positive', nominalVoltageV: LOGIC_INTERNAL_SUPPLY_V, description: '逻辑电源输入' }),
    terminal('GND', 'ground', { polarity: 'negative', description: '逻辑地' }),
  ],
  parameters: logicElectricalParameters(depth),
  data: {
    model: '2-bit-binary-counter',
    clockTrigger: 'CLK rising edge increments count',
    sequence: ['00', '01', '10', '11'],
    reset: 'asynchronous active-high RST resets to 00',
    initialCount: 0,
    bitOrder: { Q0: 'LSB', Q1: 'MSB' },
    digitalChannels: digitalChannels(['CLK', 'RST', 'Q0', 'Q1']),
    digitalChannelPattern: 'digital:<part>:<PORT>',
    nodeInteraction: 'real electrical nodes with digital board, signal generator, power supply and external circuits',
    powerPortsExcludedFromDigitalChannels: ['VCC', 'GND'],
    outputResistanceOhm: LOGIC_OUTPUT_RESISTANCE_OHM,
    threshold: 'VCC / 2',
    supply: logicSupplyData(depth),
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'internal-3v3-supply',
      standard: 'external-supply',
      advanced: 'external-supply-timed',
    }[depth],
  },
}))

const decoderSelection = [
  { A1: 0, A0: 0, selected: 'Y0' },
  { A1: 0, A0: 1, selected: 'Y1' },
  { A1: 1, A0: 0, selected: 'Y2' },
  { A1: 1, A0: 1, selected: 'Y3' },
]

addBehavior('decoder-2to4', (depth) => ({
  name: 'decoder-2to4-behavior',
  model: {
    basic: 'decoder-2to4-basic',
    standard: 'decoder-2to4-external-supply',
    advanced: 'decoder-2to4-external-supply-timed',
  }[depth],
  kind: 'decoder-2to4',
  inputs: ['A0', 'A1'],
  outputs: ['Y0', 'Y1', 'Y2', 'Y3'],
  data: {
    model: '2-to-4-active-high-decoder',
    addressOrder: { A0: 'LSB', A1: 'MSB' },
    selection: decoderSelection,
    activeOutput: 'selected Yn high, all other Y outputs low',
    digitalChannels: digitalChannels(['A0', 'A1', 'Y0', 'Y1', 'Y2', 'Y3']),
    digitalChannelPattern: 'digital:<part>:<PORT>',
    nodeInteraction: 'real electrical nodes with digital board, signal generator, power supply and external circuits',
    powerPortsExcludedFromDigitalChannels: ['VCC', 'GND'],
    outputResistanceOhm: LOGIC_OUTPUT_RESISTANCE_OHM,
    threshold: 'VCC / 2',
    supply: logicSupplyData(depth),
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'internal-3v3-supply',
      standard: 'external-supply',
      advanced: 'external-supply-timed',
    }[depth],
  },
}))

addElectrical('decoder-2to4', (depth) => ({
  name: 'decoder-2to4-electrical',
  model: {
    basic: 'decoder-2to4-basic',
    standard: 'decoder-2to4-external-supply',
    advanced: 'decoder-2to4-external-supply-timed',
  }[depth],
  kind: 'decoder-2to4',
  terminals: [
    terminal('A0', 'signal', { polarity: 'positive', description: '地址输入低位 A0' }),
    terminal('A1', 'signal', { polarity: 'positive', description: '地址输入高位 A1' }),
    terminal('Y0', 'signal', { polarity: 'positive', description: '地址 00 选中输出 Y0' }),
    terminal('Y1', 'signal', { polarity: 'positive', description: '地址 01 选中输出 Y1' }),
    terminal('Y2', 'signal', { polarity: 'positive', description: '地址 10 选中输出 Y2' }),
    terminal('Y3', 'signal', { polarity: 'positive', description: '地址 11 选中输出 Y3' }),
    terminal('VCC', 'power-positive', { polarity: 'positive', nominalVoltageV: LOGIC_INTERNAL_SUPPLY_V, description: '逻辑电源输入' }),
    terminal('GND', 'ground', { polarity: 'negative', description: '逻辑地' }),
  ],
  parameters: logicElectricalParameters(depth),
  data: {
    model: '2-to-4-active-high-decoder',
    addressOrder: { A0: 'LSB', A1: 'MSB' },
    selection: decoderSelection,
    activeOutput: 'selected Yn high, all other Y outputs low',
    digitalChannels: digitalChannels(['A0', 'A1', 'Y0', 'Y1', 'Y2', 'Y3']),
    digitalChannelPattern: 'digital:<part>:<PORT>',
    nodeInteraction: 'real electrical nodes with digital board, signal generator, power supply and external circuits',
    powerPortsExcludedFromDigitalChannels: ['VCC', 'GND'],
    outputResistanceOhm: LOGIC_OUTPUT_RESISTANCE_OHM,
    threshold: 'VCC / 2',
    supply: logicSupplyData(depth),
    invalidInputPolicy: D42_INVALID_INPUT_POLICY,
    depthMode: {
      basic: 'internal-3v3-supply',
      standard: 'external-supply',
      advanced: 'external-supply-timed',
    }[depth],
  },
}))

export const modelRegistry = {
  behavior: Object.fromEntries(behaviors.map((item) => [item.assetId, item])),
  electrical: Object.fromEntries(electricals.map((item) => [item.assetId, item])),
  mechanical: Object.fromEntries(mechanicals.map((item) => [item.assetId, item])),
}

export function refsForDepth(depth: Depth, kind: 'behavior' | 'electrical' | 'mechanical', family: string): AssetRef {
  return assetRef(modelAssetId(kind, family, depth))
}
