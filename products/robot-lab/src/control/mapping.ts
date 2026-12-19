import type {
  AssetRef,
  BoardProgram,
  DeviceDefinition,
  Endpoint,
  ExperimentDesign,
  Id,
  JointSpec,
  Language,
  MountSpec,
  ParametersMap,
  PortSpec,
  Pose,
  Target,
  Vec3,
} from '@edu/contracts'
import {
  classifyDefinition,
  definitionLabel,
  displayPartKey,
  definitionRefKey,
  type PartCategory,
} from '../catalog'
import {
  composePose,
  definitionKey,
  findResolvedDevice,
  findResolvedPart,
  invertPose,
  isPrefixPath,
  resolveAssembly,
  transformPoint,
  type ResolvedAssemblyDevice,
  type ResolvedAssemblyPart,
} from '../assembly'
import { detectRobotDevice } from '../experiments/observation'

export interface EndpointRef {
  deviceId: Id
  partPath: string[]
  portId: string
  partLabel: string
  definition: DeviceDefinition
  port: PortSpec
}

export interface WireLink {
  connectionId: Id
  self: EndpointRef
  peer: EndpointRef
  parameters: ParametersMap
}

type MotorPinRole = 'pwm' | 'in1' | 'in2' | 'enable' | 'other'

export interface MotorPinMap {
  role: MotorPinRole
  roleLabel: string
  driverPortId: string
  links: WireLink[]
  controller: Target | null
  controllerPortId: string | null
  controllerPartLabel: string | null
  connected: boolean
}

export interface MotorOutputMap {
  motorPortId: string
  driverPortId: string
  driverTarget: Target
  driverPartLabel: string
  wireId: Id
}

export interface MotorMap {
  target: Target
  label: string
  definition: DeviceDefinition
  parameters: ParametersMap
  terminals: { portId: string; links: WireLink[] }[]
  outputs: MotorOutputMap[]
  driverTarget: Target | null
  driverLabel: string | null
  driverDefinition: DeviceDefinition | null
  channelLetter: string | null
  pins: MotorPinMap[]
  wheel: { target: Target; label: string; jointId: Id; jointKind: JointSpec['kind'] } | null
  missing: string[]
}

export interface ProbePortMap {
  portId: string
  direction: PortSpec['direction']
  links: WireLink[]
  controllerTarget: Target | null
  controllerPortId: string | null
  controllerPartLabel: string | null
}

export interface ProbeOutputLink {
  portId: string
  controllerTarget: Target
  controllerPortId: string
  controllerPartLabel: string
  wireId: Id
  pinLabel: string
}

export interface ProbeMap {
  target: Target
  label: string
  definition: DeviceDefinition
  parameters: ParametersMap
  localPose: Pose
  worldPose: Pose
  positionInDevice: Vec3
  mount: { portId: string; mount: MountSpec } | null
  ports: ProbePortMap[]
  outputLinks: ProbeOutputLink[]
  missing: string[]
}

export interface ControllerPinMap {
  portId: string
  port: PortSpec
  links: WireLink[]
  roles: string[]
}

export interface ProgramSummary {
  boardId: Id
  language: Language
  entry: string
  files: string[]
}

export interface ControllerMap {
  target: Target
  label: string
  definition: DeviceDefinition
  parameters: ParametersMap
  pins: ControllerPinMap[]
  totalElectricalPorts: number
  program: ProgramSummary | null
}

export interface RobotControlMap {
  robotDeviceId: Id | null
  motors: MotorMap[]
  probes: ProbeMap[]
  controllers: ControllerMap[]
  wireCount: number
  jointCount: number
}

interface PortEntry {
  endpoint: EndpointRef
  category: PartCategory
  part: ResolvedAssemblyPart
  device: ResolvedAssemblyDevice
}

interface DriverPortParse {
  kind: 'pwm' | 'in1' | 'in2' | 'enable' | 'output' | 'other'
  channel: string | null
  digit: string | null
}

