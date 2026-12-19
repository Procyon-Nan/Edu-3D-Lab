import { LOGIC_GATE_TYPES, type LogicGateType as LogicGateKind } from '@edu/contracts';
export type { LogicGateKind };
import type { Depth, DeviceDefinition, ParametersMap, Target } from '@edu/contracts';
import { targetKey } from './channels';

export type ElectricalModelKind =
  | 'resistor'
  | 'capacitor'
  | 'inductor'
  | 'voltage-source'
  | 'signal-generator'
  | 'current-source'
  | 'led'
  | 'dc-motor'
  | 'potentiometer'
  | 'switch'
  | 'board'
  | 'breadboard'
  | 'ground'
  | 'voltmeter'
  | 'ammeter'
  | 'diode'
  | 'npn'
  | 'opamp'
  | 'logic-gate'
  | 'd-flip-flop'
  | 'counter-2bit'
  | 'decoder-2to4';

const MODEL_ID_ALIASES: Readonly<Record<string, ElectricalModelKind>> = {
  resistor: 'resistor',
  capacitor: 'capacitor',
  inductor: 'inductor',
  'voltage-source': 'voltage-source',
  'dc-voltage-source': 'voltage-source',
  vsource: 'voltage-source',
  'bench-supply': 'voltage-source',
  'battery-pack': 'voltage-source',
  'signal-generator': 'signal-generator',
  'current-source': 'current-source',
  isource: 'current-source',
  led: 'led',
  diode: 'diode',
  npn: 'npn',
  opamp: 'opamp',
  'logic-gate': 'logic-gate',
  'd-flip-flop': 'd-flip-flop',
  'counter-2bit': 'counter-2bit',
  'decoder-2to4': 'decoder-2to4',
  'dc-motor': 'dc-motor',
  motor: 'dc-motor',
  potentiometer: 'potentiometer',
  pot: 'potentiometer',
  switch: 'switch',
  board: 'board',
  esp32: 'board',
  microcontroller: 'board',
  breadboard: 'breadboard',
  ground: 'ground',
  gnd: 'ground',
  voltmeter: 'voltmeter',
  ammeter: 'ammeter',
};

const UNMODELED_FAMILIES: ReadonlySet<string> = new Set([
  'tcrt5000',
  'tb6612',
  'color-sensor',
  'servo-sg90',
  'robot-arm',
]);

export function modelFamilyOf(assetId: string): string {
  const normalized = assetId.trim().toLowerCase();
  const match =
    /^electrical-(.+)-(?:basic|standard|advanced)$/.exec(normalized) ??
    /^electrical-(.+)$/.exec(normalized);
  return match === null ? normalized : match[1];
}

export function resolveModelKind(assetId: string): ElectricalModelKind | undefined {
  return MODEL_ID_ALIASES[modelFamilyOf(assetId)];
}

export function isUnmodeledElectricalFamily(assetId: string): boolean {
  return UNMODELED_FAMILIES.has(modelFamilyOf(assetId));
}

export type BoardPortRole = 'ground' | 'supply' | 'vbus' | 'io';

export function boardPortRole(portId: string): BoardPortRole {
  const id = portId.trim().toLowerCase();
  if (/^(gnd|ground)(?:[-_]?\d+)?$/.test(id)) return 'ground';
  if (/^(3v3|3\.3v|vcc|vdd)(?:[-_]?\d+)?$/.test(id)) return 'supply';
  if (/^(5v|vin|vbus)(?:[-_]?\d+)?$/.test(id)) return 'vbus';
  return 'io';
}

export interface ParameterSource {
  definition: DeviceDefinition;
  parameters: ParametersMap;
  target: Target;
  modelId: string;
  modelAssetId: string;
  depth: Depth;
}

function rawParameter(source: ParameterSource, name: string): string | number | boolean | undefined {
  if (Object.prototype.hasOwnProperty.call(source.parameters, name)) {
    return source.parameters[name];
  }
  return source.definition.parameters[name]?.value;
}

function numericParameter(
  source: ParameterSource,
  names: readonly string[],
  options: {
    defaultValue?: number;
    positive?: boolean;
    nonNegative?: boolean;
    integer?: boolean;
  } = {},
): number {
  for (const name of names) {
    const raw = rawParameter(source, name);
    if (raw === undefined) continue;
    if (typeof raw !== 'number' || !Number.isFinite(raw)) {
      throw new Error(
        `Circuit parameter ${name} on ${source.modelId} at ${targetKey(source.target)} must be a finite number`,
      );
    }
    validateNumber(raw, name, source, options);
    return raw;
  }
  if (options.defaultValue !== undefined) {
    const value = options.defaultValue;
    validateNumber(value, names[0] ?? 'parameter', source, options);
    return value;
  }
  throw new Error(
    `Circuit model ${source.modelId} at ${targetKey(source.target)} requires parameter ${names.join(' / ')}`,
  );
}

