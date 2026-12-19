import type { DeviceDefinition } from '@edu/contracts'

export interface CommandEnvironment {
  definitions: DeviceDefinition[]
  definitionIndex: Map<string, DeviceDefinition>
}
