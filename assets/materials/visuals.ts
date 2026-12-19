import type { DeviceDefinition, Vec3 } from '@edu/contracts'
import type { VisualLabel, VisualModelSpec, VisualPrimitive } from '../src/types'
import { box, cylinder, indicator, label, ring, sphere, visualModel } from '../src/visual'
import { IDENTITY_ROTATION, rotationZ } from '../src/pose'
import { ESP32_PIN_DEFINITIONS, topTextRotation } from '../src/esp32Pins'
import {
  counter2Bit,
  DIP_BODY_HEIGHT_M,
  DIP_BODY_STANDOFF_M,
  DIP_BODY_WIDTH_M,
  DIP_NOTCH_DEPTH_M,
  DIP_NOTCH_WIDTH_M,
  DIP_ROW_SPACING_M,
  dFlipFlop,
  decoder2To4,
  dipBodyLengthM,
  dipPinPosition,
  logicGate,
  npn,
  opamp,
} from '../definitions/electronics'

function esp32Visual(): VisualModelSpec {
  const labels = ESP32_PIN_DEFINITIONS.map((pin) =>
    label(
      `pin-${pin.id}`,
      pin.label,
      [
        pin.side === 'left' ? -0.0087 : 0.0087,
        0.00015,
        pin.index === 0 ? -0.02286 : -0.02286 + pin.index * 0.00254,
      ],
      0.00082,
      topTextRotation(),
      'silkscreen-white',
      ['3V3', 'GND-1', '5V', 'EN'].includes(pin.id) ? 'medium' : 'high',
    ),
  )
  return visualModel({
    assetId: 'visual-esp32-devkit-v1',
    deviceId: 'esp32-devkit-v1',
    name: 'ESP32-DevKitC V4 外观',
    bounds: { min: [-0.014, -0.0016, -0.0272], max: [0.014, 0.0105, 0.0302] },
    portPresentation: 'sockets',
    primitives: [
      box('pcb', [0.028, 0.0016, 0.0544], 'fr4-green', [0, -0.0008, 0]),
      box('header-left', [0.00254, 0.0085, 0.04826], 'plastic-black', [-0.0127, 0.00425, 0]),
      box('header-right', [0.00254, 0.0085, 0.04826], 'plastic-black', [0.0127, 0.00425, 0]),
      box('wroom-pcb', [0.018, 0.001, 0.0255], 'fr4-dark', [0, 0.0021, -0.012]),
      box('wroom-shield', [0.014, 0.0026, 0.0165], 'aluminum-brushed', [0, 0.0039, -0.0115]),
      box('wroom-antenna', [0.014, 0.0008, 0.005], 'fr4-dark', [0, 0.0026, -0.0235]),
      box('usb-micro-b', [0.008, 0.0032, 0.006], 'steel-zinc', [0, 0.0016, 0.0272]),
      box('cp2102', [0.005, 0.0009, 0.005], 'epoxy-black', [-0.004, 0.00045, 0.017], undefined, 'medium'),
      box('ams1117', [0.0065, 0.0017, 0.0035], 'epoxy-black', [0.0045, 0.00085, 0.0115], undefined, 'medium'),
      box('button-en', [0.0035, 0.0018, 0.0045], 'plastic-white', [-0.0075, 0.0009, 0.0205], undefined, 'medium'),
      box('button-boot', [0.0035, 0.0018, 0.0045], 'plastic-white', [0.0075, 0.0009, 0.0205], undefined, 'medium'),
      box('power-led', [0.0018, 0.0008, 0.0012], 'emissive-red', [0.0048, 0.0004, 0.006]),
      box('io2-led', [0.0018, 0.0008, 0.0012], 'emissive-blue', [-0.0048, 0.0004, 0.006]),
      box('pin1-mark', [0.0016, 0.0002, 0.0016], 'pad-gold', [-0.0127, 0.0001, -0.0254], undefined, 'high'),
    ],
    labels: [
      ...labels,
      label('board-silkscreen', 'ESP32-DevKitC V4', [0, 0.0002, 0.0015], 0.00115, topTextRotation(), 'silkscreen-white', 'high'),
    ],
    indicators: [
      indicator('power', [0.0048, 0.0009, 0.006], [0.0018, 0.0008, 0.0012], '#ff2a1a', 'board.power'),
      indicator('io2', [-0.0048, 0.0009, 0.006], [0.0018, 0.0008, 0.0012], '#1c5fff', 'gpio.IO2'),
    ],
  })
}

function breadboardVisual(): VisualModelSpec {
  const labels = []
  for (const col of [1, 5, 10, 15, 20, 25, 30, 35, 40, 45, 50, 55, 60]) {
    const x = (col - 32) * 0.00254
    labels.push(
      label(`col-${col}`, String(col), [x, 0.00003, -0.0256], 0.0009, topTextRotation(), 'plastic-black', 'high'),
    )
  }
  return visualModel({
    assetId: 'visual-breadboard-830',
    deviceId: 'breadboard-830',
    name: '830 孔面包板外观',
    bounds: { min: [-0.0825, -0.0085, -0.0275], max: [0.0825, 0.0006, 0.0275] },
    portPresentation: 'holes',
    primitives: [
      box('body', [0.165, 0.0085, 0.055], 'plastic-breadboard', [0, -0.00425, 0]),
      box('center-channel', [0.158, 0.0004, 0.0032], 'plastic-grey', [0, 0.00015, 0]),
      box('rail-top-pos', [0.132, 0.00035, 0.0012], 'plastic-red', [0, 0.00018, -0.0191]),
      box('rail-top-neg', [0.132, 0.00035, 0.0012], 'plastic-blue', [0, 0.00018, -0.0242]),
      box('rail-bottom-pos', [0.132, 0.00035, 0.0012], 'plastic-red', [0, 0.00018, 0.0191]),
      box('rail-bottom-neg', [0.132, 0.00035, 0.0012], 'plastic-blue', [0, 0.00018, 0.0242]),
      box('end-rib-left', [0.002, 0.0005, 0.052], 'plastic-grey', [-0.081, 0.0002, 0]),
      box('end-rib-right', [0.002, 0.0005, 0.052], 'plastic-grey', [0.081, 0.0002, 0]),
    ],
    labels,
    indicators: [],
  })
}

function resistorVisual(deviceId: string, assetId: string, name: string, bands: string[]): VisualModelSpec {
  const bandX = [-0.0019, -0.001, -0.0001, 0.0008, 0.0017]
  const primitives = [
    cylinder('body', 0.00115, 0.0063, 'x', 'ceramic-tan'),
    cylinder('lead-left', 0.00032, 0.00193, 'x', 'solder-silver', [-0.004115, 0, 0]),
    cylinder('lead-right', 0.00032, 0.00193, 'x', 'solder-silver', [0.004115, 0, 0]),
    ...bands.map((materialId, index) =>
      cylinder(`band-${index + 1}`, 0.00118, 0.00042, 'x', materialId, [bandX[index], 0, 0]),
    ),
  ]
  return visualModel({
    assetId: assetId,
    deviceId,
    name,
    bounds: { min: [-0.00508, -0.0013, -0.0013], max: [0.00508, 0.0013, 0.0013] },
    portPresentation: 'terminals',
    primitives,
    labels: [],
    indicators: [],
  })
}

function capacitorVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-capacitor-100uf',
    deviceId: 'capacitor-100uf',
    name: '100 µF 蓝色薄膜盒式电容外观',
    bounds: { min: [-0.00508, -0.0024, -0.0028], max: [0.00508, 0.0025, 0.00295] },
    portPresentation: 'terminals',
    primitives: [
      box('body', [0.008, 0.0048, 0.0056], 'plastic-blue'),
      box('end-dip-left', [0.0008, 0.0042, 0.005], 'plastic-blue', [-0.0037, 0, 0], undefined, 'medium'),
      box('end-dip-right', [0.0008, 0.0042, 0.005], 'plastic-blue', [0.0037, 0, 0], undefined, 'medium'),
      cylinder('lead-node1', 0.00032, 0.00108, 'x', 'solder-silver', [-0.00454, 0, 0]),
      cylinder('lead-node2', 0.00032, 0.00108, 'x', 'solder-silver', [0.00454, 0, 0]),
    ],
    labels: [
      label('top-value', '100 µF', [0, 0.00248, -0.0008], 0.00135, topTextRotation(), 'silkscreen-white', 'low'),
      label('top-voltage', '63 V', [0, 0.00248, 0.0014], 0.00085, topTextRotation(), 'silkscreen-white', 'medium'),
      label('side-value', '100 µF', [0, 0.0007, 0.00288], 0.00135, IDENTITY_ROTATION, 'silkscreen-white', 'low'),
      label('side-rating', 'CBB 63 V', [0, -0.0012, 0.00288], 0.00075, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
    ],
    indicators: [],
  })
}

