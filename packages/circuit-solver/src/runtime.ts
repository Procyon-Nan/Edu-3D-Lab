import { parseSignalGeneratorSettings, type Id, type SignalGeneratorSettings, type Target } from '@edu/contracts';
import type { BranchMetadata, CompiledNetwork } from './netlist';
import { boardPortRole, type BoardPortRole, type LogicGateKind, type ParameterSource } from './modelSchema';
import {
  MIN_POTENTIOMETER_SEGMENT_RESISTANCE,
  readBoardParameters,
  readCapacitorParameters,
  readCurrentSourceParameters,
  readDcMotorParameters,
  readDFlipFlopParameters,
  readDigitalChipParameters,
  readDiodeParameters,
  readInductorParameters,
  readLedParameters,
  readLogicGateParameters,
  readNpnParameters,
  readOpampParameters,
  readPotentiometerParameters,
  readResistorParameters,
  readSwitchParameters,
  readVoltageSourceParameters,
} from './modelSchema';

export interface CircuitDiagnostic {
  id: Id;
  message: string;
  nodeIds: Id[];
  branchIds: Id[];
}

export type ValueValid = { valid: true; value: number };
export type ValueResult = ValueValid | { valid: false; diagnosticId: Id };

export interface SolveSnapshot {
  nodeResults: Map<Id, ValueResult>;
  branchResults: Map<Id, ValueResult>;
  chipDigitalResults: Map<string, ValueResult>;
  diagnostics: Map<Id, CircuitDiagnostic>;
}

export function potentiometerSegments(model: PotentiometerRuntime): [number, number] {
  const position = Math.min(1, Math.max(0, model.position));
  const rAw = Math.max(
    (1 - position) * model.resistance,
    MIN_POTENTIOMETER_SEGMENT_RESISTANCE,
  );
  const rWb = Math.max(
    position * model.resistance,
    MIN_POTENTIOMETER_SEGMENT_RESISTANCE,
  );
  return [rAw, rWb];
}

export interface LedHistorySample {
  time: number;
  value: number;
}

export interface ResistorRuntime {
  kind: 'resistor' | 'voltmeter' | 'ammeter';
  resistance: number;
}

export interface CapacitorRuntime {
  kind: 'capacitor';
  capacitance: number;
  initialVoltage: number;
  stateV: number;
  stateI: number;
}

export interface InductorRuntime {
  kind: 'inductor';
  inductance: number;
  initialCurrent: number;
  stateI: number;
  stateV: number;
}

export interface VoltageSourceRuntime {
  kind: 'voltage-source';
  initialVoltage: number;
  voltage: number;
  internalResistance: number;
  initialCurrentLimit: number | null;
  currentLimit: number | null;
}

export interface SignalGeneratorRuntime {
  kind: 'signal-generator';
  initialSettings: SignalGeneratorSettings;
  settings: SignalGeneratorSettings;
}

export interface CurrentSourceRuntime {
  kind: 'current-source';
  initialCurrent: number;
  current: number;
}

export interface LedRuntime {
  kind: 'led';
  forwardVoltage: number;
  seriesResistance: number;
  offResistance: number;
  ratedCurrent: number;
  stateOn: boolean;
  history: LedHistorySample[];
}

export interface DiodeRuntime {
  kind: 'diode';
  forwardVoltage: number;
  seriesResistance: number;
  offResistance: number;
  stateOn: boolean;
}

export type NpnRegion = 'cutoff' | 'active' | 'saturation';

export interface NpnRuntime {
  kind: 'npn';
  currentGain: number;
  baseEmitterVoltage: number;
  saturationVoltage: number;
  baseResistance: number;
  region: NpnRegion;
}

export type OpampMode = 'linear' | 'high' | 'low';

export interface OpampRuntime {
  kind: 'opamp';
  openLoopGain: number;
  outputResistance: number;
  mode: OpampMode;
}

export interface LogicGateRuntime {
  kind: 'logic-gate';
  gate: LogicGateKind;
  outputResistance: number;
  outputHigh: boolean;
}

export interface DFlipFlopRuntime {
  kind: 'd-flip-flop';
  initialQ: boolean;
  outputResistance: number;
  q: boolean;
  previousClock: boolean | null;
}

export interface CounterRuntime {
  kind: 'counter-2bit';
  outputResistance: number;
  count: number;
  previousClock: boolean | null;
}

export interface DecoderRuntime {
  kind: 'decoder-2to4';
  outputResistance: number;
  selected: number;
}

export type DigitalChipRuntime =
  | LogicGateRuntime
  | DFlipFlopRuntime
  | CounterRuntime
  | DecoderRuntime;

export interface DcMotorRuntime {
  kind: 'dc-motor';
  windingResistance: number;
  windingInductance: number;
  initialCurrent: number;
  initialBackEmf: number;
  stateI: number;
  stateV: number;
  backEmf: number;
}

