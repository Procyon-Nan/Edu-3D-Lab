import { makeChannelId, type Drive } from '@edu/device-model';
import type {
  Depth,
  Id,
  Network,
  Reading,
  Sample,
  SignalGeneratorSettings,
  SignalWaveform,
  Target,
} from '@edu/contracts';
import {
  adcChannel,
  adcCodeChannel,
  adcRatioChannel,
  branchCurrentChannel,
  digitalChannel,
  endpointKey,
  ledBrightnessChannel,
  nodeVoltageChannel,
  partTargetKey,
  pwmChannel,
  targetKey,
} from './channels';
import {
  isActiveModelKind,
  outputPortsOf,
  powerPortsOf,
  signalPortsOf,
} from './activePorts';
import {
  activeKindLabel,
  branchNodeId,
  isDigitalRuntimeModel,
  planActiveDevices,
  type ActiveDisabledEntry,
} from './activeDevices';
import {
  BASIC_LOGIC_SUPPLY_V,
  BASIC_LOGIC_THRESHOLD_V,
  BASIC_OPAMP_RAIL_V,
  chipOutputHigh,
  commitDigitalWorkingState,
  createDigitalWorkingState,
  evaluateCombinationalChip,
  stepSequentialChip,
  type DigitalWorkingState,
} from './digital';
import { getCompiledNetwork, type CompiledNetwork } from './netlist';
import {
  compileFirstOrder,
  type FirstOrderHost,
  type FirstOrderProgram,
} from './first-order';
import { solveLinearSystem } from './mna';
import { supportsBranchCurrent } from '@edu/contracts';
export type { CircuitDiagnostic } from './runtime';
import {
  createRuntimeBranches,
  type BoardPinRuntime,
  type BoardRuntime,
  type CurrentSourceRuntime,
  type DcMotorRuntime,
  type LedRuntime,
  type NpnRegion,
  type OpampMode,
  type PotentiometerRuntime,
  type RuntimeBranch,
  potentiometerSegments,
  type CircuitDiagnostic,
  type SolveSnapshot,
  type ValueResult,
  type SignalGeneratorRuntime,
  type SwitchRuntime,
  type VoltageSourceRuntime,
} from './runtime';

export interface Circuit {
  drive(events: Drive[]): void;
  advance(until: number, capture?: CircuitCapture): void;
  sample(probes: Id[]): Reading[];
  reset(): void;
  dispose(): void;
}

export interface CircuitCapture {
  channelIds: Id[];
  readings: Reading[];
}

const TIME_EPS = 1e-12;
const NEWTON_MAX_ITERATIONS = 64;
const INITIAL_SUBSTEPS_PER_TAU = 20;
const ADAPTIVE_TOLERANCE = 1e-4;
const CURRENT_LIMIT_TOLERANCE = 1e-9;
const VOLTAGE_COMPLIANCE_TOLERANCE = 1e-9;
const CAPTURE_EDGE_OFFSET = 1e-9;
const SIGNAL_SAMPLES_PER_PERIOD = 16;
const ACTIVE_NEWTON_MAX_ITERATIONS = 128;
const NPN_OFF_RESISTANCE = 1_000_000_000;
const REGION_SWITCH_TOLERANCE_V = 1e-9;
const SUPPLY_VALID_TOLERANCE_V = 1e-9;

type DriveHandler =
  | { kind: 'board-pin'; board: BoardRuntime; pin: BoardPinRuntime; target: Target }
  | { kind: 'voltage-source'; model: VoltageSourceRuntime; target: Target }
  | { kind: 'current-source'; model: CurrentSourceRuntime; target: Target }
  | { kind: 'motor-back-emf'; model: DcMotorRuntime; target: Target }
  | { kind: 'potentiometer'; model: PotentiometerRuntime; target: Target }
  | { kind: 'switch'; model: SwitchRuntime; target: Target };

interface PendingDrive {
  pwmHz: number | undefined;
  time: number;
  value: number;
  handler: DriveHandler;
  sequence: number;
}

type ChannelDescriptor =
  | { kind: 'node-voltage'; nodeId: Id }
  | { kind: 'branch-current'; branchId: Id }
  | {
      kind: 'digital' | 'pwm' | 'adc' | 'adc-ratio' | 'adc-code';
      branch: RuntimeBranch;
      board: BoardRuntime;
      pin: BoardPinRuntime;
      endpointKeyValue: Id;
    }
  | { kind: 'brightness'; branch: RuntimeBranch; model: LedRuntime }
  | { kind: 'chip-digital'; branch: RuntimeBranch; portId: string; key: string };

interface MotorLoop {
  winding: DcMotorRuntime;
  source: VoltageSourceRuntime;
  polarity: 1 | -1;
}

interface CircuitState {
  motorLoops: MotorLoop[] | null;
  depth: Depth;
  compiled: CompiledNetwork;
  branches: RuntimeBranch[];
  branchById: Map<Id, RuntimeBranch>;
  boardBranches: RuntimeBranch[];
  signalGeneratorTargets: Map<string, SignalGeneratorRuntime>;
  ledBranches: RuntimeBranch[];
  channelMap: Map<Id, ChannelDescriptor>;
  driveHandlers: Map<string, DriveHandler>;
  time: number;
  solved: boolean;
  dirty: boolean;
  lastSnapshot: SolveSnapshot | null;
  firstOrder: FirstOrderProgram | null | undefined;
  pending: PendingDrive[];
  nextSequence: number;
  diagnostics: Map<Id, CircuitDiagnostic>;
  disposed: boolean;
}

type SolveMode =
  | { kind: 'constraint' }
  | { kind: 'step'; dt: number; startTime: number };

interface StampElementBase {
  branchId: Id;
  a: Id;
  b: Id | null;
  varKey?: Id;
}

type StampElement =
  | (StampElementBase & { type: 'resistor'; resistance: number })
  | (StampElementBase & { type: 'voltage-constraint'; voltage: number })
  | (StampElementBase & { type: 'capacitor-step'; g: number; i0: number })
  | (StampElementBase & { type: 'winding-constraint'; current: number; backEmf: number })
  | (StampElementBase & {
      type: 'inductor-step';
      inductance: number;
      oldI: number;
      oldV: number;
      dt: number;
    })
  | (StampElementBase & { type: 'motor-static'; resistance: number; backEmf: number })
  | (StampElementBase & {
      type: 'motor-step';
      resistance: number;
      inductance: number;
      oldI: number;
      oldV: number;
      oldE: number;
      newE: number;
      dt: number;
    })
  | (StampElementBase & {
      type: 'voltage-source';
      sourceId: Id;
      voltage: number;
      internalResistance: number;
    })
  | (StampElementBase & { type: 'current-source'; current: number })
  | (StampElementBase & {
      type: 'led';
      forwardVoltage: number;
      seriesResistance: number;
      offResistance: number;
    })
  | (StampElementBase & { type: 'switch'; resistance: number })
  | (StampElementBase & { type: 'potentiometer-segment'; resistance: number })
  | { type: 'npn'; branchId: Id; bNode: Id; cNode: Id; eNode: Id }
  | {
      type: 'opamp';
      branchId: Id;
      inPlusNode: Id;
      inMinusNode: Id;
      outNode: Id;
      vPlusNode: Id | null;
      vMinusNode: Id | null;
    }
  | { type: 'chip-link'; branchId: Id; nodeIds: Id[] }
  | { type: 'chip-output'; branchId: Id; portId: string; nodeId: Id };

interface ComponentInfo {
  key: string;
  nodes: Set<Id>;
  elements: StampElement[];
  hasImplicitGround: boolean;
}

const diagnosticsReader = new WeakMap<Circuit, () => readonly CircuitDiagnostic[]>();
const circuitStates = new WeakMap<Circuit, CircuitState>();

export function readCircuitDiagnostics(circuit: Circuit): readonly CircuitDiagnostic[] {
  const reader = diagnosticsReader.get(circuit);
  return reader === undefined ? [] : reader();
}

/**
 * 配置标准/进阶档稳压电源的限流值。基础档、电池和理想电压源不接受限流，
 * 调用保持无副作用；限流值在下次求解时生效。
 */
export function setVoltageSourceCurrentLimit(
  circuit: Circuit,
  target: Target,
  currentLimitA: number,
): void {
  const state = circuitStates.get(circuit);
  if (state === undefined) {
    throw new Error(
      'Circuit has no compiled solver state; create it with createCircuit from @edu/circuit-solver',
    );
  }
  assertOpen(state);
  if (!Number.isFinite(currentLimitA) || currentLimitA < 0) {
    throw new RangeError('Voltage source current limit must be a non-negative finite number');
  }
  const key = targetKey(target);
  const handler = findDriveHandler(state, target);
  if (handler === undefined) {
    throw new Error(`Unknown drive target ${key}`);
  }
  if (handler.kind !== 'voltage-source') {
    throw new Error(`Drive target ${key} is not a voltage source`);
  }
  if (handler.model.currentLimit === null) return;
  if (handler.model.currentLimit === currentLimitA) return;
  handler.model.currentLimit = currentLimitA;
  state.dirty = true;
}

/** 运行中的调节从下一次电路求解生效，复位时恢复项目中的设定。 */
export function setSignalGenerator(
  circuit: Circuit,
  target: Target,
  settings: SignalGeneratorSettings,
): void {
  const state = circuitStates.get(circuit);
  if (state === undefined) {
    throw new Error(
      'Circuit has no compiled solver state; create it with createCircuit from @edu/circuit-solver',
    );
  }
  assertOpen(state);
  const key = partTargetKey(target);
  const model = state.signalGeneratorTargets.get(key);
  if (!model) throw new Error(`Unknown signal generator target ${key}`);
  model.settings = settings;
  state.dirty = true;
}

export function createCircuit(network: Network, depth: Depth): Circuit {
  const compiled = getCompiledNetwork(network);
  if (compiled === undefined) {
    throw new Error(
      'Network has no compiled electrical metadata; create it with buildNetwork from @edu/circuit-solver',
    );
  }
  const branches = createRuntimeBranches(compiled);
  const branchById = new Map(branches.map((branch) => [branch.id, branch]));
  const boardBranches = branches.filter((branch) => branch.model.kind === 'board');
  const ledBranches = branches.filter((branch) => branch.model.kind === 'led');
  const state: CircuitState = {
    depth,
    compiled,
    branches,
    branchById,
    boardBranches,
    signalGeneratorTargets: new Map(),
    ledBranches,
    motorLoops: independentMotorLoops(branches),
    channelMap: new Map(),
    driveHandlers: new Map(),
    time: 0,
    solved: false,
    dirty: false,
    lastSnapshot: null,
    firstOrder: undefined,
    pending: [],
    nextSequence: 0,
    diagnostics: new Map(),
    disposed: false,
  };
  buildChannelsAndDriveTargets(state);

  const circuit: Circuit = {
    drive(events: Drive[]): void {
      assertOpen(state);
      driveEvents(state, events);
    },
    advance(until: number, capture?: CircuitCapture): void {
      assertOpen(state);
      advanceTo(state, until, capture);
    },
    sample(probes: Id[]): Reading[] {
      assertOpen(state);
      return sampleProbes(state, probes);
    },
    reset(): void {
      assertOpen(state);
      resetCircuit(state);
    },
    dispose(): void {
      if (state.disposed) return;
      state.disposed = true;
      state.pending.length = 0;
      state.diagnostics.clear();
      state.lastSnapshot = null;
      state.firstOrder = undefined;
      state.channelMap.clear();
      state.driveHandlers.clear();
      state.signalGeneratorTargets.clear();
    },
  };
  diagnosticsReader.set(circuit, () => [...state.diagnostics.values()]);
  circuitStates.set(circuit, state);
  return circuit;
}

function assertOpen(state: CircuitState): void {
  if (state.disposed) throw new Error('Circuit has been disposed');
}


