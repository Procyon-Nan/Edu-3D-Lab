import type {
  DeviceDefinition,
  Id,
  Interaction,
  MeasurementWindow,
  Network,
  RunAck,
  RunAction,
  RunExcerpt,
  RunState,
  Sample,
  SimEvent,
} from '@edu/contracts'
import type { Engine } from '@edu/engine'
import { targetForChannel } from '@edu/device-model'
import { createSimulation } from '@edu/simulation'
import { connectToolchainCache } from './toolchain-cache'
import type {
  Dispose,
  WorkbenchRunPort,
  WorkbenchState,
} from '@edu/workbench'

type SimulationClient = Awaited<ReturnType<typeof createSimulation>>

export interface RunPortOptions {
  engine: Engine
  getDefinitions: () => readonly DeviceDefinition[]
  onStateChange?: (state: RunState) => void
}

export interface RunPort {
  readonly workbench: WorkbenchRunPort
  preload(): Promise<void>
  summary(state: WorkbenchState, samples: (channelId: Id) => readonly Sample[]): RunExcerpt
  preparedEditSeq(): number | null
  setExpired(expired: boolean): void
  dispose(): Promise<void>
}

const EXPIRED_MESSAGE = '授权已到期，仿真已停止'
const DISPOSED_MESSAGE = '仿真会话已释放'

