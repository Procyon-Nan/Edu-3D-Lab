import type {
  Connection,
  DeviceDefinition,
  DeviceInstance,
  Endpoint,
  JointAnchor,
  JointSpec,
  Pose,
} from '@edu/contracts'

type AssemblyConnection = NonNullable<DeviceDefinition['assemblyConnections']>[number]

function prefixPath(prefix: string[], suffix: string[]): string[] {
  return [...prefix, ...suffix]
}

function expandEndpoint(
  deviceId: string,
  prefix: string[],
  endpoint: Omit<Endpoint, 'deviceId'>,
): Endpoint {
  return {
    deviceId,
    partPath: prefixPath(prefix, endpoint.partPath),
    portId: endpoint.portId,
  }
}

function expandAnchor(
  deviceId: string,
  prefix: string[],
  anchor: Omit<JointAnchor, 'deviceId'>,
): JointAnchor {
  const result: JointAnchor = {
    deviceId,
    partPath: prefixPath(prefix, anchor.partPath),
    local: anchor.local,
  }
  if (anchor.portId) {
    result.portId = anchor.portId
  }
  return result
}

function connectionIdForPath(instanceId: string, prefix: string[], localId: string): string {
  const suffix = prefix.length > 0 ? `${prefix.join('.')}.${localId}` : localId
  return `${instanceId}:${suffix}`
}

function expandConnection(
  instanceId: string,
  prefix: string[],
  connection: AssemblyConnection,
): Connection {
  if (connection.kind === 'wire') {
    return {
      id: connectionIdForPath(instanceId, prefix, connection.id),
      kind: 'wire',
      a: expandEndpoint(instanceId, prefix, connection.a),
      b: expandEndpoint(instanceId, prefix, connection.b),
      parameters: { ...connection.parameters },
    }
  }
  return {
    id: connectionIdForPath(instanceId, prefix, connection.id),
    kind: 'joint',
    a: expandAnchor(instanceId, prefix, connection.a),
    b: expandAnchor(instanceId, prefix, connection.b),
    joint: connection.joint,
    parameters: { ...connection.parameters },
  }
}

export function expandDeviceAssembly(
  instanceId: string,
  definition: DeviceDefinition,
  definitionsById: Record<string, DeviceDefinition>,
): Connection[] {
  const result: Connection[] = []

  function visit(current: DeviceDefinition, prefix: string[]): void {
    for (const connection of current.assemblyConnections ?? []) {
      result.push(expandConnection(instanceId, prefix, connection))
    }
    for (const part of current.parts) {
      const child = definitionsById[part.definition.assetId]
      if (!child) {
        throw new Error(`Unknown part definition ${part.definition.assetId}`)
      }
      visit(child, [...prefix, part.key])
    }
  }

  visit(definition, [])
  return result
}

export function sceneWire(
  id: string,
  a: Endpoint,
  b: Endpoint,
  parameters: Record<string, string | number | boolean> = {},
): Connection {
  return { id, kind: 'wire', a, b, parameters }
}

export interface PortAnchorInput {
  deviceId: string
  partPath?: string[]
  portId?: string
  local: Pose
}

export function sceneJoint(
  id: string,
  a: PortAnchorInput,
  b: PortAnchorInput,
  joint: JointSpec,
  parameters: Record<string, string | number | boolean> = {},
): Connection {
  const toAnchor = (input: PortAnchorInput): JointAnchor => {
    const anchor: JointAnchor = {
      deviceId: input.deviceId,
      partPath: input.partPath ?? [],
      local: input.local,
    }
    if (input.portId) {
      anchor.portId = input.portId
    }
    return anchor
  }
  return { id, kind: 'joint', a: toAnchor(a), b: toAnchor(b), joint, parameters }
}

export function endpoint(deviceId: string, portId: string, partPath: string[] = []): Endpoint {
  return { deviceId, partPath, portId }
}

export function deviceTransform(
  id: string,
  definition: DeviceDefinition,
  transform: Pose,
  parameters: Record<string, string | number | boolean> = {},
): DeviceInstance {
  return { id, definition: definition.ref, transform, parameters }
}