function inductorVisual(): VisualModelSpec {
  const turnPositions = Array.from({ length: 13 }, (_, index) => -0.00264 + index * 0.00044)
  const primitives = [
    cylinder('core', 0.00155, 0.0066, 'x', 'epoxy-black'),
    cylinder('lead-node1', 0.00032, 0.00178, 'x', 'solder-silver', [-0.00419, 0, 0]),
    cylinder('lead-node2', 0.00032, 0.00178, 'x', 'solder-silver', [0.00419, 0, 0]),
    ...turnPositions.map((x, index) =>
      cylinder(`turn-${index + 1}`, 0.00207, 0.00028, 'x', 'copper-bare', [x, 0, 0]),
    ),
  ]
  return visualModel({
    assetId: 'visual-inductor-10mh',
    deviceId: 'inductor-10mh',
    name: '10 mH 铜漆包线铁氧体磁芯电感外观',
    bounds: { min: [-0.00508, -0.00207, -0.00207], max: [0.00508, 0.0026, 0.00207] },
    portPresentation: 'terminals',
    primitives,
    labels: [
      label('value-mark', '10 mH', [0, 0.00216, 0], 0.0009, topTextRotation(), 'silkscreen-white', 'medium'),
    ],
    indicators: [],
  })
}

function toggleSwitchVisual(): VisualModelSpec {
  const offAngle = Math.PI / 8
  const pivot: Vec3 = [0, 0.0038, 0]
  const leverCenter: Vec3 = [
    pivot[0] - Math.sin(offAngle) * 0.0024,
    pivot[1] + Math.cos(offAngle) * 0.0024,
    pivot[2],
  ]
  const tipCenter: Vec3 = [
    pivot[0] - Math.sin(offAngle) * 0.005,
    pivot[1] + Math.cos(offAngle) * 0.005,
    pivot[2],
  ]
  return visualModel({
    assetId: 'visual-toggle-switch',
    deviceId: 'toggle-switch',
    name: '两脚单刀单掷拨动开关外观',
    bounds: { min: [-0.00508, -0.0022, -0.0028], max: [0.00508, 0.0096, 0.0029] },
    portPresentation: 'terminals',
    primitives: [
      box('body', [0.008, 0.0044, 0.0056], 'plastic-black'),
      box('top-cap', [0.0068, 0.001, 0.0046], 'steel-zinc', [0, 0.0027, 0]),
      cylinder('bushing', 0.00155, 0.001, 'y', 'steel-dark', [0, 0.0034, 0], undefined, 'medium'),
      cylinder('lead-node1', 0.00032, 0.00108, 'x', 'solder-silver', [-0.00454, 0, 0]),
      cylinder('lead-node2', 0.00032, 0.00108, 'x', 'solder-silver', [0.00454, 0, 0]),
      cylinder('handle-lever', 0.00105, 0.0052, 'y', 'steel-zinc', leverCenter, rotationZ(offAngle)),
      sphere('handle-tip', 0.00105, 'steel-zinc', tipCenter),
    ],
    labels: [
      label('front-off', 'OFF', [-0.0022, 0, 0.00288], 0.0011, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
      label('front-on', 'ON', [0.0022, 0, 0.00288], 0.0011, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
      label('top-off', 'OFF', [-0.00245, 0.00326, 0], 0.00065, topTextRotation(), 'plastic-black', 'high'),
      label('top-on', 'ON', [0.00245, 0.00326, 0], 0.00065, topTextRotation(), 'plastic-black', 'high'),
    ],
    indicators: [],
  })
}

function potentiometerVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-potentiometer-10k',
    deviceId: 'potentiometer-10k',
    name: '10 kΩ 旋转电位器外观',
    bounds: { min: [-0.01, -0.009, -0.006], max: [0.01, 0.006, 0.013] },
    portPresentation: 'terminals',
    primitives: [
      box('body', [0.0095, 0.012, 0.006], 'plastic-blue', [0, 0, -0.003]),
      cylinder('bushing', 0.0035, 0.003, 'z', 'steel-zinc', [0, 0, 0.0015]),
      cylinder('knob', 0.01, 0.01, 'z', 'plastic-black', [0, 0, 0.008]),
      box('knob-pointer', [0.0014, 0.005, 0.0005], 'silkscreen-white', [0, 0.004, 0.0132]),
      cylinder('pin-a', 0.00035, 0.003, 'y', 'pad-gold', [-0.0025, -0.0075, -0.003]),
      cylinder('pin-wiper', 0.00035, 0.003, 'y', 'pad-gold', [0, -0.0075, -0.003]),
      cylinder('pin-b', 0.00035, 0.003, 'y', 'pad-gold', [0.0025, -0.0075, -0.003]),
    ],
    labels: [
      label('value-mark', 'B10K', [0, 0.0061, -0.003], 0.001, topTextRotation(), 'silkscreen-white', 'high'),
    ],
    indicators: [],
  })
}

function ledVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-led-5mm-red',
    deviceId: 'led-5mm-red',
    name: '5 mm 红色 LED 外观',
    bounds: { min: [-0.0028, -0.01, -0.0028], max: [0.0028, 0.0087, 0.0028] },
    portPresentation: 'terminals',
    primitives: [
      cylinder('flange', 0.0028, 0.0006, 'y', 'led-red', [0, 0.0007, 0]),
      cylinder('epoxy-body', 0.0025, 0.0058, 'y', 'led-red', [0, 0.0033, 0]),
      sphere('lens-dome', 0.0025, 'led-red', [0, 0.0062, 0]),
      cylinder('anode-lead', 0.0003, 0.01, 'y', 'solder-silver', [-0.00127, -0.005, 0]),
      cylinder('cathode-lead', 0.0003, 0.01, 'y', 'solder-silver', [0.00127, -0.005, 0]),
      box('cathode-flat', [0.0018, 0.0006, 0.0004], 'plastic-grey', [0.00265, 0.0015, 0], undefined, 'high'),
    ],
    labels: [],
    indicators: [
      indicator('emitter', [0, 0.0062, 0], [0.0034, 0.0034, 0.0034], '#ff2a1a', 'led.brightness'),
    ],
  })
}