function buildChannelsAndDriveTargets(state: CircuitState): void {
  const { channelMap, driveHandlers } = state;

  for (const nodeId of state.compiled.nodes.keys()) {
    const descriptor: ChannelDescriptor = { kind: 'node-voltage', nodeId };
    channelMap.set(nodeId, descriptor);
    channelMap.set(nodeVoltageChannel(nodeId), descriptor);
  }

  for (const branch of state.branches) {
    const model = branch.model;
    const partKey = partTargetKey(branch.target);
    if (isDigitalRuntimeModel(model)) {
      for (const portId of signalPortsOf(model.kind)) {
        const target: Target = {
          deviceId: branch.target.deviceId,
          partPath: branch.target.partPath,
          portId,
        };
        channelMap.set(digitalChannel(target), {
          kind: 'chip-digital',
          branch,
          portId,
          key: `${branch.id}:${portId}`,
        });
      }
    }
    if (supportsBranchCurrent(model.kind)) {
      const descriptor: ChannelDescriptor = { kind: 'branch-current', branchId: branch.id };
      channelMap.set(branch.id, descriptor);
      channelMap.set(branchCurrentChannel(branch.id), descriptor);
      if (model.kind === 'dc-motor') {
        const aliasTarget = branch.target;
        channelMap.set(makeChannelId(aliasTarget, 'current'), descriptor);
        addDriveHandler(driveHandlers, aliasTarget, {
          kind: 'motor-back-emf',
          model,
          target: aliasTarget,
        });
        for (let index = 0; index < branch.portIds.length; index += 1) {
          addDriveHandler(
            driveHandlers,
            {
              deviceId: branch.target.deviceId,
              partPath: branch.target.partPath,
              portId: branch.portIds[index],
            },
            { kind: 'motor-back-emf', model, target: aliasTarget },
          );
        }
      } else if (model.kind === 'led') {
        const brightnessDescriptor: ChannelDescriptor = {
          kind: 'brightness',
          branch,
          model,
        };
        channelMap.set(ledBrightnessChannel(branch.target), brightnessDescriptor);
        channelMap.set(`${partKey}:brightnessNormalized`, brightnessDescriptor);
      } else if (model.kind === 'voltage-source') {
        const target = branch.target;
        const handler: DriveHandler = { kind: 'voltage-source', model, target };
        addDriveHandler(driveHandlers, target, handler);
        for (let index = 0; index < Math.min(2, branch.portIds.length); index += 1) {
          addDriveHandler(
            driveHandlers,
            {
              deviceId: target.deviceId,
              partPath: target.partPath,
              portId: branch.portIds[index],
            },
            handler,
          );
        }
      } else if (model.kind === 'signal-generator') {
        state.signalGeneratorTargets.set(partKey, model);
      } else if (model.kind === 'current-source') {
        const target = branch.target;
        const handler: DriveHandler = { kind: 'current-source', model, target };
        addDriveHandler(driveHandlers, target, handler);
        for (let index = 0; index < Math.min(2, branch.portIds.length); index += 1) {
          addDriveHandler(
            driveHandlers,
            {
              deviceId: target.deviceId,
              partPath: target.partPath,
              portId: branch.portIds[index],
            },
            handler,
          );
        }
      } else if (model.kind === 'switch') {
        const target = branch.target;
        const handler: DriveHandler = { kind: 'switch', model, target };
        addDriveHandler(driveHandlers, target, handler);
        for (let index = 0; index < branch.portIds.length; index += 1) {
          addDriveHandler(
            driveHandlers,
            {
              deviceId: target.deviceId,
              partPath: target.partPath,
              portId: branch.portIds[index],
            },
            handler,
          );
        }
      }
    } else if (model.kind === 'potentiometer') {
      const target = branch.target;
      const handler: DriveHandler = { kind: 'potentiometer', model, target };
      addDriveHandler(driveHandlers, target, handler);
      for (let index = 0; index < branch.portIds.length; index += 1) {
        addDriveHandler(
          driveHandlers,
          {
            deviceId: target.deviceId,
            partPath: target.partPath,
            portId: branch.portIds[index],
          },
          handler,
        );
      }
    } else if (model.kind === 'board') {
      const board = model;
      const branchTarget = branch.target;
      const pins = state.compiled.branchById.get(branch.id)!.boardPins!;
      for (const pin of board.pins) {
        if (!pins.digital.includes(pin.portId)) continue;
        const target: Target = {
          deviceId: branchTarget.deviceId,
          partPath: branchTarget.partPath,
          portId: pin.portId,
        };
        const key = endpointKey({
          deviceId: branchTarget.deviceId,
          partPath: branchTarget.partPath,
          portId: pin.portId,
        });
        const makeDescriptor = (
          kind: 'digital' | 'pwm' | 'adc' | 'adc-ratio' | 'adc-code',
        ): ChannelDescriptor => ({
          kind,
          branch,
          board,
          pin,
          endpointKeyValue: key,
        });
        channelMap.set(digitalChannel(target), makeDescriptor('digital'));
        if (pins.pwm.includes(pin.portId)) {
          addDriveHandler(driveHandlers, target, { kind: 'board-pin', board, pin, target });
          channelMap.set(pwmChannel(target), makeDescriptor('pwm'));
        }
        if (pins.adc.includes(pin.portId)) {
          channelMap.set(adcChannel(target), makeDescriptor('adc'));
          channelMap.set(adcRatioChannel(target), makeDescriptor('adc-ratio'));
          channelMap.set(adcCodeChannel(target), makeDescriptor('adc-code'));
        }
      }
    }
  }
}

function ledBrightnessFor(depth: Depth, model: LedRuntime, current: number): number {
  if (depth === 'basic') {
    return current >= 0.002 ? 1 : 0;
  }
  return Math.min(1, Math.max(0, current / model.ratedCurrent));
}

function addDriveHandler(
  handlers: Map<string, DriveHandler>,
  target: Target,
  handler: DriveHandler,
): void {
  const key = targetKey(target);
  const existing = handlers.get(key);
  if (existing !== undefined && existing !== handler) {
    throw new Error(`Drive target ${key} is owned by more than one electrical model`);
  }
  handlers.set(key, handler);
}

function resetCircuit(state: CircuitState): void {
  state.time = 0;
  state.solved = false;
  state.dirty = false;
  state.lastSnapshot = null;
  state.pending.length = 0;
  state.nextSequence = 0;
  state.diagnostics.clear();
  state.firstOrder = undefined;

  for (const branch of state.branches) {
    const model = branch.model;
    switch (model.kind) {
      case 'capacitor':
        model.stateV = model.initialVoltage;
        model.stateI = 0;
        break;
      case 'inductor':
        model.stateI = model.initialCurrent;
        model.stateV = 0;
        break;
      case 'voltage-source':
        model.voltage = model.initialVoltage;
        model.currentLimit = model.initialCurrentLimit;
        break;
      case 'signal-generator':
        model.settings = model.initialSettings;
        break;
      case 'current-source':
        model.current = model.initialCurrent;
        break;
      case 'led':
        model.stateOn = false;
        model.history.length = 0;
        break;
      case 'diode':
        model.stateOn = false;
        break;
      case 'npn':
        model.region = 'cutoff';
        break;
      case 'opamp':
        model.mode = 'linear';
        break;
      case 'logic-gate':
        model.outputHigh = false;
        break;
      case 'd-flip-flop':
        model.q = model.initialQ;
        model.previousClock = null;
        break;
      case 'counter-2bit':
        model.count = 0;
        model.previousClock = null;
        break;
      case 'decoder-2to4':
        model.selected = 0;
        break;
      case 'dc-motor':
        model.stateI = model.initialCurrent;
        model.stateV = 0;
        model.backEmf = model.initialBackEmf;
        break;
      case 'potentiometer':
        model.position = model.initialPosition;
        break;
      case 'switch':
        model.closed = model.initialClosed;
        break;
      case 'board':
        for (const pin of model.pins) pin.duty = null;
        break;
      case 'resistor':
      case 'voltmeter':
      case 'ammeter':
      case 'ground':
        break;
    }
  }
}

function findDriveHandler(state: CircuitState, target: Target): DriveHandler | undefined {
  const key = targetKey(target);
  const handler = state.driveHandlers.get(key);
  if (handler !== undefined) return handler;
  if (target.portId === undefined) return undefined;
  const partKey = targetKey({
    deviceId: target.deviceId,
    partPath: target.partPath,
  });
  const partHandler = state.driveHandlers.get(partKey);
  if (partHandler !== undefined && partHandler.kind !== 'board-pin') return partHandler;
  return undefined;
}

function driveEvents(state: CircuitState, events: Drive[]): void {
  let nextSequence = state.nextSequence;
  const pending: PendingDrive[] = [];
  const immediate: PendingDrive[] = [];
  for (const event of events) {
    if (!Number.isFinite(event.time)) {
      throw new RangeError('Drive event time must be finite');
    }
    if (!Number.isFinite(event.value)) {
      throw new RangeError('Drive event value must be finite');
    }
    if (event.time < state.time - TIME_EPS) {
      throw new RangeError(
        `Drive event time ${event.time} precedes current circuit time ${state.time}`,
      );
    }
    const key = targetKey(event.target);
    const handler = findDriveHandler(state, event.target);
    if (handler === undefined) {
      throw new Error(`Unknown drive target ${key}`);
    }
    if (handler.kind === 'motor-back-emf' && state.depth !== 'advanced') {
      throw new Error(`Motor back-emf drive requires advanced depth (${key})`);
    }
    validateDriveEvent(handler, event.value, key);
    const time = Math.max(event.time, state.time);
    const entry: PendingDrive = { time, value: event.value, pwmHz: event.pwmHz, handler, sequence: nextSequence };
    nextSequence += 1;
    if (time <= state.time + TIME_EPS) {
      entry.time = state.time;
      immediate.push(entry);
    } else {
      pending.push(entry);
    }
  }
  state.nextSequence = nextSequence;
  for (const event of pending) state.pending.push(event);
  if (state.pending.length > 1) {
    state.pending.sort(
      (left, right) => left.time - right.time || left.sequence - right.sequence,
    );
  }
  for (const event of immediate) {
    if (applyDriveEvent(event)) {
      state.dirty = true;
      state.firstOrder = undefined;
    }
  }
}

function validateDriveEvent(handler: DriveHandler, value: number, key: string): void {
  switch (handler.kind) {
    case 'board-pin':
      if (value < 0 || value > 1) {
        throw new RangeError(`Board pin drive value for ${key} must be normalized 0..1`);
      }
      break;
    case 'potentiometer':
      if (value < 0 || value > 1) {
        throw new RangeError(`Potentiometer position for ${key} must be in 0..1`);
      }
      break;
    case 'switch':
      if (value < 0 || value > 1) {
        throw new RangeError(`Switch state for ${key} must be in 0..1`);
      }
      break;
    case 'voltage-source':
    case 'current-source':
    case 'motor-back-emf':
      break;
  }
}

function applyDriveEvent({ handler, value, pwmHz }: PendingDrive): boolean {
  switch (handler.kind) {
    case 'board-pin': {
      const frequency = pwmHz ?? handler.board.pwmFrequency;
      if (handler.pin.duty === value && handler.pin.pwmFrequency === frequency) return false;
      handler.pin.duty = value;
      handler.pin.pwmFrequency = frequency;
      break;
    }
    case 'voltage-source':
      if (handler.model.voltage === value) return false;
      handler.model.voltage = value;
      break;
    case 'current-source':
      if (handler.model.current === value) return false;
      handler.model.current = value;
      break;
    case 'motor-back-emf':
      if (handler.model.backEmf === value) return false;
      handler.model.backEmf = value;
      break;
    case 'potentiometer':
      if (handler.model.position === value) return false;
      handler.model.position = value;
      break;
    case 'switch':
      if (handler.model.closed === (value >= 0.5)) return false;
      handler.model.closed = value >= 0.5;
      break;
  }
  return true;
}

function applyDueEvents(state: CircuitState, boundary: number): boolean {
  let applied = false;
  while (state.pending.length > 0 && state.pending[0].time <= boundary + TIME_EPS) {
    const event = state.pending.shift()!;
    if (applyDriveEvent(event)) {
      applied = true;
      state.firstOrder = undefined;
    }
  }
  return applied;
}

// 独立的两端电机回路在电源、反电动势和开关事件之间为常系数 RL 电路。
// 只对这种拓扑使用解析解。含耦合支路或其他储能元件的网络按完整矩阵推进。
function independentMotorLoops(branches: RuntimeBranch[]): MotorLoop[] | null {
  const loops: MotorLoop[] = [];
  for (const { model, nodeIds: [a, b] } of branches) {
    if (model.kind === 'capacitor' || model.kind === 'inductor') return null;
    if (model.kind !== 'dc-motor' || model.windingInductance === 0) continue;
    if (a === b) return null;
    const connected = branches.filter(other =>
      other.model !== model && other.model.kind !== 'ground' &&
      (other.nodeIds.includes(a) || other.nodeIds.includes(b))
    );
    if (connected.length !== 1) return null;
    const [supply] = connected;
    if (supply.model.kind !== 'voltage-source' || supply.model.currentLimit !== null) return null;
    const [plus, minus] = supply.nodeIds;
    if (plus === a && minus === b) loops.push({ winding: model, source: supply.model, polarity: 1 });
    else if (plus === b && minus === a) loops.push({ winding: model, source: supply.model, polarity: -1 });
    else return null;
  }
  return loops.length > 0 ? loops : null;
}

function advanceMotorLoops(loops: MotorLoop[], dt: number): void {
  for (const { source, winding, polarity } of loops) {
    const resistance = winding.windingResistance + source.internalResistance;
    const equilibrium = (polarity * source.voltage - winding.backEmf) / resistance;
    const fraction = -Math.expm1(-dt * resistance / winding.windingInductance);
    winding.stateI += (equilibrium - winding.stateI) * fraction;
  }
}

function hasDynamicElements(state: CircuitState): boolean {
  for (const branch of state.branches) {
    const model = branch.model;
    if (state.depth !== 'basic' && (model.kind === 'capacitor' || model.kind === 'inductor')) {
      return true;
    }
    if (
      state.depth !== 'basic' &&
      model.kind === 'dc-motor' &&
      model.windingInductance > 0
    ) {
      return true;
    }
  }
  return false;
}

const FIRST_ORDER_HOST: FirstOrderHost = {
  signalVoltage: (model, time) => signalGeneratorVoltage(model, time),
  pinVoltage: (board, pin, time) => pinOutputVoltage(board, pin, time, true),
};

function firstOrderProgram(state: CircuitState): FirstOrderProgram | null {
  if (state.firstOrder === undefined) {
    state.firstOrder = compileFirstOrder(
      {
        depth: state.depth,
        branches: state.branches,
        compiled: state.compiled,
      },
      FIRST_ORDER_HOST,
    );
  }
  return state.firstOrder;
}

