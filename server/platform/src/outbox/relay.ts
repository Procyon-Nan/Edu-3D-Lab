import type { Id, ReviewJob } from '@edu/contracts'
import type { TransactionManager } from '../db/transaction-manager'
import type { JobQueue } from '../queue/types.js'
import type { DevicePublicationJob } from '../ports/jobs.js'

export interface LabOutboxRelayOptions {
  readonly transactions: TransactionManager
  readonly queue: JobQueue
}

interface PendingOutboxRow {
  job_id: Id
  project_id: Id
  kind: 'review'
}

export class LabOutboxRelay {
  readonly #transactions: TransactionManager
  readonly #queue: JobQueue

  constructor(options: LabOutboxRelayOptions) {
    this.#transactions = options.transactions
    this.#queue = options.queue
  }

  async relayTenant(tenantId: Id, limit = 50): Promise<number> {
    const rows = await this.#transactions.withTenantContext(tenantId, async (tx) => {
      const result = await tx.query<PendingOutboxRow>(
        `SELECT job_id, project_id, kind
         FROM lab_outbox
         WHERE tenant_id = $1 AND sent_at IS NULL
         ORDER BY created_at ASC, job_id ASC
         LIMIT $2`,
        [tenantId, limit],
      )
      return result.rows
    })

    for (const row of rows) {
      const job: ReviewJob = {
        jobId: row.job_id,
        tenantId,
        kind: row.kind,
        targetId: row.project_id,
      }
      await this.#queue.enqueue(job)
      await this.#transactions.withTenantContext(tenantId, async (tx) => {
        await tx.query(
          `UPDATE lab_outbox
           SET sent_at = now()
           WHERE tenant_id = $1 AND job_id = $2 AND sent_at IS NULL`,
          [tenantId, row.job_id],
        )
      })
    }

    return rows.length
  }

  async relayTenants(tenantIds: readonly Id[], limit = 50): Promise<number> {
    let delivered = 0
    for (const tenantId of tenantIds) {
      delivered += await this.relayTenant(tenantId, limit)
    }
    return delivered
  }
}

export interface DevicePublicationOutbox {
  listPendingDevicePublicationJobs(limit: number): Promise<DevicePublicationJob[]>
  markDevicePublicationJobSent(jobId: Id): Promise<void>
}

export class DevicePublicationRelay {
  readonly #source: DevicePublicationOutbox
  readonly #queue: JobQueue

  constructor(source: DevicePublicationOutbox, queue: JobQueue) {
    this.#source = source
    this.#queue = queue
  }

  async dispatch(limit = 50): Promise<number> {
    const jobs = await this.#source.listPendingDevicePublicationJobs(limit)
    for (const job of jobs) {
      await this.#queue.enqueue(job)
      await this.#source.markDevicePublicationJobSent(job.jobId)
    }
    return jobs.length
  }
}