function benchSupplyVisual(): VisualModelSpec {
  const primitives = [
    box('enclosure', [0.22, 0.14, 0.30], 'plastic-grey', [0, 0.078, 0]),
    box('front-panel', [0.21, 0.13, 0.004], 'lcd-dark', [0, 0.078, 0.1505]),
    box('display', [0.095, 0.038, 0.002], 'lcd-dark', [-0.04, 0.112, 0.1522]),
    box('display-bezel', [0.099, 0.042, 0.001], 'plastic-black', [-0.04, 0.112, 0.1512]),
    cylinder('knob-voltage', 0.012, 0.012, 'z', 'plastic-black', [0.06, 0.112, 0.157]),
    box('knob-voltage-mark', [0.0015, 0.008, 0.0005], 'silkscreen-white', [0.06, 0.116, 0.1632]),
    cylinder('knob-current', 0.012, 0.012, 'z', 'plastic-black', [0.06, 0.076, 0.157]),
    box('knob-current-mark', [0.0015, 0.008, 0.0005], 'silkscreen-white', [0.06, 0.080, 0.1632]),
    box('power-switch', [0.014, 0.008, 0.006], 'power-red', [0.075, 0.036, 0.153]),
    box('vent-top-left', [0.06, 0.001, 0.006], 'plastic-black', [-0.06, 0.1485, -0.04], undefined, 'high'),
    box('vent-top-right', [0.06, 0.001, 0.006], 'plastic-black', [0.06, 0.1485, -0.04], undefined, 'high'),
    cylinder('post-pos-base', 0.0078, 0.0024, 'z', 'plastic-black', [-0.078, 0.042, 0.1537]),
    cylinder('post-pos-ring', 0.0058, 0.003, 'z', 'power-red', [-0.078, 0.042, 0.1555]),
    cylinder('post-pos', 0.0036, 0.005, 'z', 'brass-gold', [-0.078, 0.042, 0.1555]),
    cylinder('post-neg-base', 0.0078, 0.0024, 'z', 'plastic-black', [-0.046, 0.042, 0.1537]),
    cylinder('post-neg-ring', 0.0058, 0.003, 'z', 'power-black', [-0.046, 0.042, 0.1555]),
    cylinder('post-neg', 0.0036, 0.005, 'z', 'brass-gold', [-0.046, 0.042, 0.1555]),
    cylinder('post-gnd-base', 0.0078, 0.0024, 'z', 'plastic-black', [-0.014, 0.042, 0.1537]),
    cylinder('post-gnd-ring', 0.0058, 0.003, 'z', 'power-green', [-0.014, 0.042, 0.1555]),
    cylinder('post-gnd', 0.0036, 0.005, 'z', 'brass-gold', [-0.014, 0.042, 0.1555]),
    cylinder('foot-fl', 0.01, 0.008, 'y', 'rubber-black', [-0.09, 0.004, 0.12]),
    cylinder('foot-fr', 0.01, 0.008, 'y', 'rubber-black', [0.09, 0.004, 0.12]),
    cylinder('foot-bl', 0.01, 0.008, 'y', 'rubber-black', [-0.09, 0.004, -0.12]),
    cylinder('foot-br', 0.01, 0.008, 'y', 'rubber-black', [0.09, 0.004, -0.12]),
  ]
  const labels = [
    label('display-voltage', '6.00 V', [-0.04, 0.117, 0.1533], 0.009, undefined, 'display-text', 'low'),
    label('display-current', '0.50 A', [-0.04, 0.103, 0.1533], 0.007, undefined, 'display-text', 'medium'),
    label('label-pos', '+', [-0.078, 0.058, 0.1533], 0.004, undefined, 'silkscreen-white', 'medium'),
    label('label-neg', '-', [-0.046, 0.058, 0.1533], 0.004, undefined, 'silkscreen-white', 'medium'),
    label('label-gnd', 'GND', [-0.014, 0.058, 0.1533], 0.003, undefined, 'silkscreen-white', 'medium'),
  ]
  return visualModel({
    assetId: 'visual-bench-power-supply-30v-3a',
    deviceId: 'bench-power-supply-30v-3a',
    name: '0–30 V / 3 A 可调直流稳压电源外观',
    bounds: { min: [-0.11, 0, -0.15], max: [0.11, 0.15, 0.16345] },
    portPresentation: 'binding-posts',
    primitives,
    labels,
    indicators: [
      indicator('output-on', [0.075, 0.036, 0.1565], [0.01, 0.004, 0.002], '#19d15a', 'supply.outputEnabled'),
    ],
  })
}

function signalGeneratorVisual(): VisualModelSpec {
  const traceCenterX = -0.034
  const traceCenterY = 0.057
  const traceSegments = 32
  const tracePoints = Array.from({ length: traceSegments + 1 }, (_, index) => {
    const ratio = index / traceSegments
    return {
      x: -0.06 + 0.052 * ratio,
      y: traceCenterY + 0.0095 * Math.sin(ratio * 2 * Math.PI * 2),
    }
  })
  const traceBoxes = tracePoints.slice(1).map((point, index) => {
    const previous = tracePoints[index]
    const dx = point.x - previous.x
    const dy = point.y - previous.y
    return box(
      `screen-trace-${index + 1}`,
      [Math.hypot(dx, dy) + 0.0003, 0.0009, 0.0002],
      'display-text',
      [(point.x + previous.x) / 2, (point.y + previous.y) / 2, 0.10065],
      rotationZ(Math.atan2(dy, dx)),
      'medium',
    )
  })
  const gridLines = [
    ...[-0.058, -0.046, -0.034, -0.022, -0.01].map((x, index) =>
      box(
        `screen-grid-v${index + 1}`,
        [0.00025, 0.028, 0.0001],
        'steel-dark',
        [x, traceCenterY, 0.10047],
        undefined,
        'medium',
      ),
    ),
    ...[0.047, 0.057, 0.067].map((y, index) =>
      box(
        `screen-grid-h${index + 1}`,
        [0.058, 0.00025, 0.0001],
        'steel-dark',
        [traceCenterX, y, 0.10047],
        undefined,
        'medium',
      ),
    ),
  ]
  const knobTicks = Array.from({ length: 9 }, (_, index) => {
    const angle = ((-120 + index * 30) * Math.PI) / 180
    return box(
      `knob-main-tick-${index + 1}`,
      [0.0008, 0.0022, 0.0004],
      'silkscreen-white',
      [0.03 + 0.0175 * Math.sin(angle), 0.061 + 0.0175 * Math.cos(angle), 0.0983],
      rotationZ(-angle),
      'medium',
    )
  })
  const feet = [
    [-0.064, -0.074],
    [0.064, -0.074],
    [-0.064, 0.074],
    [0.064, 0.074],
  ].map(([x, z], index) =>
    cylinder(`foot-${index + 1}`, 0.009, 0.006, 'y', 'rubber-black', [x, 0.003, z]),
  )
  const topScrews = [
    [-0.062, -0.07],
    [0.062, -0.07],
    [-0.062, 0.045],
    [0.062, 0.045],
  ].map(([x, z], index) =>
    cylinder(
      `top-screw-${index + 1}`,
      0.0018,
      0.0004,
      'y',
      'steel-zinc',
      [x, 0.091, z],
      IDENTITY_ROTATION,
      'medium',
    ),
  )
  const ventSlots = [-0.062, -0.052, -0.042, -0.032, -0.022].map((z, index) =>
    box(`top-vent-${index + 1}`, [0.08, 0.0005, 0.0022], 'plastic-grey', [0, 0.09105, z], undefined, 'medium'),
  )
  const postPrimitives = [
    { id: 'out', x: 0.028, materialId: 'power-red' },
    { id: 'gnd', x: 0.052, materialId: 'power-black' },
  ].flatMap(({ id, x, materialId }) => [
    cylinder(`post-${id}-base`, 0.0072, 0.0024, 'z', 'plastic-black', [x, 0.024, 0.0992]),
    cylinder(`post-${id}-ring`, 0.0054, 0.003, 'z', materialId, [x, 0.024, 0.101]),
    cylinder(`post-${id}-metal`, 0.0034, 0.005, 'z', 'brass-gold', [x, 0.024, 0.101]),
  ])
  return visualModel({
    assetId: 'visual-signal-generator',
    deviceId: 'signal-generator',
    name: '信号发生器外观',
    bounds: { min: [-0.08, 0, -0.095], max: [0.08, 0.0913, 0.1116] },
    portPresentation: 'binding-posts',
    primitives: [
      box('enclosure', [0.16, 0.084, 0.19], 'aluminum-brushed', [0, 0.048, 0]),
      box('top-plate', [0.144, 0.0008, 0.152], 'plastic-black', [0, 0.0904, -0.004]),
      box('top-accent', [0.144, 0.0004, 0.008], 'plastic-blue', [0, 0.091, 0.062]),
      ...ventSlots,
      ...topScrews,
      ...feet,
      box('front-panel', [0.152, 0.074, 0.003], 'plastic-black', [0, 0.048, 0.0965]),
      box('display-bezel', [0.076, 0.046, 0.002], 'steel-dark', [-0.034, 0.057, 0.0985]),
      box('display-screen', [0.066, 0.036, 0.0008], 'lcd-dark', [-0.034, 0.057, 0.1]),
      ...gridLines,
      ...traceBoxes,
      cylinder('knob-main-skirt', 0.0155, 0.0024, 'z', 'steel-dark', [0.03, 0.061, 0.0992]),
      cylinder('knob-main-body', 0.0125, 0.012, 'z', 'plastic-black', [0.03, 0.061, 0.1044]),
      cylinder('knob-main-cap', 0.009, 0.0008, 'z', 'aluminum-brushed', [0.03, 0.061, 0.1108]),
      box('knob-main-pointer', [0.0014, 0.0075, 0.0004], 'silkscreen-white', [0.03, 0.065, 0.1114]),
      ...knobTicks,
      cylinder('knob-small-skirt', 0.009, 0.002, 'z', 'steel-dark', [0.06, 0.061, 0.099]),
      cylinder('knob-small-body', 0.0068, 0.01, 'z', 'plastic-black', [0.06, 0.061, 0.103]),
      cylinder('knob-small-cap', 0.0045, 0.0006, 'z', 'aluminum-brushed', [0.06, 0.061, 0.1083]),
      box('knob-small-pointer', [0.001, 0.0038, 0.0004], 'silkscreen-white', [0.06, 0.0632, 0.1088]),
      ...postPrimitives,
    ],
    labels: [
      label('display-mode', 'SINE', [-0.058, 0.0705, 0.10085], 0.0028, IDENTITY_ROTATION, 'display-text', 'medium'),
      label('label-freq', 'FREQ', [0.03, 0.0815, 0.0983], 0.0028, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
      label('label-amp', 'AMP', [0.06, 0.075, 0.0983], 0.0026, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
      label('label-out', 'OUT', [0.028, 0.0368, 0.0984], 0.0036, IDENTITY_ROTATION, 'silkscreen-white', 'low'),
      label('label-gnd', 'GND', [0.052, 0.0368, 0.0984], 0.0036, IDENTITY_ROTATION, 'silkscreen-white', 'low'),
      label('top-title', 'SIGNAL GEN', [0, 0.0912, 0.02], 0.009, topTextRotation(), 'silkscreen-white', 'medium'),
    ],
    indicators: [
      indicator('output-on', [0.066, 0.0368, 0.0988], [0.0038, 0.0018, 0.0012], '#19d15a', 'supply.outputEnabled'),
    ],
  })
}

function batteryPackVisual(): VisualModelSpec {
  const cellPositions: Vec3[] = [
    [-0.015, 0.007, 0],
    [0.015, 0.007, 0],
    [-0.015, 0.023, 0],
    [0.015, 0.023, 0],
  ]
  return visualModel({
    assetId: 'visual-battery-pack-4aa-6v',
    deviceId: 'battery-pack-4aa-6v',
    name: '4×AA 电池盒外观',
    bounds: { min: [-0.031, 0, -0.028], max: [0.031, 0.032, 0.036] },
    portPresentation: 'terminals',
    primitives: [
      box('holder', [0.06, 0.032, 0.054], 'plastic-black', [0, 0.016, 0]),
      box('cover', [0.058, 0.002, 0.052], 'plastic-grey', [0, 0.032, 0], undefined, 'medium'),
      ...cellPositions.map((position, index) =>
        cylinder(`cell-${index + 1}`, 0.0068, 0.048, 'z', 'plastic-green', position),
      ),
      box('terminal-pos', [0.006, 0.006, 0.002], 'power-red', [0.018, 0.016, 0.0325]),
      box('terminal-neg', [0.006, 0.006, 0.002], 'power-black', [-0.018, 0.016, 0.0325]),
    ],
    labels: [],
    indicators: [],
  })
}

function ttMotorVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-dc-motor-tt-6v',
    deviceId: 'dc-motor-tt-6v',
    name: 'TT-130 1:48 减速直流电机外观',
    bounds: { min: [-0.023, -0.018, -0.058], max: [0.023, 0.018, 0.014] },
    portPresentation: 'terminals',
    primitives: [
      box('gearbox', [0.046, 0.036, 0.022], 'plastic-yellow'),
      box('gearbox-cover', [0.044, 0.034, 0.001], 'plastic-yellow', [0, 0, 0.0112], undefined, 'medium'),
      cylinder('motor-can', 0.012, 0.032, 'z', 'steel-zinc', [0, 0, -0.038]),
      cylinder('motor-end-cap', 0.0122, 0.003, 'z', 'plastic-black', [0, 0, -0.0555]),
      cylinder('output-shaft', 0.00275, 0.014, 'z', 'steel-zinc', [0, 0, 0.007]),
      box('shaft-flat', [0.0035, 0.001, 0.014], 'steel-dark', [0.001, 0, 0.007], undefined, 'medium'),
      box('terminal-tab-pos', [0.0025, 0.0015, 0.002], 'solder-silver', [0.004, 0.008, -0.055]),
      box('terminal-tab-neg', [0.0025, 0.0015, 0.002], 'solder-silver', [-0.004, 0.008, -0.055]),
    ],
    labels: [
      label('ratio-label', 'TT 1:48', [0, 0.0182, -0.011], 0.004, topTextRotation(), 'plastic-black', 'high'),
    ],
    indicators: [],
  })
}