function ensureSettled(state: CircuitState): void {
  if (state.solved && !state.dirty && state.lastSnapshot !== null) return;
  const fast = firstOrderProgram(state);
  if (fast !== null) {
    const snapshot = fast.snapshot(state.time, state.time);
    state.lastSnapshot = snapshot;
    state.diagnostics = snapshot.diagnostics;
    state.solved = true;
    state.dirty = false;
    return;
  }
  const snapshot = solveAt(state, { kind: 'constraint' }, state.time);
  state.lastSnapshot = snapshot;
  state.diagnostics = snapshot.diagnostics;
  recordLedSamples(state, state.time, snapshot);
  state.solved = true;
  state.dirty = false;
}

function advanceTo(state: CircuitState, until: number, capture?: CircuitCapture): void {
  if (!Number.isFinite(until)) throw new RangeError('Advance time must be finite');
  if (until < state.time - TIME_EPS) {
    throw new RangeError(`Advance time ${until} precedes current circuit time ${state.time}`);
  }
  const target = Math.max(until, state.time);
  const captureChannels =
    capture !== undefined && capture.channelIds.length > 0 ? capture : null;

  if (state.pending.length > 0 && state.pending[0].time <= state.time + TIME_EPS) {
    if (applyDueEvents(state, state.time)) state.dirty = true;
  }
  ensureSettled(state);
  if (target <= state.time + TIME_EPS) return;

  const motorLoops = state.depth === 'basic' ? null : state.motorLoops;
  const dynamic = motorLoops === null && hasDynamicElements(state);
  const hasActiveDevices = state.branches.some((branch) =>
    isActiveModelKind(branch.model.kind),
  );
  // 动态元件、有源器件和 LED 积分沿同一时间网格推进，接入探头只增加静态支路的求值。
  const traceWaves =
    dynamic ||
    state.ledBranches.length > 0 ||
    captureChannels !== null ||
    hasActiveDevices;
  while (state.time < target - TIME_EPS) {
    if (state.pending.length > 0 && state.pending[0].time <= state.time + TIME_EPS) {
      if (applyDueEvents(state, state.time)) state.dirty = true;
      ensureSettled(state);
      continue;
    }
    const nextEventTime =
      state.pending.length > 0 ? state.pending[0].time : Number.POSITIVE_INFINITY;
    const edge = traceWaves ? nextSwitchingEdge(state) : Infinity;
    const wave = traceWaves ? nextWaveSample(state) : Infinity;
    // 边沿两侧分开采样。对储能支路沿用相同的时间点，避免探头改变积分结果。
    const preEdge = (dynamic || captureChannels) && edge <= target + TIME_EPS &&
      edge - CAPTURE_EDGE_OFFSET > state.time + TIME_EPS
      ? edge - CAPTURE_EDGE_OFFSET : Infinity;
    const boundary = Math.min(target, nextEventTime, edge, wave, preEdge);
    const edgeHere = edge <= boundary + TIME_EPS;
    if (dynamic) {
      const startTime = state.time;
      const fast = firstOrderProgram(state);
      if (fast !== null) {
        fast.advance(startTime, boundary);
        const snapshot = fast.snapshot(
          boundary,
          startTime + (boundary - startTime) / 2,
        );
        state.time = boundary;
        state.lastSnapshot = snapshot;
        state.diagnostics = snapshot.diagnostics;
        state.solved = true;
        state.dirty = false;
      } else {
        advanceDynamicTo(state, boundary);
        if (state.time < boundary && boundary - state.time <= TIME_EPS) state.time = boundary;
      }
    } else {
      if (state.lastSnapshot !== null) {
        // Hold the previous output constant up to the boundary so sliding-window
        // LED averaging sees the pre-edge value as well as the post-edge value.
        recordLedSamples(state, boundary, state.lastSnapshot);
      }
      if (motorLoops) advanceMotorLoops(motorLoops, boundary - state.time);
      state.time = boundary;
      state.dirty = true;
    }
    const eventsApplied = applyDueEvents(state, boundary);
    if (dynamic) {
      if (eventsApplied || edgeHere) {
        state.dirty = true;
        ensureSettled(state);
      }
    } else {
      ensureSettled(state);
    }
    if (captureChannels && boundary < target - TIME_EPS) {
      const snapshot = state.lastSnapshot;
      if (snapshot === null) throw new Error('Circuit has no solved snapshot');
      sampleChannels(
        state,
        snapshot,
        captureChannels.channelIds,
        boundary,
        captureChannels.readings,
      );
    }
  }
  state.time = target;
}

interface DynamicStateEntry {
  branchId: Id;
  kind:
    | 'capacitor'
    | 'inductor'
    | 'dc-motor'
    | 'led'
    | 'diode'
    | 'npn'
    | 'opamp'
    | 'logic-gate'
    | 'd-flip-flop'
    | 'counter-2bit'
    | 'decoder-2to4';
  values: Array<number | boolean>;
}

function npnRegionCode(region: NpnRegion): number {
  if (region === 'cutoff') return 0;
  if (region === 'active') return 1;
  return 2;
}

function opampModeCode(mode: OpampMode): number {
  if (mode === 'linear') return 0;
  if (mode === 'high') return 1;
  return 2;
}

function decodeNpnRegion(code: number): NpnRegion {
  if (code === 0) return 'cutoff';
  if (code === 1) return 'active';
  return 'saturation';
}

function decodeOpampMode(code: number): OpampMode {
  if (code === 0) return 'linear';
  if (code === 1) return 'high';
  return 'low';
}

function clockStateCode(clock: boolean | null): number {
  if (clock === null) return -1;
  return clock ? 1 : 0;
}

function captureDynamicState(state: CircuitState): DynamicStateEntry[] {
  const entries: DynamicStateEntry[] = [];
  for (const branch of state.branches) {
    const model = branch.model;
    if (model.kind === 'capacitor') {
      entries.push({ branchId: branch.id, kind: 'capacitor', values: [model.stateV, model.stateI] });
    } else if (model.kind === 'inductor') {
      entries.push({ branchId: branch.id, kind: 'inductor', values: [model.stateI, model.stateV] });
    } else if (model.kind === 'dc-motor') {
      entries.push({ branchId: branch.id, kind: 'dc-motor', values: [model.stateI, model.stateV] });
    } else if (model.kind === 'led') {
      entries.push({ branchId: branch.id, kind: 'led', values: [model.stateOn] });
    } else if (model.kind === 'diode') {
      entries.push({ branchId: branch.id, kind: 'diode', values: [model.stateOn] });
    } else if (model.kind === 'npn') {
      entries.push({
        branchId: branch.id,
        kind: 'npn',
        values: [npnRegionCode(model.region)],
      });
    } else if (model.kind === 'opamp') {
      entries.push({
        branchId: branch.id,
        kind: 'opamp',
        values: [opampModeCode(model.mode)],
      });
    } else if (model.kind === 'logic-gate') {
      entries.push({
        branchId: branch.id,
        kind: 'logic-gate',
        values: [model.outputHigh],
      });
    } else if (model.kind === 'd-flip-flop') {
      entries.push({
        branchId: branch.id,
        kind: 'd-flip-flop',
        values: [model.q, clockStateCode(model.previousClock)],
      });
    } else if (model.kind === 'counter-2bit') {
      entries.push({
        branchId: branch.id,
        kind: 'counter-2bit',
        values: [model.count, clockStateCode(model.previousClock)],
      });
    } else if (model.kind === 'decoder-2to4') {
      entries.push({
        branchId: branch.id,
        kind: 'decoder-2to4',
        values: [model.selected],
      });
    }
  }
  return entries;
}

function restoreDynamicState(state: CircuitState, entries: DynamicStateEntry[]): void {
  for (const entry of entries) {
    const branch = state.branchById.get(entry.branchId);
    if (branch === undefined) continue;
    const model = branch.model;
    if (entry.kind === 'capacitor' && model.kind === 'capacitor') {
      const values = entry.values;
      model.stateV = values[0] as number;
      model.stateI = values[1] as number;
    } else if (entry.kind === 'inductor' && model.kind === 'inductor') {
      const values = entry.values;
      model.stateI = values[0] as number;
      model.stateV = values[1] as number;
    } else if (entry.kind === 'dc-motor' && model.kind === 'dc-motor') {
      const values = entry.values;
      model.stateI = values[0] as number;
      model.stateV = values[1] as number;
    } else if (entry.kind === 'led' && model.kind === 'led') {
      model.stateOn = entry.values[0] as boolean;
    } else if (entry.kind === 'diode' && model.kind === 'diode') {
      model.stateOn = entry.values[0] as boolean;
    } else if (entry.kind === 'npn' && model.kind === 'npn') {
      model.region = decodeNpnRegion(entry.values[0] as number);
    } else if (entry.kind === 'opamp' && model.kind === 'opamp') {
      model.mode = decodeOpampMode(entry.values[0] as number);
    } else if (entry.kind === 'logic-gate' && model.kind === 'logic-gate') {
      model.outputHigh = entry.values[0] as boolean;
    } else if (entry.kind === 'd-flip-flop' && model.kind === 'd-flip-flop') {
      model.q = entry.values[0] as boolean;
      const clock = entry.values[1] as number;
      model.previousClock = clock < 0 ? null : clock === 1;
    } else if (entry.kind === 'counter-2bit' && model.kind === 'counter-2bit') {
      model.count = entry.values[0] as number;
      const clock = entry.values[1] as number;
      model.previousClock = clock < 0 ? null : clock === 1;
    } else if (entry.kind === 'decoder-2to4' && model.kind === 'decoder-2to4') {
      model.selected = entry.values[0] as number;
    }
  }
}

function dynamicStepError(
  first: DynamicStateEntry[],
  second: DynamicStateEntry[],
): number {
  let error = 0;
  for (let index = 0; index < first.length; index += 1) {
    const left = first[index];
    const right = second[index];
    if (left.branchId !== right.branchId || left.kind !== right.kind) {
      return Number.POSITIVE_INFINITY;
    }
    if (
      left.kind === 'led' ||
      left.kind === 'diode' ||
      left.kind === 'logic-gate'
    ) {
      if (left.values[0] !== right.values[0]) return Number.POSITIVE_INFINITY;
      continue;
    }
    if (
      left.kind === 'npn' ||
      left.kind === 'opamp' ||
      left.kind === 'decoder-2to4'
    ) {
      if (left.values[0] !== right.values[0]) return Number.POSITIVE_INFINITY;
      continue;
    }
    if (left.kind === 'd-flip-flop' || left.kind === 'counter-2bit') {
      if (
        left.values[0] !== right.values[0] ||
        left.values[1] !== right.values[1]
      ) {
        return Number.POSITIVE_INFINITY;
      }
      continue;
    }
    const a = left.values[0] as number;
    const b = right.values[0] as number;
    const scale = Math.max(1e-3, Math.abs(a), Math.abs(b));
    const difference = Math.abs(a - b) / scale;
    if (difference > error) error = difference;
  }
  return error;
}

function advanceDynamicTo(state: CircuitState, target: number): void {
  const initialTau = computeTauMin(state);
  let stepSize =
    initialTau !== null && Number.isFinite(initialTau) && initialTau > 0
      ? initialTau / INITIAL_SUBSTEPS_PER_TAU
      : target - state.time;
  stepSize = Math.min(stepSize, target - state.time);

  while (state.time < target - TIME_EPS) {
    const remaining = target - state.time;
    let step = Math.min(stepSize, remaining);
    if (!(step > 0)) step = remaining;
    const startTime = state.time;
    const initial = captureDynamicState(state);

    // One full trapezoid step and two half steps; keep the two-half-step result.
    solveAt(state, { kind: 'step', dt: step, startTime }, startTime + step);
    const fullState = captureDynamicState(state);
    restoreDynamicState(state, initial);

    const half = step / 2;
    solveAt(state, { kind: 'step', dt: half, startTime }, startTime + half);
    const halfSnapshot = solveAt(
      state,
      { kind: 'step', dt: half, startTime: startTime + half },
      startTime + step,
    );
    const halfState = captureDynamicState(state);
    const error = dynamicStepError(fullState, halfState);

    if (error > ADAPTIVE_TOLERANCE && step > 1e-12) {
      restoreDynamicState(state, initial);
      stepSize = step / 2;
      continue;
    }

    state.time = startTime + step;
    state.lastSnapshot = halfSnapshot;
    state.diagnostics = halfSnapshot.diagnostics;
    recordLedSamples(state, state.time, halfSnapshot);
    state.solved = true;
    state.dirty = false;
    stepSize = error < ADAPTIVE_TOLERANCE / 8 ? step * 2 : step;
  }
}

function collectSupportNodes(elements: readonly StampElement[]): Set<Id> {
  const support = new Set<Id>();
  for (const element of elements) {
    switch (element.type) {
      case 'chip-link':
      case 'current-source':
        break;
      case 'npn':
        support.add(element.bNode);
        support.add(element.cNode);
        support.add(element.eNode);
        break;
      case 'opamp':
        support.add(element.outNode);
        break;
      case 'chip-output':
        support.add(element.nodeId);
        break;
      default:
        support.add(element.a);
        if (element.b !== null) support.add(element.b);
        break;
    }
  }
  return support;
}