function endpointKey(deviceId: Id, partPath: readonly string[], portId: string): string {
  return JSON.stringify([deviceId, partPath, portId])
}

function targetFromEndpoint(deviceId: Id, partPath: readonly string[]): Target {
  return { deviceId, partPath: [...partPath] }
}

function partLabel(part: ResolvedAssemblyPart): string {
  if (part.path.length === 0) return definitionLabel(part.definition)
  const key = part.path[part.path.length - 1]
  return key === undefined ? definitionLabel(part.definition) : displayPartKey(key)
}

export function formatPartPath(partPath: readonly string[]): string {
  if (partPath.length === 0) return '整机'
  return partPath.map((segment) => displayPartKey(segment)).join(' › ')
}

export function formatEndpoint(endpoint: { deviceId: Id; partPath: readonly string[]; portId: string }): string {
  const path = endpoint.partPath.length > 0
    ? ` › ${formatPartPath(endpoint.partPath)}`
    : ''
  return `${endpoint.deviceId}${path}.${endpoint.portId}`
}

export function pinChannelLabel(portId: string): string {
  const ioMatch = /^IO(\d+)$/i.exec(portId)
  if (ioMatch !== null) return `GPIO${ioMatch[1]}`
  const gpioMatch = /^GPIO(\d+)$/i.exec(portId)
  if (gpioMatch !== null) return `GPIO${gpioMatch[1]}`
  return portId
}

function parseDriverPort(portId: string): DriverPortParse {
  const upper = portId.toUpperCase()
  if (upper === 'STBY' || upper === 'EN' || upper.endsWith('_EN')) {
    return { kind: 'enable', channel: null, digit: null }
  }
  let match = /^PWM([A-Z])$/.exec(upper)
  if (match !== null) {
    return { kind: 'pwm', channel: match[1] ?? null, digit: null }
  }
  match = /^([A-Z])?IN(\d)$/.exec(upper)
  if (match !== null) {
    return {
      kind: match[2] === '1' ? 'in1' : 'in2',
      channel: match[1] ?? null,
      digit: match[2] ?? null,
    }
  }
  match = /^([A-Z])O(\d)$/.exec(upper)
  if (match !== null) {
    return { kind: 'output', channel: match[1] ?? null, digit: match[2] ?? null }
  }
  match = /^OUT([A-Z])?(\d)$/.exec(upper)
  if (match !== null) {
    return { kind: 'output', channel: match[1] ?? null, digit: match[2] ?? null }
  }
  return { kind: 'other', channel: null, digit: null }
}

function motorPinRoleLabel(parsed: DriverPortParse, portId: string): string {
  switch (parsed.kind) {
    case 'pwm':
      return 'PWM 调速'
    case 'in1':
      return `方向 IN${parsed.digit ?? '1'}`
    case 'in2':
      return `方向 IN${parsed.digit ?? '2'}`
    case 'enable':
      return `使能 ${portId}`
    default:
      return portId
  }
}

function describeProgram(program: BoardProgram | undefined): ProgramSummary | null {
  if (program === undefined) return null
  if (program.activeLanguage === 'blocks') {
    return {
      boardId: program.boardId,
      language: 'blocks',
      entry: 'blocks.ubp',
      files: program.sources.blocks === undefined ? [] : ['blocks.ubp'],
    }
  }
  const text =
    program.activeLanguage === 'micropython'
      ? program.sources.micropython
      : program.sources.arduino
  if (text === undefined) {
    return {
      boardId: program.boardId,
      language: program.activeLanguage,
      entry: '',
      files: [],
    }
  }
  return {
    boardId: program.boardId,
    language: program.activeLanguage,
    entry: text.entry,
    files: Object.keys(text.files),
  }
}