function n20MotorVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-dc-motor-n20-6v',
    deviceId: 'dc-motor-n20-6v',
    name: 'N20 6 V 减速直流电机外观',
    bounds: { min: [-0.006, -0.005, -0.036], max: [0.006, 0.005, 0.012] },
    portPresentation: 'terminals',
    primitives: [
      box('gearbox', [0.012, 0.01, 0.018], 'steel-zinc', [0, 0, -0.009]),
      cylinder('motor-can', 0.005, 0.015, 'z', 'aluminum-brushed', [0, 0, -0.0255]),
      cylinder('end-cap', 0.0045, 0.002, 'z', 'plastic-black', [0, 0, -0.034]),
      cylinder('output-shaft', 0.0015, 0.012, 'z', 'steel-zinc', [0, 0, 0.006]),
      box('terminal-pos', [0.0015, 0.001, 0.0015], 'solder-silver', [0.0025, 0.002, -0.035]),
      box('terminal-neg', [0.0015, 0.001, 0.0015], 'solder-silver', [-0.0025, 0.002, -0.035]),
    ],
    labels: [],
    indicators: [],
  })
}

function wheelVisual(): VisualModelSpec {
  const holes = []
  for (let index = 0; index < 5; index += 1) {
    const angle = (index / 5) * Math.PI * 2
    const y = Math.sin(angle) * 0.008
    const z = Math.cos(angle) * 0.008
    holes.push(cylinder(`hub-hole-${index}`, 0.0033, 0.029, 'x', 'plastic-black', [0, y, z], undefined, 'high'))
  }
  return visualModel({
    assetId: 'visual-robot-wheel-65mm',
    deviceId: 'robot-wheel-65mm',
    name: '65 mm 橡胶驱动轮外观',
    bounds: { min: [-0.014, -0.0325, -0.0325], max: [0.014, 0.0325, 0.0325] },
    portPresentation: 'none',
    primitives: [
      cylinder('tire', 0.0325, 0.026, 'x', 'rubber-black'),
      cylinder('hub', 0.016, 0.028, 'x', 'plastic-yellow'),
      cylinder('hub-cap', 0.006, 0.0295, 'x', 'steel-dark', [0, 0, 0]),
      ...holes,
      box('tread-mark', [0.0262, 0.002, 0.006], 'rubber-grey', [0, 0.0322, 0], undefined, 'medium'),
    ],
    labels: [],
    indicators: [],
  })
}

function driveModuleVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-robot-drive-module',
    deviceId: 'robot-drive-module',
    name: '2WD 驱动模块安装支架外观',
    bounds: { min: [-0.08, -0.022, -0.026], max: [0.009, 0.024, 0.026] },
    portPresentation: 'none',
    primitives: [
      box('motor-bracket', [0.032, 0.003, 0.042], 'aluminum-brushed', [-0.018, 0.021, 0]),
      box('bracket-side-left', [0.003, 0.022, 0.03], 'aluminum-brushed', [-0.033, 0.01, -0.012], undefined, 'medium'),
      box('bracket-side-right', [0.003, 0.022, 0.03], 'aluminum-brushed', [-0.033, 0.01, 0.012], undefined, 'medium'),
      cylinder('standoff-a', 0.002, 0.014, 'y', 'steel-zinc', [-0.006, 0.026, 0.012], undefined, 'high'),
      cylinder('standoff-b', 0.002, 0.014, 'y', 'steel-zinc', [-0.006, 0.026, -0.012], undefined, 'high'),
    ],
    labels: [],
    indicators: [],
  })
}

