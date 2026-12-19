import type {
  Id,
  MeasurementWindow,
  ProgramExcerpt,
  RunExcerpt,
  SceneExcerpt,
  Target,
  ToolCall,
} from '@edu/contracts'
import { hasDevice, ToolError } from './state'
import type { ToolSession } from './types'

type ToolCallOf<K extends ToolCall['tool']> = Extract<ToolCall, { tool: K }>

function anchorMatches(anchor: Target, target: Target): boolean {
  if (anchor.deviceId !== target.deviceId) {
    return false
  }
  if (anchor.partPath.length < target.partPath.length) {
    return false
  }
  for (let index = 0; index < target.partPath.length; index += 1) {
    if (anchor.partPath[index] !== target.partPath[index]) {
      return false
    }
  }
  if (target.portId !== undefined && anchor.portId !== target.portId) {
    return false
  }
  return true
}

export async function inspectScene(
  call: ToolCallOf<'scene.inspect'>,
  session: ToolSession,
): Promise<SceneExcerpt> {
  const design = session.engine.snapshot()
  const target = call.input.target
  if (target === undefined) {
    return { devices: design.devices, connections: design.connections }
  }
  if (!design.devices.some((device) => device.id === target.deviceId)) {
    throw new ToolError('TARGET_NOT_FOUND', `设备 "${target.deviceId}" 不存在`)
  }
  const connections = design.connections.filter(
    (connection) =>
      anchorMatches(connection.a, target) || anchorMatches(connection.b, target),
  )
  const deviceIds = new Set<Id>([target.deviceId])
  for (const connection of connections) {
    deviceIds.add(connection.a.deviceId)
    deviceIds.add(connection.b.deviceId)
  }
  const devices = design.devices.filter((device) => deviceIds.has(device.id))
  return { devices, connections }
}

export async function inspectRun(
  call: ToolCallOf<'run.inspect'>,
  session: ToolSession,
): Promise<RunExcerpt> {
  const summary = structuredClone(session.run.summary())
  const boardId = call.input.boardId
  if (boardId === undefined) {
    return summary
  }
  if (!hasDevice(session.engine, boardId)) {
    throw new ToolError('TARGET_NOT_FOUND', `设备 "${boardId}" 不存在`)
  }
  return {
    state: summary.state,
    runId: summary.runId,
    runEditSeq: summary.runEditSeq,
    channels: summary.channels.filter(
      (channel) => channel.target.deviceId === boardId,
    ),
    diagnostics: summary.diagnostics.filter(
      (diagnostic) =>
        diagnostic.target === undefined ||
        diagnostic.target.deviceId === boardId,
    ),
    logs: summary.logs.filter((log) => log.boardId === boardId),
  }
}

export async function readSignals(
  call: ToolCallOf<'signals.read'>,
  session: ToolSession,
): Promise<MeasurementWindow[]> {
  const { runId, channelIds, from, until } = call.input
  if (from > until) {
    throw new ToolError('INVALID_RANGE', '信号读取范围无效：from 不能大于 until')
  }
  const summary = session.run.summary()
  if (summary.runId === null) {
    throw new ToolError('RUN_NOT_FOUND', '当前没有可读取的运行记录')
  }
  if (summary.runId !== runId) {
    throw new ToolError(
      'RUN_ID_MISMATCH',
      `运行 "${runId}" 不是当前保留的运行 "${summary.runId}"`,
    )
  }
  const knownChannels = new Set(
    summary.channels.map((channel) => channel.channelId),
  )
  const requested: Id[] = []
  const requestedSet = new Set<Id>()
  for (const channelId of channelIds) {
    if (!knownChannels.has(channelId)) {
      throw new ToolError(
        'CHANNEL_NOT_FOUND',
        `运行 "${runId}" 中不存在通道 "${channelId}"`,
      )
    }
    if (!requestedSet.has(channelId)) {
      requestedSet.add(channelId)
      requested.push(channelId)
    }
  }
  if (requested.length === 0) {
    return []
  }
  const windows = await session.measurements.read(requested)
  const byChannel = new Map<Id, MeasurementWindow>()
  for (const window of windows) {
    if (window.runId !== runId) {
      throw new ToolError(
        'RUN_ID_MISMATCH',
        `测量窗口属于运行 "${window.runId}"，与请求 "${runId}" 不一致`,
      )
    }
    if (!requestedSet.has(window.channelId)) {
      continue
    }
    const filtered = window.samples.filter(
      (sample) => sample.time >= from && sample.time <= until,
    )
    byChannel.set(window.channelId, {
      runId: window.runId,
      channelId: window.channelId,
      unit: window.unit,
      samples: structuredClone(filtered),
      overwritten: window.overwritten,
    })
  }
  const result: MeasurementWindow[] = []
  for (const channelId of requested) {
    const window = byChannel.get(channelId)
    if (window !== undefined) {
      result.push(window)
    }
  }
  return result
}

export async function readProgram(
  call: ToolCallOf<'program.read'>,
  session: ToolSession,
): Promise<ProgramExcerpt> {
  const { boardId, language } = call.input
  const design = session.engine.snapshot()
  if (!design.devices.some((device) => device.id === boardId)) {
    throw new ToolError('TARGET_NOT_FOUND', `开发板设备 "${boardId}" 不存在`)
  }
  const program = design.programs.find((item) => item.boardId === boardId)
  if (program === undefined) {
    throw new ToolError('PROGRAM_NOT_FOUND', `开发板 "${boardId}" 尚未配置程序`)
  }
  if (language === 'blocks') {
    const source = program.sources.blocks
    if (source === undefined) {
      throw new ToolError(
        'PROGRAM_NOT_FOUND',
        `开发板 "${boardId}" 未提供 blocks 程序`,
      )
    }
    return { boardId, language: 'blocks', source: { ubp: source.ubp } }
  }
  if (language === 'micropython') {
    const source = program.sources.micropython
    if (source === undefined) {
      throw new ToolError(
        'PROGRAM_NOT_FOUND',
        `开发板 "${boardId}" 未提供 micropython 程序`,
      )
    }
    return {
      boardId,
      language: 'micropython',
      source: { entry: source.entry, files: { ...source.files } },
    }
  }
  const source = program.sources.arduino
  if (source === undefined) {
    throw new ToolError(
      'PROGRAM_NOT_FOUND',
      `开发板 "${boardId}" 未提供 arduino 程序`,
    )
  }
  return {
    boardId,
    language: 'arduino',
    source: { entry: source.entry, files: { ...source.files } },
  }
}

export async function highlightTarget(
  call: ToolCallOf<'view.highlight'>,
  session: ToolSession,
): Promise<null> {
  const target = call.input.target
  if (!hasDevice(session.engine, target.deviceId)) {
    throw new ToolError('TARGET_NOT_FOUND', `设备 "${target.deviceId}" 不存在`)
  }
  await session.view.highlight(structuredClone(target))
  return null
}
