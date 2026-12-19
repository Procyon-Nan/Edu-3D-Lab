import { createServer, loadServerConfig } from '@edu/server'
import { formatError, logError, logInfo } from './log'

const DISPATCH_INTERVAL_MS = 1000

export interface WorkerHandle {
  close(): Promise<void>
}

export async function startWorker(): Promise<WorkerHandle> {
  const server = createServer(loadServerConfig(process.env))
  try {
    await server.ready()
  } catch (error) {
    await server.close()
    throw error
  }

  const consumer = server.worker.createConsumer()
  let stopping = false
  let timer: ReturnType<typeof setTimeout> | undefined
  let activeDispatch: Promise<void> | undefined
  let closePromise: Promise<void> | undefined

  function scheduleDispatch(): void {
    if (stopping) return
    timer = setTimeout(runDispatch, DISPATCH_INTERVAL_MS)
  }

  function runDispatch(): void {
    timer = undefined
    if (stopping) return
    const startedAt = Date.now()
    const task = (async () => {
      try {
        const result = await server.worker.dispatch()
        if (result.tenantJobs > 0 || result.deviceJobs > 0) {
          const elapsed = Date.now() - startedAt
          logInfo(
            `投递任务：租户任务 ${result.tenantJobs} 个，设备发布任务 ${result.deviceJobs} 个，耗时 ${elapsed} 毫秒`,
          )
        }
      } catch (error) {
        const elapsed = Date.now() - startedAt
        logError(`任务投递失败：耗时 ${elapsed} 毫秒，原因：${formatError(error)}`)
      } finally {
        activeDispatch = undefined
        scheduleDispatch()
      }
    })()
    activeDispatch = task
  }

  runDispatch()

  return {
    close(): Promise<void> {
      if (closePromise !== undefined) return closePromise
      stopping = true
      if (timer !== undefined) {
        clearTimeout(timer)
        timer = undefined
      }
      closePromise = (async () => {
        logInfo('正在停止任务进程，暂停领取新任务')
        try {
          await consumer.pause()
        } finally {
          try {
            if (activeDispatch !== undefined) await activeDispatch
          } finally {
            try {
              await consumer.close()
            } finally {
              await server.close()
            }
          }
        }
        logInfo('后台任务进程已停止')
      })()
      return closePromise
    },
  }
}