function tcrt5000Visual(): VisualModelSpec {
  const pinIds = ['vcc', 'gnd', 'do', 'ao']
  const pinLabels = ['VCC', 'GND', 'DO', 'AO']
  return visualModel({
    assetId: 'visual-tracking-sensor-tcrt5000',
    deviceId: 'tracking-sensor-tcrt5000',
    name: 'TCRT5000 反射式红外传感器模块外观',
    bounds: { min: [-0.0055, -0.0065, -0.016], max: [0.0055, 0.009, 0.016] },
    portPresentation: 'pins',
    primitives: [
      box('pcb', [0.0102, 0.0016, 0.032], 'pcb-blue', [0, -0.0008, 0]),
      box('header', [0.0108, 0.0085, 0.00254], 'plastic-black', [0, 0.00425, -0.013]),
      box('sensor-housing', [0.006, 0.004, 0.008], 'epoxy-black', [0, -0.0036, 0.008]),
      cylinder('ir-emitter', 0.0014, 0.0012, 'y', 'emissive-red', [-0.0017, -0.006, 0.008]),
      cylinder('phototransistor', 0.0014, 0.0012, 'y', 'epoxy-black', [0.0017, -0.006, 0.008]),
      box('comparator', [0.004, 0.0015, 0.004], 'epoxy-black', [0, 0.00075, 0.0], undefined, 'medium'),
      box('trimmer', [0.0045, 0.0035, 0.0045], 'plastic-blue', [0, 0.0018, -0.0045], undefined, 'medium'),
      cylinder('trimmer-screw', 0.0012, 0.0008, 'y', 'pad-gold', [0, 0.0037, -0.0045], undefined, 'high'),
      box('led-power', [0.0016, 0.001, 0.002], 'emissive-red', [0.0031, 0.0006, -0.009]),
      box('led-output', [0.0016, 0.001, 0.002], 'emissive-green', [-0.0031, 0.0006, -0.009]),
    ],
    labels: pinIds.map((pinId, index) =>
      label(
        `pin-${pinId}`,
        pinLabels[index],
        [-0.00381 + index * 0.00254, 0.00012, -0.0104],
        0.001,
        topTextRotation(),
        'silkscreen-white',
        'high',
      ),
    ),
    indicators: [
      indicator('power', [0.0031, 0.0011, -0.009], [0.0016, 0.001, 0.002], '#ff2a1a', 'sensor.power'),
      indicator('output', [-0.0031, 0.0011, -0.009], [0.0016, 0.001, 0.002], '#19d15a', 'sensor.do'),
    ],
  })
}

function tb6612Visual(): VisualModelSpec {
  const rightPins = ['VM', 'VCC', 'GND-1', 'AO1', 'AO2', 'BO2', 'BO1', 'GND-2']
  const leftPins = ['PWMA', 'AIN2', 'AIN1', 'STBY', 'BIN1', 'BIN2', 'PWMB', 'GND-3']
  const labels = []
  for (let index = 0; index < 8; index += 1) {
    const z = (index - 3.5) * 0.00254
    labels.push(
      label(`pin-${rightPins[index]}`, rightPins[index], [0.0061, 0.00012, z], 0.0007, topTextRotation(), 'silkscreen-white', 'high'),
    )
    labels.push(
      label(`pin-${leftPins[index]}`, leftPins[index], [-0.0061, 0.00012, z], 0.0007, topTextRotation(), 'silkscreen-white', 'high'),
    )
  }
  return visualModel({
    assetId: 'visual-motor-driver-tb6612fng',
    deviceId: 'motor-driver-tb6612fng',
    name: 'TB6612FNG 双路 H 桥驱动模块外观',
    bounds: { min: [-0.0102, -0.0016, -0.0102], max: [0.0102, 0.009, 0.0102] },
    portPresentation: 'pins',
    primitives: [
      box('pcb', [0.02032, 0.0016, 0.02032], 'pcb-red', [0, -0.0008, 0]),
      box('header-right', [0.00254, 0.0085, 0.02032], 'plastic-black', [0.00889, 0.00425, 0]),
      box('header-left', [0.00254, 0.0085, 0.02032], 'plastic-black', [-0.00889, 0.00425, 0]),
      box('driver-ic', [0.0062, 0.0014, 0.0062], 'epoxy-black', [-0.0015, 0.0007, 0.001]),
      cylinder('cap-a', 0.0015, 0.003, 'y', 'ceramic-tan', [0.0045, 0.0015, 0.004]),
      cylinder('cap-b', 0.0015, 0.003, 'y', 'ceramic-tan', [-0.004, 0.0015, -0.004]),
      box('standby-pad', [0.0018, 0.0002, 0.0018], 'pad-gold', [-0.00889, 0.0001, 0.0000], undefined, 'high'),
    ],
    labels,
    indicators: [],
  })
}

function trackingRobotVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-tracking-robot-2wd',
    deviceId: 'tracking-robot-2wd',
    name: '2WD 循迹机器人底盘外观',
    bounds: { min: [-0.09, 0, -0.095], max: [0.09, 0.075, 0.095] },
    portPresentation: 'none',
    primitives: [
      box('chassis-plate', [0.086, 0.004, 0.15], 'acrylic-smoke', [0, 0.052, 0]),
      box('chassis-front-bumper', [0.076, 0.012, 0.003], 'plastic-black', [0, 0.04, 0.074]),
      cylinder('caster-ball', 0.012, 0.012, 'y', 'steel-zinc', [0, 0.012, -0.058]),
      box('caster-bracket', [0.018, 0.01, 0.014], 'aluminum-brushed', [0, 0.024, -0.058], undefined, 'medium'),
      box('sensor-bracket-left', [0.012, 0.004, 0.018], 'plastic-black', [-0.025, 0.024, 0.064]),
      box('sensor-bracket-right', [0.012, 0.004, 0.018], 'plastic-black', [0.025, 0.024, 0.064]),
      cylinder('standoff-left-front', 0.0025, 0.02, 'y', 'steel-dark', [-0.034, 0.044, 0.06], undefined, 'medium'),
      cylinder('standoff-right-front', 0.0025, 0.02, 'y', 'steel-dark', [0.034, 0.044, 0.06], undefined, 'medium'),
      cylinder('standoff-left-rear', 0.0025, 0.02, 'y', 'steel-dark', [-0.034, 0.044, -0.06], undefined, 'medium'),
      cylinder('standoff-right-rear', 0.0025, 0.02, 'y', 'steel-dark', [0.034, 0.044, -0.06], undefined, 'medium'),
    ],
    labels: [
      label('chassis-mark', 'TRACKER-2WD', [0, 0.0541, -0.055], 0.005, topTextRotation(), 'silkscreen-white', 'high'),
    ],
    indicators: [],
  })
}

function lineTrackVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-line-track-mat',
    deviceId: 'line-track-mat',
    name: '循迹赛道垫与黑色引导线外观',
    bounds: { min: [-1, -0.002, -0.6], max: [1, 0.001, 0.6] },
    portPresentation: 'none',
    primitives: [
      box('mat', [2.0, 0.002, 1.2], 'rubber-track-light', [0, -0.001, 0]),
      box('line-straight-front', [0.8, 0.0005, 0.018], 'rubber-black', [0, 0.00025, 0.28]),
      box('line-straight-rear', [0.8, 0.0005, 0.018], 'rubber-black', [0, 0.00025, -0.28]),
      ring('line-arc-right', 0.271, 0.289, 0.0005, -Math.PI / 2, Math.PI / 2, 'rubber-black', [0.4, 0.00025, 0]),
      ring('line-arc-left', 0.271, 0.289, 0.0005, Math.PI / 2, (3 * Math.PI) / 2, 'rubber-black', [-0.4, 0.00025, 0]),
      box('start-marker', [0.018, 0.0006, 0.05], 'silkscreen-white', [-0.4, 0.0003, 0.28], undefined, 'high'),
    ],
    labels: [
      label('start-label', 'START', [-0.4, 0.0008, 0.32], 0.03, topTextRotation(), 'plastic-black', 'medium'),
    ],
    indicators: [],
  })
}

function conveyorVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-conveyor-belt-1000',
    deviceId: 'conveyor-belt-1000',
    name: '1000 mm 皮带输送段外观',
    bounds: { min: [-0.51, 0, -0.22], max: [0.51, 0.195, 0.22] },
    portPresentation: 'none',
    primitives: [
      box('belt', [1.0, 0.012, 0.3], 'rubber-black', [0, 0.114, 0]),
      box('side-rail-front', [1.0, 0.04, 0.02], 'aluminum-brushed', [0, 0.115, 0.16]),
      box('side-rail-rear', [1.0, 0.04, 0.02], 'aluminum-brushed', [0, 0.115, -0.16]),
      cylinder('drive-drum', 0.03, 0.3, 'z', 'steel-zinc', [-0.45, 0.09, 0], undefined, 'medium'),
      cylinder('idler-drum', 0.03, 0.3, 'z', 'steel-zinc', [0.45, 0.09, 0], undefined, 'medium'),
      box('leg-fl', [0.04, 0.12, 0.04], 'aluminum-brushed', [-0.45, 0.06, 0.14]),
      box('leg-fr', [0.04, 0.12, 0.04], 'aluminum-brushed', [0.45, 0.06, 0.14]),
      box('leg-bl', [0.04, 0.12, 0.04], 'aluminum-brushed', [-0.45, 0.06, -0.14]),
      box('leg-br', [0.04, 0.12, 0.04], 'aluminum-brushed', [0.45, 0.06, -0.14]),
      box('foot-fl', [0.06, 0.004, 0.06], 'steel-dark', [-0.45, 0.002, 0.14], undefined, 'medium'),
      box('foot-fr', [0.06, 0.004, 0.06], 'steel-dark', [0.45, 0.002, 0.14], undefined, 'medium'),
      box('foot-bl', [0.06, 0.004, 0.06], 'steel-dark', [-0.45, 0.002, -0.14], undefined, 'medium'),
      box('foot-br', [0.06, 0.004, 0.06], 'steel-dark', [0.45, 0.002, -0.14], undefined, 'medium'),
      box('sensor-bracket-post', [0.012, 0.195, 0.012], 'aluminum-brushed', [0.28, 0.0975, 0.175]),
      box('sensor-bracket-arm', [0.018, 0.012, 0.18], 'aluminum-brushed', [0.28, 0.185, 0.085]),
      box('sensor-bracket-clamp', [0.06, 0.004, 0.03], 'plastic-black', [0.28, 0.174, 0]),
      box('side-guide-front', [1.0, 0.015, 0.008], 'plastic-grey', [0, 0.135, 0.142], undefined, 'high'),
      box('side-guide-rear', [1.0, 0.015, 0.008], 'plastic-grey', [0, 0.135, -0.142], undefined, 'high'),
    ],
    labels: [
      label('belt-direction', '→ +X', [0.32, 0.1202, 0], 0.012, topTextRotation(), 'silkscreen-white', 'high'),
    ],
    indicators: [],
  })
}

function colorSensorVisual(): VisualModelSpec {
  const pinIds = ['VIN', 'GND', 'SDA', 'SCL', 'INT', 'LED']
  return visualModel({
    assetId: 'visual-color-sensor-tcs34725',
    deviceId: 'color-sensor-tcs34725',
    name: 'TCS34725 彩色光传感器模块外观',
    bounds: { min: [-0.0102, -0.003, -0.0102], max: [0.0102, 0.009, 0.0102] },
    portPresentation: 'pins',
    primitives: [
      box('pcb', [0.02032, 0.0016, 0.02032], 'pcb-blue', [0, -0.0008, 0]),
      box('header', [0.018, 0.0085, 0.00254], 'plastic-black', [0, 0.00425, -0.009]),
      box('tcs34725', [0.005, 0.0014, 0.005], 'epoxy-black', [0, -0.0019, 0.002]),
      cylinder('lens', 0.0016, 0.001, 'y', 'acrylic-clear', [0, -0.0029, 0.002]),
      box('emitter-led', [0.0022, 0.001, 0.0028], 'plastic-white', [0, -0.0021, 0.0065], undefined, 'medium'),
    ],
    labels: pinIds.map((pinId, index) =>
      label(
        `pin-${pinId}`,
        pinId,
        [-0.00635 + index * 0.00254, 0.00012, -0.0064],
        0.00075,
        topTextRotation(),
        'silkscreen-white',
        'high',
      ),
    ),
    indicators: [
      indicator('active', [0.0068, 0.0001, 0.0068], [0.0016, 0.0008, 0.0016], '#19d15a', 'colorSensor.active'),
    ],
  })
}

function servoVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-servo-sg90',
    deviceId: 'servo-sg90',
    name: 'SG90 9 g 微型舵机外观',
    bounds: { min: [-0.018, 0, -0.008], max: [0.018, 0.034, 0.008] },
    portPresentation: 'terminals',
    primitives: [
      box('body', [0.0228, 0.0225, 0.0122], 'plastic-blue', [0, 0.01125, 0]),
      box('mount-ear-left', [0.004, 0.0025, 0.0122], 'plastic-blue', [-0.0134, 0.015, 0]),
      box('mount-ear-right', [0.004, 0.0025, 0.0122], 'plastic-blue', [0.0134, 0.015, 0]),
      cylinder('output-boss', 0.0035, 0.004, 'y', 'plastic-black', [0, 0.0245, 0]),
      cylinder('output-spline', 0.0024, 0.004, 'y', 'plastic-white', [0, 0.0285, 0]),
      box('horn', [0.018, 0.002, 0.004], 'plastic-white', [0, 0.031, 0]),
      box('cable', [0.003, 0.003, 0.012], 'plastic-black', [-0.012, 0.006, -0.006]),
    ],
    labels: [
      label('servo-label', 'SG90', [0, 0.0226, 0.0061], 0.0024, topTextRotation(), 'silkscreen-white', 'high'),
    ],
    indicators: [],
  })
}

function armBaseVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-robot-arm-4dof',
    deviceId: 'robot-arm-4dof',
    name: '4 自由度桌面机械臂底座外观',
    bounds: { min: [-0.085, 0, -0.085], max: [0.085, 0.04, 0.085] },
    portPresentation: 'sockets',
    primitives: [
      cylinder('base-plate', 0.085, 0.012, 'y', 'plastic-blue', [0, 0.006, 0]),
      cylinder('base-housing', 0.045, 0.026, 'y', 'plastic-blue', [0, 0.025, 0]),
      cylinder('turntable-seat', 0.038, 0.003, 'y', 'aluminum-brushed', [0, 0.0385, 0], undefined, 'medium'),
      cylinder('bolt-fl', 0.004, 0.004, 'y', 'steel-dark', [-0.065, 0.014, 0.05], undefined, 'medium'),
      cylinder('bolt-fr', 0.004, 0.004, 'y', 'steel-dark', [0.065, 0.014, 0.05], undefined, 'medium'),
      cylinder('bolt-bl', 0.004, 0.004, 'y', 'steel-dark', [-0.065, 0.014, -0.05], undefined, 'medium'),
      cylinder('bolt-br', 0.004, 0.004, 'y', 'steel-dark', [0.065, 0.014, -0.05], undefined, 'medium'),
      box('control-connector-strip', [0.074, 0.012, 0.006], 'plastic-black', [0, 0.018, -0.045]),
    ],
    labels: [
      label('arm-label', 'EDU ARM 4-DOF', [0, 0.0005, 0.064], 0.008, topTextRotation(), 'silkscreen-white', 'high'),
    ],
    indicators: [],
  })
}

function armTurntableVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-arm-turntable',
    deviceId: 'arm-turntable',
    name: '机械臂回转台外观',
    bounds: { min: [-0.045, 0, -0.045], max: [0.045, 0.088, 0.045] },
    portPresentation: 'none',
    primitives: [
      cylinder('turntable-disc', 0.045, 0.012, 'y', 'plastic-blue', [0, 0.006, 0]),
      box('shoulder-column', [0.032, 0.058, 0.026], 'plastic-blue', [0, 0.041, 0]),
      cylinder('shoulder-hub', 0.018, 0.04, 'x', 'aluminum-brushed', [0, 0.07, 0]),
      box('servo-window', [0.02, 0.018, 0.002], 'epoxy-black', [0, 0.045, 0.014], undefined, 'high'),
    ],
    labels: [],
    indicators: [],
  })
}

function armUpperVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-arm-upper-link',
    deviceId: 'arm-upper-link',
    name: '机械臂大臂连杆外观',
    bounds: { min: [-0.018, -0.018, 0], max: [0.018, 0.018, 0.176] },
    portPresentation: 'none',
    primitives: [
      cylinder('shoulder-hub', 0.018, 0.036, 'x', 'aluminum-brushed'),
      box('beam', [0.022, 0.014, 0.126], 'aluminum-brushed', [0, 0, 0.08]),
      cylinder('elbow-hub', 0.016, 0.032, 'x', 'aluminum-brushed', [0, 0, 0.16]),
      box('lightening-slot', [0.009, 0.008, 0.06], 'plastic-grey', [0, 0.014, 0.08], undefined, 'high'),
    ],
    labels: [],
    indicators: [],
  })
}

function armForearmVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-arm-forearm-link',
    deviceId: 'arm-forearm-link',
    name: '机械臂小臂连杆外观',
    bounds: { min: [-0.016, -0.016, 0], max: [0.016, 0.016, 0.154] },
    portPresentation: 'none',
    primitives: [
      cylinder('elbow-hub', 0.016, 0.032, 'x', 'aluminum-brushed'),
      box('beam', [0.018, 0.012, 0.11], 'aluminum-brushed', [0, 0, 0.07]),
      cylinder('wrist-hub', 0.014, 0.028, 'x', 'aluminum-brushed', [0, 0, 0.14]),
      box('lightening-slot', [0.007, 0.007, 0.05], 'plastic-grey', [0, 0.012, 0.07], undefined, 'high'),
    ],
    labels: [],
    indicators: [],
  })
}

function armGripperVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-arm-gripper',
    deviceId: 'arm-gripper',
    name: '机械臂夹爪外观',
    bounds: { min: [-0.023, -0.012, 0], max: [0.023, 0.012, 0.07] },
    portPresentation: 'none',
    primitives: [
      box('wrist-housing', [0.034, 0.022, 0.028], 'plastic-black', [0, 0, 0.014]),
      box('servo-cover', [0.02, 0.018, 0.018], 'plastic-blue', [0, 0, 0.012], undefined, 'high'),
      box('jaw-left', [0.007, 0.016, 0.042], 'plastic-grey', [-0.015, 0, 0.045]),
      box('jaw-right', [0.007, 0.016, 0.042], 'plastic-grey', [0.015, 0, 0.045]),
      box('grip-pad-left', [0.002, 0.012, 0.022], 'rubber-black', [-0.0108, 0, 0.052], undefined, 'medium'),
      box('grip-pad-right', [0.002, 0.012, 0.022], 'rubber-black', [0.0108, 0, 0.052], undefined, 'medium'),
    ],
    labels: [],
    indicators: [],
  })
}

function workpieceVisual(deviceId: 'workpiece-red-40mm' | 'workpiece-blue-40mm', materialId: string): VisualModelSpec {
  const isRed = deviceId === 'workpiece-red-40mm'
  return visualModel({
    assetId: `visual-${deviceId}`,
    deviceId,
    name: isRed ? '40 mm 红色分拣物料' : '40 mm 蓝色分拣物料',
    bounds: { min: [-0.02, 0, -0.02], max: [0.02, 0.04, 0.02] },
    portPresentation: 'none',
    primitives: [
      box('cube', [0.04, 0.04, 0.04], materialId, [0, 0.02, 0]),
      box('top-mark', [0.012, 0.0006, 0.012], isRed ? 'plastic-white' : 'plastic-white', [0, 0.0403, 0], undefined, 'high'),
    ],
    labels: [],
    indicators: [],
  })
}

function sortingBinVisual(deviceId: 'sorting-bin-red' | 'sorting-bin-blue', materialId: string): VisualModelSpec {
  return visualModel({
    assetId: `visual-${deviceId}`,
    deviceId,
    name: deviceId === 'sorting-bin-red' ? '红色物料放置区料盒' : '蓝色物料放置区料盒',
    bounds: { min: [-0.09, 0, -0.06], max: [0.09, 0.055, 0.06] },
    portPresentation: 'none',
    primitives: [
      box('bottom', [0.18, 0.004, 0.12], materialId, [0, 0.002, 0]),
      box('wall-front', [0.18, 0.05, 0.003], materialId, [0, 0.027, 0.0585]),
      box('wall-back', [0.18, 0.05, 0.003], materialId, [0, 0.027, -0.0585]),
      box('wall-left', [0.003, 0.05, 0.114], materialId, [-0.0885, 0.027, 0]),
      box('wall-right', [0.003, 0.05, 0.114], materialId, [0.0885, 0.027, 0]),
    ],
    labels: [
      label('bin-mark', deviceId === 'sorting-bin-red' ? 'RED' : 'BLUE', [0, 0.053, 0.0602], 0.012, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
    ],
    indicators: [],
  })
}

function tableVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-industrial-workbench-1200',
    deviceId: 'industrial-workbench-1200',
    name: '1200×600 mm 工业实训工作台外观',
    bounds: { min: [-0.6, 0, -0.3], max: [0.6, 0.75, 0.3] },
    portPresentation: 'none',
    primitives: [
      box('tabletop', [1.2, 0.03, 0.6], 'table-laminate', [0, 0.735, 0]),
      box('leg-fl', [0.04, 0.72, 0.04], 'aluminum-brushed', [-0.56, 0.36, 0.26]),
      box('leg-fr', [0.04, 0.72, 0.04], 'aluminum-brushed', [0.56, 0.36, 0.26]),
      box('leg-bl', [0.04, 0.72, 0.04], 'aluminum-brushed', [-0.56, 0.36, -0.26]),
      box('leg-br', [0.04, 0.72, 0.04], 'aluminum-brushed', [0.56, 0.36, -0.26]),
      box('beam-front', [1.12, 0.03, 0.03], 'aluminum-brushed', [0, 0.25, 0.26]),
      box('beam-back', [1.12, 0.03, 0.03], 'aluminum-brushed', [0, 0.25, -0.26]),
      box('lower-shelf', [1.08, 0.01, 0.52], 'steel-zinc', [0, 0.25, 0], undefined, 'medium'),
      box('leg-pad-fl', [0.06, 0.008, 0.06], 'rubber-black', [-0.56, 0.004, 0.26], undefined, 'medium'),
      box('leg-pad-fr', [0.06, 0.008, 0.06], 'rubber-black', [0.56, 0.004, 0.26], undefined, 'medium'),
      box('leg-pad-bl', [0.06, 0.008, 0.06], 'rubber-black', [-0.56, 0.004, -0.26], undefined, 'medium'),
      box('leg-pad-br', [0.06, 0.008, 0.06], 'rubber-black', [0.56, 0.004, -0.26], undefined, 'medium'),
    ],
    labels: [],
    indicators: [],
  })
}

/* ---------------------- Teaching electronics (D40) ------------------------- */

const DIP_CENTER_Y = DIP_BODY_STANDOFF_M + DIP_BODY_HEIGHT_M / 2
const DIP_TOP_Y = DIP_BODY_STANDOFF_M + DIP_BODY_HEIGHT_M
const DIP_PIN_SIZE = 0.0005
const DIP_PIN_HEIGHT = 0.003
const DIP_SHOULDER_HEIGHT = 0.00045
const DIP_SHOULDER_Y = 0.003

function dipVisual(
  definition: DeviceDefinition,
  pinCount: number,
  mainLabel: string,
  mainLabelX: number,
  mainLabelZ: number,
  mainLabelHeight: number,
): VisualModelSpec {
  const bodyLength = dipBodyLengthM(pinCount)
  const halfLength = bodyLength / 2
  const sideWidth = (DIP_BODY_WIDTH_M - DIP_NOTCH_WIDTH_M) / 2
  const sideX = DIP_NOTCH_WIDTH_M / 2 + sideWidth / 2
  const primitives: VisualPrimitive[] = [
    box('dip-body-left', [sideWidth, DIP_BODY_HEIGHT_M, bodyLength], 'epoxy-black', [-sideX, DIP_CENTER_Y, 0]),
    box('dip-body-right', [sideWidth, DIP_BODY_HEIGHT_M, bodyLength], 'epoxy-black', [sideX, DIP_CENTER_Y, 0]),
    box(
      'dip-body-center',
      [DIP_NOTCH_WIDTH_M, DIP_BODY_HEIGHT_M, bodyLength - DIP_NOTCH_DEPTH_M],
      'epoxy-black',
      [0, DIP_CENTER_Y, DIP_NOTCH_DEPTH_M / 2],
    ),
    cylinder(
      'pin1-dimple',
      0.00035,
      0.00012,
      'y',
      'silkscreen-white',
      [-0.0022, DIP_TOP_Y + 0.00006, -halfLength + 0.0015],
      undefined,
      'medium',
    ),
  ]

  const portByPin = new Map<number, string>()
  for (const port of definition.ports) {
    if (port.kind !== 'electrical') continue
    const [x, , z] = port.local.position
    let pin = 0
    for (let candidate = 1; candidate <= pinCount; candidate += 1) {
      const position = dipPinPosition(pinCount, candidate)
      if (Math.abs(position[0] - x) < 1e-7 && Math.abs(position[2] - z) < 1e-7) {
        pin = candidate
        break
      }
    }
    if (pin === 0) {
      throw new Error(`${definition.ref.assetId} 端口 ${port.id} 不在 DIP-${pinCount} 引脚网格上`)
    }
    portByPin.set(pin, port.id)
  }

  const labels: VisualLabel[] = []
  for (let pin = 1; pin <= pinCount; pin += 1) {
    const position = dipPinPosition(pinCount, pin)
    const x = position[0]
    const z = position[2]
    const portId = portByPin.get(pin)
    const key = portId ?? `nc-${pin}`
    const side = x < 0 ? -1 : 1
    const shoulderLength = Math.abs(x) - DIP_BODY_WIDTH_M / 2
    primitives.push(
      box(`pin-${key}`, [DIP_PIN_SIZE, DIP_PIN_HEIGHT, DIP_PIN_SIZE], 'solder-silver', [x, DIP_PIN_HEIGHT / 2, z]),
      box(
        `lead-${key}`,
        [shoulderLength, DIP_SHOULDER_HEIGHT, DIP_PIN_SIZE],
        'solder-silver',
        [side * (DIP_BODY_WIDTH_M / 2 + shoulderLength / 2), DIP_SHOULDER_Y, z],
      ),
    )
    if (portId !== undefined) {
      labels.push(
        label(
          `pin-label-${portId}`,
          portId,
          [side * 0.00225, DIP_TOP_Y + 0.00006, z],
          0.00056,
          topTextRotation(),
          'silkscreen-white',
          'high',
        ),
      )
    }
  }
  labels.push(
    label(
      'main-label',
      mainLabel,
      [mainLabelX, DIP_TOP_Y + 0.00006, mainLabelZ],
      mainLabelHeight,
      topTextRotation(),
      'silkscreen-white',
      'medium',
    ),
  )

  return visualModel({
    assetId: `visual-${definition.ref.assetId}`,
    deviceId: definition.ref.assetId,
    name: `${mainLabel} DIP-${pinCount} 外观`,
    bounds: {
      min: [-(DIP_ROW_SPACING_M / 2 + DIP_PIN_SIZE / 2), 0, -halfLength],
      max: [DIP_ROW_SPACING_M / 2 + DIP_PIN_SIZE / 2, DIP_TOP_Y + 0.0002, halfLength],
    },
    portPresentation: 'pins',
    primitives,
    labels,
    indicators: [],
  })
}

