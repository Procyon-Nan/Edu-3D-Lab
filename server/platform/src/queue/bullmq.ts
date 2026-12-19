import { Queue, Worker } from 'bullmq'
import IORedis from 'ioredis'
import type { QueueJob } from '../ports/jobs.js'
import type { JobQueue, JobWorker, QueueLogger, WorkerOptions } from './types.js'

export const SERVER_QUEUE_NAME = 'edu3d-server'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function requireString(value: Record<string, unknown>, key: string): string {
  const field = value[key]
  if (typeof field !== 'string' || field.length === 0) {
    throw new Error(`Invalid queue job payload: ${key} must be a non-empty string`)
  }
  return field
}

export function parseQueueJob(value: unknown): QueueJob {
  if (!isRecord(value)) {
    throw new Error('Invalid queue job payload: expected an object')
  }
  const kind = value.kind
  const jobId = requireString(value, 'jobId')
  if (kind === 'review') {
    return {
      jobId,
      tenantId: requireString(value, 'tenantId'),
      kind,
      targetId: requireString(value, 'targetId'),
    }
  }
  if (kind === 'device-publication') {
    return { jobId, kind }
  }
  throw new Error(`Invalid queue job payload: unsupported kind ${String(kind)}`)
}

function queueJobId(job: QueueJob): string {
  return `${job.kind}-${encodeURIComponent(job.jobId)}`
}

function requireRedisUrl(redisUrl: string): string {
  if (redisUrl.length === 0) {
    throw new Error('Redis URL is required')
  }
  return redisUrl
}

export function createBullMqJobQueue(
  redisUrl: string,
  logger: QueueLogger = console,
): JobQueue {
  const url = requireRedisUrl(redisUrl)
  const connection = new IORedis(url, { maxRetriesPerRequest: null })
  connection.on('error', (error) => logger.error('redis queue connection', error))
  const queue = new Queue<QueueJob>(SERVER_QUEUE_NAME, { connection })
  queue.on('error', (error) => logger.error('bullmq queue', error))
  let closed = false
  const workers = new Set<JobWorker>()

  return {
    enqueue: async (job) => {
      await queue.add(job.kind, job, { jobId: queueJobId(job) })
    },
    createWorker: (handler, options?: WorkerOptions) => {
      const workerConnection = new IORedis(url, { maxRetriesPerRequest: null })
      workerConnection.on('error', (error) => logger.error('redis worker connection', error))
      const workerOptions = options?.concurrency === undefined
        ? { connection: workerConnection }
        : { connection: workerConnection, concurrency: options.concurrency }
      const worker = new Worker<QueueJob>(
        SERVER_QUEUE_NAME,
        async (job) => {
          await handler(parseQueueJob(job.data))
        },
        workerOptions,
      )
      worker.on('error', (error) => logger.error('bullmq worker', error))
      let workerClosed = false
      const entry: JobWorker = {
        pause: () => worker.pause(),
        close: async () => {
          if (workerClosed) return
          workerClosed = true
          workers.delete(entry)
          try {
            await worker.close()
          } finally {
            workerConnection.disconnect()
          }
        },
      }
      workers.add(entry)
      return entry
    },
    close: async () => {
      if (closed) return
      closed = true
      await Promise.all([...workers].map((entry) => entry.close()))
      try {
        await queue.close()
      } finally {
        connection.disconnect()
      }
    },
  }
}
