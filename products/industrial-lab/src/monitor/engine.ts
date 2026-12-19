import type {
  Diagnostic,
  ExperimentDesign,
  Id,
  Reading,
  RunAck,
  RunFrame,
  RunState,
  Vec3,
} from '@edu/contracts'
import { distanceVec3, inverseTransformPoint } from '../shared/geometry'
import type { ResolvedBin, ResolvedProcessPlan } from '../process/plan'

export type MaterialStage =
  | 'waiting'
  | 'conveying'
  | 'detected'
  | 'carrying'
  | 'placed'
  | 'misplaced'

export const MATERIAL_STAGE_LABELS: Readonly<Record<MaterialStage, string>> = {
  waiting: '待料',
  conveying: '输送中',
  detected: '检测区',
  carrying: '抓取搬运',
  placed: '已分拣',
  misplaced: '错放',
}

export type MonitorEventKind =
  | 'start'
  | 'stop'
  | 'enter'
  | 'leave'
  | 'grasp'
  | 'release'
  | 'place'
  | 'misplace'

export interface MonitorEvent {
  id: number
  time: number
  kind: MonitorEventKind
  materialId: Id | null
  text: string
}

export interface MonitorCounts {
  entered: number
  grasped: number
  placed: number
  misplaced: number
}

export interface MaterialMonitorState {
  deviceId: Id
  color: string
  sizeM: number
  stage: MaterialStage
  startPosition: Vec3
  position: Vec3 | null
  poseTime: number | null
  enteredCount: number
  graspedCount: number
  placedCount: number
  misplacedCount: number
  inDetectionZone: boolean
  binId: Id | null
  graspArmId: Id | null
  lastEventTime: number | null
}

export interface MonitorSnapshot {
  runId: Id | null
  runState: RunState
  active: boolean
  tick: number
  time: number
  lastFrameTime: number | null
  counts: MonitorCounts
  materials: MaterialMonitorState[]
  events: MonitorEvent[]
  signals: readonly Reading[]
  lastDiagnostic: string | null
  notice: string | null
}

export interface MonitorSnapshotSource {
  snapshot(): MonitorSnapshot
}

/** 工业分拣统计通道；供测评、导出与调度测量对接。 */
export const INDUSTRIAL_STATISTIC_CHANNELS = {
  entered: 'industrial.stat.entered',
  grasped: 'industrial.stat.grasped',
  placed: 'industrial.stat.placed',
  misplaced: 'industrial.stat.misplaced',
} as const

export type IndustrialStatisticKey = keyof typeof INDUSTRIAL_STATISTIC_CHANNELS

export interface IndustrialStatisticReading {
  channelId: Id
  value: number
  unit: 'count'
}

export function statisticReadings(snapshot: MonitorSnapshot): IndustrialStatisticReading[] {
  const keys: IndustrialStatisticKey[] = ['entered', 'grasped', 'placed', 'misplaced']
  return keys.map((key) => ({
    channelId: INDUSTRIAL_STATISTIC_CHANNELS[key],
    value: snapshot.counts[key],
    unit: 'count',
  }))
}

const TOLERANCE = 1e-6
const EVENT_LIMIT = 60
const CONVEYOR_LIFT_MARGIN_M = 0.08
const MOVING_EPSILON_M = 0.005
const SORTING_HELD_CHANNEL_PREFIX = 'industrial-sorting:held:'

function zeroCounts(): MonitorCounts {
  return { entered: 0, grasped: 0, placed: 0, misplaced: 0 }
}

function cloneCounts(counts: MonitorCounts): MonitorCounts {
  return { ...counts }
}

function cloneMaterial(material: MaterialMonitorState): MaterialMonitorState {
  return {
    ...material,
    startPosition: [
      material.startPosition[0],
      material.startPosition[1],
      material.startPosition[2],
    ],
    position:
      material.position === null
        ? null
        : [material.position[0], material.position[1], material.position[2]],
  }
}

function findRootPose(frame: RunFrame, deviceId: Id): Vec3 | null {
  for (const body of frame.poses) {
    if (body.target.deviceId === deviceId && body.target.partPath.length === 0) {
      return [
        body.pose.position[0],
        body.pose.position[1],
        body.pose.position[2],
      ]
    }
  }
  return null
}

function samePath(a: readonly string[], b: readonly string[]): boolean {
  if (a.length !== b.length) return false
  return a.every((segment, index) => segment === b[index])
}