export interface PotentiometerRuntime {
  kind: 'potentiometer';
  resistance: number;
  initialPosition: number;
  position: number;
}

export interface SwitchRuntime {
  kind: 'switch';
  initialClosed: boolean;
  closed: boolean;
  onResistance: number;
}

export interface GroundRuntime {
  kind: 'ground';
}

export interface BoardPinRuntime {
  portId: string;
  nodeId: Id;
  role: BoardPortRole;
  direction: 'in' | 'out' | 'both' | 'passive';
  duty: number | null;
  pwmFrequency: number;
}

export interface BoardPowerRailRuntime {
  sourceId: string;
  nodeId: Id;
  voltage: number;
  resistance: number;
}

export interface BoardRuntime {
  kind: 'board';
  groundNodeId: Id | null;
  supplyVoltage: number;
  vbusVoltage: number;
  pwmFrequency: number;
  pwmBits: number;
  adcBits: number;
  adcReference: number;
  outputResistance: number;
  supplyResistance: number;
  pins: BoardPinRuntime[];
  pinByPortId: Map<string, BoardPinRuntime>;
  powerRails: BoardPowerRailRuntime[];
}

export type RuntimeModel =
  | ResistorRuntime
  | CapacitorRuntime
  | InductorRuntime
  | VoltageSourceRuntime
  | SignalGeneratorRuntime
  | CurrentSourceRuntime
  | LedRuntime
  | DcMotorRuntime
  | PotentiometerRuntime
  | SwitchRuntime
  | GroundRuntime
  | BoardRuntime
  | DiodeRuntime
  | NpnRuntime
  | OpampRuntime
  | DigitalChipRuntime;

export interface RuntimeBranch {
  id: Id;
  target: Target;
  nodeIds: Id[];
  portIds: string[];
  model: RuntimeModel;
}

function sourceFor(metadata: BranchMetadata): ParameterSource {
  return {
    definition: metadata.definition,
    parameters: metadata.parameters,
    target: metadata.target,
    modelId: metadata.modelKind,
    modelAssetId: metadata.modelAssetId,
    depth: metadata.depth,
  };
}