function validateNumber(
  value: number,
  name: string,
  source: ParameterSource,
  options: { positive?: boolean; nonNegative?: boolean; integer?: boolean },
): void {
  if (options.positive === true && !(value > 0)) {
    throw new Error(
      `Circuit parameter ${name} on ${source.modelId} at ${targetKey(source.target)} must be > 0`,
    );
  }
  if (options.nonNegative === true && !(value >= 0)) {
    throw new Error(
      `Circuit parameter ${name} on ${source.modelId} at ${targetKey(source.target)} must be >= 0`,
    );
  }
  if (options.integer === true && !Number.isInteger(value)) {
    throw new Error(
      `Circuit parameter ${name} on ${source.modelId} at ${targetKey(source.target)} must be an integer`,
    );
  }
}

function booleanParameter(
  source: ParameterSource,
  names: readonly string[],
  defaultValue: boolean,
): boolean {
  for (const name of names) {
    const raw = rawParameter(source, name);
    if (raw === undefined) continue;
    if (typeof raw === 'boolean') return raw;
    if (typeof raw === 'number' && (raw === 0 || raw === 1)) return raw === 1;
    throw new Error(
      `Circuit parameter ${name} on ${source.modelId} at ${targetKey(source.target)} must be boolean`,
    );
  }
  return defaultValue;
}

function stringParameter(source: ParameterSource, names: readonly string[]): string | undefined {
  for (const name of names) {
    const raw = rawParameter(source, name);
    if (raw === undefined) continue;
    if (typeof raw !== 'string') {
      throw new Error(
        `Circuit parameter ${name} on ${source.modelId} at ${targetKey(source.target)} must be a string`,
      );
    }
    return raw;
  }
  return undefined;
}

export interface ResistorParameters {
  resistance: number;
}
export function readResistorParameters(source: ParameterSource): ResistorParameters {
  if (source.modelId === 'voltmeter') {
    return {
      resistance: numericParameter(source, ['resistance', 'internalResistance'], {
        defaultValue: 10_000_000,
        positive: true,
      }),
    };
  }
  if (source.modelId === 'ammeter') {
    return {
      resistance: numericParameter(source, ['resistance', 'internalResistance', 'shuntResistance'], {
        defaultValue: 0.01,
        positive: true,
      }),
    };
  }
  return {
    resistance: numericParameter(source, ['resistanceOhm', 'resistance'], { positive: true }),
  };
}

export interface CapacitorParameters {
  capacitance: number;
  initialVoltage: number;
}
export function readCapacitorParameters(source: ParameterSource): CapacitorParameters {
  return {
    capacitance: numericParameter(source, ['capacitance', 'capacitanceF'], { positive: true }),
    initialVoltage: numericParameter(source, ['initialVoltage', 'initialVoltageV'], {
      defaultValue: 0,
    }),
  };
}

export interface InductorParameters {
  inductance: number;
  initialCurrent: number;
}
export function readInductorParameters(source: ParameterSource): InductorParameters {
  return {
    inductance: numericParameter(source, ['inductance', 'inductanceH'], { positive: true }),
    initialCurrent: numericParameter(source, ['initialCurrent', 'initialCurrentA'], {
      defaultValue: 0,
    }),
  };
}

export interface VoltageSourceParameters {
  voltage: number;
  internalResistance: number;
  currentLimit: number | null;
}
export function readVoltageSourceParameters(source: ParameterSource): VoltageSourceParameters {
  const currentLimit =
    source.depth !== 'basic' && modelFamilyOf(source.modelAssetId) === 'bench-supply'
      ? numericParameter(source, ['setCurrentLimitA', 'currentLimitA', 'currentLimit'], {
          nonNegative: true,
        })
      : null;
  return {
    voltage: numericParameter(
      source,
      ['voltage', 'voltageV', 'setVoltageV', 'nominalVoltageV', 'emf'],
      { defaultValue: 0 },
    ),
    internalResistance:
      source.depth === 'basic'
        ? 0
        : numericParameter(
            source,
            ['internalResistanceOhm', 'internalResistance', 'outputResistanceOhm', 'outputResistance'],
            { defaultValue: 0, nonNegative: true },
          ),
    currentLimit,
  };
}

