import type { ExperimentDesign } from '@edu/contracts'
import { circuitScene } from './circuit'
import { robotScene } from './robot'
import { industrialScene } from './industrial'
import { courseScene } from './course'

export const scenes: Record<string, ExperimentDesign> = {
  circuit: circuitScene,
  robot: robotScene,
  industrial: industrialScene,
  course: courseScene,
}

export { circuitScene, robotScene, industrialScene, courseScene }
export { courseEdition, courseEditions } from './course'
