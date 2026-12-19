import { realpathSync } from 'node:fs'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { startWorker, type WorkerHandle } from './index'
import { formatError, logError, logInfo } from './log'

function isDirectExecution(): boolean {
  const entry = process.argv[1]
  if (entry === undefined) return false
  const current = realpathSync(fileURLToPath(import.meta.url))
  const started = realpathSync(entry)
  return pathToFileURL(current).href === pathToFileURL(started).href
}

async function run(): Promise<void> {
  let handle: WorkerHandle | undefined
  let shutdown: Promise<void> | undefined
  let stopReason: string | undefined

  function beginShutdown(reason: string): Promise<void> {
    if (shutdown !== undefined) return shutdown
    logInfo(`收到 ${reason}，开始平稳停止`)
    shutdown = (async () => {
      try {
        if (handle !== undefined) await handle.close()
      } catch (error) {
        process.exitCode = 1
        logError(`停止任务进程失败：${formatError(error)}`)
      } finally {
        if (process.connected) process.disconnect()
      }
    })()
    return shutdown
  }

  function stop(reason: string): void {
    if (shutdown !== undefined) return
    stopReason = reason
    if (handle !== undefined) void beginShutdown(reason)
  }

  const onSigint = () => {
    stop('SIGINT')
  }
  const onSigterm = () => {
    stop('SIGTERM')
  }
  const onMessage = (message: unknown) => {
    if (message === 'shutdown') stop('shutdown 消息')
  }

  process.on('SIGINT', onSigint)
  process.on('SIGTERM', onSigterm)
  process.on('message', onMessage)

  try {
    handle = await startWorker()
  } catch (error) {
    process.exitCode = 1
    logError(`后台任务进程启动失败：${formatError(error)}`)
    process.off('SIGINT', onSigint)
    process.off('SIGTERM', onSigterm)
    process.off('message', onMessage)
    if (process.connected) process.disconnect()
    return
  }

  if (stopReason !== undefined) {
    await beginShutdown(stopReason)
    return
  }
  logInfo('后台任务进程已就绪')
  process.send?.({ ready: true })
}

if (isDirectExecution()) {
  void run()
}