function invalidSupplyDiagnostics(
  state: CircuitState,
  enabled: ReadonlySet<Id>,
  nodeResults: ReadonlyMap<Id, ValueResult>,
): CircuitDiagnostic[] {
  if (state.depth === 'basic') return [];
  const invalid: CircuitDiagnostic[] = [];
  for (const branch of state.branches) {
    if (!enabled.has(branch.id)) continue;
    const model = branch.model;
    if (model.kind !== 'opamp' && !isDigitalRuntimeModel(model)) continue;
    const positivePort = model.kind === 'opamp' ? 'V+' : 'VCC';
    const negativePort = model.kind === 'opamp' ? 'V-' : 'GND';
    const positive = nodeResults.get(branchNodeId(branch, positivePort));
    const negative = nodeResults.get(branchNodeId(branch, negativePort));
    if (
      positive === undefined ||
      negative === undefined ||
      !positive.valid ||
      !negative.valid
    ) {
      continue;
    }
    const span = positive.value - negative.value;
    if (span > SUPPLY_VALID_TOLERANCE_V) continue;
    const label = `${activeKindLabel(model.kind)} ${partTargetKey(branch.target)}`;
    invalid.push({
      id: `circuit:chip-supply:${branch.id}`,
      message: `${label} 供电电压无效（${positivePort}-${negativePort}=${span.toFixed(6)} V）`,
      nodeIds: [
        branchNodeId(branch, positivePort),
        branchNodeId(branch, negativePort),
      ],
      branchIds: [branch.id],
    });
  }
  return invalid;
}

function solveAt(state: CircuitState, mode: SolveMode, solveTime: number): SolveSnapshot {
  // 方波和 PWM 在区间内保持原电平，边沿之后重新结算。连续源用梯形积分的端点值。
  const switchingTime = mode.kind === 'step' ? mode.startTime + mode.dt / 2 : solveTime;
  const hasActive = state.branches.some((branch) =>
    isActiveModelKind(branch.model.kind),
  );
  const noActive = new Set<Id>();
  const baseSupportNodes = hasActive
    ? collectSupportNodes(
        collectElements(state, mode, solveTime, switchingTime, noActive),
      )
    : noActive;
  const extraDisabled = new Map<Id, ActiveDisabledEntry>();
  const initialState = hasActive ? captureDynamicState(state) : [];
  const maxAttempts = hasActive ? state.branches.length + 2 : 1;
  const emptyDisabled = new Map<Id, ActiveDisabledEntry>();

  for (let attempt = 0; attempt < maxAttempts; attempt += 1) {
    const plan = hasActive
      ? planActiveDevices({
          branches: state.branches,
          depth: state.depth,
          baseSupportNodes,
          groundNodeIds: state.compiled.groundNodeIds,
          extraDisabled,
        })
      : { enabled: noActive, disabled: emptyDisabled };
    const elements = collectElements(state, mode, solveTime, switchingTime, plan.enabled);
    const components = buildComponents(elements);
    const nodeResults = new Map<Id, ValueResult>();
    const branchResults = new Map<Id, ValueResult>();
    const diagnostics = new Map<Id, CircuitDiagnostic>();

    const registerDiagnostic = (
      id: Id,
      message: string,
      nodeIds: Id[],
      branchIds: Id[],
    ): void => {
      if (!diagnostics.has(id)) {
        diagnostics.set(id, { id, message, nodeIds, branchIds });
      }
    };

    for (const [branchId, entry] of plan.disabled) {
      const diagnostic = entry.diagnostic;
      registerDiagnostic(
        diagnostic.id,
        diagnostic.message,
        diagnostic.nodeIds,
        diagnostic.branchIds,
      );
      const branch = state.branchById.get(branchId);
      if (branch !== undefined && supportsBranchCurrent(branch.model.kind)) {
        branchResults.set(branchId, { valid: false, diagnosticId: diagnostic.id });
      }
    }

    for (const component of components) {
      const componentBranches = [
        ...new Set(component.elements.map((element) => element.branchId)),
      ];

      const solved = solveComponent(state, component, mode);
      if (!solved.valid) {
        registerDiagnostic(
          solved.diagnosticId,
          solved.message,
          [...component.nodes],
          componentBranches,
        );
        for (const nodeId of component.nodes) {
          nodeResults.set(nodeId, { valid: false, diagnosticId: solved.diagnosticId });
        }
        for (const branchId of componentBranches) {
          branchResults.set(branchId, {
            valid: false,
            diagnosticId: solved.diagnosticId,
          });
        }
        continue;
      }

      for (const [nodeId, voltage] of solved.nodeVoltages) {
        nodeResults.set(nodeId, { valid: true, value: voltage });
      }
      for (const branchId of componentBranches) {
        const branch = state.branchById.get(branchId);
        if (branch === undefined) continue;
        if (!supportsBranchCurrent(branch.model.kind)) continue;
        const current = solved.branchCurrents.get(branchId);
        if (current === undefined) {
          branchResults.set(branchId, {
            valid: false,
            diagnosticId: `circuit:unsolved-branch:${branchId}`,
          });
        } else {
          branchResults.set(branchId, { valid: true, value: current });
        }
      }
    }

    const invalidSupplies = hasActive
      ? invalidSupplyDiagnostics(state, plan.enabled, nodeResults)
      : [];
    if (invalidSupplies.length > 0 && attempt + 1 < maxAttempts) {
      restoreDynamicState(state, initialState);
      for (const diagnostic of invalidSupplies) {
        const branchId = diagnostic.branchIds[0];
        extraDisabled.set(branchId, { diagnostic });
      }
      continue;
    }

    const componentNodes = new Set<Id>();
    for (const branch of state.branches) {
      if (branch.model.kind === 'board') continue;
      if (plan.disabled.has(branch.id)) continue;
      for (let index = 0; index < branch.portIds.length; index += 1) {
        const portId = branch.portIds[index];
        if (isActiveModelKind(branch.model.kind)) {
          if (
            state.depth === 'basic' &&
            powerPortsOf(branch.model.kind).includes(portId)
          ) {
            continue;
          }
          if (
            branch.model.kind === 'logic-gate' &&
            branch.model.gate === 'not' &&
            portId === 'B'
          ) {
            continue;
          }
        }
        componentNodes.add(branch.nodeIds[index]);
      }
    }
    for (const nodeId of state.compiled.nodes.keys()) {
      if (nodeResults.has(nodeId)) continue;
      if (state.compiled.groundNodeIds.has(nodeId)) {
        nodeResults.set(nodeId, { valid: true, value: 0 });
      } else {
        const diagnosticId = `circuit:floating-node:${nodeId}`;
        if (componentNodes.has(nodeId)) {
          registerDiagnostic(diagnosticId, `节点 ${nodeId} 未接入电路`, [nodeId], []);
        }
        nodeResults.set(nodeId, { valid: false, diagnosticId });
      }
    }

    for (const branch of state.branches) {
      if (branchResults.has(branch.id)) continue;
      if (!supportsBranchCurrent(branch.model.kind)) {
        const diagnosticId = `circuit:branch-current-unsupported:${branch.id}`;
        branchResults.set(branch.id, { valid: false, diagnosticId });
        continue;
      }
      if (
        (branch.model.kind === 'switch' && !branch.model.closed) ||
        (state.depth === 'basic' &&
          (branch.model.kind === 'capacitor' || branch.model.kind === 'inductor'))
      ) {
        branchResults.set(branch.id, { valid: true, value: 0 });
      } else {
        branchResults.set(branch.id, {
          valid: false,
          diagnosticId: `circuit:unsolved-branch:${branch.id}`,
        });
      }
    }

    const chipDigitalResults = new Map<string, ValueResult>();
    for (const branch of state.branches) {
      if (!isDigitalRuntimeModel(branch.model)) continue;
      const disabled = plan.disabled.get(branch.id);
      for (const portId of signalPortsOf(branch.model.kind)) {
        const key = `${branch.id}:${portId}`;
        if (disabled !== undefined) {
          chipDigitalResults.set(key, {
            valid: false,
            diagnosticId: disabled.diagnostic.id,
          });
          continue;
        }
        const nodeId = branchNodeId(branch, portId);
        const nodeResult = nodeResults.get(nodeId);
        if (nodeResult === undefined) {
          chipDigitalResults.set(key, {
            valid: false,
            diagnosticId: `circuit:unknown-node:${nodeId}`,
          });
          continue;
        }
        if (!nodeResult.valid) {
          chipDigitalResults.set(key, nodeResult);
          continue;
        }
        let threshold = BASIC_LOGIC_THRESHOLD_V;
        if (state.depth !== 'basic') {
          const ground = nodeResults.get(branchNodeId(branch, 'GND'));
          const supply = nodeResults.get(branchNodeId(branch, 'VCC'));
          if (
            ground === undefined ||
            supply === undefined ||
            !ground.valid ||
            !supply.valid
          ) {
            let diagnosticId = `circuit:unknown-node:${nodeId}`;
            if (ground !== undefined && !ground.valid) {
              diagnosticId = ground.diagnosticId;
            } else if (supply !== undefined && !supply.valid) {
              diagnosticId = supply.diagnosticId;
            }
            chipDigitalResults.set(key, {
              valid: false,
              diagnosticId,
            });
            continue;
          }
          threshold = ground.value + (supply.value - ground.value) / 2;
        }
        chipDigitalResults.set(key, {
          valid: true,
          value: nodeResult.value > threshold ? 1 : 0,
        });
      }
    }

    return { nodeResults, branchResults, chipDigitalResults, diagnostics };
  }

  throw new Error('Active circuit solve did not settle within attempt limit');
}

function signalPhase(time: number, frequencyHz: number): number {
  const cycles = time * frequencyHz;
  const fractional = cycles - Math.floor(cycles);
  const tolerance = Math.min(
    1e-9,
    Math.max(TIME_EPS, Math.abs(cycles) * Number.EPSILON * 8),
  );
  if (fractional <= tolerance || 1 - fractional <= tolerance) return 0;
  if (Math.abs(fractional - 0.25) <= tolerance) return 0.25;
  if (Math.abs(fractional - 0.5) <= tolerance) return 0.5;
  if (Math.abs(fractional - 0.75) <= tolerance) return 0.75;
  return fractional;
}

function signalWaveValue(waveform: SignalWaveform, phase: number): number {
  switch (waveform) {
    case 'sine':
      return Math.sin(2 * Math.PI * phase);
    case 'square':
      return phase < 0.5 ? 1 : -1;
    case 'triangle':
      if (phase < 0.25) return 4 * phase;
      if (phase < 0.75) return 2 - 4 * phase;
      return 4 * phase - 4;
  }
}

function signalGeneratorVoltage(model: SignalGeneratorRuntime, time: number): number {
  const settings = model.settings;
  if (!settings.outputEnabled) return 0;
  const phase = signalPhase(time, settings.frequencyHz);
  return settings.offsetV + settings.amplitudeV * signalWaveValue(settings.waveform, phase);
}