export function createRunPort(options: RunPortOptions): RunPort {
  const { engine } = options
  const listeners = new Set<(event: SimEvent) => void>()
  const runEditSeqByRunId = new Map<Id, number>()
  let clientPromise: Promise<SimulationClient> | null = null
  let stopEvents: Dispose | null = null
  let preparedSeq: number | null = null
  let nextSeq: number | null = null
  let expired = false
  let disposed = false
  let sessionEpoch = 0
  let operation: Promise<void> | null = null
  let stopping: Promise<RunAck> | null = null
  let lastState: RunState = 'idle'
  let lastAck: RunAck = { state: 'idle', runId: null, tick: 0, time: 0 }

  function recordRunSeq(runId: Id): void {
    if (runEditSeqByRunId.has(runId)) return
    runEditSeqByRunId.set(runId, nextSeq ?? preparedSeq ?? engine.editSeq)
  }

  function assertActive(epoch: number): void {
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    if (expired || sessionEpoch !== epoch) throw new Error(EXPIRED_MESSAGE)
  }

  function applyAck(ack: RunAck): RunAck {
    lastAck = ack
    lastState = ack.state
    if (!disposed) {
      options.onStateChange?.(ack.state)
      engine.setRunState(ack.state)
      if (ack.runId !== null) recordRunSeq(ack.runId)
    }
    return ack
  }

  function stoppedAck(): RunAck {
    return {
      state: 'stopped',
      runId: lastAck.runId,
      tick: lastAck.tick,
      time: lastAck.time,
    }
  }

  function stopNotNeeded(state: RunState): boolean {
    return (
      state === 'idle' ||
      state === 'ready' ||
      state === 'stopped' ||
      state === 'disposed'
    )
  }

  async function stopAcceptedRun(simulation: SimulationClient): Promise<void> {
    try {
      const ack = await simulation.control('stop')
      lastAck = ack
      lastState = ack.state
    } catch {
      lastAck = stoppedAck()
      lastState = 'stopped'
    }
  }

  function handleEvent(event: SimEvent): void {
    if (expired || disposed) return
    if (event.kind === 'state') {
      const next = event.value
      if (
        lastAck.runId !== null &&
        next.runId !== null &&
        next.runId !== lastAck.runId
      ) {
        return
      }
      lastState = next.state
      lastAck = next
      options.onStateChange?.(next.state)
      engine.setRunState(next.state)
      if (next.runId !== null) recordRunSeq(next.runId)
    }
    for (const listener of [...listeners]) listener(event)
  }

  async function ensureClient(): Promise<SimulationClient> {
    if (clientPromise === null) {
      clientPromise = Promise.resolve()
        .then(() => createSimulation({ editSeq: () => engine.editSeq }))
        .then((created) => {
          if (disposed) {
            void Promise.resolve(created.dispose())
            throw new Error(DISPOSED_MESSAGE)
          }
          stopEvents = created.subscribe(handleEvent)
          return created
        })
        .catch((error: unknown) => {
          clientPromise = null
          stopEvents = null
          throw error
        })
    }
    return clientPromise
  }

  async function prepareCurrent(epoch: number): Promise<SimulationClient> {
    assertActive(epoch)
    const design = engine.snapshot()
    const editSeq = engine.editSeq
    const definitions = [...options.getDefinitions()]
    const simulation = await ensureClient()
    assertActive(epoch)
    const prepared = await simulation.prepare(design, definitions)
    assertActive(epoch)
    if (prepared.state === 'stopped') {
      preparedSeq = null
      applyAck(prepared)
      return simulation
    }
    preparedSeq = editSeq
    nextSeq = editSeq
    lastAck = prepared
    lastState = prepared.state
    options.onStateChange?.(prepared.state)
    engine.setRunState(prepared.state)
    return simulation
  }

  async function trackOperation<T>(operationTask: () => Promise<T>): Promise<T> {
    const task = operationTask()
    const tracked = task.then(
      () => undefined,
      () => undefined,
    )
    operation = tracked
    try {
      return await task
    } finally {
      if (operation === tracked) operation = null
    }
  }

  async function finishAccepted(
    simulation: SimulationClient,
    epoch: number,
    ack: RunAck,
  ): Promise<RunAck> {
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    if (expired || sessionEpoch !== epoch) {
      if (!disposed) await stopAcceptedRun(simulation)
      throw new Error(EXPIRED_MESSAGE)
    }
    return applyAck(ack)
  }

  async function stopControl(): Promise<RunAck> {
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    const pending = operation
    if (pending !== null && stopNotNeeded(lastState)) await pending
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    if (clientPromise === null || stopNotNeeded(lastState)) {
      return applyAck(stoppedAck())
    }
    const simulation = await ensureClient()
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    if (stopNotNeeded(lastState)) return applyAck(stoppedAck())
    const ack = await simulation.control('stop')
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    return applyAck(ack)
  }

  async function control(action: RunAction): Promise<RunAck> {
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    if (action === 'stop') {
      // 工具栏复位和编程方式切换可同时请求停止，共用同一条仿真指令。
      stopping ??= stopControl().finally(() => {
        stopping = null
      })
      return stopping
    }
    if (expired) throw new Error(EXPIRED_MESSAGE)
    const epoch = sessionEpoch
    return trackOperation(async () => {
      assertActive(epoch)
      if (action === 'start' || action === 'restart') {
        const canRestartDirectly =
          action === 'restart' &&
          preparedSeq === engine.editSeq &&
          (lastState === 'running' ||
            lastState === 'paused' ||
            lastState === 'stopped')
        if (canRestartDirectly) {
          const simulation = await ensureClient()
          assertActive(epoch)
          nextSeq = preparedSeq
          const ack = await simulation.control('restart')
          return finishAccepted(simulation, epoch, ack)
        }
        let simulation: SimulationClient
        for (;;) {
          const needsPrepare =
            preparedSeq !== engine.editSeq ||
            lastState === 'idle' ||
            lastState === 'failed' ||
            lastState === 'disposed'
          simulation = needsPrepare
            ? await prepareCurrent(epoch)
            : await ensureClient()
          assertActive(epoch)
          if (lastState === 'stopped' && preparedSeq === null) return lastAck
          if (preparedSeq === engine.editSeq) break
        }
        if (lastState === 'failed' || lastState === 'disposed') {
          return applyAck(lastAck)
        }
        nextSeq = preparedSeq ?? engine.editSeq
        const ack = await simulation.control('start')
        return finishAccepted(simulation, epoch, ack)
      }
      if (preparedSeq === null) {
        throw new Error('仿真尚未准备，请先准备当前设计')
      }
      const simulation = await ensureClient()
      assertActive(epoch)
      const ack = await simulation.control(action)
      return finishAccepted(simulation, epoch, ack)
    })
  }

  async function interact(input: Interaction): Promise<RunAck> {
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    if (expired) throw new Error(EXPIRED_MESSAGE)
    const epoch = sessionEpoch
    return trackOperation(async () => {
      assertActive(epoch)
      if (preparedSeq === null) throw new Error('仿真尚未准备')
      const simulation = await ensureClient()
      assertActive(epoch)
      const ack = await simulation.interact(input)
      return finishAccepted(simulation, epoch, ack)
    })
  }

  async function topology(): Promise<Network> {
    if (disposed) throw new Error(DISPOSED_MESSAGE)
    if (expired) throw new Error(EXPIRED_MESSAGE)
    const epoch = sessionEpoch
    const design = engine.snapshot()
    const definitions = [...options.getDefinitions()]
    const editSeq = engine.editSeq
    const simulation = await ensureClient()
    assertActive(epoch)
    const network = await simulation.topology(design, definitions, editSeq)
    assertActive(epoch)
    return network
  }

  async function readMeasurements(channelIds: Id[]): Promise<MeasurementWindow[]> {
    if (disposed) return []
    if (clientPromise === null) return []
    const simulation = await clientPromise
    if (disposed) return []
    return simulation.readMeasurements(channelIds)
  }

  function summary(
    state: WorkbenchState,
    samples: (channelId: Id) => readonly Sample[],
  ): RunExcerpt {
    const channels = state.channelIds.map((channelId) => {
      const series = samples(channelId)
      const first = series.length > 0 ? series[0] : undefined
      const last = series.length > 0 ? series[series.length - 1] : undefined
      return {
        channelId,
        target: targetForChannel(channelId),
        unit: state.channelUnits[channelId] ?? '',
        from: first !== undefined ? first.time : 0,
        until: last !== undefined ? last.time : state.time,
      }
    })
    const diagnostics = state.diagnostics.map((entry) => entry.diagnostic)
    const logs = state.logs.map((entry) => ({
      boardId: entry.boardId,
      time: entry.time,
      text: entry.text,
    }))
    return {
      state: state.runState,
      runId: state.runId,
      runEditSeq: state.runId !== null ? (runEditSeqByRunId.get(state.runId) ?? null) : null,
      channels,
      diagnostics,
      logs,
    }
  }

  const workbench: WorkbenchRunPort = {
    control,
    interact,
    subscribe(listener) {
      listeners.add(listener)
      return () => {
        listeners.delete(listener)
      }
    },
    topology,
    async setCapture(channelIds) {
      const simulation = await ensureClient()
      await simulation.setCapture(channelIds)
    },
    readMeasurements,
  }

  return {
    workbench,
    async preload() {
      const { programs } = engine.snapshot()
      if (programs.length) await connectToolchainCache()
      const simulation = await ensureClient()
      await simulation.preload(programs)
    },
    summary,
    preparedEditSeq: () => preparedSeq,
    setExpired(value: boolean) {
      if (value === expired) return
      expired = value
      if (value) {
        sessionEpoch += 1
      } else {
        preparedSeq = null
        nextSeq = null
        lastState = 'stopped'
      }
    },
    async dispose() {
      if (disposed) return
      disposed = true
      expired = true
      sessionEpoch += 1
      listeners.clear()
      stopEvents?.()
      stopEvents = null
      const pending = clientPromise
      clientPromise = null
      if (pending !== null) {
        try {
          const simulation = await pending
          await simulation.dispose()
        } catch {
          // 客户端初始化失败时没有可释放的 Worker 实例。
        }
      }
    },
  }
}