function collectPortEntries(
  devices: readonly ResolvedAssemblyDevice[],
): Map<string, PortEntry> {
  const entries = new Map<string, PortEntry>()
  for (const device of devices) {
    for (const part of device.parts) {
      const category = classifyDefinition(part.definition)
      for (const port of part.definition.ports) {
        const endpoint: EndpointRef = {
          deviceId: device.instance.id,
          partPath: [...part.path],
          portId: port.id,
          partLabel: partLabel(part),
          definition: part.definition,
          port,
        }
        entries.set(
          endpointKey(device.instance.id, part.path, port.id),
          { endpoint, category, part, device },
        )
      }
    }
  }
  return entries
}

function buildWireLinks(
  design: ExperimentDesign,
  entries: ReadonlyMap<string, PortEntry>,
): Map<string, WireLink[]> {
  const result = new Map<string, WireLink[]>()
  const push = (key: string, link: WireLink): void => {
    const list = result.get(key)
    if (list === undefined) {
      result.set(key, [link])
    } else {
      list.push(link)
    }
  }
  for (const connection of design.connections) {
    if (connection.kind !== 'wire') continue
    const aKey = endpointKey(connection.a.deviceId, connection.a.partPath, connection.a.portId)
    const bKey = endpointKey(connection.b.deviceId, connection.b.partPath, connection.b.portId)
    const a = entries.get(aKey)
    const b = entries.get(bKey)
    if (a === undefined || b === undefined) {
      throw new Error(`导线 ${connection.id} 引用了不存在的端口`)
    }
    push(aKey, {
      connectionId: connection.id,
      self: a.endpoint,
      peer: b.endpoint,
      parameters: { ...connection.parameters },
    })
    push(bKey, {
      connectionId: connection.id,
      self: b.endpoint,
      peer: a.endpoint,
      parameters: { ...connection.parameters },
    })
  }
  return result
}

function linkCategory(
  link: WireLink,
  entries: ReadonlyMap<string, PortEntry>,
): PartCategory | null {
  return entries.get(endpointKey(
    link.peer.deviceId,
    link.peer.partPath,
    link.peer.portId,
  ))?.category ?? null
}

