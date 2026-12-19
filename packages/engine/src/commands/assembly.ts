import type {
  AssemblyConnection,
  Connection,
  Endpoint,
  Id,
  JointAnchor,
} from '@edu/contracts'
import { isPrefixPath, type ResolvedPart } from '@edu/device-model'

function expandEndpoint(
  deviceId: Id,
  prefix: readonly string[],
  endpoint: Omit<Endpoint, 'deviceId'>,
): Endpoint {
  return {
    deviceId,
    partPath: [...prefix, ...endpoint.partPath],
    portId: endpoint.portId,
  }
}

function expandAnchor(
  deviceId: Id,
  prefix: readonly string[],
  anchor: Omit<JointAnchor, 'deviceId'>,
): JointAnchor {
  const result: JointAnchor = {
    deviceId,
    partPath: [...prefix, ...anchor.partPath],
    local: structuredClone(anchor.local),
  }
  if (anchor.portId !== undefined) {
    result.portId = anchor.portId
  }
  return result
}

export function assemblyConnectionId(
  deviceId: Id,
  prefix: readonly string[],
  localId: Id,
): Id {
  const suffix = prefix.length > 0 ? `${prefix.join('.')}.${localId}` : localId
  return `${deviceId}:${suffix}`
}

export function expandAssemblyConnection(
  deviceId: Id,
  prefix: readonly string[],
  connection: AssemblyConnection,
): Connection {
  const id = assemblyConnectionId(deviceId, prefix, connection.id)
  if (connection.kind === 'wire') {
    return {
      id,
      kind: 'wire',
      parameters: { ...connection.parameters },
      a: expandEndpoint(deviceId, prefix, connection.a),
      b: expandEndpoint(deviceId, prefix, connection.b),
    }
  }
  return {
    id,
    kind: 'joint',
    parameters: { ...connection.parameters },
    a: expandAnchor(deviceId, prefix, connection.a),
    b: expandAnchor(deviceId, prefix, connection.b),
    joint: structuredClone(connection.joint),
  }
}

export function collectAssemblyConnections(
  deviceId: Id,
  parts: readonly ResolvedPart[],
  prefixFilter?: readonly string[],
): Connection[] {
  const result: Connection[] = []
  for (const part of parts) {
    if (prefixFilter !== undefined && !isPrefixPath(prefixFilter, part.path)) {
      continue
    }
    for (const connection of part.definition.assemblyConnections ?? []) {
      result.push(expandAssemblyConnection(deviceId, part.path, connection))
    }
  }
  return result
}
