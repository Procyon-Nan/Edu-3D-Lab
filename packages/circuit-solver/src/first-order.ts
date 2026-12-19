import type { Depth, Id } from '@edu/contracts';
import type { CompiledNetwork } from './netlist';
import { solveLinearSystem } from './mna';
import { supportsBranchCurrent } from '@edu/contracts';
import { potentiometerSegments, type ValueValid, type ValueResult, type SolveSnapshot, type CircuitDiagnostic } from './runtime';
import type {
  BoardPinRuntime,
  BoardPowerRailRuntime,
  BoardRuntime,
  CapacitorRuntime,
  CurrentSourceRuntime,
  InductorRuntime,
  RuntimeBranch,
  SignalGeneratorRuntime,
  VoltageSourceRuntime,
} from './runtime';

export interface FirstOrderCircuitView {
  depth: Depth;
  branches: readonly RuntimeBranch[];
  compiled: CompiledNetwork;
}

export interface FirstOrderHost {
  signalVoltage(model: SignalGeneratorRuntime, time: number): number;
  pinVoltage(board: BoardRuntime, pin: BoardPinRuntime, time: number): number;
}

export interface FirstOrderProgram {
  advance(fromTime: number, toTime: number): void;
  snapshot(solveTime: number, switchingTime: number): SolveSnapshot;
}

type LinearConductance = {
  kind: 'conductance';
  branchId: Id;
  a: Id;
  b: Id | null;
  g: number;
};

type LinearVoltage = {
  kind: 'voltage';
  elementType: 'capacitor-constraint' | 'voltage-source';
  branchId: Id;
  sourceId: Id;
  varKey: Id;
  a: Id;
  b: Id | null;
  resistance: number;
  inputIndex: number;
  referenceKey: string | null;
};

type LinearCurrent = {
  kind: 'current';
  branchId: Id;
  a: Id;
  b: Id | null;
  inputIndex: number;
};

type LinearElement = LinearConductance | LinearVoltage | LinearCurrent;

type SourceSpec =
  | { kind: 'voltage-source'; model: VoltageSourceRuntime }
  | { kind: 'signal-generator'; model: SignalGeneratorRuntime }
  | { kind: 'current-source'; model: CurrentSourceRuntime }
  | { kind: 'board-rail'; rail: BoardPowerRailRuntime }
  | { kind: 'board-pin'; board: BoardRuntime; pin: BoardPinRuntime };

interface SourceEntry {
  spec: SourceSpec;
  forcing: number;
}

type ProgramDynamic =
  | { kind: 'capacitor'; model: CapacitorRuntime; tau: number }
  | { kind: 'inductor'; model: InductorRuntime; tau: number };

interface NodeWriter {
  entry: ValueValid;
  coeff: Float64Array;
}

type BranchWriter =
  | { kind: 'affine'; entry: ValueValid; coeff: Float64Array }
  | { kind: 'current-source'; entry: ValueValid; model: CurrentSourceRuntime }
  | { kind: 'inductor'; entry: ValueValid; model: InductorRuntime };

