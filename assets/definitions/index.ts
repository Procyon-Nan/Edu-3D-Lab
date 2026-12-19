import type { DeviceDefinition } from '@edu/contracts'
import { esp32DevkitV1 } from './esp32'
import { breadboard830 } from './breadboard'
import {
  batteryPack4aa,
  benchPowerSupply,
  capacitor100uf,
  inductor10mh,
  led5mmRed,
  potentiometer10k,
  resistor1k,
  resistor220,
  signalGenerator,
  toggleSwitch,
} from './passives'
import { dcMotorN20, dcMotorTt, robotDriveModule, robotWheel65 } from './motors'
import { motorDriverTb6612, trackingSensorTcrt5000 } from './sensors'
import { trackingRobot2wd } from './robot'
import { lineTrackMat } from './track'
import { conveyorBelt1000 } from './conveyor'
import {
  colorSensorTcs34725,
  industrialWorkbench1200,
  sortingBinBlue,
  sortingBinRed,
  workpieceBlue,
  workpieceRed,
} from './industrial'
import {
  armForearmLink,
  armGripper,
  armTurntable,
  armUpperLink,
  robotArm4dof,
  servoSetSg90,
} from './arm'
import {
  counter2Bit,
  dFlipFlop,
  decoder2To4,
  diode,
  logicGate,
  npn,
  opamp,
} from './electronics'

export const definitions: DeviceDefinition[] = [
  esp32DevkitV1,
  breadboard830,
  resistor1k,
  resistor220,
  capacitor100uf,
  inductor10mh,
  toggleSwitch,
  potentiometer10k,
  led5mmRed,
  benchPowerSupply,
  batteryPack4aa,
  signalGenerator,
  dcMotorTt,
  dcMotorN20,
  robotWheel65,
  robotDriveModule,
  trackingSensorTcrt5000,
  motorDriverTb6612,
  trackingRobot2wd,
  lineTrackMat,
  conveyorBelt1000,
  colorSensorTcs34725,
  servoSetSg90,
  robotArm4dof,
  armTurntable,
  armUpperLink,
  armForearmLink,
  armGripper,
  workpieceRed,
  workpieceBlue,
  sortingBinRed,
  sortingBinBlue,
  industrialWorkbench1200,
  diode,
  npn,
  opamp,
  logicGate,
  dFlipFlop,
  counter2Bit,
  decoder2To4,
]

/** 在制作台切换电气模型时，按样板补入仿真输入。外壳尺寸和质量按实物标定。 */
export const electricalParameterKeys: Record<string, string[]> = {
  esp32: ['ioVoltageV', 'usbInputVoltageV', 'adcBits', 'pwmBits'],
  breadboard: ['contactResistanceOhm', 'currentRatingA'],
  resistor: ['resistanceOhm', 'tolerancePercent', 'powerW'],
  capacitor: ['capacitanceF', 'initialVoltageV', 'ratedVoltageV'],
  inductor: ['inductanceH', 'initialCurrentA'],
  switch: ['closed', 'onResistanceOhm'],
  potentiometer: ['resistanceOhm', 'rotationDeg'],
  led: ['forwardVoltageV', 'maxForwardCurrentA'],
  'bench-supply': ['setVoltageV', 'setCurrentLimitA', 'maxVoltageV', 'maxCurrentA', 'internalResistanceOhm'],
  'signal-generator': ['waveform', 'frequencyHz', 'amplitudeV', 'offsetV', 'outputEnabled'],
  'battery-pack': ['nominalVoltageV', 'internalResistanceOhm', 'maxDischargeA'],
  'dc-motor': [
    'ratedVoltageV', 'windingResistanceOhm', 'windingInductanceH', 'backEmfConstantVsPerRad',
    'torqueConstantNmPerA', 'rotorInertiaKgm2', 'gearRatio', 'stallTorqueNm', 'stallCurrentA',
  ],
  tcrt5000: ['darkReflectance', 'lightReflectance', 'darkOutputV', 'lightOutputV', 'thresholdReflectance'],
  tb6612: ['vmMinV', 'vmMaxV', 'vccMinV', 'vccMaxV', 'continuousCurrentA', 'rdsOnOhm'],
  'color-sensor': ['supplyMinV', 'supplyMaxV', 'logicVoltageV', 'i2cAddress', 'fieldOfViewDeg'],
  'servo-sg90': ['pwmFrequencyHz', 'pulseMinUs', 'pulseMaxUs', 'angleMinDeg', 'angleMaxDeg'],
  'robot-arm': ['servoCount', 'pwmFrequencyHz', 'baseYawMinDeg', 'baseYawMaxDeg', 'shoulderMinDeg', 'shoulderMaxDeg', 'elbowMinDeg', 'elbowMaxDeg'],
  diode: ['forwardVoltageV', 'seriesResistanceOhm', 'offResistanceOhm'],
  npn: ['currentGain', 'baseEmitterVoltageV', 'saturationVoltageV', 'baseResistanceOhm'],
  opamp: ['openLoopGain', 'outputResistanceOhm'],
  'logic-gate': ['gate', 'outputResistanceOhm'],
  'd-flip-flop': ['initialQ', 'outputResistanceOhm'],
  'counter-2bit': ['outputResistanceOhm'],
  'decoder-2to4': ['outputResistanceOhm'],
}

export const definitionById: Record<string, DeviceDefinition> = Object.fromEntries(
  definitions.map((definition) => [definition.ref.assetId, definition]),
)
