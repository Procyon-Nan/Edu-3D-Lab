import type { QueueJob } from '../ports/jobs.js'

export interface WorkerOptions {
  readonly concurrency?: number
}

export interface JobWorker {
  pause(): Promise<void>
  close(): Promise<void>
}

export interface QueueLogger {
  error(context: string, error: unknown): void
}

export interface JobQueue {
  enqueue(job: QueueJob): Promise<void>
  createWorker(handler: (job: QueueJob) => Promise<void>, options?: WorkerOptions): JobWorker
  close(): Promise<void>
}