function buildMotorMap(
  part: ResolvedAssemblyPart,
  device: ResolvedAssemblyDevice,
  entries: ReadonlyMap<string, PortEntry>,
  wires: ReadonlyMap<string, WireLink[]>,
  design: ExperimentDesign,
  devices: readonly ResolvedAssemblyDevice[],
): MotorMap {
  const target: Target = {
    deviceId: device.instance.id,
    partPath: [...part.path],
  }
  const label = partLabel(part)
  const electricalPorts = part.definition.ports.filter((port) => port.kind === 'electrical')
  const terminals = electricalPorts.map((port) => ({
    portId: port.id,
    links: [...(wires.get(endpointKey(device.instance.id, part.path, port.id)) ?? [])],
  }))
  const missing: string[] = []

  const outputs: MotorOutputMap[] = []
  for (const terminal of terminals) {
    if (terminal.links.length === 0) {
      missing.push(`${terminal.portId} 未接线`)
    }
    for (const link of terminal.links) {
      const peerEntry = entries.get(
        endpointKey(link.peer.deviceId, link.peer.partPath, link.peer.portId),
      )
      if (peerEntry === undefined) continue
      if (peerEntry.category !== 'driver') continue
      outputs.push({
        motorPortId: terminal.portId,
        driverPortId: link.peer.portId,
        driverTarget: targetFromEndpoint(link.peer.deviceId, link.peer.partPath),
        driverPartLabel: link.peer.partLabel,
        wireId: link.connectionId,
      })
    }
  }

  const firstOutput = outputs[0]
  const driverTarget = firstOutput?.driverTarget ?? null
  const driverDefinition =
    driverTarget === null
      ? null
      : entries.get(
          endpointKey(driverTarget.deviceId, driverTarget.partPath, firstOutput?.driverPortId ?? ''),
        )?.endpoint.definition ?? null
  const driverLabel = firstOutput?.driverPartLabel ?? null

  let channelLetter: string | null = null
  for (const output of outputs) {
    const parsed = parseDriverPort(output.driverPortId)
    if (parsed.kind === 'output' && parsed.channel !== null) {
      channelLetter = parsed.channel
      break
    }
  }
  if (outputs.length === 0) {
    missing.push('未连接到电机驱动模块')
  }

  const pins: MotorPinMap[] = []
  if (driverTarget !== null) {
    const driverDevice = findResolvedDevice(devices, driverTarget.deviceId)
    const driverPart =
      driverDevice === undefined
        ? undefined
        : findResolvedPart(driverDevice, driverTarget.partPath)
    const driverDef = driverPart?.definition ?? null
    if (driverDef !== null) {
      const driverPorts = driverDef.ports.filter((port) => port.kind === 'electrical')
      for (const port of driverPorts) {
        const parsed = parseDriverPort(port.id)
        if (parsed.kind === 'output' || parsed.kind === 'other') continue
        const relevant =
          parsed.kind === 'enable' ||
          (channelLetter !== null && parsed.channel === channelLetter)
        if (!relevant) continue
        const key = endpointKey(driverTarget.deviceId, driverTarget.partPath, port.id)
        const links = [...(wires.get(key) ?? [])]
        let controllerLink: WireLink | null = null
        for (const link of links) {
          if (linkCategory(link, entries) === 'controller') {
            controllerLink = link
            break
          }
        }
        const pin: MotorPinMap = {
          role: parsed.kind === 'pwm' || parsed.kind === 'in1' || parsed.kind === 'in2' || parsed.kind === 'enable'
            ? parsed.kind
            : 'other',
          roleLabel: motorPinRoleLabel(parsed, port.id),
          driverPortId: port.id,
          links,
          controller: null,
          controllerPortId: null,
          controllerPartLabel: null,
          connected: controllerLink !== null,
        }
        if (controllerLink !== null) {
          pin.controller = targetFromEndpoint(
            controllerLink.peer.deviceId,
            controllerLink.peer.partPath,
          )
          pin.controllerPortId = controllerLink.peer.portId
          pin.controllerPartLabel = controllerLink.peer.partLabel
        } else {
          missing.push(`驱动端 ${port.id} 未连接控制板`)
        }
        pins.push(pin)
      }
    }
  }

  let wheel: MotorMap['wheel'] = null
  for (const connection of design.connections) {
    if (connection.kind !== 'joint') continue
    const aIn = connection.a.deviceId === target.deviceId && isPrefixPath(target.partPath, connection.a.partPath)
      && connection.a.partPath.length === target.partPath.length
    const bIn = connection.b.deviceId === target.deviceId && isPrefixPath(target.partPath, connection.b.partPath)
      && connection.b.partPath.length === target.partPath.length
    if (aIn === bIn) continue
    const other = aIn ? connection.b : connection.a
    const otherDevice = findResolvedDevice(devices, other.deviceId)
    if (otherDevice === undefined) continue
    const otherPart = findResolvedPart(otherDevice, other.partPath)
    if (otherPart === undefined) continue
    if (classifyDefinition(otherPart.definition) !== 'wheel') continue
    wheel = {
      target: targetFromEndpoint(other.deviceId, other.partPath),
      label: partLabel(otherPart),
      jointId: connection.id,
      jointKind: connection.joint.kind,
    }
    break
  }

  return {
    target,
    label,
    definition: part.definition,
    parameters: { ...part.parameters },
    terminals,
    outputs,
    driverTarget,
    driverLabel,
    driverDefinition,
    channelLetter,
    pins,
    wheel,
    missing,
  }
}