function collectElements(
  state: CircuitState,
  mode: SolveMode,
  solveTime: number,
  switchingTime: number,
  enabledActive: ReadonlySet<Id>,
): StampElement[] {
  const elements: StampElement[] = [];
  const switching = state.depth !== 'basic';
  for (const branch of state.branches) {
    const model = branch.model;
    const [nodeA, nodeB] = branch.nodeIds;
    switch (model.kind) {
      case 'resistor':
      case 'voltmeter':
      case 'ammeter':
        elements.push({
          type: 'resistor',
          branchId: branch.id,
          a: nodeA,
          b: nodeB,
          resistance: model.resistance,
        });
        break;
      case 'capacitor':
        if (state.depth === 'basic') break;
        if (mode.kind === 'constraint') {
          elements.push({
            type: 'voltage-constraint',
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            voltage: model.stateV,
            varKey: branch.id,
          });
        } else {
          const g = (2 * model.capacitance) / mode.dt;
          elements.push({
            type: 'capacitor-step',
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            g,
            i0: -g * model.stateV - model.stateI,
          });
        }
        break;
      case 'inductor':
        if (state.depth === 'basic') break;
        if (mode.kind === 'constraint') {
          elements.push({
            type: 'winding-constraint',
            backEmf: 0,
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            current: model.stateI,
          });
        } else {
          elements.push({
            type: 'inductor-step',
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            inductance: model.inductance,
            oldI: model.stateI,
            oldV: model.stateV,
            dt: mode.dt,
            varKey: branch.id,
          });
        }
        break;
      case 'dc-motor': {
        const dynamic = state.depth !== 'basic' && model.windingInductance > 0;
        if (!dynamic) {
          elements.push({
            type: 'motor-static',
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            resistance: model.windingResistance,
            backEmf: model.backEmf,
            varKey: branch.id,
          });
        } else if (mode.kind === 'constraint') {
          elements.push({
            type: 'winding-constraint',
            backEmf: model.backEmf,
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            current: model.stateI,
          });
        } else {
          elements.push({
            type: 'motor-step',
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            resistance: model.windingResistance,
            inductance: model.windingInductance,
            oldI: model.stateI,
            oldV: model.stateV,
            oldE: model.backEmf,
            newE: model.backEmf,
            dt: mode.dt,
            varKey: branch.id,
          });
        }
        break;
      }
      case 'voltage-source':
        elements.push({
          type: 'voltage-source',
          branchId: branch.id,
          sourceId: branch.id,
          a: nodeA,
          b: nodeB,
          voltage: model.voltage,
          internalResistance: model.internalResistance,
          varKey: branch.id,
        });
        break;
      case 'signal-generator':
        elements.push({
          type: 'voltage-source',
          branchId: branch.id,
          sourceId: branch.id,
          a: nodeA,
          b: nodeB,
          voltage: signalGeneratorVoltage(model, model.settings.waveform === 'square' ? switchingTime : solveTime),
          internalResistance: 0,
          varKey: branch.id,
        });
        break;
      case 'current-source':
        elements.push({
          type: 'current-source',
          branchId: branch.id,
          a: nodeA,
          b: nodeB,
          current: model.current,
        });
        break;
      case 'led':
      case 'diode':
        elements.push({
          type: 'led',
          branchId: branch.id,
          a: nodeA,
          b: nodeB,
          forwardVoltage: model.forwardVoltage,
          seriesResistance: model.seriesResistance,
          offResistance: model.offResistance,
        });
        break;
      case 'npn':
        elements.push({
          type: 'npn',
          branchId: branch.id,
          bNode: branchNodeId(branch, 'B'),
          cNode: branchNodeId(branch, 'C'),
          eNode: branchNodeId(branch, 'E'),
        });
        break;
      case 'opamp':
        if (enabledActive.has(branch.id)) {
          elements.push({
            type: 'opamp',
            branchId: branch.id,
            inPlusNode: branchNodeId(branch, 'IN+'),
            inMinusNode: branchNodeId(branch, 'IN-'),
            outNode: branchNodeId(branch, 'OUT'),
            vPlusNode: state.depth === 'basic' ? null : branchNodeId(branch, 'V+'),
            vMinusNode: state.depth === 'basic' ? null : branchNodeId(branch, 'V-'),
          });
        }
        break;
      case 'logic-gate':
      case 'd-flip-flop':
      case 'counter-2bit':
      case 'decoder-2to4':
        if (enabledActive.has(branch.id)) {
          const unusedNotInput = model.kind === 'logic-gate' && model.gate === 'not';
          const basePorts =
            state.depth === 'basic' ? signalPortsOf(model.kind) : branch.portIds;
          const linkPorts = basePorts.filter(
            (portId) => !(unusedNotInput && portId === 'B'),
          );
          elements.push({
            type: 'chip-link',
            branchId: branch.id,
            nodeIds: linkPorts.map((portId) => branchNodeId(branch, portId)),
          });
          for (const portId of outputPortsOf(model.kind)) {
            elements.push({
              type: 'chip-output',
              branchId: branch.id,
              portId,
              nodeId: branchNodeId(branch, portId),
            });
          }
        }
        break;
      case 'switch':
        if (model.closed) {
          elements.push({
            type: 'switch',
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            resistance: model.onResistance,
          });
        }
        break;
      case 'potentiometer': {
        const [rAw, rWb] = potentiometerSegments(model);
        elements.push({
          type: 'potentiometer-segment',
          branchId: branch.id,
          a: branch.nodeIds[0],
          b: branch.nodeIds[1],
          resistance: rAw,
        });
        elements.push({
          type: 'potentiometer-segment',
          branchId: branch.id,
          a: branch.nodeIds[1],
          b: branch.nodeIds[2],
          resistance: rWb,
        });
        break;
      }
      case 'board': {
        const board = model;
        for (const rail of board.powerRails) {
          elements.push({
            type: 'voltage-source',
            branchId: branch.id,
            sourceId: rail.sourceId,
            a: rail.nodeId,
            b: board.groundNodeId,
            voltage: rail.voltage,
            internalResistance: rail.resistance,
            varKey: rail.sourceId,
          });
        }
        for (const pin of board.pins) {
          if (pin.role !== 'io' || pin.duty === null) continue;
          const voltage = pinOutputVoltage(board, pin, switchingTime, switching);
          elements.push({
            type: 'voltage-source',
            branchId: branch.id,
            sourceId: `${branch.id}:pin:${pin.portId}`,
            a: pin.nodeId,
            b: board.groundNodeId,
            voltage,
            internalResistance: board.outputResistance,
            varKey: `${branch.id}:pin:${pin.portId}`,
          });
        }
        break;
      }
      case 'ground':
        break;
    }
  }
  if (mode.kind === 'constraint') {
    // 绕组有一端开路时，电流及其导数都为零，端电压等于反电动势。
    // 只写电流约束会让自由端在初始化时缺少电压方程。
    for (const [i, element] of elements.entries()) {
      if (element.type !== 'winding-constraint' || element.current !== 0 || element.a === element.b) continue;
      const open = stampElementNodes(element).some(node =>
        !state.compiled.groundNodeIds.has(node) &&
        !elements.some(other => other !== element && stampElementNodes(other).includes(node)),
      );
      if (open) {
        const { a, b, branchId, backEmf } = element;
        elements[i] = { type: 'voltage-constraint', a, b, branchId, varKey: branchId, voltage: backEmf };
      }
    }
  }
  return elements;
}

function stampElementNodes(element: StampElement): Id[] {
  switch (element.type) {
    case 'npn':
      return [element.bNode, element.cNode, element.eNode];
    case 'opamp': {
      const nodes = [element.outNode, element.inPlusNode, element.inMinusNode];
      if (element.vPlusNode !== null) nodes.push(element.vPlusNode);
      if (element.vMinusNode !== null) nodes.push(element.vMinusNode);
      return nodes;
    }
    case 'chip-link':
      return element.nodeIds;
    case 'chip-output':
      return [element.nodeId];
    default:
      return element.b === null ? [element.a] : [element.a, element.b];
  }
}

function stampElementHasImplicitGround(element: StampElement): boolean {
  return 'b' in element && element.b === null;
}

function stampElementSortKey(element: StampElement): string {
  if (element.type === 'npn' || element.type === 'opamp' || element.type === 'chip-output') {
    return `${element.branchId}:${element.type}:${stampElementNodes(element).join(',')}:${
      element.type === 'chip-output' ? element.portId : ''
    }`;
  }
  if (element.type === 'chip-link') {
    return `${element.branchId}:${element.type}:${element.nodeIds.join(',')}`;
  }
  return `${element.branchId}:${element.type}:${element.a}:${element.b ?? ''}:${
    element.type === 'voltage-source' ? element.sourceId : ''
  }`;
}

function buildComponents(elements: StampElement[]): ComponentInfo[] {
  const parent = new Map<Id, Id>();
  const ensure = (id: Id): void => {
    if (!parent.has(id)) parent.set(id, id);
  };
  const find = (id: Id): Id => {
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cursor = id;
    while (parent.get(cursor) !== root) {
      const next = parent.get(cursor)!;
      parent.set(cursor, root);
      cursor = next;
    }
    return root;
  };
  const union = (left: Id, right: Id): void => {
    const rootL = find(left);
    const rootR = find(right);
    if (rootL === rootR) return;
    if (rootL < rootR) parent.set(rootR, rootL);
    else parent.set(rootL, rootR);
  };

  for (const element of elements) {
    const nodes = stampElementNodes(element);
    for (const nodeId of nodes) ensure(nodeId);
    for (let index = 1; index < nodes.length; index += 1) {
      union(nodes[0], nodes[index]);
    }
  }

  const byRoot = new Map<Id, ComponentInfo>();
  for (const element of elements) {
    const nodes = stampElementNodes(element);
    const root = find(nodes[0]);
    let component = byRoot.get(root);
    if (component === undefined) {
      component = {
        key: root,
        nodes: new Set<Id>(),
        elements: [],
        hasImplicitGround: false,
      };
      byRoot.set(root, component);
    }
    for (const nodeId of nodes) component.nodes.add(nodeId);
    if (stampElementHasImplicitGround(element)) component.hasImplicitGround = true;
    component.elements.push(element);
  }

  const components = [...byRoot.values()];
  for (const component of components) {
    component.key = [...component.nodes].sort()[0];
    component.elements.sort((left, right) =>
      stampElementSortKey(left).localeCompare(stampElementSortKey(right)),
    );
  }
  components.sort((left, right) => left.key.localeCompare(right.key));
  return components;
}

type ComponentSolveResult =
  | {
      valid: true;
      nodeVoltages: Map<Id, number>;
      branchCurrents: Map<Id, number>;
    }
  | { valid: false; diagnosticId: Id; message: string };

