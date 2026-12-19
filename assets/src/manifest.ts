import type { AssetEntry, AssetRef, DeviceDefinition } from '@edu/contracts'
import { definitions } from '../definitions/index'
import { libraryEntries } from '../definitions/libraries'
import { behaviors, electricals, mechanicals } from '../definitions/models'
import { displayConfig } from '../materials/display'
import { materials } from '../materials/materials'
import { visualModels } from '../materials/visuals'
import { scenes, courseEditions } from '../scenes/index'
import { assetRef, displayConfigRef, materialRef, sceneRef } from './refs'
import { contentDigest } from './digest'
import { dedupeRefs, deviceDirectDependencies } from './dependencies'
import type { AssetManifestEntry } from './types'

const deviceSources: Record<string, string> = {
  'esp32-devkit-v1': 'assets/definitions/esp32.ts#esp32DevkitV1',
  'breadboard-830': 'assets/definitions/breadboard.ts#breadboard830',
  'resistor-1k-1pct': 'assets/definitions/passives.ts#resistor1k',
  'resistor-220-1pct': 'assets/definitions/passives.ts#resistor220',
  'capacitor-100uf': 'assets/definitions/passives.ts#capacitor100uf',
  'inductor-10mh': 'assets/definitions/passives.ts#inductor10mh',
  'toggle-switch': 'assets/definitions/passives.ts#toggleSwitch',
  'potentiometer-10k': 'assets/definitions/passives.ts#potentiometer10k',
  'led-5mm-red': 'assets/definitions/passives.ts#led5mmRed',
  'bench-power-supply-30v-3a': 'assets/definitions/passives.ts#benchPowerSupply',
  'battery-pack-4aa-6v': 'assets/definitions/passives.ts#batteryPack4aa',
  'signal-generator': 'assets/definitions/passives.ts#signalGenerator',
  'dc-motor-tt-6v': 'assets/definitions/motors.ts#dcMotorTt',
  'dc-motor-n20-6v': 'assets/definitions/motors.ts#dcMotorN20',
  'robot-wheel-65mm': 'assets/definitions/motors.ts#robotWheel65',
  'robot-drive-module': 'assets/definitions/motors.ts#robotDriveModule',
  'tracking-sensor-tcrt5000': 'assets/definitions/sensors.ts#trackingSensorTcrt5000',
  'motor-driver-tb6612fng': 'assets/definitions/sensors.ts#motorDriverTb6612',
  'tracking-robot-2wd': 'assets/definitions/robot.ts#trackingRobot2wd',
  'line-track-mat': 'assets/definitions/track.ts#lineTrackMat',
  'conveyor-belt-1000': 'assets/definitions/conveyor.ts#conveyorBelt1000',
  'color-sensor-tcs34725': 'assets/definitions/industrial.ts#colorSensorTcs34725',
  'workpiece-red-40mm': 'assets/definitions/industrial.ts#workpieceRed',
  'workpiece-blue-40mm': 'assets/definitions/industrial.ts#workpieceBlue',
  'sorting-bin-red': 'assets/definitions/industrial.ts#sortingBinRed',
  'sorting-bin-blue': 'assets/definitions/industrial.ts#sortingBinBlue',
  'industrial-workbench-1200': 'assets/definitions/industrial.ts#industrialWorkbench1200',
  'servo-sg90': 'assets/definitions/arm.ts#servoSetSg90',
  'robot-arm-4dof': 'assets/definitions/arm.ts#robotArm4dof',
  'arm-turntable': 'assets/definitions/arm.ts#armTurntable',
  'arm-upper-link': 'assets/definitions/arm.ts#armUpperLink',
  'arm-forearm-link': 'assets/definitions/arm.ts#armForearmLink',
  'arm-gripper': 'assets/definitions/arm.ts#armGripper',
  diode: 'assets/definitions/electronics.ts#diode',
  npn: 'assets/definitions/electronics.ts#npn',
  opamp: 'assets/definitions/electronics.ts#opamp',
  'logic-gate': 'assets/definitions/electronics.ts#logicGate',
  'd-flip-flop': 'assets/definitions/electronics.ts#dFlipFlop',
  'counter-2bit': 'assets/definitions/electronics.ts#counter2Bit',
  'decoder-2to4': 'assets/definitions/electronics.ts#decoder2To4',
}

