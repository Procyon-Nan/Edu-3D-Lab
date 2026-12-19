import { ESP32_PIN_DEFINITIONS } from '@edu/assets/esp32';
import type {
  Connection,
  Depth,
  DeviceDefinition,
  Endpoint,
  Id,
  Network,
  ParametersMap,
  Target,
} from '@edu/contracts';
import type { ResolvedDevice } from '@edu/device-model';
import { branchIdForTarget, endpointKey, partTargetKey } from './channels';
import { ACTIVE_PORT_ORDER, isActiveModelKind, type ActiveModelKind } from './activePorts';
import {
  boardPortRole,
  isUnmodeledElectricalFamily,
  readBreadboardConnectivity,
  resolveModelKind,
  type ElectricalModelKind,
  type ParameterSource,
} from './modelSchema';

const gpio = new Map(
  ESP32_PIN_DEFINITIONS.filter(pin => pin.kind === 'gpio').map(pin => [pin.id, pin.capabilities]),
);

type BoardPins = NonNullable<Network['branches'][number]['boardPins']>;

function boardPinsFor(ports: DeviceDefinition['ports']): BoardPins {
  const pins: BoardPins = { digital: [], pwm: [], adc: [] };
  for (const port of ports) {
    const capabilities = gpio.get(port.id);
    if (!capabilities) continue;
    pins.digital.push(port.id);
    if (capabilities.pwm && port.direction !== 'in') pins.pwm.push(port.id);
    if (capabilities.adc) pins.adc.push(port.id);
  }
  return pins;
}

export interface BranchMetadata {
  boardPins?: BoardPins;
  id: Id;
  target: Target;
  modelKind: ElectricalModelKind;
  modelAssetId: string;
  portIds: string[];
  nodeIds: Id[];
  definition: DeviceDefinition;
  parameters: ParametersMap;
  depth: Depth;
}

export interface CompiledNetwork {
  depth: Depth;
  nodes: Map<Id, { id: Id; endpoints: Endpoint[] }>;
  endpointToNode: Map<string, Id>;
  branches: BranchMetadata[];
  branchById: Map<Id, BranchMetadata>;
  groundNodeIds: Set<Id>;
}

const compiledNetworks = new WeakMap<Network, CompiledNetwork>();

export function getCompiledNetwork(network: Network): CompiledNetwork | undefined {
  return compiledNetworks.get(network);
}

class DisjointSet {
  private readonly parent = new Map<string, string>();

  add(key: string): void {
    if (!this.parent.has(key)) this.parent.set(key, key);
  }

  find(key: string): string {
    let root = key;
    while (true) {
      const parent = this.parent.get(root);
      if (parent === undefined || parent === root) break;
      root = parent;
    }
    let cursor = key;
    while (cursor !== root) {
      const parent = this.parent.get(cursor);
      if (parent === undefined) break;
      this.parent.set(cursor, root);
      cursor = parent;
    }
    return root;
  }

  union(a: string, b: string): void {
    const rootA = this.find(a);
    const rootB = this.find(b);
    if (rootA === rootB) return;
    if (rootA < rootB) this.parent.set(rootB, rootA);
    else this.parent.set(rootA, rootB);
  }
}

function parameterSource(
  device: ResolvedDevice,
  part: ResolvedDevice['parts'][number],
  modelId: string,
  modelAssetId: string,
  target: Target,
): ParameterSource {
  return {
    definition: part.definition,
    parameters: part.parameters,
    target,
    modelId,
    modelAssetId,
    depth: device.depth,
  };
}

function normalizedPortId(portId: string): string {
  return portId.trim().toLowerCase();
}

function requiredPortCount(
  ports: DeviceDefinition['ports'],
  count: number,
  target: Target,
  modelId: string,
): DeviceDefinition['ports'] {
  const electrical = ports.filter((port) => port.kind === 'electrical');
  if (electrical.length !== count) {
    throw new Error(
      `Electrical model ${modelId} at ${partTargetKey(target)} requires ${count} electrical ports, found ${electrical.length}`,
    );
  }
  return electrical;
}

