import type { Id, ReviewJob } from '@edu/contracts'

export interface DevicePublicationJob {
  readonly jobId: Id
  readonly kind: 'device-publication'
}

export type QueueJob = ReviewJob | DevicePublicationJob
