import { isDigitalChipKind, type Depth, type Id } from '@edu/contracts';
import { partTargetKey } from './channels';
import {
  inputPortsOf,
  outputPortsOf,
  powerPortsOf,
  type ActiveModelKind,
} from './activePorts';
import type { CircuitDiagnostic, RuntimeBranch, RuntimeModel } from './runtime';

export interface ActiveDisabledEntry {
  diagnostic: CircuitDiagnostic;
}

export interface ActivePlan {
  enabled: Set<Id>;
  disabled: Map<Id, ActiveDisabledEntry>;
}

export function branchNodeId(branch: RuntimeBranch, portId: string): Id {
  const index = branch.portIds.indexOf(portId);
  if (index < 0) {
    throw new Error(`Branch ${branch.id} has no port ${portId}`);
  }
  return branch.nodeIds[index];
}

export function activeKindLabel(kind: ActiveModelKind): string {
  switch (kind) {
    case 'diode':
      return '二极管';
    case 'npn':
      return 'NPN 三极管';
    case 'opamp':
      return '运放';
    case 'logic-gate':
      return '逻辑门';
    case 'd-flip-flop':
      return 'D 触发器';
    case 'counter-2bit':
      return '二位计数器';
    case 'decoder-2to4':
      return '二转四译码器';
  }
}

function isPlannedModel(
  model: RuntimeModel,
): model is Extract<
  RuntimeModel,
  { kind: 'opamp' | 'logic-gate' | 'd-flip-flop' | 'counter-2bit' | 'decoder-2to4' }
> {
  return (
    model.kind === 'opamp' ||
    model.kind === 'logic-gate' ||
    model.kind === 'd-flip-flop' ||
    model.kind === 'counter-2bit' ||
    model.kind === 'decoder-2to4'
  );
}

interface Candidate {
  branch: RuntimeBranch;
  kind: ActiveModelKind;
  inputPorts: readonly string[];
  outputPorts: readonly string[];
}

function candidateOf(branch: RuntimeBranch): Candidate | null {
  const model = branch.model;
  if (!isPlannedModel(model)) return null;
  const kind: ActiveModelKind = model.kind;
  return {
    branch,
    kind,
    inputPorts:
      model.kind === 'logic-gate' ? inputPortsOf(kind, model.gate) : inputPortsOf(kind),
    outputPorts: outputPortsOf(kind),
  };
}

function powerDiagnostic(
  branch: RuntimeBranch,
  kind: ActiveModelKind,
  missingPorts: readonly string[],
): CircuitDiagnostic {
  const label = `${activeKindLabel(kind)} ${partTargetKey(branch.target)}`;
  const powerPorts = powerPortsOf(kind);
  const nodeIds = powerPorts.map((portId) => branchNodeId(branch, portId));
  const id = `circuit:chip-power:${branch.id}`;
  if (missingPorts.length > 0) {
    return {
      id,
      message: `${label} 未接电源：${missingPorts.join('、')} 未连接`,
      nodeIds,
      branchIds: [branch.id],
    };
  }
  return {
    id,
    message: `${label} 供电引脚 ${powerPorts[0]} 与 ${powerPorts[1]} 接在同一节点，供电电压为 0`,
    nodeIds,
    branchIds: [branch.id],
  };
}

function inputDiagnostic(
  candidate: Candidate,
  missingPorts: readonly string[],
): CircuitDiagnostic {
  const label = `${activeKindLabel(candidate.kind)} ${partTargetKey(candidate.branch.target)}`;
  const nodeIds = missingPorts.map((portId) => branchNodeId(candidate.branch, portId));
  return {
    id: `circuit:chip-input:${candidate.branch.id}`,
    message: `${label} 输入引脚 ${missingPorts.join('、')} 未接入有效电路`,
    nodeIds,
    branchIds: [candidate.branch.id],
  };
}

export function planActiveDevices(args: {
  branches: readonly RuntimeBranch[];
  depth: Depth;
  baseSupportNodes: ReadonlySet<Id>;
  groundNodeIds: ReadonlySet<Id>;
  extraDisabled?: ReadonlyMap<Id, ActiveDisabledEntry>;
}): ActivePlan {
  const { branches, depth, baseSupportNodes, groundNodeIds, extraDisabled } = args;
  const disabled = new Map<Id, ActiveDisabledEntry>(
    extraDisabled === undefined ? [] : [...extraDisabled.entries()],
  );
  const candidates: Candidate[] = [];
  for (const branch of branches) {
    const candidate = candidateOf(branch);
    if (candidate === null) continue;
    if (disabled.has(branch.id)) continue;
    candidates.push(candidate);
  }

  const powerOk: Candidate[] = [];
  for (const candidate of candidates) {
    const { branch, kind } = candidate;
    if (depth === 'basic') {
      powerOk.push(candidate);
      continue;
    }
    const powerPorts = powerPortsOf(kind);
    const powerNodes = powerPorts.map((portId) => branchNodeId(branch, portId));
    const missing = powerPorts.filter((portId, index) => {
      const nodeId = powerNodes[index];
      return !baseSupportNodes.has(nodeId) && !groundNodeIds.has(nodeId);
    });
    const shorted =
      powerNodes.length === 2 && powerNodes[0] === powerNodes[1];
    if (missing.length > 0 || shorted) {
      const diagnostic = powerDiagnostic(branch, kind, missing);
      disabled.set(branch.id, { diagnostic });
      continue;
    }
    powerOk.push(candidate);
  }

  let active = powerOk;
  while (true) {
    const support = new Set<Id>();
    for (const nodeId of baseSupportNodes) support.add(nodeId);
    for (const nodeId of groundNodeIds) support.add(nodeId);
    for (const candidate of active) {
      for (const portId of candidate.outputPorts) {
        support.add(branchNodeId(candidate.branch, portId));
      }
    }
    const keep: Candidate[] = [];
    const failures: Array<{ candidate: Candidate; missing: string[] }> = [];
    for (const candidate of active) {
      const missing = candidate.inputPorts.filter(
        (portId) => !support.has(branchNodeId(candidate.branch, portId)),
      );
      if (missing.length === 0) keep.push(candidate);
      else failures.push({ candidate, missing });
    }
    if (failures.length === 0) {
      active = keep;
      break;
    }
    for (const { candidate, missing } of failures) {
      disabled.set(candidate.branch.id, {
        diagnostic: inputDiagnostic(candidate, missing),
      });
    }
    active = keep;
  }

  const enabled = new Set<Id>(active.map((candidate) => candidate.branch.id));
  return { enabled, disabled };
}

export function isDigitalRuntimeModel(
  model: RuntimeModel,
): model is Extract<
  RuntimeModel,
  { kind: 'logic-gate' | 'd-flip-flop' | 'counter-2bit' | 'decoder-2to4' }
> {
  return isDigitalChipKind(model.kind);
}