function selectSymmetricTerminals(
  ports: DeviceDefinition['ports'],
  target: Target,
  modelId: string,
): DeviceDefinition['ports'] {
  const electrical = requiredPortCount(ports, 2, target, modelId);
  return [electrical[0], electrical[1]];
}

function selectPolarizedTerminals(
  ports: DeviceDefinition['ports'],
  positiveIds: readonly string[],
  negativeIds: readonly string[],
  target: Target,
  modelId: string,
): DeviceDefinition['ports'] {
  const electrical = ports.filter((port) => port.kind === 'electrical');
  if (electrical.length < 2) {
    throw new Error(
      `Electrical model ${modelId} at ${partTargetKey(target)} requires at least 2 electrical ports, found ${electrical.length}`,
    );
  }
  const positive = electrical.find((port) => positiveIds.includes(normalizedPortId(port.id)));
  const negative = electrical.find(
    (port) => port !== positive && negativeIds.includes(normalizedPortId(port.id)),
  );
  let ordered: DeviceDefinition['ports'];
  if (positive !== undefined && negative !== undefined) {
    ordered = [positive, negative];
  } else if (positive !== undefined) {
    ordered = [positive, electrical.find((port) => port !== positive)!];
  } else if (negative !== undefined) {
    ordered = [electrical.find((port) => port !== negative)!, negative];
  } else {
    ordered = [electrical[0], electrical[1]];
  }
  for (const port of electrical) {
    if (!ordered.includes(port)) ordered.push(port);
  }
  return ordered;
}

function selectActiveTerminals(
  ports: DeviceDefinition['ports'],
  target: Target,
  modelKind: ActiveModelKind,
): DeviceDefinition['ports'] {
  const electrical = ports.filter((port) => port.kind === 'electrical');
  const expected = ACTIVE_PORT_ORDER[modelKind];
  if (electrical.length !== expected.length) {
    throw new Error(
      `Electrical model ${modelKind} at ${partTargetKey(target)} requires ${expected.length} electrical ports, found ${electrical.length}`,
    );
  }
  const byId = new Map(electrical.map((port) => [port.id, port]));
  const ordered: DeviceDefinition['ports'] = [];
  for (const portId of expected) {
    const port = byId.get(portId);
    if (port === undefined) {
      throw new Error(
        `Electrical model ${modelKind} at ${partTargetKey(target)} requires electrical port ${portId}`,
      );
    }
    ordered.push(port);
  }
  return ordered;
}

function selectPotentiometerTerminals(
  ports: DeviceDefinition['ports'],
  target: Target,
  modelId: string,
): DeviceDefinition['ports'] {
  const electrical = requiredPortCount(ports, 3, target, modelId);
  const aIds = ['a', '1', 'end-a', 'high', 'vcc'];
  const wiperIds = ['w', 'wiper', '2', 'out', 'sig', 'signal'];
  const bIds = ['b', '3', 'end-b', 'low', 'gnd'];
  const a = electrical.find((port) => aIds.includes(normalizedPortId(port.id)));
  const wiper = electrical.find(
    (port) => port !== a && wiperIds.includes(normalizedPortId(port.id)),
  );
  const b = electrical.find(
    (port) =>
      port !== a && port !== wiper && bIds.includes(normalizedPortId(port.id)),
  );
  if (a !== undefined || wiper !== undefined || b !== undefined) {
    const ordered: DeviceDefinition['ports'] = [];
    const used = new Set<DeviceDefinition['ports'][number]>();
    if (a !== undefined) {
      ordered.push(a);
      used.add(a);
    }
    if (wiper !== undefined) {
      ordered.push(wiper);
      used.add(wiper);
    }
    if (b !== undefined) {
      ordered.push(b);
      used.add(b);
    }
    for (const port of electrical) {
      if (!used.has(port)) ordered.push(port);
    }
    if (ordered.length === 3) return ordered;
  }
  return [electrical[0], electrical[1], electrical[2]];
}

interface PartRecord {
  device: ResolvedDevice;
  part: ResolvedDevice['parts'][number];
  target: Target;
  modelKind: ElectricalModelKind;
  modelAssetId: string;
  electricalPorts: DeviceDefinition['ports'];
}