function buildModel(metadata: BranchMetadata): RuntimeModel {
  const source = sourceFor(metadata);
  switch (metadata.modelKind) {
    case 'resistor':
    case 'voltmeter':
    case 'ammeter': {
      const parameters = readResistorParameters(source);
      return { kind: metadata.modelKind, resistance: parameters.resistance };
    }
    case 'capacitor': {
      const parameters = readCapacitorParameters(source);
      return {
        kind: 'capacitor',
        capacitance: parameters.capacitance,
        initialVoltage: parameters.initialVoltage,
        stateV: parameters.initialVoltage,
        stateI: 0,
      };
    }
    case 'inductor': {
      const parameters = readInductorParameters(source);
      return {
        kind: 'inductor',
        inductance: parameters.inductance,
        initialCurrent: parameters.initialCurrent,
        stateI: parameters.initialCurrent,
        stateV: 0,
      };
    }
    case 'voltage-source': {
      const parameters = readVoltageSourceParameters(source);
      return {
        kind: 'voltage-source',
        initialVoltage: parameters.voltage,
        voltage: parameters.voltage,
        internalResistance: parameters.internalResistance,
        initialCurrentLimit: parameters.currentLimit,
        currentLimit: parameters.currentLimit,
      };
    }
    case 'signal-generator': {
      const settings = parseSignalGeneratorSettings(source.parameters);
      return { kind: 'signal-generator', initialSettings: settings, settings };
    }
    case 'current-source': {
      const parameters = readCurrentSourceParameters(source);
      return {
        kind: 'current-source',
        initialCurrent: parameters.current,
        current: parameters.current,
      };
    }
    case 'led': {
      const parameters = readLedParameters(source);
      return {
        kind: 'led',
        forwardVoltage: parameters.forwardVoltage,
        seriesResistance: parameters.seriesResistance,
        offResistance: parameters.offResistance,
        ratedCurrent: parameters.ratedCurrent,
        stateOn: false,
        history: [],
      };
    }
    case 'dc-motor': {
      const parameters = readDcMotorParameters(source);
      return {
        kind: 'dc-motor',
        windingResistance: parameters.windingResistance,
        windingInductance: parameters.windingInductance,
        initialCurrent: parameters.initialCurrent,
        initialBackEmf: parameters.initialBackEmf,
        stateI: parameters.initialCurrent,
        stateV: 0,
        backEmf: parameters.initialBackEmf,
      };
    }
    case 'potentiometer': {
      const parameters = readPotentiometerParameters(source);
      return {
        kind: 'potentiometer',
        resistance: parameters.resistance,
        initialPosition: parameters.initialPosition,
        position: parameters.initialPosition,
      };
    }
    case 'switch': {
      const parameters = readSwitchParameters(source);
      return {
        kind: 'switch',
        initialClosed: parameters.initialClosed,
        closed: parameters.initialClosed,
        onResistance: parameters.onResistance,
      };
    }
    case 'ground':
      return { kind: 'ground' };
    case 'diode': {
      const parameters = readDiodeParameters(source);
      return {
        kind: 'diode',
        forwardVoltage: parameters.forwardVoltage,
        seriesResistance: parameters.seriesResistance,
        offResistance: parameters.offResistance,
        stateOn: false,
      };
    }
    case 'npn': {
      const parameters = readNpnParameters(source);
      return {
        kind: 'npn',
        currentGain: parameters.currentGain,
        baseEmitterVoltage: parameters.baseEmitterVoltage,
        saturationVoltage: parameters.saturationVoltage,
        baseResistance: parameters.baseResistance,
        region: 'cutoff',
      };
    }
    case 'opamp': {
      const parameters = readOpampParameters(source);
      return {
        kind: 'opamp',
        openLoopGain: parameters.openLoopGain,
        outputResistance: parameters.outputResistance,
        mode: 'linear',
      };
    }
    case 'logic-gate': {
      const parameters = readLogicGateParameters(source);
      return {
        kind: 'logic-gate',
        gate: parameters.gate,
        outputResistance: parameters.outputResistance,
        outputHigh: false,
      };
    }
    case 'd-flip-flop': {
      const parameters = readDFlipFlopParameters(source);
      return {
        kind: 'd-flip-flop',
        initialQ: parameters.initialQ,
        outputResistance: parameters.outputResistance,
        q: parameters.initialQ,
        previousClock: null,
      };
    }
    case 'counter-2bit': {
      const parameters = readDigitalChipParameters(source);
      return {
        kind: 'counter-2bit',
        outputResistance: parameters.outputResistance,
        count: 0,
        previousClock: null,
      };
    }
    case 'decoder-2to4': {
      const parameters = readDigitalChipParameters(source);
      return {
        kind: 'decoder-2to4',
        outputResistance: parameters.outputResistance,
        selected: 0,
      };
    }
    case 'board': {
      const parameters = readBoardParameters(source);
      const portById = new Map(
        metadata.definition.ports
          .filter((port) => port.kind === 'electrical')
          .map((port) => [port.id, port]),
      );
      const pins: BoardPinRuntime[] = [];
      let groundNodeId: Id | null = null;
      const railByNode = new Map<Id, BoardPowerRailRuntime>();
      for (let index = 0; index < metadata.portIds.length; index += 1) {
        const portId = metadata.portIds[index];
        const nodeId = metadata.nodeIds[index];
        const port = portById.get(portId);
        if (port === undefined || port.kind !== 'electrical') {
          throw new Error(`Board port ${portId} on ${metadata.id} is not electrical`);
        }
        const role = boardPortRole(portId);
        const pin: BoardPinRuntime = {
          portId,
          nodeId,
          role,
          direction: port.direction,
          duty: null,
          pwmFrequency: parameters.pwmFrequency,
        };
        pins.push(pin);
        if (role === 'ground') {
          if (groundNodeId === null) groundNodeId = nodeId;
        } else if (role === 'supply' || role === 'vbus') {
          if (!railByNode.has(nodeId)) {
            railByNode.set(nodeId, {
              sourceId: `${metadata.id}:${role}:${nodeId}`,
              nodeId,
              voltage: role === 'supply' ? parameters.supplyVoltage : parameters.vbusVoltage,
              resistance: parameters.supplyResistance,
            });
          }
        }
      }
      return {
        kind: 'board',
        groundNodeId,
        supplyVoltage: parameters.supplyVoltage,
        vbusVoltage: parameters.vbusVoltage,
        pwmFrequency: parameters.pwmFrequency,
        pwmBits: parameters.pwmBits,
        adcBits: parameters.adcBits,
        adcReference: parameters.adcReference,
        outputResistance: parameters.outputResistance,
        supplyResistance: parameters.supplyResistance,
        pins,
        pinByPortId: new Map(pins.map((pin) => [pin.portId, pin])),
        powerRails: [...railByNode.values()],
      };
    }
    case 'breadboard':
      throw new Error('Breadboard parts do not create electrical branches');
  }
}

export function createRuntimeBranches(compiled: CompiledNetwork): RuntimeBranch[] {
  const branches: RuntimeBranch[] = [];
  for (const metadata of compiled.branches) {
    branches.push({
      id: metadata.id,
      target: metadata.target,
      nodeIds: [...metadata.nodeIds],
      portIds: [...metadata.portIds],
      model: buildModel(metadata),
    });
  }
  return branches;
}