function solveComponent(
  state: CircuitState,
  component: ComponentInfo,
  mode: SolveMode,
): ComponentSolveResult {
  const fixedZero = new Set<Id>();
  const groundNodes = [...component.nodes].filter((nodeId) =>
    state.compiled.groundNodeIds.has(nodeId),
  );
  if (groundNodes.length > 0) {
    for (const nodeId of groundNodes) fixedZero.add(nodeId);
  } else if (!component.hasImplicitGround) {
    const sourceElement = component.elements.find(
      (element) =>
        element.type === 'voltage-source' && 'b' in element && element.b !== null,
    );
    if (
      sourceElement !== undefined &&
      sourceElement.type === 'voltage-source' &&
      sourceElement.b !== null
    ) {
      fixedZero.add(sourceElement.b);
    } else {
      fixedZero.add([...component.nodes].sort()[0]);
    }
  }

  const sortedNodes = [...component.nodes].sort();
  const nodeIndex = new Map<Id, number>();
  let nodeCount = 0;
  for (const nodeId of sortedNodes) {
    if (fixedZero.has(nodeId)) nodeIndex.set(nodeId, -1);
    else {
      nodeIndex.set(nodeId, nodeCount);
      nodeCount += 1;
    }
  }

  const localIndex = (nodeId: Id): number => {
    const index = nodeIndex.get(nodeId);
    if (index === undefined) {
      throw new Error(`Node ${nodeId} does not belong to component ${component.key}`);
    }
    return index;
  };

  const limitedSourceIds = new Set<Id>();
  for (const element of component.elements) {
    if (element.type !== 'voltage-source') continue;
    const branch = state.branchById.get(element.branchId);
    if (
      branch !== undefined &&
      branch.model.kind === 'voltage-source' &&
      element.sourceId === branch.id &&
      branch.model.currentLimit !== null
    ) {
      limitedSourceIds.add(element.sourceId);
    }
  }

  const shortedSource = component.elements.find((element) => {
    if (element.type !== 'voltage-source') return false;
    if (limitedSourceIds.has(element.sourceId)) return false;
    if (element.internalResistance !== 0) return false;
    const ia = localIndex(element.a);
    const ib = element.b === null ? -1 : localIndex(element.b);
    if (ia !== ib) return false;
    // 同步时刻恰好落在正弦波的过零点时，端子仍处于短接状态。
    const model = state.branchById.get(element.branchId)!.model;
    if (model.kind === 'signal-generator') {
      return model.settings.outputEnabled &&
        (model.settings.amplitudeV > 0 || model.settings.offsetV !== 0);
    }
    return Math.abs(element.voltage) > TIME_EPS;
  });
  if (shortedSource !== undefined && shortedSource.type === 'voltage-source') {
    const { model, target } = state.branchById.get(shortedSource.branchId)!;
    const label = [target.deviceId, ...target.partPath].join('/');
    const diagnosticId = `circuit:short-circuit:${shortedSource.sourceId}`;
    return {
      valid: false,
      diagnosticId,
      message: model.kind === 'signal-generator'
        ? `信号发生器 ${label} 的 OUT 与 GND 短路`
        : `理想电压源 ${label} 短路或存在电压冲突`,
    };
  }

  const activeElements = component.elements.filter((element) => {
    if (element.type !== 'voltage-source') return true;
    if (element.internalResistance !== 0) return true;
    const ia = localIndex(element.a);
    const ib = element.b === null ? -1 : localIndex(element.b);
    if (ia !== ib) return true;
    return Math.abs(element.voltage) > TIME_EPS;
  });

  type LimitedSource = {
    element: Extract<StampElement, { type: 'voltage-source' }>;
    model: VoltageSourceRuntime;
    mode: 'cv' | 'cc';
  };
  const limitedSources: LimitedSource[] = [];
  const limitedBySourceId = new Map<Id, LimitedSource>();
  for (const element of activeElements) {
    if (element.type !== 'voltage-source') continue;
    if (!limitedSourceIds.has(element.sourceId)) continue;
    const branch = state.branchById.get(element.branchId);
    if (branch === undefined || branch.model.kind !== 'voltage-source') continue;
    const ia = localIndex(element.a);
    const ib = element.b === null ? -1 : localIndex(element.b);
    const mode = element.internalResistance === 0 && ia === ib ? 'cc' : 'cv';
    const source: LimitedSource = { element, model: branch.model, mode };
    limitedSources.push(source);
    limitedBySourceId.set(element.sourceId, source);
  }

  const varColumns = new Map<Id, number>();
  let nextColumn = nodeCount;
  const allocateVar = (element: StampElement): void => {
    switch (element.type) {
      case 'voltage-constraint':
      case 'inductor-step':
      case 'motor-static':
      case 'motor-step':
        if (element.varKey !== undefined && !varColumns.has(element.varKey)) {
          varColumns.set(element.varKey, nextColumn);
          nextColumn += 1;
        }
        break;
      case 'voltage-source':
        if (!varColumns.has(element.sourceId)) {
          varColumns.set(element.sourceId, nextColumn);
          nextColumn += 1;
        }
        break;
      case 'npn': {
        for (const suffix of ['ib', 'ic'] as const) {
          const key = `${element.branchId}:${suffix}`;
          if (!varColumns.has(key)) {
            varColumns.set(key, nextColumn);
            nextColumn += 1;
          }
        }
        break;
      }
      case 'opamp':
        if (!varColumns.has(element.branchId)) {
          varColumns.set(element.branchId, nextColumn);
          nextColumn += 1;
        }
        break;
      default:
        break;
    }
  };
  for (const element of activeElements) allocateVar(element);

  const ledStates = new Map<Id, boolean>();
  for (const element of activeElements) {
    if (element.type !== 'led') continue;
    const branch = state.branchById.get(element.branchId);
    if (
      branch !== undefined &&
      (branch.model.kind === 'led' || branch.model.kind === 'diode')
    ) {
      ledStates.set(element.branchId, branch.model.stateOn);
    }
  }

  const npnRegions = new Map<Id, NpnRegion>();
  const opampModes = new Map<Id, OpampMode>();
  const digitalWorking = new Map<Id, DigitalWorkingState>();
  for (const element of activeElements) {
    const branch = state.branchById.get(element.branchId);
    if (branch === undefined) continue;
    if (element.type === 'npn') {
      if (branch.model.kind === 'npn') {
        npnRegions.set(branch.id, branch.model.region);
      }
    } else if (element.type === 'opamp') {
      if (branch.model.kind === 'opamp') {
        opampModes.set(branch.id, branch.model.mode);
      }
    } else if (element.type === 'chip-link') {
      if (isDigitalRuntimeModel(branch.model) && !digitalWorking.has(branch.id)) {
        digitalWorking.set(branch.id, createDigitalWorkingState(branch.model));
      }
    }
  }

  const hasActiveDevices = activeElements.some(
    (element) =>
      element.type === 'npn' ||
      element.type === 'opamp' ||
      element.type === 'chip-link' ||
      element.type === 'chip-output',
  );
  const maxIterations = hasActiveDevices
    ? ACTIVE_NEWTON_MAX_ITERATIONS
    : NEWTON_MAX_ITERATIONS;

  let solution: Float64Array | null = null;
  let converged = false;
  for (let iteration = 0; iteration < maxIterations; iteration += 1) {
    const size = nextColumn;
    const matrix = new Float64Array(size * size);
    const rhs = new Float64Array(size);
    const addAt = (row: number, column: number, value: number): void => {
      if (row < 0 || column < 0) return;
      matrix[row * size + column] += value;
    };
    const addRhs = (row: number, value: number): void => {
      if (row < 0) return;
      rhs[row] += value;
    };
    const stampConductance = (a: number, b: number, g: number): void => {
      addAt(a, a, g);
      addAt(b, b, g);
      addAt(a, b, -g);
      addAt(b, a, -g);
    };
    const stampNorton = (a: number, b: number, g: number, i0: number): void => {
      stampConductance(a, b, g);
      addRhs(a, -i0);
      addRhs(b, i0);
    };
    const stampVoltageBranch = (
      a: number,
      b: number,
      varColumn: number,
      seriesResistance: number,
      voltage: number,
    ): void => {
      addAt(a, varColumn, 1);
      addAt(b, varColumn, -1);
      addAt(varColumn, a, 1);
      addAt(varColumn, b, -1);
      addAt(varColumn, varColumn, -seriesResistance);
      addRhs(varColumn, voltage);
    };

    for (const element of activeElements) {
      if (element.type === 'npn') {
        const branch = state.branchById.get(element.branchId);
        if (branch === undefined || branch.model.kind !== 'npn') continue;
        const model = branch.model;
        const region = npnRegions.get(element.branchId)!;
        const bNode = localIndex(element.bNode);
        const cNode = localIndex(element.cNode);
        const eNode = localIndex(element.eNode);
        const ibColumn = varColumns.get(`${element.branchId}:ib`)!;
        const icColumn = varColumns.get(`${element.branchId}:ic`)!;
        if (region === 'cutoff') {
          const g = 1 / NPN_OFF_RESISTANCE;
          stampConductance(bNode, eNode, g);
          stampConductance(cNode, eNode, g);
          addAt(ibColumn, ibColumn, 1);
          addAt(icColumn, icColumn, 1);
        } else {
          addAt(bNode, ibColumn, 1);
          addAt(eNode, ibColumn, -1);
          addAt(ibColumn, bNode, 1);
          addAt(ibColumn, eNode, -1);
          addAt(ibColumn, ibColumn, -model.baseResistance);
          addRhs(ibColumn, model.baseEmitterVoltage);
          if (region === 'active') {
            addAt(icColumn, icColumn, 1);
            addAt(icColumn, ibColumn, -model.currentGain);
          } else {
            addAt(icColumn, cNode, 1);
            addAt(icColumn, eNode, -1);
            addRhs(icColumn, model.saturationVoltage);
          }
          addAt(cNode, icColumn, 1);
          addAt(eNode, icColumn, -1);
        }
        continue;
      }
      if (element.type === 'opamp') {
        const branch = state.branchById.get(element.branchId);
        if (branch === undefined || branch.model.kind !== 'opamp') continue;
        const model = branch.model;
        const opampMode = opampModes.get(element.branchId)!;
        const outNode = localIndex(element.outNode);
        const inPlusNode = localIndex(element.inPlusNode);
        const inMinusNode = localIndex(element.inMinusNode);
        const column = varColumns.get(element.branchId)!;
        addAt(outNode, column, 1);
        addAt(column, outNode, 1);
        addAt(column, column, -model.outputResistance);
        if (opampMode === 'linear') {
          addAt(column, inPlusNode, -model.openLoopGain);
          addAt(column, inMinusNode, model.openLoopGain);
        } else if (opampMode === 'high') {
          if (element.vPlusNode === null) {
            addRhs(column, BASIC_OPAMP_RAIL_V);
          } else {
            addAt(column, localIndex(element.vPlusNode), -1);
          }
        } else if (element.vMinusNode === null) {
          addRhs(column, -BASIC_OPAMP_RAIL_V);
        } else {
          addAt(column, localIndex(element.vMinusNode), -1);
        }
        continue;
      }
      if (element.type === 'chip-output') {
        const branch = state.branchById.get(element.branchId);
        if (branch === undefined || !isDigitalRuntimeModel(branch.model)) continue;
        const model = branch.model;
        const working = digitalWorking.get(element.branchId);
        if (working === undefined) continue;
        const high = chipOutputHigh(model, working, element.portId);
        const g = 1 / model.outputResistance;
        const outputNode = localIndex(element.nodeId);
        if (state.depth === 'basic') {
          if (high) {
            stampNorton(
              outputNode,
              -1,
              g,
              -BASIC_LOGIC_SUPPLY_V * g,
            );
          } else {
            stampConductance(outputNode, -1, g);
          }
        } else {
          const railPort = high ? 'VCC' : 'GND';
          const railIndex = localIndex(branchNodeId(branch, railPort));
          stampConductance(outputNode, railIndex, g);
        }
        continue;
      }
      if (element.type === 'chip-link') continue;
      const nodeA = localIndex(element.a);
      const nodeB = element.b === null ? -1 : localIndex(element.b);
      switch (element.type) {
        case 'resistor':
        case 'switch':
        case 'potentiometer-segment':
          stampConductance(nodeA, nodeB, 1 / element.resistance);
          break;
        case 'capacitor-step':
          stampNorton(nodeA, nodeB, element.g, element.i0);
          break;
        case 'voltage-constraint': {
          const column = varColumns.get(element.varKey!)!;
          stampVoltageBranch(nodeA, nodeB, column, 0, element.voltage);
          break;
        }
        case 'voltage-source': {
          const column = varColumns.get(element.sourceId)!;
          const limited = limitedBySourceId.get(element.sourceId);
          if (limited !== undefined && limited.mode === 'cc') {
            const currentLimit = limited.model.currentLimit!;
            addAt(nodeA, column, 1);
            addAt(nodeB, column, -1);
            addAt(column, column, 1);
            addRhs(column, -currentLimit);
          } else {
            stampVoltageBranch(
              nodeA,
              nodeB,
              column,
              element.internalResistance,
              element.voltage,
            );
          }
          break;
        }
        case 'current-source': {
          // Positive current leaves terminal a into the source and enters b.
          addRhs(nodeA, -element.current);
          addRhs(nodeB, element.current);
          break;
        }
        case 'led': {
          const on = ledStates.get(element.branchId) ?? false;
          const g = on ? 1 / element.seriesResistance : 1 / element.offResistance;
          const i0 = on ? -element.forwardVoltage / element.seriesResistance : 0;
          stampNorton(nodeA, nodeB, g, i0);
          break;
        }
        case 'motor-static': {
          const column = varColumns.get(element.varKey!)!;
          addAt(nodeA, column, 1);
          addAt(nodeB, column, -1);
          addAt(column, nodeA, 1);
          addAt(column, nodeB, -1);
          addAt(column, column, -element.resistance);
          addRhs(column, element.backEmf);
          break;
        }
        case 'winding-constraint': {
          // Fixed current leaves node a into the branch.
          addRhs(nodeA, -element.current);
          addRhs(nodeB, element.current);
          break;
        }
        case 'motor-step': {
          const column = varColumns.get(element.varKey!)!;
          const rEq = element.resistance + (2 * element.inductance) / element.dt;
          const backTerm =
            element.newE -
            element.oldV +
            element.resistance * element.oldI +
            element.oldE -
            ((2 * element.inductance) / element.dt) * element.oldI;
          addAt(nodeA, column, 1);
          addAt(nodeB, column, -1);
          addAt(column, nodeA, 1);
          addAt(column, nodeB, -1);
          addAt(column, column, -rEq);
          addRhs(column, backTerm);
          break;
        }
        case 'inductor-step': {
          const column = varColumns.get(element.varKey!)!;
          const factor = (2 * element.inductance) / element.dt;
          addAt(nodeA, column, 1);
          addAt(nodeB, column, -1);
          addAt(column, nodeA, 1);
          addAt(column, nodeB, -1);
          addAt(column, column, -factor);
          addRhs(column, -element.oldV - factor * element.oldI);
          break;
        }
      }
    }

    const solved = solveLinearSystem(matrix, rhs, size);
    if (solved === null) {
      return {
        valid: false,
        diagnosticId: `circuit:singular-matrix:${component.key}`,
        message: '电路方程无解：存在悬空网络、短路或电压源冲突',
      };
    }

    const voltageAt = (nodeId: Id): number => {
      const index = localIndex(nodeId);
      return index < 0 ? 0 : solved[index];
    };

    let ledChanged = false;
    for (const element of activeElements) {
      if (element.type !== 'led') continue;
      const previous = ledStates.get(element.branchId) ?? false;
      const voltage = voltageAt(element.a) - (element.b === null ? 0 : voltageAt(element.b));
      const next = voltage > element.forwardVoltage;
      if (next !== previous) {
        ledStates.set(element.branchId, next);
        ledChanged = true;
      }
    }
    let modeChanged = false;
    for (const source of limitedSources) {
      const currentLimit = source.model.currentLimit;
      if (currentLimit === null || source.mode !== 'cv') continue;
      const column = varColumns.get(source.element.sourceId)!;
      const outputCurrent = -solved[column];
      if (outputCurrent > currentLimit + CURRENT_LIMIT_TOLERANCE) {
        source.mode = 'cc';
        modeChanged = true;
        break;
      }
    }
    if (!modeChanged) {
      for (const source of limitedSources) {
        const currentLimit = source.model.currentLimit;
        if (currentLimit === null || source.mode !== 'cc') continue;
        const outputVoltage =
          voltageAt(source.element.a) -
          (source.element.b === null ? 0 : voltageAt(source.element.b));
        const complianceVoltage =
          source.element.voltage - currentLimit * source.element.internalResistance;
        if (outputVoltage > complianceVoltage + VOLTAGE_COMPLIANCE_TOLERANCE) {
          source.mode = 'cv';
          modeChanged = true;
          break;
        }
      }
    }

    let activeChanged = false;
    for (const element of activeElements) {
      if (element.type === 'npn') {
        const branch = state.branchById.get(element.branchId);
        if (branch === undefined || branch.model.kind !== 'npn') continue;
        const model = branch.model;
        const region = npnRegions.get(element.branchId)!;
        const ib = solved[varColumns.get(`${element.branchId}:ib`)!];
        const ic = solved[varColumns.get(`${element.branchId}:ic`)!];
        const vbe = voltageAt(element.bNode) - voltageAt(element.eNode);
        const vce = voltageAt(element.cNode) - voltageAt(element.eNode);
        let next: NpnRegion = region;
        if (region === 'cutoff') {
          if (vbe > model.baseEmitterVoltage + REGION_SWITCH_TOLERANCE_V) {
            next = 'active';
          }
        } else if (region === 'active') {
          if (ib <= 0) {
            next = 'cutoff';
          } else if (vce < model.saturationVoltage - REGION_SWITCH_TOLERANCE_V) {
            next = 'saturation';
          }
        } else {
          const activeLimit = model.currentGain * ib;
          const limitTolerance = Math.max(1e-12, Math.abs(activeLimit) * 1e-9);
          if (ib <= 0) {
            next = 'cutoff';
          } else if (ic > activeLimit + limitTolerance) {
            next = 'active';
          }
        }
        if (next !== region) {
          npnRegions.set(element.branchId, next);
          activeChanged = true;
        }
      } else if (element.type === 'opamp') {
        const branch = state.branchById.get(element.branchId);
        if (branch === undefined || branch.model.kind !== 'opamp') continue;
        const model = branch.model;
        const mode = opampModes.get(element.branchId)!;
        const difference = voltageAt(element.inPlusNode) - voltageAt(element.inMinusNode);
        const ideal = model.openLoopGain * difference;
        const high =
          element.vPlusNode === null
            ? BASIC_OPAMP_RAIL_V
            : voltageAt(element.vPlusNode);
        const low =
          element.vMinusNode === null
            ? -BASIC_OPAMP_RAIL_V
            : voltageAt(element.vMinusNode);
        const tolerance =
          REGION_SWITCH_TOLERANCE_V * Math.max(1, Math.abs(high), Math.abs(low));
        let next: OpampMode = mode;
        if (mode === 'linear') {
          if (ideal > high + tolerance) next = 'high';
          else if (ideal < low - tolerance) next = 'low';
        } else if (mode === 'high') {
          if (ideal < high - tolerance) next = 'linear';
        } else if (ideal > low + tolerance) {
          next = 'linear';
        }
        if (next !== mode) {
          opampModes.set(element.branchId, next);
          activeChanged = true;
        }
      }
    }

    const digitalInputHigh = (branch: RuntimeBranch, portId: string): boolean => {
      const nodeVoltage = voltageAt(branchNodeId(branch, portId));
      if (state.depth === 'basic') {
        return nodeVoltage > BASIC_LOGIC_THRESHOLD_V;
      }
      const groundVoltage = voltageAt(branchNodeId(branch, 'GND'));
      const supplyVoltage = voltageAt(branchNodeId(branch, 'VCC'));
      return nodeVoltage > groundVoltage + (supplyVoltage - groundVoltage) / 2;
    };

    let digitalChanged = false;
    for (const [branchId, working] of digitalWorking) {
      const branch = state.branchById.get(branchId);
      if (branch === undefined || !isDigitalRuntimeModel(branch.model)) continue;
      if (
        evaluateCombinationalChip(branch.model, working, (portId) =>
          digitalInputHigh(branch, portId),
        )
      ) {
        digitalChanged = true;
      }
    }

    solution = solved;
    if (!ledChanged && !modeChanged && !activeChanged && !digitalChanged) {
      let sequentialChanged = false;
      for (const [branchId, working] of digitalWorking) {
        const branch = state.branchById.get(branchId);
        if (branch === undefined || !isDigitalRuntimeModel(branch.model)) continue;
        if (
          branch.model.kind === 'd-flip-flop' ||
          branch.model.kind === 'counter-2bit'
        ) {
          if (
            stepSequentialChip(branch.model, working, (portId) =>
              digitalInputHigh(branch, portId),
            )
          ) {
            sequentialChanged = true;
          }
        }
      }
      if (!sequentialChanged) {
        converged = true;
        break;
      }
    }
  }

  if (solution === null || !converged) {
    return {
      valid: false,
      diagnosticId: `circuit:nonconvergence:${component.key}`,
      message: '非线性电路求解未收敛',
    };
  }

  for (const [branchId, working] of digitalWorking) {
    const branch = state.branchById.get(branchId);
    if (branch === undefined || !isDigitalRuntimeModel(branch.model)) continue;
    commitDigitalWorkingState(branch.model, working);
  }
  for (const [branchId, region] of npnRegions) {
    const branch = state.branchById.get(branchId);
    if (branch !== undefined && branch.model.kind === 'npn') {
      branch.model.region = region;
    }
  }
  for (const [branchId, opampMode] of opampModes) {
    const branch = state.branchById.get(branchId);
    if (branch !== undefined && branch.model.kind === 'opamp') {
      branch.model.mode = opampMode;
    }
  }
  for (const [branchId, on] of ledStates) {
    const branch = state.branchById.get(branchId);
    if (
      branch !== undefined &&
      (branch.model.kind === 'led' || branch.model.kind === 'diode')
    ) {
      branch.model.stateOn = on;
    }
  }

  const nodeVoltages = new Map<Id, number>();
  for (const nodeId of sortedNodes) {
    const index = localIndex(nodeId);
    nodeVoltages.set(nodeId, index < 0 ? 0 : solution[index]);
  }
  const voltageOf = (nodeId: Id): number => {
    const value = nodeVoltages.get(nodeId);
    if (value === undefined) throw new Error(`Missing solved voltage for ${nodeId}`);
    return value;
  };
  const varValue = (key: Id): number => {
    const column = varColumns.get(key);
    if (column === undefined) throw new Error(`Missing branch variable ${key}`);
    return solution![column];
  };

  const branchCurrents = new Map<Id, number>();
  const committed = new Set<Id>();
  for (const element of component.elements) {
    if (committed.has(element.branchId)) continue;
    const branch = state.branchById.get(element.branchId);
    if (branch === undefined) continue;
    const model = branch.model;
    if (!supportsBranchCurrent(model.kind)) {
      committed.add(element.branchId);
      continue;
    }
    const [a, b] = branch.nodeIds;
    const vA = voltageOf(a);
    const vB = voltageOf(b);
    const voltage = vA - vB;
    committed.add(element.branchId);

    switch (model.kind) {
      case 'resistor':
      case 'voltmeter':
      case 'ammeter':
        branchCurrents.set(branch.id, voltage / model.resistance);
        break;
      case 'switch':
        branchCurrents.set(branch.id, model.closed ? voltage / model.onResistance : 0);
        break;
      case 'capacitor': {
        if (state.depth === 'basic') {
          branchCurrents.set(branch.id, 0);
          break;
        }
        if (mode.kind === 'constraint') {
          const current = varValue(branch.id);
          model.stateV = voltage;
          model.stateI = current;
          branchCurrents.set(branch.id, current);
        } else {
          const g = (2 * model.capacitance) / mode.dt;
          const current = g * (voltage - model.stateV) - model.stateI;
          model.stateV = voltage;
          model.stateI = current;
          branchCurrents.set(branch.id, current);
        }
        break;
      }
      case 'inductor': {
        if (state.depth === 'basic') {
          branchCurrents.set(branch.id, 0);
          break;
        }
        if (mode.kind === 'constraint') {
          model.stateV = voltage;
          branchCurrents.set(branch.id, model.stateI);
        } else {
          const current = varValue(branch.id);
          model.stateI = current;
          model.stateV = voltage;
          branchCurrents.set(branch.id, current);
        }
        break;
      }
      case 'dc-motor': {
        const dynamic = state.depth !== 'basic' && model.windingInductance > 0;
        if (!dynamic) {
          branchCurrents.set(branch.id, varValue(branch.id));
          break;
        }
        if (mode.kind === 'constraint') {
          model.stateV = voltage;
          branchCurrents.set(branch.id, model.stateI);
        } else {
          const current = varValue(branch.id);
          model.stateI = current;
          model.stateV = voltage;
          branchCurrents.set(branch.id, current);
        }
        break;
      }
      case 'voltage-source':
      case 'signal-generator': {
        const column = varColumns.get(branch.id);
        branchCurrents.set(branch.id, column === undefined ? 0 : solution[column]);
        break;
      }
      case 'current-source':
        branchCurrents.set(branch.id, model.current);
        break;
      case 'led':
      case 'diode': {
        const on = ledStates.get(branch.id) ?? false;
        const g = on ? 1 / model.seriesResistance : 1 / model.offResistance;
        const i0 = on ? -model.forwardVoltage / model.seriesResistance : 0;
        const current = g * voltage + i0;
        model.stateOn = on;
        branchCurrents.set(branch.id, current);
        break;
      }
      case 'npn':
        branchCurrents.set(branch.id, varValue(`${branch.id}:ic`));
        break;
      case 'opamp':
        branchCurrents.set(branch.id, -varValue(branch.id));
        break;
      case 'logic-gate':
      case 'd-flip-flop':
      case 'counter-2bit':
      case 'decoder-2to4':
      case 'potentiometer':
      case 'board':
      case 'ground':
        break;
    }
  }

  return { valid: true, nodeVoltages, branchCurrents };
}