function parseBreadboardGroups(
  raw: string | undefined,
  target: Target,
  electricalPortIds: readonly string[],
): string[][] {
  const known = new Set(electricalPortIds);
  if (raw !== undefined) {
    let parsed: unknown;
    try {
      parsed = JSON.parse(raw);
    } catch {
      throw new Error(
        `Breadboard connectivity at ${partTargetKey(target)} must be valid JSON`,
      );
    }
    const groups: string[][] = [];
    if (Array.isArray(parsed)) {
      for (const group of parsed) {
        if (!Array.isArray(group) || group.some((item) => typeof item !== 'string')) {
          throw new Error(
            `Breadboard connectivity at ${partTargetKey(target)} must contain port-id string arrays`,
          );
        }
        groups.push(group as string[]);
      }
    } else if (parsed !== null && typeof parsed === 'object') {
      for (const value of Object.values(parsed as Record<string, unknown>)) {
        if (!Array.isArray(value) || value.some((item) => typeof item !== 'string')) {
          throw new Error(
            `Breadboard connectivity at ${partTargetKey(target)} must map groups to port-id arrays`,
          );
        }
        groups.push(value as string[]);
      }
    } else {
      throw new Error(
        `Breadboard connectivity at ${partTargetKey(target)} must be an array or object`,
      );
    }
    for (const group of groups) {
      for (const portId of group) {
        if (!known.has(portId)) {
          throw new Error(
            `Breadboard connectivity at ${partTargetKey(target)} references unknown port ${portId}`,
          );
        }
      }
    }
    return groups;
  }

  const byGroup = new Map<string, string[]>();
  for (const portId of electricalPortIds) {
    const terminalMatch = /^([a-jA-J])(\d+)$/.exec(portId);
    if (terminalMatch !== null) {
      const row = terminalMatch[1].toLowerCase();
      const bank = row <= 'e' ? 'top' : 'bottom';
      const key = `${bank}:${terminalMatch[2]}`;
      const group = byGroup.get(key) ?? [];
      group.push(portId);
      byGroup.set(key, group);
      continue;
    }
    const railMatch = /^(rail-(?:top|bottom)-(?:pos|neg))-(\d+)$/i.exec(portId);
    if (railMatch !== null) {
      const half = Number(railMatch[2]) <= 25 ? 'left' : 'right';
      const key = `${railMatch[1].toLowerCase()}:${half}`;
      const group = byGroup.get(key) ?? [];
      group.push(portId);
      byGroup.set(key, group);
    }
  }
  return [...byGroup.values()];
}

