import type {
  AssessmentSummary,
  AssetRef,
  DeviceDefinition,
  Diagnostic,
  ExperimentDesign,
  Id,
  Pose,
  ProjectView,
  RunFrame,
} from '@edu/contracts'
import { inverseTransformPoint } from '@edu/device-model'
import { createSimulation } from '@edu/simulation'

type PlanItem = NonNullable<ProjectView['assessmentPlan']>[number]

export interface AssessmentOptions {
  assignmentId: Id
  design: ExperimentDesign
  designDigest: string
  seconds: number
  plan: NonNullable<ProjectView['assessmentPlan']>
  definitions: () => DeviceDefinition[]
  resolveScenario: (ref: AssetRef) => Promise<ExperimentDesign>
  onProgress?: (text: string) => void
  signal?: AbortSignal
}

interface TrackGeometry {
  transform: Pose
  straightLength: number
  arcRadius: number
  lineWidth: number
  startX: number
  startZ: number
}

interface FrameRunResult {
  runId: Id
  results: Map<Id, TrackEvaluation>
  diagnostic?: Diagnostic
}

function refKey(ref: AssetRef): string {
  return JSON.stringify([ref.assetId, ref.version])
}

function numericParameter(
  definition: DeviceDefinition | undefined,
  key: string,
): number | undefined {
  const value = definition?.parameters[key]?.value
  return typeof value === 'number' && Number.isFinite(value) ? value : undefined
}

function findTrackGeometry(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
): TrackGeometry | null {
  const byKey = new Map(definitions.map((definition) => [refKey(definition.ref), definition]))
  for (const device of design.devices) {
    const definition = byKey.get(refKey(device.definition))
    const straightLength = numericParameter(definition, 'straightLengthM')
    const arcRadius = numericParameter(definition, 'arcRadiusM')
    const lineWidth = numericParameter(definition, 'lineWidthM')
    const startX = numericParameter(definition, 'startX')
    const startZ = numericParameter(definition, 'startZ')
    if (
      straightLength !== undefined &&
      arcRadius !== undefined &&
      lineWidth !== undefined &&
      startX !== undefined &&
      startZ !== undefined
    ) {
      return {
        transform: structuredClone(device.transform),
        straightLength,
        arcRadius,
        lineWidth,
        startX,
        startZ,
      }
    }
  }
  return null
}

function findDeviceDefinition(
  design: ExperimentDesign,
  definitions: readonly DeviceDefinition[],
  deviceId: Id,
): DeviceDefinition | undefined {
  const device = design.devices.find((item) => item.id === deviceId)
  if (device === undefined) return undefined
  return definitions.find(
    (definition) => refKey(definition.ref) === refKey(device.definition),
  )
}

function distanceToCenterline(x: number, z: number, track: TrackGeometry): number {
  const halfStraight = track.straightLength / 2
  if (Math.abs(x) <= halfStraight) {
    return Math.abs(Math.abs(z) - track.arcRadius)
  }
  const centerX = x > 0 ? halfStraight : -halfStraight
  return Math.abs(Math.hypot(x - centerX, z) - track.arcRadius)
}

interface TrackEvaluation {
  targetReached: boolean
  lapTime: number | null
  offTrackCount: number
}

function createLapCounter(track: TrackGeometry, sensorBaseline: number) {
  const threshold = (track.lineWidth + sensorBaseline) / 2
  const start = Math.atan2(track.startZ, track.startX)
  let previous = start
  let angle = 0
  let wasOffTrack = false
  const result: TrackEvaluation = { targetReached: false, lapTime: null, offTrackCount: 0 }

  function observe(pose: Pose, time: number): void {
    if (result.targetReached) return
    const [x, , z] = inverseTransformPoint(track.transform, pose.position)
    const offTrack = distanceToCenterline(x, z, track) > threshold
    if (offTrack && !wasOffTrack) result.offTrackCount++
    wasOffTrack = offTrack

    // 在赛道局部坐标中累加绕中心的有向转角，往返移动互相抵消。
    const current = Math.atan2(z, x)
    const delta = current - previous
    previous = current
    const last = angle
    angle += Math.atan2(Math.sin(delta), Math.cos(delta))
    const turn = 2 * Math.PI
    if (!offTrack && Math.floor(Math.abs(angle) / turn) > Math.floor(Math.abs(last) / turn)) {
      result.targetReached = true
      result.lapTime = time
    }
  }

  return { result, observe }
}

function abortError(): Error {
  const error = new Error('仿真测评已取消')
  error.name = 'AbortError'
  return error
}

function assertNotAborted(signal: AbortSignal | undefined): void {
  if (signal?.aborted) throw abortError()
}

