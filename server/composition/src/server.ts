import { Pool } from 'pg'
import {
  createBullMqJobQueue, createPostgresTransactionManager, createS3ObjectStorage,
  type JobQueue, type S3ObjectStorage, type ServerConfig, type TransactionManager
} from '../../platform'
import { aiHandlers, createAssistant } from './ai'
import { classroomHandlers } from './classroom'
import { catalogHandlers } from './catalog'
import { accountHandlers } from './accounts'
import type { ApiHandlers } from './http'
import { createRequests } from './requests'
import { createWorkerService, type WorkerService } from './worker-service'

export interface Runtime {
  transactions: TransactionManager
  storage: S3ObjectStorage
  queue: JobQueue
  aiEncryptionKey: string
}

export interface Server {
  handlers: ApiHandlers
  worker: WorkerService
  ready(): Promise<void>
  close(): Promise<void>
}

export function createServer(config: ServerConfig): Server {
  const pool = new Pool({ connectionString: config.database.appUrl })
  const transactions = createPostgresTransactionManager({ pool })
  const storage = createS3ObjectStorage(config.storage)
  const queue = createBullMqJobQueue(config.redis.url)
  const runtime: Runtime = { transactions, storage, queue, aiEncryptionKey: config.aiEncryptionKey }
  const requests = createRequests(transactions)
  const ai = createAssistant(runtime)
  return {
    handlers: {
      ...accountHandlers(requests),
      ...catalogHandlers(requests, runtime),
      ...classroomHandlers(requests, runtime),
      ...aiHandlers(requests, ai)
    },
    worker: createWorkerService(runtime, ai.reviewSubmission),
    async ready() {
      await pool.query('SELECT 1 FROM lab_platform_account LIMIT 1')
    },
    async close() {
      await queue.close()
      storage.close()
      await transactions.close()
    }
  }
}