const sceneSources: Record<string, string> = {
  circuit: 'assets/scenes/circuit.ts#circuitScene',
  robot: 'assets/scenes/robot.ts#robotScene',
  industrial: 'assets/scenes/industrial.ts#industrialScene',
  course: 'assets/scenes/course.ts#courseScene',
}

function visualDependencies(assetId: string): AssetRef[] {
  const visual = visualModels[assetId]
  const materialIds = new Set<string>()
  for (const primitive of visual.primitives) {
    materialIds.add(primitive.materialId)
  }
  for (const label of visual.labels) {
    materialIds.add(label.materialId ?? 'silkscreen-white')
  }
  return [...materialIds].sort().map((materialId) => materialRef(materialId))
}

function buildAssetManifest(): AssetManifestEntry[] {
  const entries: AssetManifestEntry[] = []

  for (const material of materials) {
    entries.push({
      ref: materialRef(material.id),
      kind: 'visual',
      digest: contentDigest(material),
      dependencies: [],
      source: `assets/materials/materials.ts#materials[${material.id}]`,
    })
  }

  entries.push({
    ref: displayConfigRef(),
    kind: 'visual',
    digest: contentDigest(displayConfig),
    dependencies: materials.map((material) => materialRef(material.id)),
    source: 'assets/materials/display.ts#displayConfig',
  })

  for (const visual of Object.values(visualModels)) {
    entries.push({
      ref: assetRef(visual.assetId),
      kind: 'visual',
      digest: contentDigest(visual),
      dependencies: visualDependencies(visual.assetId),
      source: `assets/materials/visuals.ts#visualModels[${visual.assetId}]`,
    })
  }

  for (const entry of libraryEntries) {
    entries.push({
      ...entry,
      source: `assets/definitions/libraries.ts#libraries[${entry.ref.assetId}]`,
    })
  }

  for (const model of [...behaviors, ...electricals, ...mechanicals]) {
    entries.push({
      ref: assetRef(model.assetId),
      kind: model.kind,
      digest: contentDigest(model.payload),
      dependencies: [],
      source: model.source,
    })
  }

  for (const definition of definitions) {
    const source = deviceSources[definition.ref.assetId]
    if (!source) {
      throw new Error(`Missing manifest source for device ${definition.ref.assetId}`)
    }
    const entry: AssetManifestEntry = {
      ref: definition.ref,
      kind: 'device',
      digest: contentDigest(definition),
      dependencies: deviceDirectDependencies(definition),
      source,
      models: definition.models,
    }
    entries.push(entry)
  }

  for (const [key, scene] of Object.entries(scenes)) {
    entries.push({
      ref: sceneRef(key),
      kind: 'content',
      digest: contentDigest(scene),
      dependencies: scene.assets,
      source: sceneSources[key],
    })
  }

  for (const edition of courseEditions) {
    entries.push({
      ref: assetRef(edition.courseId, edition.version),
      kind: 'content',
      digest: contentDigest(edition),
      dependencies: dedupeRefs(edition.chapters.flatMap(chapter => chapter.design.assets)),
      source: `assets/scenes/course.ts#courseEditions[${edition.courseId}]`,
    })
  }

  return entries
}

export const assetManifest: AssetManifestEntry[] = buildAssetManifest()

export const assets: AssetEntry[] = assetManifest.map((entry) => ({
  ref: entry.ref,
  kind: entry.kind,
  digest: entry.digest,
  dependencies: entry.dependencies,
}))

export const assetById: Record<string, AssetManifestEntry> = Object.fromEntries(
  assetManifest.map((entry) => [entry.ref.assetId, entry]),
)

export const assetSources: Record<string, string> = Object.fromEntries(
  assetManifest.map((entry) => [entry.ref.assetId, entry.source]),
)

export function getDeviceModels(definition: DeviceDefinition): DeviceDefinition['models'] {
  return definition.models
}