export interface CurrentSourceParameters {
  current: number;
}
export function readCurrentSourceParameters(source: ParameterSource): CurrentSourceParameters {
  return {
    current: numericParameter(source, ['current', 'currentA'], { defaultValue: 0 }),
  };
}

export interface LedParameters {
  forwardVoltage: number;
  seriesResistance: number;
  offResistance: number;
  ratedCurrent: number;
}
export function readLedParameters(source: ParameterSource): LedParameters {
  const defaultSeriesResistance =
    { basic: 1e-3, standard: 10, advanced: 8 }[source.depth];
  return {
    forwardVoltage: numericParameter(source, ['forwardVoltageV', 'forwardVoltage'], {
      defaultValue: 2,
      positive: true,
    }),
    seriesResistance: numericParameter(source, ['seriesResistanceOhm', 'seriesResistance'], {
      defaultValue: defaultSeriesResistance,
      positive: true,
    }),
    offResistance: numericParameter(source, ['offResistanceOhm', 'offResistance'], {
      defaultValue: 1_000_000_000,
      positive: true,
    }),
    ratedCurrent: numericParameter(
      source,
      ['maxForwardCurrentA', 'ratedCurrent', 'maxForwardCurrent'],
      { defaultValue: 0.02, positive: true },
    ),
  };
}

export interface DiodeParameters {
  forwardVoltage: number;
  seriesResistance: number;
  offResistance: number;
}
export function readDiodeParameters(source: ParameterSource): DiodeParameters {
  return {
    forwardVoltage: numericParameter(
      source,
      ['forwardVoltageV', 'forwardVoltage'],
      { defaultValue: 0.65, positive: true },
    ),
    seriesResistance: numericParameter(
      source,
      ['seriesResistanceOhm', 'seriesResistance'],
      { defaultValue: 2, positive: true },
    ),
    offResistance: numericParameter(
      source,
      ['offResistanceOhm', 'offResistance'],
      { defaultValue: 1_000_000_000, positive: true },
    ),
  };
}

export interface NpnParameters {
  currentGain: number;
  baseEmitterVoltage: number;
  saturationVoltage: number;
  baseResistance: number;
}
export function readNpnParameters(source: ParameterSource): NpnParameters {
  return {
    currentGain: numericParameter(source, ['currentGain'], {
      defaultValue: 100,
      positive: true,
    }),
    baseEmitterVoltage: numericParameter(source, ['baseEmitterVoltageV'], {
      defaultValue: 0.7,
      positive: true,
    }),
    saturationVoltage: numericParameter(source, ['saturationVoltageV'], {
      defaultValue: 0.2,
      nonNegative: true,
    }),
    baseResistance: numericParameter(source, ['baseResistanceOhm'], {
      defaultValue: 50,
      nonNegative: true,
    }),
  };
}

export interface OpampParameters {
  openLoopGain: number;
  outputResistance: number;
}
export function readOpampParameters(source: ParameterSource): OpampParameters {
  return {
    openLoopGain: numericParameter(source, ['openLoopGain'], {
      defaultValue: 100_000,
      positive: true,
    }),
    outputResistance: numericParameter(source, ['outputResistanceOhm', 'outputResistance'], {
      defaultValue: 10,
      nonNegative: true,
    }),
  };
}

export interface LogicGateParameters {
  gate: LogicGateKind;
  outputResistance: number;
}
export function readLogicGateParameters(source: ParameterSource): LogicGateParameters {
  const raw = stringParameter(source, ['gate']) ?? 'and';
  if (!LOGIC_GATE_TYPES.some(gate => gate === raw)) {
    throw new Error(
      `Circuit parameter gate on logic-gate at ${targetKey(source.target)} must be one of and/or/not/nand/nor/xor/xnor`,
    );
  }
  return {
    gate: raw as LogicGateKind,
    outputResistance: numericParameter(source, ['outputResistanceOhm', 'outputResistance'], {
      defaultValue: 25,
      positive: true,
    }),
  };
}

export interface DFlipFlopParameters {
  initialQ: boolean;
  outputResistance: number;
}
export function readDFlipFlopParameters(source: ParameterSource): DFlipFlopParameters {
  return {
    initialQ: booleanParameter(source, ['initialQ'], false),
    outputResistance: numericParameter(source, ['outputResistanceOhm', 'outputResistance'], {
      defaultValue: 25,
      positive: true,
    }),
  };
}

export interface DigitalChipParameters {
  outputResistance: number;
}
export function readDigitalChipParameters(source: ParameterSource): DigitalChipParameters {
  return {
    outputResistance: numericParameter(source, ['outputResistanceOhm', 'outputResistance'], {
      defaultValue: 25,
      positive: true,
    }),
  };
}

