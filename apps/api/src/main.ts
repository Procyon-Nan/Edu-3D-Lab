import 'reflect-metadata'
import { realpathSync } from 'node:fs'
import type { Server as HttpServer } from 'node:http'
import { fileURLToPath } from 'node:url'
import type { INestApplication } from '@nestjs/common'
import { createServer, loadServerConfig, type Server } from '@edu/server'
import { createApiApp } from './app'

export { createApiApp } from './app'

export interface StartApiOptions {
  readonly env?: NodeJS.ProcessEnv
  readonly backend?: Server
  readonly port?: number
}

export interface RunningApi {
  readonly app: INestApplication
  readonly port: number
  readonly url: string
  close(): Promise<void>
}

export const DEFAULT_API_PORT = 3100

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

export function resolveApiPort(env: Record<string, string | undefined>): number {
  const raw = env.API_PORT
  if (raw === undefined || raw === '') {
    return DEFAULT_API_PORT
  }
  const port = Number(raw)
  if (!Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error(`API_PORT 必须为 0 到 65535 之间的整数: ${raw}`)
  }
  return port
}

async function closeHttpServer(server: HttpServer): Promise<void> {
  await new Promise<void>((resolve, reject) => {
    server.close((error) => {
      if (error !== undefined && error !== null) {
        reject(error)
        return
      }
      resolve()
    })
    server.closeIdleConnections?.()
  })
}

async function closeApi(app: INestApplication, backend: Server): Promise<void> {
  const server = app.getHttpServer() as HttpServer
  try {
    await closeHttpServer(server)
  } finally {
    try {
      await backend.close()
    } finally {
      await app.close()
    }
  }
}

export async function startApi(options: StartApiOptions = {}): Promise<RunningApi> {
  const env = options.env ?? process.env
  const backend = options.backend ?? createServer(loadServerConfig(env))
  const requestedPort = options.port ?? resolveApiPort(env)
  let app: INestApplication | undefined
  try {
    app = await createApiApp(backend)
    await backend.ready()
    await app.listen(requestedPort, '127.0.0.1')
  } catch (error) {
    if (app !== undefined) {
      await app.close().catch(() => undefined)
    }
    await backend.close().catch(() => undefined)
    throw error
  }

  const address = app.getHttpServer().address()
  const port = typeof address === 'object' && address !== null ? address.port : requestedPort
  let closing: Promise<void> | undefined
  const close = (): Promise<void> => {
    closing ??= closeApi(app, backend)
    return closing
  }
  console.info(`[api] listening on port ${port}`)
  return {
    app,
    port,
    url: `http://127.0.0.1:${port}`,
    close,
  }
}

function isDirectEntry(): boolean {
  const entry = process.argv[1]
  if (entry === undefined) return false
  try {
    return realpathSync(entry) === realpathSync(fileURLToPath(import.meta.url))
  } catch {
    return false
  }
}

if (isDirectEntry()) {
  void startApi().then(
    (running) => {
      let stopping = false
      const shutdown = (signal: NodeJS.Signals) => {
        if (stopping) return
        stopping = true
        console.info(`[api] 收到 ${signal}，开始关停`)
        void running.close().then(
          () => {
            process.exit(0)
          },
          (error: unknown) => {
            console.error(`[api] 关停失败: ${errorMessage(error)}`)
            process.exit(1)
          },
        )
      }
      process.on('SIGINT', () => shutdown('SIGINT'))
      process.on('SIGTERM', () => shutdown('SIGTERM'))
      process.on('message', message => {
        if (message === 'shutdown') shutdown('SIGTERM')
      })
      process.send?.({ ready: true, port: running.port })
    },
    (error: unknown) => {
      console.error(`[api] 启动失败: ${errorMessage(error)}`)
      process.exitCode = 1
      if (process.connected) process.disconnect()
    },
  )
}