function pointInBox(
  pose: { position: Vec3; rotation: [number, number, number, number] },
  point: Vec3,
  min: Vec3,
  max: Vec3,
): boolean {
  const local = inverseTransformPoint(pose, point)
  return (
    local[0] >= min[0] - TOLERANCE &&
    local[0] <= max[0] + TOLERANCE &&
    local[1] >= min[1] - TOLERANCE &&
    local[1] <= max[1] + TOLERANCE &&
    local[2] >= min[2] - TOLERANCE &&
    local[2] <= max[2] + TOLERANCE
  )
}

export class IndustrialMonitorTracker implements MonitorSnapshotSource {
  private plan: ResolvedProcessPlan | null = null
  private design: ExperimentDesign | null = null
  private readonly state: MonitorSnapshot
  private readonly graspRelations = new Map<Id, Id>()
  private readonly inGripper = new Map<Id, boolean>()
  private eventSeq = 0
  private runActive = false
  private readonly endedRunIds = new Set<Id>()

  constructor() {
    this.state = {
      runId: null,
      runState: 'idle',
      active: false,
      tick: 0,
      time: 0,
      lastFrameTime: null,
      counts: zeroCounts(),
      materials: [],
      events: [],
      signals: [],
      lastDiagnostic: null,
      notice: null,
    }
  }

  configure(plan: ResolvedProcessPlan, design: ExperimentDesign): void {
    this.plan = plan
    this.design = design
    if (this.runActive) return
    this.rebuildMaterials()
    this.state.events = []
    this.state.counts = zeroCounts()
    this.state.signals = []
    this.state.lastFrameTime = null
    this.state.lastDiagnostic = null
    this.graspRelations.clear()
    this.inGripper.clear()
  }

  private rebuildMaterials(): void {
    const plan = this.plan
    if (plan === null) {
      this.state.materials = []
      return
    }
    const existing = new Map(this.state.materials.map((item) => [item.deviceId, item]))
    this.state.materials = plan.materials.map((material) => {
      const previous = existing.get(material.device.id)
      const start: Vec3 = [
        material.device.transform.position[0],
        material.device.transform.position[1],
        material.device.transform.position[2],
      ]
      if (previous !== undefined && previous.color === material.color) {
        return {
          ...cloneMaterial(previous),
          sizeM: material.sizeM,
          startPosition: start,
        }
      }
      return {
        deviceId: material.device.id,
        color: material.color,
        sizeM: material.sizeM,
        stage: 'waiting',
        startPosition: start,
        position: null,
        poseTime: null,
        enteredCount: 0,
        graspedCount: 0,
        placedCount: 0,
        misplacedCount: 0,
        inDetectionZone: false,
        binId: null,
        graspArmId: null,
        lastEventTime: null,
      }
    })
  }

  private clearRuntime(notice: string | null, runState: RunState): void {
    this.graspRelations.clear()
    this.inGripper.clear()
    this.state.active = false
    this.state.counts = zeroCounts()
    this.state.events = []
    this.state.signals = []
    this.state.lastFrameTime = null
    this.state.lastDiagnostic = null
    this.state.notice = notice
    this.state.runState = runState
    const plan = this.plan
    if (plan === null) {
      this.state.materials = []
      return
    }
    this.state.materials = plan.materials.map((material) => ({
      deviceId: material.device.id,
      color: material.color,
      sizeM: material.sizeM,
      stage: 'waiting',
      startPosition: [
        material.device.transform.position[0],
        material.device.transform.position[1],
        material.device.transform.position[2],
      ],
      position: null,
      poseTime: null,
      enteredCount: 0,
      graspedCount: 0,
      placedCount: 0,
      misplacedCount: 0,
      inDetectionZone: false,
      binId: null,
      graspArmId: null,
      lastEventTime: null,
    }))
  }

  private resetForRun(runId: Id, time: number): void {
    this.runActive = true
    this.state.runId = runId
    this.state.active = true
    this.state.runState = 'running'
    this.state.tick = 0
    this.state.time = time
    this.state.notice = null
    this.state.lastDiagnostic = null
    this.state.lastFrameTime = null
    this.graspRelations.clear()
    this.inGripper.clear()
    this.state.counts = zeroCounts()
    this.state.events = []
    this.state.signals = []
    this.rebuildMaterialsForRun()
    this.pushEvent(time, 'start', null, '运行开始，物料与计数已就绪')
  }