function collectResistiveNetwork(state: CircuitState): {
  find: (nodeId: Id) => Id;
  conductanceEdges: Array<{ a: Id; b: Id; g: number; branchId: Id | null }>;
  groundRoot: Id;
} {
  const sentinel: Id = '\u0000ground';
  const parent = new Map<Id, Id>();
  const ensure = (id: Id): void => {
    if (!parent.has(id)) parent.set(id, id);
  };
  const find = (id: Id): Id => {
    ensure(id);
    let root = id;
    while (parent.get(root) !== root) root = parent.get(root)!;
    let cursor = id;
    while (parent.get(cursor) !== root) {
      const next = parent.get(cursor)!;
      parent.set(cursor, root);
      cursor = next;
    }
    return root;
  };
  const union = (left: Id, right: Id): void => {
    const rootL = find(left);
    const rootR = find(right);
    if (rootL === rootR) return;
    if (rootL < rootR) parent.set(rootR, rootL);
    else parent.set(rootL, rootR);
  };
  ensure(sentinel);
  for (const nodeId of state.compiled.nodes.keys()) ensure(nodeId);
  for (const groundNode of state.compiled.groundNodeIds) union(groundNode, sentinel);

  const edges: Array<{ a: Id; b: Id; g: number; branchId: Id | null }> = [];
  const addEdge = (a: Id, b: Id | null, g: number, branchId: Id | null): void => {
    const target = b ?? sentinel;
    if (g <= 0 || !Number.isFinite(g)) return;
    edges.push({ a, b: target, g, branchId });
  };
  const addResistance = (
    a: Id,
    b: Id | null,
    resistance: number,
    branchId: Id | null,
  ): void => {
    if (resistance <= 0) {
      union(a, b ?? sentinel);
      return;
    }
    addEdge(a, b, 1 / resistance, branchId);
  };

  const pairNodes = (branch: RuntimeBranch): [Id, Id] => [branch.nodeIds[0], branch.nodeIds[1]];

  for (const branch of state.branches) {
    const model = branch.model;
    switch (model.kind) {
      case 'resistor':
      case 'voltmeter':
      case 'ammeter':
        addResistance(...pairNodes(branch), model.resistance, branch.id);
        break;
      case 'capacitor':
      case 'inductor':
        break;
      case 'led':
      case 'diode':
        addResistance(
          ...pairNodes(branch),
          model.stateOn ? model.seriesResistance : model.offResistance,
          branch.id,
        );
        break;
      case 'npn':
      case 'opamp':
      case 'logic-gate':
      case 'd-flip-flop':
      case 'counter-2bit':
      case 'decoder-2to4':
        break;
      case 'dc-motor':
        addResistance(...pairNodes(branch), model.windingResistance, branch.id);
        break;
      case 'switch':
        if (model.closed) {
          addResistance(...pairNodes(branch), model.onResistance, branch.id);
        }
        break;
      case 'potentiometer': {
        const [rAw, rWb] = potentiometerSegments(model);
        addResistance(branch.nodeIds[0], branch.nodeIds[1], rAw, branch.id);
        addResistance(branch.nodeIds[1], branch.nodeIds[2], rWb, branch.id);
        break;
      }
      case 'voltage-source':
        addResistance(...pairNodes(branch), model.internalResistance, branch.id);
        break;
      case 'signal-generator':
        addResistance(...pairNodes(branch), 0, branch.id);
        break;
      case 'current-source':
      case 'ground':
        break;
      case 'board': {
        const board = model;
        for (const rail of board.powerRails) {
          addResistance(rail.nodeId, board.groundNodeId, rail.resistance, branch.id);
        }
        for (const pin of board.pins) {
          if (pin.role !== 'io' || pin.duty === null) continue;
          addResistance(pin.nodeId, board.groundNodeId, board.outputResistance, branch.id);
        }
        break;
      }
    }
  }

  for (const edge of edges) {
    edge.a = find(edge.a);
    edge.b = find(edge.b);
  }
  return { find, conductanceEdges: edges, groundRoot: find(sentinel) };
}

function computeTauMin(state: CircuitState): number | null {
  const network = collectResistiveNetwork(state);
  const dynamicSpecs: Array<{
    branchId: Id;
    a: Id;
    b: Id;
    kind: 'capacitor' | 'inductor' | 'motor';
    factor: number;
    seriesResistance: number;
  }> = [];

  for (const branch of state.branches) {
    const model = branch.model;
    if (state.depth !== 'basic' && model.kind === 'capacitor') {
      dynamicSpecs.push({
        branchId: branch.id,
        a: branch.nodeIds[0],
        b: branch.nodeIds[1],
        kind: 'capacitor',
        factor: model.capacitance,
        seriesResistance: 0,
      });
    } else if (state.depth !== 'basic' && model.kind === 'inductor') {
      dynamicSpecs.push({
        branchId: branch.id,
        a: branch.nodeIds[0],
        b: branch.nodeIds[1],
        kind: 'inductor',
        factor: model.inductance,
        seriesResistance: 0,
      });
    } else if (
      state.depth !== 'basic' &&
      model.kind === 'dc-motor' &&
      model.windingInductance > 0
    ) {
      dynamicSpecs.push({
        branchId: branch.id,
        a: branch.nodeIds[0],
        b: branch.nodeIds[1],
        kind: 'motor',
        factor: model.windingInductance,
        seriesResistance: model.windingResistance,
      });
    }
  }
  if (dynamicSpecs.length === 0) return null;

  let minimum: number | null = null;
  for (const spec of dynamicSpecs) {
    const rTh = theveninResistance(
      network.find(spec.a),
      network.find(spec.b),
      network.conductanceEdges,
      network.groundRoot,
      spec.branchId,
    );
    let tau: number;
    if (spec.kind === 'capacitor') {
      tau = rTh * spec.factor;
    } else if (spec.kind === 'inductor') {
      if (!Number.isFinite(rTh) || rTh <= 0) continue;
      tau = spec.factor / rTh;
    } else {
      if (!Number.isFinite(rTh)) continue;
      tau = spec.factor / (spec.seriesResistance + rTh);
    }
    if (!(tau > 0) || !Number.isFinite(tau)) continue;
    if (minimum === null || tau < minimum) minimum = tau;
  }
  return minimum;
}

