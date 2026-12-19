import { parseDesign, type ExperimentDesign } from '@edu/contracts'

export function cloneDesign(design: ExperimentDesign): ExperimentDesign {
  return structuredClone(design)
}

export function serializeDesign(design: ExperimentDesign): string {
  return JSON.stringify(parseDesign(design))
}

export function deserializeDesign(input: unknown): ExperimentDesign {
  if (typeof input === 'string') {
    return parseDesign(JSON.parse(input) as unknown)
  }
  return parseDesign(input)
}