function waitWithAbort<T>(
  promise: Promise<T>,
  signal: AbortSignal | undefined,
): Promise<T> {
  if (signal === undefined) return promise
  if (signal.aborted) return Promise.reject(abortError())
  return new Promise<T>((resolve, reject) => {
    const onAbort = (): void => {
      reject(abortError())
    }
    signal.addEventListener('abort', onAbort, { once: true })
    promise.then(
      (value) => {
        signal.removeEventListener('abort', onAbort)
        resolve(value)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

async function executeScenario(
  design: ExperimentDesign,
  definitions: DeviceDefinition[],
  items: PlanItem[],
  progressText: string,
  { seconds, signal, onProgress }: AssessmentOptions,
): Promise<FrameRunResult> {
  assertNotAborted(signal)
  const track = findTrackGeometry(design, definitions)
  const counters = new Map<Id, ReturnType<typeof createLapCounter>>()
  if (track) {
    for (const { measurement } of items) {
      const { deviceId } = measurement.object
      if (counters.has(deviceId)) continue
      const robot = findDeviceDefinition(design, definitions, deviceId)
      const baseline = numericParameter(robot, 'sensorBaselineM')
      if (baseline !== undefined) counters.set(deviceId, createLapCounter(track, baseline))
    }
  }
  if (counters.size === 0) throw new Error('循迹测评需要赛道和带循迹传感器的机器人')

  const simulation = createSimulation({ editSeq: 0 })
  const results = new Map<Id, TrackEvaluation>()
  let diagnostic: Diagnostic | undefined
  let elapsed = -1

  function observe(frame: RunFrame): boolean {
    for (const { target, pose } of frame.poses) {
      if (target.partPath.length > 0) continue
      const counter = counters.get(target.deviceId)
      if (!counter) continue
      counter.observe(pose, frame.time)
      results.set(target.deviceId, counter.result)
    }
    const current = Math.floor(frame.time)
    if (current !== elapsed) {
      elapsed = current
      onProgress?.(`${progressText} · ${elapsed} / ${seconds} 秒`)
    }
    if (frame.time >= seconds) return true
    if (results.size !== counters.size) return false
    return [...results.values()].every((result) => result.targetReached)
  }

  onProgress?.(progressText)
  let unsubscribe: (() => void) | undefined
  try {
    const ready = await waitWithAbort(simulation.prepare(design, definitions), signal)
    if (ready.state !== 'ready') throw new Error('仿真测评准备失败')
    assertNotAborted(signal)
    const completion = new Promise<Id>((resolve, reject) => {
      unsubscribe = simulation.subscribe((event) => {
        if (event.kind === 'diagnostic') diagnostic = event.value
        if (event.kind === 'state' && event.value.state === 'failed') {
          reject(new Error(diagnostic?.message ?? '仿真测评中断'))
        }
        if (event.kind === 'frame' && observe(event.value)) resolve(event.value.runId)
      })
      simulation.control('start').then((ack) => {
        if (ack.state !== 'running') reject(new Error('仿真测评启动失败'))
      }, reject)
    })
    const runId = await waitWithAbort(completion, signal)
    return { runId, results, ...(diagnostic && { diagnostic }) }
  } finally {
    unsubscribe?.()
    await simulation.dispose()
  }
}

function measurementFor(
  item: PlanItem,
  evaluation: TrackEvaluation | null,
  runId: Id,
  diagnostic: Diagnostic | undefined,
): AssessmentSummary['measurements'][number] {
  const { criterionId, measurement } = item
  if (evaluation === null) {
    return {
      criterionId,
      valid: false,
      diagnosticId: diagnostic?.id ?? `assessment-missing-source:${measurement.metricId}:${runId}`,
    }
  }
  switch (measurement.metricId) {
    case 'target-reached':
      return { criterionId, valid: true, value: evaluation.targetReached, unit: 'boolean' }
    case 'lap-time':
      if (evaluation.lapTime === null) {
        return {
          criterionId,
          valid: false,
          diagnosticId: `assessment-no-lap:${runId}`,
        }
      }
      return { criterionId, valid: true, value: evaluation.lapTime, unit: 's' }
    case 'off-track-count':
      return {
        criterionId,
        valid: true,
        value: evaluation.offTrackCount,
        unit: 'count',
      }
    default:
      return {
        criterionId,
        valid: false,
        diagnosticId: `assessment-unsupported-metric:${measurement.metricId}`,
      }
  }
}

export type AssessmentResult = Omit<AssessmentSummary, 'source'>

export async function runAssessment(options: AssessmentOptions): Promise<AssessmentResult> {
  const measurements: AssessmentSummary['measurements'] = []
  const groups = new Map<string, { ref: AssetRef; items: PlanItem[] }>()
  for (const item of options.plan) {
    const key = refKey(item.scenario)
    const existing = groups.get(key)
    if (existing !== undefined) {
      existing.items.push(item)
    } else {
      groups.set(key, { ref: item.scenario, items: [item] })
    }
  }

  let groupIndex = 0
  for (const group of groups.values()) {
    assertNotAborted(options.signal)
    groupIndex += 1
    try {
      const scenario = await waitWithAbort(
        options.resolveScenario(group.ref),
        options.signal,
      )
      assertNotAborted(options.signal)
      const runDesign = structuredClone(options.design)
      runDesign.initial = structuredClone(scenario.initial)
      const definitions = [...options.definitions()]
      const run = await executeScenario(
        runDesign,
        definitions,
        group.items,
        `正在运行循迹测评（${groupIndex}/${groups.size}）`,
        options,
      )
      for (const item of group.items) {
        const evaluation = run.results.get(item.measurement.object.deviceId) ?? null
        measurements.push(measurementFor(item, evaluation, run.runId, run.diagnostic))
      }
    } catch {
      if (options.signal?.aborted) throw abortError()
      for (const item of group.items) {
        measurements.push({
          criterionId: item.criterionId,
          valid: false,
          diagnosticId: `assessment-run-failed:${item.criterionId}:${groupIndex}`,
        })
      }
    }
  }

  const planOrder = new Map(
    options.plan.map((item, index) => [item.criterionId, index]),
  )
  measurements.sort(
    (a, b) =>
      planOrder.get(a.criterionId)! - planOrder.get(b.criterionId)!,
  )
  return {
    assignmentId: options.assignmentId,
    designDigest: options.designDigest,
    measurements,
  }
}