function theveninResistance(
  aRoot: Id,
  bRoot: Id,
  allEdges: Array<{ a: Id; b: Id; g: number; branchId: Id | null }>,
  groundRoot: Id,
  excludeBranchId: Id,
): number {
  if (aRoot === bRoot) return 0;
  const edges = allEdges.filter((edge) => edge.branchId !== excludeBranchId);
  const adjacency = new Map<Id, Id[]>();
  const ensure = (id: Id): void => {
    if (!adjacency.has(id)) adjacency.set(id, []);
  };
  for (const edge of edges) {
    if (edge.a === edge.b) continue;
    ensure(edge.a);
    ensure(edge.b);
    adjacency.get(edge.a)!.push(edge.b);
    adjacency.get(edge.b)!.push(edge.a);
  }
  ensure(aRoot);
  ensure(bRoot);
  const visited = new Set<Id>();
  const queue: Id[] = [aRoot];
  visited.add(aRoot);
  while (queue.length > 0) {
    const current = queue.shift()!;
    for (const next of adjacency.get(current) ?? []) {
      if (visited.has(next)) continue;
      visited.add(next);
      queue.push(next);
    }
  }
  if (!visited.has(bRoot)) return Number.POSITIVE_INFINITY;

  const fixed = new Set<Id>();
  if (visited.has(groundRoot)) fixed.add(groundRoot);
  else fixed.add(bRoot);
  const roots = [...visited].sort();
  const index = new Map<Id, number>();
  let count = 0;
  for (const root of roots) {
    if (fixed.has(root)) index.set(root, -1);
    else {
      index.set(root, count);
      count += 1;
    }
  }
  if (count === 0) return 0;
  const matrix = new Float64Array(count * count);
  const rhs = new Float64Array(count);
  for (const edge of edges) {
    if (edge.a === edge.b) continue;
    if (!visited.has(edge.a) || !visited.has(edge.b)) continue;
    const ia = index.get(edge.a)!;
    const ib = index.get(edge.b)!;
    if (ia >= 0) matrix[ia * count + ia] += edge.g;
    if (ib >= 0) matrix[ib * count + ib] += edge.g;
    if (ia >= 0 && ib >= 0) {
      matrix[ia * count + ib] -= edge.g;
      matrix[ib * count + ia] -= edge.g;
    }
  }
  const ia = index.get(aRoot)!;
  const ib = index.get(bRoot)!;
  if (ia >= 0) rhs[ia] += 1;
  if (ib >= 0) rhs[ib] -= 1;
  const solution = solveLinearSystem(matrix, rhs, count);
  if (solution === null) return Number.POSITIVE_INFINITY;
  const va = ia < 0 ? 0 : solution[ia];
  const vb = ib < 0 ? 0 : solution[ib];
  const value = va - vb;
  return value >= 0 ? value : Number.POSITIVE_INFINITY;
}

function pinOutputHigh(
  pin: BoardPinRuntime,
  time: number,
  switching: boolean,
): boolean {
  const duty = pin.duty;
  if (duty === null || duty <= 0) return false;
  if (duty >= 1) return true;
  if (!switching) return duty >= 0.5;
  const cycles = time * pin.pwmFrequency;
  const base = Math.floor(cycles + TIME_EPS);
  const phase = cycles - base;
  if (phase <= TIME_EPS) return true;
  if (duty - phase <= 1e-9) return false;
  return phase < duty;
}

function pinOutputVoltage(
  board: BoardRuntime,
  pin: BoardPinRuntime,
  time: number,
  switching: boolean,
): number {
  const duty = pin.duty;
  if (duty === null) return 0;
  if (!switching) return duty * board.supplyVoltage;
  return pinOutputHigh(pin, time, switching) ? board.supplyVoltage : 0;
}

/** 从周期编号计算绝对时间，避免逐次累加时间间隔引起相位偏移。 */
function nextPhase(time: number, frequency: number, phase = 0): number {
  const after = time + TIME_EPS;
  const cycle = Math.floor(after * frequency - phase) + 1;
  const next = (cycle + phase) / frequency;
  return next > after ? next : (cycle + 1 + phase) / frequency;
}

function nextSwitchingEdge(state: CircuitState): number {
  let next = Infinity;
  if (state.depth !== 'basic') {
    for (const branch of state.boardBranches) {
      if (branch.model.kind !== 'board') continue;
      for (const { role, duty, pwmFrequency } of branch.model.pins) {
        if (role !== 'io' || duty === null || duty <= 0 || duty >= 1) continue;
        next = Math.min(next, nextPhase(state.time, pwmFrequency), nextPhase(state.time, pwmFrequency, duty));
      }
    }
  }
  for (const { settings } of state.signalGeneratorTargets.values()) {
    if (settings.outputEnabled && settings.waveform === 'square') {
      next = Math.min(next, nextPhase(state.time, 2 * settings.frequencyHz));
    }
  }
  return next;
}

function nextWaveSample(state: CircuitState): number {
  let next = Infinity;
  for (const { settings } of state.signalGeneratorTargets.values()) {
    if (settings.outputEnabled && settings.waveform !== 'square') {
      next = Math.min(next, nextPhase(state.time, SIGNAL_SAMPLES_PER_PERIOD * settings.frequencyHz));
    }
  }
  return next;
}

function activePwmWindow(state: CircuitState): number | null {
  if (state.depth === 'basic') return null;
  let window = 0;
  let active = false;
  for (const branch of state.boardBranches) {
    if (branch.model.kind !== 'board') continue;
    const board = branch.model;
    for (const pin of board.pins) {
      if (pin.role !== 'io' || pin.duty === null) continue;
      if (pin.duty > 0 && pin.duty < 1) {
        active = true;
        window = Math.max(window, 1 / pin.pwmFrequency);
      }
    }
  }
  return active ? window : null;
}

function maxBoardPeriod(state: CircuitState): number {
  let period = 0;
  for (const branch of state.boardBranches) {
    if (branch.model.kind !== 'board') continue;
    for (const pin of branch.model.pins) {
      if (pin.duty !== null) period = Math.max(period, 1 / pin.pwmFrequency);
    }
  }
  return period;
}

function recordLedSamples(
  state: CircuitState,
  time: number,
  snapshot: SolveSnapshot,
): void {
  const maxPeriod = maxBoardPeriod(state);
  for (const branch of state.ledBranches) {
    if (branch.model.kind !== 'led') continue;
    const model = branch.model;
    const result = snapshot.branchResults.get(branch.id);
    if (result === undefined || !result.valid) continue;
    const normalized = ledBrightnessFor(state.depth, model, result.value);
    const history = model.history;
    if (
      history.length > 0 &&
      Math.abs(history[history.length - 1].time - time) <= TIME_EPS &&
      Math.abs(history[history.length - 1].value - normalized) <= 1e-12
    ) {
      history[history.length - 1] = { time, value: normalized };
    } else {
      history.push({ time, value: normalized });
    }
    if (maxPeriod > 0) {
      const cutoff = time - maxPeriod * 4;
      let drop = 0;
      while (
        drop + 1 < history.length &&
        history[drop + 1].time <= cutoff
      ) {
        drop += 1;
      }
      if (drop > 0) history.splice(0, drop);
    } else if (history.length > 64) {
      history.splice(0, history.length - 64);
    }
  }
}

function slidingAverage(
  history: Array<{ time: number; value: number }>,
  time: number,
  window: number,
  fallback: number,
): number {
  if (history.length === 0) return fallback;
  const latest = history[history.length - 1];
  const start = Math.max(history[0].time, time - window);
  if (time <= start + TIME_EPS) return latest.value;

  let valueAtStart: number | null = null;
  let lastBefore: { time: number; value: number } | null = null;
  let firstAfter: { time: number; value: number } | null = null;
  for (const sample of history) {
    if (sample.time <= start) {
      lastBefore = sample;
    } else {
      firstAfter = sample;
      break;
    }
  }
  if (lastBefore !== null) {
    if (
      lastBefore.time < start - TIME_EPS &&
      firstAfter !== null &&
      firstAfter.time > lastBefore.time
    ) {
      const ratio = (start - lastBefore.time) / (firstAfter.time - lastBefore.time);
      valueAtStart = lastBefore.value + (firstAfter.value - lastBefore.value) * ratio;
    } else {
      valueAtStart = lastBefore.value;
    }
  } else if (firstAfter !== null) {
    valueAtStart = firstAfter.value;
  }
  if (valueAtStart === null) return latest.value;

  const points: Array<{ time: number; value: number }> = [
    { time: start, value: valueAtStart },
  ];
  for (const sample of history) {
    if (sample.time <= start + TIME_EPS) continue;
    if (sample.time > time + TIME_EPS) break;
    points.push({ time: sample.time, value: sample.value });
  }
  const last = points[points.length - 1];
  if (last.time < time - TIME_EPS) {
    points.push({ time, value: last.value });
  }
  if (points.length < 2) return points[0].value;
  let area = 0;
  for (let index = 1; index < points.length; index += 1) {
    const left = points[index - 1];
    const right = points[index];
    area += ((left.value + right.value) / 2) * (right.time - left.time);
  }
  const duration = points[points.length - 1].time - points[0].time;
  if (!(duration > 0)) return points[points.length - 1].value;
  return area / duration;
}

function sampleProbes(state: CircuitState, probes: Id[]): Reading[] {
  ensureSettled(state);
  const snapshot = state.lastSnapshot;
  if (snapshot === null) throw new Error('Circuit has no solved snapshot');
  const readings: Reading[] = [];
  sampleChannels(state, snapshot, probes, state.time, readings);
  return readings;
}

function sampleChannels(
  state: CircuitState,
  snapshot: SolveSnapshot,
  probes: Id[],
  time: number,
  output: Reading[],
): void {
  for (const probe of probes) {
    const descriptor = state.channelMap.get(probe);
    const sample =
      descriptor === undefined
        ? invalidSample(time, `circuit:unknown-channel:${probe}`)
        : resolveChannel(state, snapshot, descriptor, time);
    output.push({ channelId: probe, sample });
  }
}

function resolveChannel(
  state: CircuitState,
  snapshot: SolveSnapshot,
  descriptor: ChannelDescriptor,
  time: number,
): Sample {
  switch (descriptor.kind) {
    case 'node-voltage': {
      const result = snapshot.nodeResults.get(descriptor.nodeId);
      if (result === undefined) {
        return invalidSample(time, `circuit:unknown-node:${descriptor.nodeId}`);
      }
      return toSample(time, result);
    }
    case 'branch-current': {
      const result = snapshot.branchResults.get(descriptor.branchId);
      if (result === undefined) {
        return invalidSample(time, `circuit:unknown-branch:${descriptor.branchId}`);
      }
      return toSample(time, result);
    }
    case 'brightness': {
      const result = snapshot.branchResults.get(descriptor.branch.id);
      if (result === undefined || !result.valid) {
        if (result !== undefined) return toSample(time, result);
        return invalidSample(time, `circuit:unknown-branch:${descriptor.branch.id}`);
      }
      const normalized = ledBrightnessFor(state.depth, descriptor.model, result.value);
      const window = activePwmWindow(state);
      if (window === null) return { time, valid: true, value: normalized };
      return {
        time,
        valid: true,
        value: slidingAverage(descriptor.model.history, time, window, normalized),
      };
    }
    case 'chip-digital': {
      const result = snapshot.chipDigitalResults.get(descriptor.key);
      if (result === undefined) {
        return invalidSample(time, `circuit:unknown-channel:${descriptor.key}`);
      }
      return toSample(time, result);
    }
    case 'pwm': {
      if (descriptor.pin.duty === null) {
        return invalidSample(time, `circuit:pin-not-driven:${descriptor.endpointKeyValue}`);
      }
      return { time, valid: true, value: descriptor.pin.duty };
    }
    case 'digital': {
      const nodeResult = snapshot.nodeResults.get(descriptor.pin.nodeId);
      const switching = state.depth !== 'basic';
      if (descriptor.pin.duty !== null) {
        const high = pinOutputHigh(
          descriptor.pin,
          time,
          switching,
        );
        return { time, valid: true, value: high ? 1 : 0 };
      }
      if (nodeResult === undefined) {
        return invalidSample(time, `circuit:unknown-node:${descriptor.pin.nodeId}`);
      }
      if (!nodeResult.valid) return toSample(time, nodeResult);
      return {
        time,
        valid: true,
        value: nodeResult.value > descriptor.board.supplyVoltage / 2 ? 1 : 0,
      };
    }
    case 'adc':
    case 'adc-ratio':
    case 'adc-code': {
      const nodeResult = snapshot.nodeResults.get(descriptor.pin.nodeId);
      if (nodeResult === undefined) {
        return invalidSample(time, `circuit:unknown-node:${descriptor.pin.nodeId}`);
      }
      if (!nodeResult.valid) return toSample(time, nodeResult);
      const maxCode = 2 ** descriptor.board.adcBits - 1;
      const ratio = Math.min(
        1,
        Math.max(0, nodeResult.value / descriptor.board.adcReference),
      );
      const code = Math.round(ratio * maxCode);
      const quantizedRatio = code / maxCode;
      const quantizedVoltage = quantizedRatio * descriptor.board.adcReference;
      if (descriptor.kind === 'adc-code') return { time, valid: true, value: code };
      if (descriptor.kind === 'adc-ratio') {
        return { time, valid: true, value: quantizedRatio };
      }
      return { time, valid: true, value: quantizedVoltage };
    }
  }
}

function toSample(time: number, result: ValueResult): Sample {
  if (result.valid) return { time, valid: true, value: result.value };
  return invalidSample(time, result.diagnosticId);
}

function invalidSample(time: number, diagnosticId: Id): Sample {
  return { time, valid: false, diagnosticId };
}