/** 单个储能元件的线性网络按戴维南等效求解析解。拓扑和约束不变时复用矩阵系数。 */
export function compileFirstOrder(
  view: FirstOrderCircuitView,
  host: FirstOrderHost,
): FirstOrderProgram | null {
  if (view.depth === 'basic') return null;

  let dynamicBranch: RuntimeBranch | null = null;
  let dynamicCapacitor: CapacitorRuntime | null = null;
  let dynamicInductor: InductorRuntime | null = null;
  for (const branch of view.branches) {
    const model = branch.model;
    if (model.kind === 'capacitor' || model.kind === 'inductor') {
      if (dynamicBranch !== null) return null;
      dynamicBranch = branch;
      if (model.kind === 'capacitor') dynamicCapacitor = model;
      else dynamicInductor = model;
    }
  }

  const dynamicInputCount = dynamicBranch === null ? 0 : 1;
  const elements: LinearElement[] = [];
  const sources: SourceEntry[] = [];

  const addSource = (spec: SourceSpec): number => {
    const inputIndex = dynamicInputCount + sources.length;
    sources.push({ spec, forcing: 0 });
    return inputIndex;
  };

  for (const branch of view.branches) {
    const model = branch.model;
    const nodeA = branch.nodeIds[0];
    const nodeB = branch.nodeIds[1] ?? null;
    switch (model.kind) {
      case 'resistor':
      case 'voltmeter':
      case 'ammeter':
        elements.push({
          kind: 'conductance',
          branchId: branch.id,
          a: nodeA,
          b: nodeB,
          g: 1 / model.resistance,
        });
        break;
      case 'capacitor':
        elements.push({
          kind: 'voltage',
          elementType: 'capacitor-constraint',
          branchId: branch.id,
          sourceId: branch.id,
          varKey: branch.id,
          a: nodeA,
          b: nodeB,
          resistance: 0,
          inputIndex: 0,
          referenceKey: null,
        });
        break;
      case 'inductor':
        elements.push({
          kind: 'current',
          branchId: branch.id,
          a: nodeA,
          b: nodeB,
          inputIndex: 0,
        });
        break;
      case 'voltage-source': {
        if (model.currentLimit !== null) return null;
        const inputIndex = addSource({ kind: 'voltage-source', model });
        elements.push({
          kind: 'voltage',
          elementType: 'voltage-source',
          branchId: branch.id,
          sourceId: branch.id,
          varKey: branch.id,
          a: nodeA,
          b: nodeB,
          resistance: model.internalResistance,
          inputIndex,
          referenceKey: `${branch.id}:voltage-source:${nodeA}:${nodeB ?? ''}:${branch.id}`,
        });
        break;
      }
      case 'signal-generator': {
        const inputIndex = addSource({ kind: 'signal-generator', model });
        elements.push({
          kind: 'voltage',
          elementType: 'voltage-source',
          branchId: branch.id,
          sourceId: branch.id,
          varKey: branch.id,
          a: nodeA,
          b: nodeB,
          resistance: 0,
          inputIndex,
          referenceKey: `${branch.id}:voltage-source:${nodeA}:${nodeB ?? ''}:${branch.id}`,
        });
        break;
      }
      case 'current-source': {
        const inputIndex = addSource({ kind: 'current-source', model });
        elements.push({
          kind: 'current',
          branchId: branch.id,
          a: nodeA,
          b: nodeB,
          inputIndex,
        });
        break;
      }
      case 'switch':
        if (model.closed) {
          elements.push({
            kind: 'conductance',
            branchId: branch.id,
            a: nodeA,
            b: nodeB,
            g: 1 / model.onResistance,
          });
        }
        break;
      case 'potentiometer': {
        const [rAw, rWb] = potentiometerSegments(model);
        elements.push({
          kind: 'conductance',
          branchId: branch.id,
          a: branch.nodeIds[0],
          b: branch.nodeIds[1],
          g: 1 / rAw,
        });
        elements.push({
          kind: 'conductance',
          branchId: branch.id,
          a: branch.nodeIds[1],
          b: branch.nodeIds[2],
          g: 1 / rWb,
        });
        break;
      }
      case 'board': {
        for (const rail of model.powerRails) {
          const inputIndex = addSource({ kind: 'board-rail', rail });
          elements.push({
            kind: 'voltage',
            elementType: 'voltage-source',
            branchId: branch.id,
            sourceId: rail.sourceId,
            varKey: rail.sourceId,
            a: rail.nodeId,
            b: model.groundNodeId,
            resistance: rail.resistance,
            inputIndex,
            referenceKey: `${branch.id}:voltage-source:${rail.nodeId}:${
              model.groundNodeId ?? ''
            }:${rail.sourceId}`,
          });
        }
        for (const pin of model.pins) {
          if (pin.role !== 'io' || pin.duty === null) continue;
          const sourceId = `${branch.id}:pin:${pin.portId}`;
          const inputIndex = addSource({ kind: 'board-pin', board: model, pin });
          elements.push({
            kind: 'voltage',
            elementType: 'voltage-source',
            branchId: branch.id,
            sourceId,
            varKey: sourceId,
            a: pin.nodeId,
            b: model.groundNodeId,
            resistance: model.outputResistance,
            inputIndex,
            referenceKey: `${branch.id}:voltage-source:${pin.nodeId}:${
              model.groundNodeId ?? ''
            }:${sourceId}`,
          });
        }
        break;
      }
      case 'ground':
        break;
      default:
        return null;
    }
  }

  if (elements.length === 0) return null;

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

  const componentNodes = new Set<Id>();
  let hasImplicitGround = false;
  for (const element of elements) {
    ensure(element.a);
    componentNodes.add(element.a);
    if (element.b === null) {
      hasImplicitGround = true;
    } else {
      ensure(element.b);
      union(element.a, element.b);
      componentNodes.add(element.b);
    }
  }
  const firstRoot = find(elements[0].a);
  for (const element of elements) {
    if (find(element.a) !== firstRoot) return null;
  }

  const sortedNodes = [...componentNodes].sort();
  const groundNodes = sortedNodes.filter((nodeId) =>
    view.compiled.groundNodeIds.has(nodeId),
  );
  const fixedZero = new Set<Id>();
  if (groundNodes.length > 0) {
    for (const nodeId of groundNodes) fixedZero.add(nodeId);
  } else if (!hasImplicitGround) {
    let bestKey: string | null = null;
    let referenceNode: Id | null = null;
    for (const element of elements) {
      if (
        element.kind !== 'voltage' ||
        element.elementType !== 'voltage-source' ||
        element.b === null ||
        element.referenceKey === null
      ) {
        continue;
      }
      if (bestKey === null || element.referenceKey.localeCompare(bestKey) < 0) {
        bestKey = element.referenceKey;
        referenceNode = element.b;
      }
    }
    if (referenceNode !== null) fixedZero.add(referenceNode);
    else fixedZero.add(sortedNodes[0]);
  }

  const nodeIndex = new Map<Id, number>();
  let nodeCount = 0;
  for (const nodeId of sortedNodes) {
    if (fixedZero.has(nodeId)) {
      nodeIndex.set(nodeId, -1);
    } else {
      nodeIndex.set(nodeId, nodeCount);
      nodeCount += 1;
    }
  }
  const indexOfEndpoint = (nodeId: Id | null): number =>
    nodeId === null ? -1 : nodeIndex.get(nodeId)!;

  const varColumns = new Map<Id, number>();
  let nextColumn = nodeCount;
  for (const element of elements) {
    if (element.kind !== 'voltage') continue;
    if (!varColumns.has(element.varKey)) {
      varColumns.set(element.varKey, nextColumn);
      nextColumn += 1;
    }
  }

  const size = nextColumn;
  const inputCount = dynamicInputCount + sources.length;
  const matrixA = new Float64Array(size * size);
  const rhsByInput: Float64Array[] = [];
  for (let input = 0; input < inputCount; input += 1) {
    rhsByInput.push(new Float64Array(size));
  }
  const addAt = (row: number, column: number, value: number): void => {
    if (row < 0 || column < 0) return;
    matrixA[row * size + column] += value;
  };
  const addRhs = (row: number, inputIndex: number, value: number): void => {
    if (row < 0) return;
    rhsByInput[inputIndex][row] += value;
  };

  for (const element of elements) {
    if (element.kind === 'conductance') {
      const ia = indexOfEndpoint(element.a);
      const ib = indexOfEndpoint(element.b);
      const g = element.g;
      addAt(ia, ia, g);
      addAt(ib, ib, g);
      addAt(ia, ib, -g);
      addAt(ib, ia, -g);
    } else if (element.kind === 'voltage') {
      const ia = indexOfEndpoint(element.a);
      const ib = indexOfEndpoint(element.b);
      const column = varColumns.get(element.varKey)!;
      addAt(ia, column, 1);
      addAt(ib, column, -1);
      addAt(column, ia, 1);
      addAt(column, ib, -1);
      if (element.resistance !== 0) addAt(column, column, -element.resistance);
      addRhs(column, element.inputIndex, 1);
    } else {
      const ia = indexOfEndpoint(element.a);
      const ib = indexOfEndpoint(element.b);
      addRhs(ia, element.inputIndex, -1);
      addRhs(ib, element.inputIndex, 1);
    }
  }

  const unknownCoeffs: Float64Array[] = [];
  for (let row = 0; row < size; row += 1) {
    unknownCoeffs.push(new Float64Array(inputCount));
  }
  for (let input = 0; input < inputCount; input += 1) {
    const solved = solveLinearSystem(
      new Float64Array(matrixA),
      rhsByInput[input],
      size,
    );
    if (solved === null) return null;
    for (let row = 0; row < size; row += 1) {
      unknownCoeffs[row][input] = solved[row];
    }
  }

  const nodeCoeffs = new Map<Id, Float64Array>();
  for (const nodeId of sortedNodes) {
    if (fixedZero.has(nodeId)) continue;
    nodeCoeffs.set(nodeId, unknownCoeffs[nodeIndex.get(nodeId)!]);
  }

  const nodeResults = new Map<Id, ValueResult>();
  const branchResults = new Map<Id, ValueResult>();
  const diagnostics = new Map<Id, CircuitDiagnostic>();
  const nodeWriters: NodeWriter[] = [];
  const validNodeEntries = new Map<Id, ValueValid>();

  for (const nodeId of sortedNodes) {
    const entry: ValueValid = { valid: true, value: 0 };
    nodeResults.set(nodeId, entry);
    validNodeEntries.set(nodeId, entry);
    if (fixedZero.has(nodeId)) continue;
    nodeWriters.push({ entry, coeff: nodeCoeffs.get(nodeId)! });
  }

  const branchComponentNodes = new Set<Id>();
  for (const branch of view.branches) {
    if (branch.model.kind === 'board') continue;
    for (const nodeId of branch.nodeIds) branchComponentNodes.add(nodeId);
  }
  for (const nodeId of view.compiled.nodes.keys()) {
    if (nodeResults.has(nodeId)) continue;
    if (view.compiled.groundNodeIds.has(nodeId)) {
      nodeResults.set(nodeId, { valid: true, value: 0 });
    } else {
      const diagnosticId = `circuit:floating-node:${nodeId}`;
      if (branchComponentNodes.has(nodeId)) {
        diagnostics.set(diagnosticId, {
          id: diagnosticId,
          message: `节点 ${nodeId} 未接入电路`,
          nodeIds: [nodeId],
          branchIds: [],
        });
      }
      nodeResults.set(nodeId, { valid: false, diagnosticId });
    }
  }

  const branchWriters: BranchWriter[] = [];
  let capacitorBranchEntry: ValueValid | null = null;

  for (const branch of view.branches) {
    const model = branch.model;
    if (!supportsBranchCurrent(model.kind)) {
      branchResults.set(branch.id, {
        valid: false,
        diagnosticId: `circuit:branch-current-unsupported:${branch.id}`,
      });
      continue;
    }
    if (model.kind === 'switch' && !model.closed) {
      branchResults.set(branch.id, { valid: true, value: 0 });
      continue;
    }

    const entry: ValueValid = { valid: true, value: 0 };
    branchResults.set(branch.id, entry);
    switch (model.kind) {
      case 'resistor':
      case 'voltmeter':
      case 'ammeter':
      case 'switch': {
        const resistance = model.kind === 'switch' ? model.onResistance : model.resistance;
        const coeffA = nodeCoeffs.get(branch.nodeIds[0]) ?? null;
        const coeffB = nodeCoeffs.get(branch.nodeIds[1]) ?? null;
        if (coeffA !== null || coeffB !== null) {
          const coeff = new Float64Array(inputCount);
          for (let input = 0; input < inputCount; input += 1) {
            const va = coeffA === null ? 0 : coeffA[input];
            const vb = coeffB === null ? 0 : coeffB[input];
            coeff[input] = (va - vb) / resistance;
          }
          branchWriters.push({ kind: 'affine', entry, coeff });
        }
        break;
      }
      case 'capacitor': {
        const column = varColumns.get(branch.id)!;
        branchWriters.push({
          kind: 'affine',
          entry,
          coeff: unknownCoeffs[column],
        });
        if (dynamicCapacitor !== null && branch === dynamicBranch) {
          capacitorBranchEntry = entry;
        }
        break;
      }
      case 'inductor':
        branchWriters.push({ kind: 'inductor', entry, model });
        break;
      case 'voltage-source':
      case 'signal-generator': {
        const column = varColumns.get(branch.id)!;
        branchWriters.push({ kind: 'affine', entry, coeff: unknownCoeffs[column] });
        break;
      }
      case 'current-source':
        branchWriters.push({ kind: 'current-source', entry, model });
        break;
    }
  }

  let dynamic: ProgramDynamic | null = null;
  let inductorVoltageNodes: [ValueValid, ValueValid] | null = null;

  if (dynamicCapacitor !== null && dynamicBranch !== null) {
    const column = varColumns.get(dynamicBranch.id)!;
    const coeff = unknownCoeffs[column];
    const c0 = coeff[0];
    if (!Number.isFinite(c0) || c0 >= 0) return null;
    const rTh = -1 / c0;
    const tau = rTh * dynamicCapacitor.capacitance;
    if (!(rTh > 0) || !Number.isFinite(rTh) || !(tau > 0) || !Number.isFinite(tau)) {
      return null;
    }
    for (let index = 0; index < sources.length; index += 1) {
      sources[index].forcing = -coeff[dynamicInputCount + index] / c0;
    }
    dynamic = { kind: 'capacitor', model: dynamicCapacitor, tau };
  } else if (dynamicInductor !== null && dynamicBranch !== null) {
    const a = dynamicBranch.nodeIds[0];
    const b = dynamicBranch.nodeIds[1];
    const coeffA = nodeCoeffs.get(a) ?? null;
    const coeffB = nodeCoeffs.get(b) ?? null;
    const voltageCoeff = new Float64Array(inputCount);
    for (let input = 0; input < inputCount; input += 1) {
      const va = coeffA === null ? 0 : coeffA[input];
      const vb = coeffB === null ? 0 : coeffB[input];
      voltageCoeff[input] = va - vb;
    }
    const cI = voltageCoeff[0];
    if (!Number.isFinite(cI) || cI >= 0) return null;
    const rTh = -cI;
    const tau = dynamicInductor.inductance / rTh;
    if (!(rTh > 0) || !Number.isFinite(rTh) || !(tau > 0) || !Number.isFinite(tau)) {
      return null;
    }
    for (let index = 0; index < sources.length; index += 1) {
      sources[index].forcing = voltageCoeff[dynamicInputCount + index] / rTh;
    }
    dynamic = { kind: 'inductor', model: dynamicInductor, tau };
    inductorVoltageNodes = [validNodeEntries.get(a)!, validNodeEntries.get(b)!];
  }

  const values = new Float64Array(inputCount);
  const snapshotResult: SolveSnapshot = {
    nodeResults,
    branchResults,
    chipDigitalResults: new Map(),
    diagnostics,
  };

  const dot = (coeff: Float64Array): number => {
    let sum = 0;
    for (let index = 0; index < inputCount; index += 1) {
      sum += coeff[index] * values[index];
    }
    return sum;
  };

  return {
    advance(fromTime: number, toTime: number): void {
      if (dynamic === null) return;
      const h = toTime - fromTime;
      const tau = dynamic.tau;
      const x = h / tau;
      const decay = Math.exp(-x);
      const oneMinus = -Math.expm1(-x);
      const linearKernel =
        x < 1e-4
          ? tau * x * x * (0.5 - x / 6 + (x * x) / 24 - (x * x * x) / 120)
          : h - tau * oneMinus;
      const midTime = fromTime + h * 0.5;
      const initial =
        dynamic.kind === 'capacitor' ? dynamic.model.stateV : dynamic.model.stateI;
      let next = initial * decay;

      for (let index = 0; index < sources.length; index += 1) {
        const entry = sources[index];
        const weight = entry.forcing;
        if (weight === 0) continue;
        const spec = entry.spec;
        switch (spec.kind) {
          case 'voltage-source':
            next += weight * spec.model.voltage * oneMinus;
            break;
          case 'current-source':
            next += weight * spec.model.current * oneMinus;
            break;
          case 'board-rail':
            next += weight * spec.rail.voltage * oneMinus;
            break;
          case 'board-pin':
            next += weight * host.pinVoltage(spec.board, spec.pin, midTime) * oneMinus;
            break;
          case 'signal-generator': {
            const model = spec.model;
            const settings = model.settings;
            if (!settings.outputEnabled) break;
            if (settings.waveform === 'square') {
              next += weight * host.signalVoltage(model, midTime) * oneMinus;
            } else if (settings.waveform === 'triangle') {
              const v0 = host.signalVoltage(model, fromTime);
              const v1 = host.signalVoltage(model, toTime);
              const slope = (v1 - v0) / h;
              next += weight * (v0 * oneMinus + slope * linearKernel);
            } else {
              if (settings.offsetV !== 0) {
                next += weight * settings.offsetV * oneMinus;
              }
              if (settings.amplitudeV !== 0) {
                const omega = 2 * Math.PI * settings.frequencyHz;
                const wt = omega * tau;
                const scale = (weight * settings.amplitudeV) / (1 + wt * wt);
                const cycles0 = fromTime * settings.frequencyHz;
                const phase0 = cycles0 - Math.floor(cycles0);
                const theta0 = 2 * Math.PI * phase0;
                const cycles1 = toTime * settings.frequencyHz;
                const phase1 = cycles1 - Math.floor(cycles1);
                const theta1 = 2 * Math.PI * phase1;
                const particular0 = scale * (Math.sin(theta0) - wt * Math.cos(theta0));
                const particular1 = scale * (Math.sin(theta1) - wt * Math.cos(theta1));
                next += particular1 - particular0 * decay;
              }
            }
            break;
          }
        }
      }

      if (dynamic.kind === 'capacitor') dynamic.model.stateV = next;
      else dynamic.model.stateI = next;
    },

    snapshot(solveTime: number, switchingTime: number): SolveSnapshot {
      if (dynamic !== null) {
        values[0] =
          dynamic.kind === 'capacitor' ? dynamic.model.stateV : dynamic.model.stateI;
      }
      for (let index = 0; index < sources.length; index += 1) {
        const spec = sources[index].spec;
        let value: number;
        switch (spec.kind) {
          case 'voltage-source':
            value = spec.model.voltage;
            break;
          case 'signal-generator': {
            const model = spec.model;
            value = host.signalVoltage(
              model,
              model.settings.waveform === 'square' ? switchingTime : solveTime,
            );
            break;
          }
          case 'current-source':
            value = spec.model.current;
            break;
          case 'board-rail':
            value = spec.rail.voltage;
            break;
          case 'board-pin':
            value = host.pinVoltage(spec.board, spec.pin, switchingTime);
            break;
        }
        values[dynamicInputCount + index] = value;
      }

      for (let index = 0; index < nodeWriters.length; index += 1) {
        const writer = nodeWriters[index];
        writer.entry.value = dot(writer.coeff);
      }
      for (let index = 0; index < branchWriters.length; index += 1) {
        const writer = branchWriters[index];
        if (writer.kind === 'affine') {
          writer.entry.value = dot(writer.coeff);
        } else if (writer.kind === 'current-source') {
          writer.entry.value = writer.model.current;
        } else {
          writer.entry.value = writer.model.stateI;
        }
      }

      if (dynamic !== null) {
        if (dynamic.kind === 'capacitor') {
          dynamic.model.stateI = capacitorBranchEntry!.value;
        } else {
          const nodes = inductorVoltageNodes!;
          dynamic.model.stateV = nodes[0].value - nodes[1].value;
        }
      }
      return snapshotResult;
    },
  };
}
