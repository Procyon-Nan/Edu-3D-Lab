import type { LogicGateKind } from './modelSchema';
import type { DigitalChipRuntime } from './runtime';

export const BASIC_LOGIC_SUPPLY_V = 3.3;
export const BASIC_LOGIC_THRESHOLD_V = BASIC_LOGIC_SUPPLY_V / 2;
export const BASIC_OPAMP_RAIL_V = 12;

export interface DigitalWorkingState {
  logicOutputHigh: boolean;
  q: boolean;
  count: number;
  selected: number;
  previousClock: boolean | null;
}

export function createDigitalWorkingState(model: DigitalChipRuntime): DigitalWorkingState {
  return {
    logicOutputHigh: model.kind === 'logic-gate' ? model.outputHigh : false,
    q: model.kind === 'd-flip-flop' ? model.q : false,
    count: model.kind === 'counter-2bit' ? model.count : 0,
    selected: model.kind === 'decoder-2to4' ? model.selected : 0,
    previousClock:
      model.kind === 'd-flip-flop' || model.kind === 'counter-2bit'
        ? model.previousClock
        : null,
  };
}

export function commitDigitalWorkingState(
  model: DigitalChipRuntime,
  working: DigitalWorkingState,
): void {
  switch (model.kind) {
    case 'logic-gate':
      model.outputHigh = working.logicOutputHigh;
      break;
    case 'd-flip-flop':
      model.q = working.q;
      model.previousClock = working.previousClock;
      break;
    case 'counter-2bit':
      model.count = working.count;
      model.previousClock = working.previousClock;
      break;
    case 'decoder-2to4':
      model.selected = working.selected;
      break;
  }
}

export function chipOutputHigh(
  model: DigitalChipRuntime,
  working: DigitalWorkingState,
  portId: string,
): boolean {
  switch (model.kind) {
    case 'logic-gate':
      return portId === 'Y' && working.logicOutputHigh;
    case 'd-flip-flop':
      if (portId === 'Q') return working.q;
      if (portId === 'QN') return !working.q;
      throw new Error(`Unknown d-flip-flop output port ${portId}`);
    case 'counter-2bit':
      if (portId === 'Q0') return (working.count & 1) === 1;
      if (portId === 'Q1') return (working.count & 2) === 2;
      throw new Error(`Unknown counter-2bit output port ${portId}`);
    case 'decoder-2to4': {
      const match = /^Y([0-3])$/.exec(portId);
      if (match === null) throw new Error(`Unknown decoder-2to4 output port ${portId}`);
      return Number(match[1]) === working.selected;
    }
  }
}

export function evaluateGate(
  gate: LogicGateKind,
  a: boolean,
  b: boolean,
): boolean {
  switch (gate) {
    case 'and':
      return a && b;
    case 'or':
      return a || b;
    case 'not':
      return !a;
    case 'nand':
      return !(a && b);
    case 'nor':
      return !(a || b);
    case 'xor':
      return a !== b;
    case 'xnor':
      return a === b;
  }
}

/**
 * 更新组合逻辑芯片的工作输出。顺序芯片的状态由时钟边沿阶段提交。
 * 返回 true 表示本芯片的组合输出发生变化，需要重新求解模拟网络。
 */
export function evaluateCombinationalChip(
  model: DigitalChipRuntime,
  working: DigitalWorkingState,
  inputHigh: (portId: string) => boolean,
): boolean {
  if (model.kind === 'logic-gate') {
    const a = inputHigh('A');
    const b = model.gate === 'not' ? false : inputHigh('B');
    const next = evaluateGate(model.gate, a, b);
    if (next === working.logicOutputHigh) return false;
    working.logicOutputHigh = next;
    return true;
  }
  if (model.kind === 'decoder-2to4') {
    const a0 = inputHigh('A0');
    const a1 = inputHigh('A1');
    const next = (a0 ? 1 : 0) + (a1 ? 2 : 0);
    if (next === working.selected) return false;
    working.selected = next;
    return true;
  }
  return false;
}

/**
 * 在全电路输入稳定后执行一次时钟边沿/异步复位判定。
 * 返回 true 表示需要重新稳定模拟网络（顺序状态或组合输出发生变化）。
 */
export function stepSequentialChip(
  model: DigitalChipRuntime,
  working: DigitalWorkingState,
  inputHigh: (portId: string) => boolean,
): boolean {
  if (model.kind === 'd-flip-flop') {
    const clock = inputHigh('CLK');
    const d = inputHigh('D');
    const previous = working.previousClock;
    if (previous === null) {
      working.previousClock = clock;
      return false;
    }
    let changed = false;
    if (!previous && clock && d !== working.q) {
      working.q = d;
      changed = true;
    }
    working.previousClock = clock;
    return changed;
  }
  if (model.kind === 'counter-2bit') {
    const clock = inputHigh('CLK');
    const reset = inputHigh('RST');
    if (reset) {
      let changed = false;
      if (working.count !== 0) {
        working.count = 0;
        changed = true;
      }
      working.previousClock = clock;
      return changed;
    }
    const previous = working.previousClock;
    if (previous === null) {
      working.previousClock = clock;
      return false;
    }
    let changed = false;
    if (!previous && clock) {
      working.count = (working.count + 1) & 3;
      changed = true;
    }
    working.previousClock = clock;
    return changed;
  }
  return false;
}