function buildProbeMap(
  part: ResolvedAssemblyPart,
  device: ResolvedAssemblyDevice,
  entries: ReadonlyMap<string, PortEntry>,
  wires: ReadonlyMap<string, WireLink[]>,
): ProbeMap {
  const target: Target = {
    deviceId: device.instance.id,
    partPath: [...part.path],
  }
  const electricalPorts = part.definition.ports.filter((port) => port.kind === 'electrical')
  const ports: ProbePortMap[] = []
  const outputLinks: ProbeOutputLink[] = []
  const missing: string[] = []

  for (const port of electricalPorts) {
    const links = [...(wires.get(endpointKey(device.instance.id, part.path, port.id)) ?? [])]
    const portMap: ProbePortMap = {
      portId: port.id,
      direction: port.direction,
      links,
      controllerTarget: null,
      controllerPortId: null,
      controllerPartLabel: null,
    }
    let controllerLink: WireLink | null = null
    for (const link of links) {
      if (linkCategory(link, entries) === 'controller') {
        if (controllerLink === null) controllerLink = link
        const upper = port.id.toUpperCase()
        const isOutput =
          port.direction === 'out' ||
          upper === 'AO' ||
          upper === 'DO' ||
          upper === 'OUT' ||
          upper === 'SIGNAL'
        if (isOutput) {
          outputLinks.push({
            portId: port.id,
            controllerTarget: targetFromEndpoint(link.peer.deviceId, link.peer.partPath),
            controllerPortId: link.peer.portId,
            controllerPartLabel: link.peer.partLabel,
            wireId: link.connectionId,
            pinLabel: pinChannelLabel(link.peer.portId),
          })
        }
      }
    }
    if (controllerLink !== null) {
      portMap.controllerTarget = targetFromEndpoint(
        controllerLink.peer.deviceId,
        controllerLink.peer.partPath,
      )
      portMap.controllerPortId = controllerLink.peer.portId
      portMap.controllerPartLabel = controllerLink.peer.partLabel
    }
    ports.push(portMap)
  }

  if (outputLinks.length === 0) {
    missing.push('探头输出未连接控制板')
  }

  const mountPort = part.definition.ports.find(
    (port): port is Extract<PortSpec, { kind: 'mechanical' }> =>
      port.kind === 'mechanical' && port.id === 'mount' && port.mount !== undefined,
  ) ?? part.definition.ports.find(
    (port): port is Extract<PortSpec, { kind: 'mechanical' }> =>
      port.kind === 'mechanical' && port.mount !== undefined,
  )
  const mount =
    mountPort?.mount === undefined
      ? null
      : { portId: mountPort.id, mount: structuredClone(mountPort.mount) }

  const rootInverse = invertPose(device.instance.transform)
  const positionInDevice = transformPoint(rootInverse, part.world.position)

  return {
    target,
    label: partLabel(part),
    definition: part.definition,
    parameters: { ...part.parameters },
    localPose: structuredClone(part.local),
    worldPose: structuredClone(part.world),
    positionInDevice,
    mount,
    ports,
    outputLinks,
    missing,
  }
}

function buildControllerMap(
  part: ResolvedAssemblyPart,
  device: ResolvedAssemblyDevice,
  entries: ReadonlyMap<string, PortEntry>,
  wires: ReadonlyMap<string, WireLink[]>,
  design: ExperimentDesign,
): ControllerMap {
  const target: Target = {
    deviceId: device.instance.id,
    partPath: [...part.path],
  }
  const electricalPorts = part.definition.ports.filter((port) => port.kind === 'electrical')
  const pins: ControllerPinMap[] = []
  for (const port of electricalPorts) {
    const links = [...(wires.get(endpointKey(device.instance.id, part.path, port.id)) ?? [])]
    if (links.length === 0) continue
    const roles: string[] = []
    for (const link of links) {
      const peerEntry = entries.get(
        endpointKey(link.peer.deviceId, link.peer.partPath, link.peer.portId),
      )
      const peerCategory = peerEntry?.category ?? null
      let role = `${formatEndpoint(link.peer)}`
      if (peerCategory === 'driver') {
        const parsed = parseDriverPort(link.peer.portId)
        role = `${motorPinRoleLabel(parsed, link.peer.portId)} ← ${link.peer.partLabel}.${link.peer.portId}`
      } else if (peerCategory === 'sensor') {
        role = `探头 ${link.peer.partLabel}.${link.peer.portId}`
      } else if (peerCategory === 'power') {
        role = `电源 ${link.peer.partLabel}.${link.peer.portId}`
      } else if (peerCategory === 'controller') {
        role = `控制板 ${link.peer.partLabel}.${link.peer.portId}`
      }
      if (!roles.includes(role)) roles.push(role)
    }
    pins.push({ portId: port.id, port, links, roles })
  }
  const program = describeProgram(
    design.programs.find((item) => item.boardId === device.instance.id),
  )
  return {
    target,
    label: partLabel(part),
    definition: part.definition,
    parameters: { ...part.parameters },
    pins,
    totalElectricalPorts: electricalPorts.length,
    program,
  }
}