function diodeVisual(): VisualModelSpec {
  return visualModel({
    assetId: 'visual-diode',
    deviceId: 'diode',
    name: '小信号硅二极管外观',
    bounds: { min: [-0.00508, -0.0013, -0.0013], max: [0.00508, 0.00145, 0.0013] },
    portPresentation: 'terminals',
    primitives: [
      cylinder('body', 0.00125, 0.004, 'x', 'band-orange'),
      cylinder('cathode-band', 0.00129, 0.00055, 'x', 'plastic-black', [0.00135, 0, 0]),
      cylinder('lead-anode', 0.00028, 0.00308, 'x', 'solder-silver', [-0.00354, 0, 0]),
      cylinder('lead-cathode', 0.00028, 0.00308, 'x', 'solder-silver', [0.00354, 0, 0]),
    ],
    labels: [
      label('main-label', '二极管', [0, 0.00134, 0], 0.0006, topTextRotation(), 'silkscreen-white', 'medium'),
      label('pin-label-A', 'A', [-0.0033, 0.00085, 0], 0.00045, topTextRotation(), 'silkscreen-white', 'high'),
      label('pin-label-K', 'K', [0.0033, 0.00085, 0], 0.00045, topTextRotation(), 'silkscreen-white', 'high'),
    ],
    indicators: [],
  })
}

function npnVisual(): VisualModelSpec {
  const primitives: VisualPrimitive[] = [
    cylinder('body-round', 0.0021, 0.0048, 'y', 'epoxy-black', [0, 0.0046, -0.0011]),
    box('body-flat', [0.0032, 0.0048, 0.0014], 'epoxy-black', [0, 0.0046, 0.0003]),
  ]
  const labels: VisualLabel[] = [
    label('main-label', '三极管', [0, 0.00625, 0.00102], 0.00052, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
    label('npn-mark', 'NPN', [0, 0.00545, 0.00102], 0.00066, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
    label('pin-order', 'BCE', [0, 0.00462, 0.00102], 0.00062, IDENTITY_ROTATION, 'silkscreen-white', 'medium'),
  ]
  for (const port of npn.ports) {
    if (port.kind !== 'electrical') continue
    const [x, , z] = port.local.position
    primitives.push(cylinder(`lead-${port.id}`, 0.00025, 0.0024, 'y', 'solder-silver', [x, 0.0012, z]))
    labels.push(
      label(
        `pin-label-${port.id}`,
        port.id,
        [x * 0.45, 0.00345, 0.00102],
        0.0005,
        IDENTITY_ROTATION,
        'silkscreen-white',
        'high',
      ),
    )
  }
  return visualModel({
    assetId: 'visual-npn',
    deviceId: 'npn',
    name: 'NPN 三极管 TO-92 平面封装外观',
    bounds: { min: [-0.0028, 0, -0.0032], max: [0.0028, 0.0071, 0.0011] },
    portPresentation: 'pins',
    primitives,
    labels,
    indicators: [],
  })
}

function logicGateVisual(): VisualModelSpec {
  return dipVisual(logicGate, 14, '逻辑门', 0.0009, 0.0025, 0.00092)
}

function dFlipFlopVisual(): VisualModelSpec {
  return dipVisual(dFlipFlop, 14, 'D 触发器', 0.0007, 0.0025, 0.00072)
}

function counter2BitVisual(): VisualModelSpec {
  return dipVisual(counter2Bit, 14, '计数器', 0.0009, 0.003, 0.00092)
}

function decoder2To4Visual(): VisualModelSpec {
  return dipVisual(decoder2To4, 14, '译码器', 0.0009, 0.0015, 0.00092)
}

function opampVisual(): VisualModelSpec {
  return dipVisual(opamp, 8, '运放', 0.0004, 0, 0.00095)
}

export const visualModels: Record<string, VisualModelSpec> = {
  'visual-esp32-devkit-v1': esp32Visual(),
  'visual-breadboard-830': breadboardVisual(),
  'visual-resistor-1k-1pct': resistorVisual('resistor-1k-1pct', 'visual-resistor-1k-1pct', '1 kΩ 1% 金属膜电阻外观', [
    'band-brown', 'plastic-black', 'plastic-black', 'band-brown', 'band-brown',
  ]),
  'visual-resistor-220-1pct': resistorVisual('resistor-220-1pct', 'visual-resistor-220-1pct', '220 Ω 1% 金属膜电阻外观', [
    'plastic-red', 'plastic-red', 'plastic-black', 'plastic-black', 'band-brown',
  ]),
  'visual-capacitor-100uf': capacitorVisual(),
  'visual-inductor-10mh': inductorVisual(),
  'visual-toggle-switch': toggleSwitchVisual(),
  'visual-potentiometer-10k': potentiometerVisual(),
  'visual-led-5mm-red': ledVisual(),
  'visual-bench-power-supply-30v-3a': benchSupplyVisual(),
  'visual-signal-generator': signalGeneratorVisual(),
  'visual-battery-pack-4aa-6v': batteryPackVisual(),
  'visual-dc-motor-tt-6v': ttMotorVisual(),
  'visual-dc-motor-n20-6v': n20MotorVisual(),
  'visual-robot-wheel-65mm': wheelVisual(),
  'visual-robot-drive-module': driveModuleVisual(),
  'visual-tracking-sensor-tcrt5000': tcrt5000Visual(),
  'visual-motor-driver-tb6612fng': tb6612Visual(),
  'visual-tracking-robot-2wd': trackingRobotVisual(),
  'visual-line-track-mat': lineTrackVisual(),
  'visual-conveyor-belt-1000': conveyorVisual(),
  'visual-color-sensor-tcs34725': colorSensorVisual(),
  'visual-servo-sg90': servoVisual(),
  'visual-robot-arm-4dof': armBaseVisual(),
  'visual-arm-turntable': armTurntableVisual(),
  'visual-arm-upper-link': armUpperVisual(),
  'visual-arm-forearm-link': armForearmVisual(),
  'visual-arm-gripper': armGripperVisual(),
  'visual-workpiece-red-40mm': workpieceVisual('workpiece-red-40mm', 'plastic-red'),
  'visual-workpiece-blue-40mm': workpieceVisual('workpiece-blue-40mm', 'plastic-blue'),
  'visual-sorting-bin-red': sortingBinVisual('sorting-bin-red', 'plastic-red'),
  'visual-sorting-bin-blue': sortingBinVisual('sorting-bin-blue', 'plastic-blue'),
  'visual-industrial-workbench-1200': tableVisual(),
  'visual-diode': diodeVisual(),
  'visual-npn': npnVisual(),
  'visual-opamp': opampVisual(),
  'visual-logic-gate': logicGateVisual(),
  'visual-d-flip-flop': dFlipFlopVisual(),
  'visual-counter-2bit': counter2BitVisual(),
  'visual-decoder-2to4': decoder2To4Visual(),
}