export interface DcMotorParameters {
  windingResistance: number;
  windingInductance: number;
  initialCurrent: number;
  initialBackEmf: number;
}
export function readDcMotorParameters(source: ParameterSource): DcMotorParameters {
  return {
    windingResistance: numericParameter(
      source,
      ['windingResistanceOhm', 'windingResistance', 'resistanceOhm', 'resistance'],
      { positive: true },
    ),
    windingInductance: numericParameter(
      source,
      ['windingInductanceH', 'windingInductance', 'inductanceH', 'inductance'],
      {
        defaultValue: source.depth === 'basic' ? 0 : 0.0005,
        nonNegative: true,
      },
    ),
    initialCurrent: numericParameter(source, ['initialCurrent', 'initialCurrentA'], {
      defaultValue: 0,
    }),
    initialBackEmf: numericParameter(source, ['initialBackEmf', 'backEmfV', 'backEmf'], {
      defaultValue: 0,
    }),
  };
}

export interface PotentiometerParameters {
  resistance: number;
  initialPosition: number;
}
export function readPotentiometerParameters(source: ParameterSource): PotentiometerParameters {
  const resistance = numericParameter(
    source,
    ['resistanceOhm', 'totalResistanceOhm', 'resistance'],
    { defaultValue: 10_000, positive: true },
  );
  const initialPosition = numericParameter(source, ['position', 'initialPosition'], {
    defaultValue: 0.5,
  });
  if (initialPosition < 0 || initialPosition > 1) {
    throw new Error(
      `Circuit parameter position on potentiometer at ${targetKey(source.target)} must be in 0..1`,
    );
  }
  return { resistance, initialPosition };
}

export interface SwitchParameters {
  initialClosed: boolean;
  onResistance: number;
}
export function readSwitchParameters(source: ParameterSource): SwitchParameters {
  return {
    initialClosed: booleanParameter(source, ['closed', 'initialClosed'], false),
    onResistance: numericParameter(source, ['onResistanceOhm', 'onResistance'], {
      defaultValue: 0.01,
      positive: true,
    }),
  };
}

export interface BoardParameters {
  supplyVoltage: number;
  vbusVoltage: number;
  pwmFrequency: number;
  pwmBits: number;
  adcBits: number;
  adcReference: number;
  outputResistance: number;
  supplyResistance: number;
}
export function readBoardParameters(source: ParameterSource): BoardParameters {
  const supplyVoltage = numericParameter(
    source,
    ['ioVoltageV', 'supplyVoltage', 'logicVoltage', 'vdd'],
    { defaultValue: 3.3, positive: true },
  );
  const adcBits = numericParameter(source, ['adcBits', 'adcResolutionBits'], {
    defaultValue: 12,
    positive: true,
    integer: true,
  });
  if (adcBits > 32) {
    throw new Error(
      `Circuit parameter adcBits on board at ${targetKey(source.target)} must be <= 32`,
    );
  }
  const pwmBits = numericParameter(source, ['pwmResolutionBits', 'pwmBits'], {
    defaultValue: 16,
    positive: true,
    integer: true,
  });
  if (pwmBits > 32) {
    throw new Error(
      `Circuit parameter pwmBits on board at ${targetKey(source.target)} must be <= 32`,
    );
  }
  return {
    supplyVoltage,
    vbusVoltage: numericParameter(
      source,
      ['usbInputVoltageV', 'usbInputV', 'vbusVoltage'],
      { defaultValue: 5, positive: true },
    ),
    pwmFrequency: numericParameter(
      source,
      ['pwmFrequency', 'pwmDefaultFrequencyHz', 'pwmFrequencyHz'],
      { defaultValue: 1000, positive: true },
    ),
    pwmBits,
    adcBits,
    adcReference: numericParameter(source, ['adcReference', 'adcReferenceV'], {
      defaultValue: supplyVoltage,
      positive: true,
    }),
    outputResistance: numericParameter(
      source,
      ['outputResistance', 'outputResistanceOhm', 'pinOutputResistance'],
      { defaultValue: 0, nonNegative: true },
    ),
    supplyResistance: numericParameter(
      source,
      ['supplyResistance', 'supplyResistanceOhm'],
      { defaultValue: 0, nonNegative: true },
    ),
  };
}

export function readBreadboardConnectivity(
  source: ParameterSource,
): string | undefined {
  return stringParameter(source, ['connectivity', 'groups']);
}

/** Minimum segment resistance used when a potentiometer wiper reaches an end stop. */
export const MIN_POTENTIOMETER_SEGMENT_RESISTANCE = 1e-3;