  private rebuildMaterialsForRun(): void {
    const plan = this.plan
    if (plan === null) {
      this.state.materials = []
      return
    }
    this.state.materials = plan.materials.map((material) => ({
      deviceId: material.device.id,
      color: material.color,
      sizeM: material.sizeM,
      stage: 'waiting',
      startPosition: [
        material.device.transform.position[0],
        material.device.transform.position[1],
        material.device.transform.position[2],
      ],
      position: null,
      poseTime: null,
      enteredCount: 0,
      graspedCount: 0,
      placedCount: 0,
      misplacedCount: 0,
      inDetectionZone: false,
      binId: null,
      graspArmId: null,
      lastEventTime: null,
    }))
  }

  private pushEvent(
    time: number,
    kind: MonitorEventKind,
    materialId: Id | null,
    text: string,
  ): void {
    this.eventSeq += 1
    this.state.events.push({
      id: this.eventSeq,
      time,
      kind,
      materialId,
      text,
    })
    if (this.state.events.length > EVENT_LIMIT) {
      this.state.events = this.state.events.slice(this.state.events.length - EVENT_LIMIT)
    }
  }

  syncRunState(state: RunState): void {
    if (this.runActive) return
    this.state.runState = state
    this.state.active = state === 'running' || state === 'paused'
  }

  handleRunAck(ack: RunAck): MonitorSnapshot {
    if (ack.state === 'stopped' || ack.state === 'failed' || ack.state === 'idle' || ack.state === 'disposed') {
      if (this.state.runId !== null) this.endedRunIds.add(this.state.runId)
      this.runActive = false
      this.state.runId = null
      this.state.tick = ack.tick
      this.state.time = ack.time
      let notice: string | null
      if (ack.state === 'failed') {
        notice = this.state.lastDiagnostic
          ? `运行失败：${this.state.lastDiagnostic}`
          : '运行失败，已清理本轮临时状态与计数'
      } else if (ack.state === 'stopped') {
        notice = '运行已停止，已清理临时物料状态、抓取关系与计数'
      } else {
        notice = null
      }
      this.clearRuntime(notice, ack.state)
      return this.snapshot()
    }
    if (ack.state === 'preparing') {
      this.runActive = false
      if (this.state.runId !== null) this.endedRunIds.add(this.state.runId)
      this.state.runId = null
      this.state.runState = 'preparing'
      this.state.tick = ack.tick
      this.state.time = ack.time
      this.state.active = false
      return this.snapshot()
    }
    if (ack.state === 'ready') {
      this.runActive = false
      this.state.runId = null
      this.state.runState = 'ready'
      this.state.tick = ack.tick
      this.state.time = ack.time
      this.state.active = false
      return this.snapshot()
    }
    if (ack.runId !== null && ack.runId !== this.state.runId) {
      if (this.state.runId !== null) this.endedRunIds.add(this.state.runId)
      this.resetForRun(ack.runId, ack.time)
      this.state.tick = ack.tick
      this.state.time = ack.time
      if (ack.state === 'paused') this.state.runState = 'paused'
    } else {
      this.state.runState = ack.state
      this.state.tick = ack.tick
      this.state.time = ack.time
      if (ack.state === 'running' && ack.runId !== null) {
        this.runActive = true
        this.state.runId = ack.runId
        this.state.active = true
      }
      if (ack.state === 'paused') {
        this.state.runState = 'paused'
      }
    }
    return this.snapshot()
  }