export function buildControlMap(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
): RobotControlMap {
  const devices = resolveAssembly(design, definitions)
  const entries = collectPortEntries(devices)
  const wires = buildWireLinks(design, entries)
  const robot = detectRobotDevice(devices)

  const motors: MotorMap[] = []
  const probes: ProbeMap[] = []
  const controllers: ControllerMap[] = []

  for (const device of devices) {
    for (const part of device.parts) {
      const category = classifyDefinition(part.definition)
      if (category === 'motor') {
        motors.push(buildMotorMap(part, device, entries, wires, design, devices))
      } else if (category === 'sensor') {
        probes.push(buildProbeMap(part, device, entries, wires))
      } else if (category === 'controller') {
        controllers.push(buildControllerMap(part, device, entries, wires, design))
      }
    }
  }

  probes.sort((a, b) => {
    if (a.target.deviceId === b.target.deviceId) {
      const ax = a.positionInDevice[0]
      const bx = b.positionInDevice[0]
      if (ax !== bx) return ax - bx
    }
    return a.target.partPath.join('.').localeCompare(b.target.partPath.join('.'))
  })

  let wireCount = 0
  let jointCount = 0
  for (const connection of design.connections) {
    if (connection.kind === 'wire') wireCount += 1
    else jointCount += 1
  }

  return {
    robotDeviceId: robot?.instance.id ?? null,
    motors,
    probes,
    controllers,
    wireCount,
    jointCount,
  }
}

export function deviceDefinitionById(
  definitions: readonly DeviceDefinition[],
  ref: AssetRef,
): DeviceDefinition | undefined {
  const key = definitionKey(ref)
  return definitions.find((definition) => definitionKey(definition.ref) === key)
}

export function endpointFromParts(
  deviceId: Id,
  partPath: readonly string[],
  portId: string,
): Endpoint {
  return { deviceId, partPath: [...partPath], portId }
}

export function describeWire(connection: Extract<ExperimentDesign['connections'][number], { kind: 'wire' }>): string {
  return `${formatEndpoint(connection.a)} → ${formatEndpoint(connection.b)}`
}

export function connectionTouchesPath(
  connection: ExperimentDesign['connections'][number],
  deviceId: Id,
  partPath: readonly string[],
): boolean {
  const aTouches = connection.a.deviceId === deviceId && isPrefixPath(partPath, connection.a.partPath)
  const bTouches = connection.b.deviceId === deviceId && isPrefixPath(partPath, connection.b.partPath)
  return aTouches || bTouches
}

export function jointLocalAxis(pose: Pose): Vec3 {
  const rotation = pose.rotation
  const rotated = composePose({ position: [0, 0, 0], rotation }, { position: [0, 0, 1], rotation: [0, 0, 0, 1] })
  return [rotated.position[0], rotated.position[1], rotated.position[2]]
}

export function definitionRefLabel(ref: AssetRef): string {
  return `${ref.assetId}@${ref.version}`
}

export { definitionRefKey }