export function buildNetwork(devices: ResolvedDevice[], connections: Connection[]): Network {
  const endpointKeys = new Set<string>();
  const endpointByKey = new Map<string, Endpoint>();
  const partRecords: PartRecord[] = [];

  for (const device of devices) {
    for (const part of device.parts) {
      const target: Target = { deviceId: device.instance.id, partPath: [...part.path] };
      const electricalPorts = part.definition.ports.filter(
        (port) => port.kind === 'electrical',
      );
      for (const port of electricalPorts) {
        const endpoint: Endpoint = {
          deviceId: target.deviceId,
          partPath: target.partPath,
          portId: port.id,
        };
        const key = endpointKey(endpoint);
        if (endpointKeys.has(key)) {
          throw new Error(`Duplicate electrical endpoint ${key}`);
        }
        endpointKeys.add(key);
        endpointByKey.set(key, endpoint);
      }
      const electricalRef = part.definition.models[device.depth]?.electrical;
      if (electricalRef === undefined) continue;
      const modelKind = resolveModelKind(electricalRef.assetId);
      if (modelKind === undefined) {
        if (isUnmodeledElectricalFamily(electricalRef.assetId)) continue;
        throw new Error(
          `Unsupported electrical model ${electricalRef.assetId} on part ${partTargetKey(target)}`,
        );
      }
      if (electricalPorts.length === 0) {
        throw new Error(
          `Electrical model ${electricalRef.assetId} on part ${partTargetKey(target)} has no electrical ports`,
        );
      }
      partRecords.push({
        device,
        part,
        target,
        modelKind,
        modelAssetId: electricalRef.assetId,
        electricalPorts,
      });
    }
  }

  const sets = new DisjointSet();
  for (const key of endpointKeys) sets.add(key);

  for (const connection of connections) {
    if (connection.kind !== 'wire') continue;
    const keyA = endpointKey(connection.a);
    const keyB = endpointKey(connection.b);
    if (!endpointKeys.has(keyA)) {
      throw new Error(`Connection ${connection.id} references unknown endpoint ${keyA}`);
    }
    if (!endpointKeys.has(keyB)) {
      throw new Error(`Connection ${connection.id} references unknown endpoint ${keyB}`);
    }
    sets.union(keyA, keyB);
  }

  for (const record of partRecords) {
    const { target, part, modelKind } = record;
    if (modelKind === 'breadboard') {
      const source = parameterSource(record.device, part, modelKind, record.modelAssetId, target);
      const raw = readBreadboardConnectivity(source);
      const groups = parseBreadboardGroups(
        raw,
        target,
        record.electricalPorts.map((port) => port.id),
      );
      for (const group of groups) {
        const keys = group.map((portId) =>
          endpointKey({
            deviceId: target.deviceId,
            partPath: target.partPath,
            portId,
          }),
        );
        for (let index = 1; index < keys.length; index += 1) {
          sets.union(keys[0], keys[index]);
        }
      }
    } else if (modelKind === 'board') {
      const groups: Record<'ground' | 'supply' | 'vbus', string[]> = {
        ground: [],
        supply: [],
        vbus: [],
      };
      for (const port of record.electricalPorts) {
        const role = boardPortRole(port.id);
        if (role !== 'io') groups[role].push(port.id);
      }
      for (const portIds of Object.values(groups)) {
        for (let index = 1; index < portIds.length; index += 1) {
          sets.union(
            endpointKey({
              deviceId: target.deviceId,
              partPath: target.partPath,
              portId: portIds[0],
            }),
            endpointKey({
              deviceId: target.deviceId,
              partPath: target.partPath,
              portId: portIds[index],
            }),
          );
        }
      }
    }
  }

  const endpointsByRoot = new Map<string, Endpoint[]>();
  for (const key of endpointKeys) {
    const root = sets.find(key);
    const list = endpointsByRoot.get(root) ?? [];
    list.push(endpointByKey.get(key)!);
    endpointsByRoot.set(root, list);
  }

  const nodeIdByEndpointKey = new Map<string, Id>();
  const nodes: Network['nodes'] = [];
  const nodeMap: CompiledNetwork['nodes'] = new Map();
  for (const endpoints of endpointsByRoot.values()) {
    const sortedKeys = endpoints.map(endpointKey).sort();
    const nodeId: Id = `node:${sortedKeys[0]}`;
    const sortedEndpoints = endpoints
      .slice()
      .sort((left, right) => endpointKey(left).localeCompare(endpointKey(right)));
    nodes.push({ id: nodeId, endpoints: sortedEndpoints });
    nodeMap.set(nodeId, { id: nodeId, endpoints: sortedEndpoints });
    for (const endpoint of sortedEndpoints) {
      nodeIdByEndpointKey.set(endpointKey(endpoint), nodeId);
    }
  }
  nodes.sort((left, right) => left.id.localeCompare(right.id));

  const branchMetadata: BranchMetadata[] = [];
  const branchById: CompiledNetwork['branchById'] = new Map();

  for (const record of partRecords) {
    const { device, part, target, modelKind, modelAssetId } = record;
    if (modelKind === 'breadboard') continue;

    let orderedPorts: DeviceDefinition['ports'];
    if (modelKind === 'board') {
      orderedPorts = record.electricalPorts;
    } else if (isActiveModelKind(modelKind)) {
      orderedPorts = selectActiveTerminals(record.electricalPorts, target, modelKind);
    } else if (modelKind === 'ground') {
      orderedPorts = [record.electricalPorts[0]];
    } else if (modelKind === 'voltage-source' || modelKind === 'current-source') {
      orderedPorts = selectPolarizedTerminals(
        record.electricalPorts,
        ['+', 'pos', 'positive', 'v+', 'p', '1', 'a'],
        ['-', '−', 'neg', 'negative', 'v-', 'n', '2', 'b'],
        target,
        modelKind,
      );
    } else if (modelKind === 'signal-generator') {
      orderedPorts = selectPolarizedTerminals(
        record.electricalPorts,
        ['out', 'output', '+', 'pos', 'positive', 'v+', 'p'],
        ['gnd', 'ground', '-', '−', 'neg', 'negative', 'v-', 'n'],
        target,
        modelKind,
      );
    } else if (modelKind === 'led') {
      orderedPorts = selectPolarizedTerminals(
        record.electricalPorts,
        ['anode', '+', 'pos', 'positive', 'a', 'p'],
        ['cathode', '-', '−', 'neg', 'negative', 'k', 'c', 'n'],
        target,
        modelKind,
      );
    } else if (modelKind === 'dc-motor') {
      orderedPorts = selectPolarizedTerminals(
        record.electricalPorts,
        ['+', 'pos', 'positive', 'v+', 'm+', 'a', '1'],
        ['-', '−', 'neg', 'negative', 'v-', 'm-', 'b', '2'],
        target,
        modelKind,
      );
    } else if (modelKind === 'potentiometer') {
      orderedPorts = selectPotentiometerTerminals(record.electricalPorts, target, modelKind);
    } else {
      orderedPorts = selectSymmetricTerminals(record.electricalPorts, target, modelKind);
    }

    const portIds = orderedPorts.map((port) => port.id);
    const nodeIds = portIds.map((portId) => {
      const key = endpointKey({
        deviceId: target.deviceId,
        partPath: target.partPath,
        portId,
      });
      const nodeId = nodeIdByEndpointKey.get(key);
      if (nodeId === undefined) {
        throw new Error(`Electrical port ${key} has no network node`);
      }
      return nodeId;
    });
    const id = branchIdForTarget(target);
    if (branchById.has(id)) {
      throw new Error(`Duplicate electrical branch ${id}`);
    }
    const metadata: BranchMetadata = {
      id,
      target,
      modelKind,
      modelAssetId,
      portIds,
      nodeIds,
      definition: part.definition,
      parameters: part.parameters,
      depth: device.depth,
    };
    if (modelKind === 'board') metadata.boardPins = boardPinsFor(orderedPorts);
    branchMetadata.push(metadata);
    branchById.set(id, metadata);
  }
  branchMetadata.sort((left, right) => left.id.localeCompare(right.id));

  const groundNodeIds = new Set<Id>();
  for (const record of partRecords) {
    if (record.modelKind === 'ground') {
      const port = record.electricalPorts[0];
      const key = endpointKey({
        deviceId: record.target.deviceId,
        partPath: record.target.partPath,
        portId: port.id,
      });
      const nodeId = nodeIdByEndpointKey.get(key);
      if (nodeId !== undefined) groundNodeIds.add(nodeId);
      continue;
    }
    if (isActiveModelKind(record.modelKind)) continue;
    for (const port of record.electricalPorts) {
      if (boardPortRole(port.id) !== 'ground') continue;
      const key = endpointKey({
        deviceId: record.target.deviceId,
        partPath: record.target.partPath,
        portId: port.id,
      });
      const nodeId = nodeIdByEndpointKey.get(key);
      if (nodeId !== undefined) groundNodeIds.add(nodeId);
    }
  }

  const branches: Network['branches'] = branchMetadata.map((metadata) => ({
    id: metadata.id,
    device: metadata.target,
    nodes: [...metadata.nodeIds],
    ...(metadata.boardPins && { boardPins: metadata.boardPins }),
  }));

  const network: Network = { nodes, branches };
  const depth: Depth = devices[0]?.depth ?? 'basic';
  compiledNetworks.set(network, {
    depth,
    nodes: nodeMap,
    endpointToNode: nodeIdByEndpointKey,
    branches: branchMetadata,
    branchById,
    groundNodeIds,
  });
  return network;
}
