import type { ChangeSet, Id } from '@edu/contracts'

export interface ChangeBuilder {
  deviceIds: Set<Id>
  connectionIds: Set<Id>
  boardIds: Set<Id>
  topologyChanged: boolean
}

export function createChangeBuilder(): ChangeBuilder {
  return {
    deviceIds: new Set(),
    connectionIds: new Set(),
    boardIds: new Set(),
    topologyChanged: false,
  }
}

export function cloneChangeBuilder(change: ChangeBuilder): ChangeBuilder {
  return {
    deviceIds: new Set(change.deviceIds),
    connectionIds: new Set(change.connectionIds),
    boardIds: new Set(change.boardIds),
    topologyChanged: change.topologyChanged,
  }
}

export function mergeChangeBuilder(target: ChangeBuilder, source: ChangeBuilder): void {
  for (const id of source.deviceIds) {
    target.deviceIds.add(id)
  }
  for (const id of source.connectionIds) {
    target.connectionIds.add(id)
  }
  for (const id of source.boardIds) {
    target.boardIds.add(id)
  }
  target.topologyChanged = target.topologyChanged || source.topologyChanged
}

export function toChangeSet(change: ChangeBuilder, editSeq: number): ChangeSet {
  return {
    editSeq,
    deviceIds: [...change.deviceIds],
    connectionIds: [...change.connectionIds],
    boardIds: [...change.boardIds],
    topologyChanged: change.topologyChanged,
  }
}

export function copyChangeSet(change: ChangeSet): ChangeSet {
  return {
    editSeq: change.editSeq,
    deviceIds: [...change.deviceIds],
    connectionIds: [...change.connectionIds],
    boardIds: [...change.boardIds],
    topologyChanged: change.topologyChanged,
  }
}
