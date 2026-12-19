import { canPublishDevice } from '@edu/server-identity'
import type { ReviewJob } from '@edu/contracts'
import {
  listPendingDevicePublicationJobs, markDevicePublicationJobSent, publishDeviceVersion
} from '@edu/server-catalog'
import {
  DevicePublicationRelay, LabOutboxRelay, type WorkerOptions, type QueueJob
} from '../../platform'
import type { Runtime } from './server'

export function createWorkerService(
  { transactions, queue, storage }: Runtime,
  reviewSubmission: (job: ReviewJob) => Promise<void>
) {
  const { withPlatformContext } = transactions
  const reviews = new LabOutboxRelay({ transactions, queue })
  const devices = new DevicePublicationRelay({
    listPendingDevicePublicationJobs: limit => withPlatformContext(db =>
      listPendingDevicePublicationJobs(db, limit)
    ),
    markDevicePublicationJobSent: id => withPlatformContext(db =>
      markDevicePublicationJobSent(db, id)
    )
  }, queue)

  async function dispatch() {
    const tenants = await withPlatformContext(async db => {
      const rows = await db.query<{ tenant_id: string }>('SELECT tenant_id FROM lab_tenant')
      return rows.rows.map(row => row.tenant_id)
    })
    const deviceJobs = await devices.dispatch()
    const tenantJobs = await reviews.relayTenants(tenants)
    return { tenantJobs, deviceJobs }
  }

  function processJob(job: QueueJob) {
    if (job.kind === 'review') return reviewSubmission(job)
    return withPlatformContext(db => publishDeviceVersion(db, job, {
      storage,
      now: undefined,
      canPublishDevice: accountId => canPublishDevice(db, accountId)
    }))
  }

  return {
    dispatch,
    processJob,
    createConsumer: (options?: WorkerOptions) => queue.createWorker(processJob, options)
  }
}

export type WorkerService = ReturnType<typeof createWorkerService>