  handleFrame(frame: RunFrame): MonitorSnapshot {
    if (frame.runId !== this.state.runId) {
      if (this.state.runId !== null) {
        return this.snapshot()
      }
      if (this.endedRunIds.has(frame.runId)) {
        return this.snapshot()
      }
      this.resetForRun(frame.runId, frame.time)
    }
    this.runActive = true
    this.state.active = true
    if (this.state.runState !== 'paused') {
      this.state.runState = 'running'
    }
    this.state.tick = frame.tick
    this.state.time = frame.time
    this.state.lastFrameTime = frame.time
    this.state.signals = frame.signals

    for (const diagnostic of frame.diagnostics) {
      this.state.lastDiagnostic = `${diagnostic.domain}: ${diagnostic.message}`
    }

    const plan = this.plan
    const design = this.design
    if (plan === null || design === null) {
      return this.snapshot()
    }

    const heldStates = new Map<Id, boolean>()
    let hasHeldSignals = false
    for (const reading of frame.signals) {
      if (!reading.channelId.startsWith(SORTING_HELD_CHANNEL_PREFIX)) continue
      hasHeldSignals = true
      if (reading.sample.valid) {
        heldStates.set(
          reading.channelId.slice(SORTING_HELD_CHANNEL_PREFIX.length),
          reading.sample.value > 0.5,
        )
      }
    }

    const resolveStaticPose = (deviceId: Id): { position: Vec3; rotation: [number, number, number, number] } | null => {
      const framePosition = findRootPose(frame, deviceId)
      if (framePosition !== null) {
        const body = frame.poses.find(
          (item) => item.target.deviceId === deviceId && item.target.partPath.length === 0,
        )
        if (body !== undefined) return body.pose
      }
      const device = design.devices.find((item) => item.id === deviceId)
      return device === undefined ? null : device.transform
    }

    const conveyorPose = plan.conveyor === null ? null : resolveStaticPose(plan.conveyor.device.id)
    const binEntries: Array<{ bin: ResolvedBin; pose: { position: Vec3; rotation: [number, number, number, number] } }> = []
    for (const bin of plan.bins) {
      const pose = resolveStaticPose(bin.device.id)
      if (pose !== null) binEntries.push({ bin, pose })
    }

    let gripperPose: { position: Vec3; rotation: [number, number, number, number] } | null = null
    if (plan.arm !== null) {
      const armId = plan.arm.device.id
      const path = plan.arm.gripperPath
      const exact = frame.poses.find(
        (body) =>
          body.target.deviceId === armId &&
          path !== null &&
          samePath(body.target.partPath, path),
      )
      if (exact !== undefined) {
        gripperPose = exact.pose
      } else {
        const named = frame.poses.find(
          (body) =>
            body.target.deviceId === armId &&
            body.target.partPath.length > 0 &&
            body.target.partPath.at(-1) === 'gripper',
        )
        if (named !== undefined) gripperPose = named.pose
      }
    }

    for (const material of this.state.materials) {
      const posePosition = findRootPose(frame, material.deviceId)
      if (posePosition !== null) {
        material.position = posePosition
        material.poseTime = frame.time
      }
      const position = material.position
      if (position === null) continue
      const time = frame.time

      // 检测区边界事件
      if (plan.conveyor !== null && conveyorPose !== null) {
        const conveyor = plan.conveyor
        const beltHalf = conveyor.widthM / 2
        const insideZone = pointInBox(
          conveyorPose,
          position,
          [
            conveyor.detectionCenterM - conveyor.detectionWidthM / 2,
            conveyor.beltTopLocalY - CONVEYOR_LIFT_MARGIN_M,
            -beltHalf,
          ],
          [
            conveyor.detectionCenterM + conveyor.detectionWidthM / 2,
            conveyor.beltTopLocalY + CONVEYOR_LIFT_MARGIN_M,
            beltHalf,
          ],
        )
        const wasInZone = material.inDetectionZone
        material.inDetectionZone = insideZone
        if (insideZone && !wasInZone) {
          const carrying = this.graspRelations.has(material.deviceId)
          if (!carrying && material.binId === null) {
            material.enteredCount += 1
            this.state.counts.entered += 1
            material.stage = 'detected'
            material.lastEventTime = time
            this.pushEvent(
              time,
              'enter',
              material.deviceId,
              `${material.deviceId}（${material.color}）进入分拣区`,
            )
          }
        } else if (!insideZone && wasInZone) {
          if (material.stage === 'detected') material.stage = 'conveying'
          this.pushEvent(time, 'leave', material.deviceId, `${material.deviceId} 离开分拣区`)
        }
      }

      // 放置区边界事件
      let insideBin: ResolvedBin | null = null
      for (const entry of binEntries) {
        const bin = entry.bin
        if (
          pointInBox(
            entry.pose,
            position,
            [-bin.interiorLengthM / 2, -0.01, -bin.interiorWidthM / 2],
            [bin.interiorLengthM / 2, bin.wallHeightM, bin.interiorWidthM / 2],
          )
        ) {
          insideBin = bin
          break
        }
      }
      const nextBinId = insideBin === null ? null : insideBin.device.id
      if (nextBinId !== material.binId) {
        if (nextBinId !== null && insideBin !== null) {
          material.binId = nextBinId
          material.lastEventTime = time
          if (this.graspRelations.has(material.deviceId)) {
            this.graspRelations.delete(material.deviceId)
            material.graspArmId = null
            this.pushEvent(
              time,
              'release',
              material.deviceId,
              `${material.deviceId} 到达放置区，释放抓取约束`,
            )
          }
          if (insideBin.acceptedColor === material.color) {
            material.placedCount += 1
            this.state.counts.placed += 1
            material.stage = 'placed'
            this.pushEvent(
              time,
              'place',
              material.deviceId,
              `${material.deviceId}（${material.color}）放入料盒 ${insideBin.device.id}`,
            )
          } else {
            material.misplacedCount += 1
            this.state.counts.misplaced += 1
            material.stage = 'misplaced'
            this.pushEvent(
              time,
              'misplace',
              material.deviceId,
              `${material.deviceId}（${material.color}）放入不匹配料盒 ${insideBin.device.id}（接受 ${insideBin.acceptedColor}）`,
            )
          }
        } else if (material.binId !== null) {
          material.binId = null
          if (material.stage === 'placed' || material.stage === 'misplaced') {
            material.stage = 'conveying'
          }
          this.pushEvent(time, 'leave', material.deviceId, `${material.deviceId} 离开料盒`)
        }
      }

      // 夹爪抓取关系（进入/离开边界只触发一次）
      let insideGripper = false
      if (hasHeldSignals) {
        insideGripper = heldStates.get(material.deviceId) ?? false
      } else if (plan.arm !== null && gripperPose !== null && material.binId === null) {
        const arm = plan.arm
        const radialLimit = arm.gripperMaxOpeningM / 2 + material.sizeM / 2 + 0.005
        const lengthLimit = arm.gripperLengthM + material.sizeM / 2
        const local = inverseTransformPoint(gripperPose, position)
        const radial = Math.hypot(local[0], local[1])
        insideGripper =
          local[2] >= -0.005 &&
          local[2] <= lengthLimit + 0.005 &&
          radial <= radialLimit
      }
      const wasInGripper = this.inGripper.get(material.deviceId) ?? false
      if (insideGripper && !wasInGripper) {
        this.inGripper.set(material.deviceId, true)
        if (!this.graspRelations.has(material.deviceId) && material.binId === null) {
          const armId = plan.arm?.device.id
          if (armId !== undefined) {
            this.graspRelations.set(material.deviceId, armId)
            material.graspArmId = armId
            material.graspedCount += 1
            this.state.counts.grasped += 1
            material.stage = 'carrying'
            material.lastEventTime = time
            this.pushEvent(
              time,
              'grasp',
              material.deviceId,
              `夹爪抓取 ${material.deviceId}（${material.color}）`,
            )
          }
        }
      } else if (!insideGripper && wasInGripper) {
        this.inGripper.set(material.deviceId, false)
        if (this.graspRelations.has(material.deviceId)) {
          this.graspRelations.delete(material.deviceId)
          material.graspArmId = null
          if (material.stage === 'carrying') material.stage = 'conveying'
          this.pushEvent(
            time,
            'release',
            material.deviceId,
            `${material.deviceId} 脱离夹爪`,
          )
        }
      }

      if (
        material.stage === 'waiting' ||
        material.stage === 'conveying'
      ) {
        const moved = distanceVec3(position, material.startPosition) > MOVING_EPSILON_M
        material.stage = moved ? 'conveying' : 'waiting'
      }
      if (material.stage === 'detected' && !material.inDetectionZone) {
        material.stage = 'conveying'
      }
    }

    return this.snapshot()
  }

  handleDiagnostic(diagnostic: Diagnostic): MonitorSnapshot {
    this.state.lastDiagnostic = `${diagnostic.domain}: ${diagnostic.message}`
    return this.snapshot()
  }

  snapshot(): MonitorSnapshot {
    return {
      runId: this.state.runId,
      runState: this.state.runState,
      active: this.state.active,
      tick: this.state.tick,
      time: this.state.time,
      lastFrameTime: this.state.lastFrameTime,
      counts: cloneCounts(this.state.counts),
      materials: this.state.materials.map((item) => cloneMaterial(item)),
      events: [...this.state.events],
      signals: [...this.state.signals],
      lastDiagnostic: this.state.lastDiagnostic,
      notice: this.state.notice,
    }
  }
}

export function emptyMonitorSnapshot(): MonitorSnapshot {
  return {
    runId: null,
    runState: 'idle',
    active: false,
    tick: 0,
    time: 0,
    lastFrameTime: null,
    counts: zeroCounts(),
    materials: [],
    events: [],
    signals: [],
    lastDiagnostic: null,
    notice: null,
  }
}

export function formatMonitorTime(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  return `${safe.toFixed(2)} s`
}
