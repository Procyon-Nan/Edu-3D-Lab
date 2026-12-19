import type { PortSpec, Vec3 } from '@edu/contracts'
import type { BreadboardNetSpec } from './types'
import { elec } from './device'
import { pose } from './pose'

export const BREADBOARD_ROWS = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i', 'j'] as const
export const BREADBOARD_COLUMNS = 63
export const BREADBOARD_RAIL_HOLES = 50
export const BREADBOARD_PITCH_M = 0.00254

const RAIL_NAMES = ['rail-top-pos', 'rail-top-neg', 'rail-bottom-pos', 'rail-bottom-neg'] as const

const RAIL_Z: Record<(typeof RAIL_NAMES)[number], number> = {
  'rail-top-pos': -0.02032,
  'rail-top-neg': -0.02286,
  'rail-bottom-pos': 0.02032,
  'rail-bottom-neg': 0.02286,
}

export function breadboardTerminalPosition(row: string, column: number): Vec3 {
  const rowIndex = BREADBOARD_ROWS.indexOf(row as (typeof BREADBOARD_ROWS)[number])
  const x = (column - 32) * BREADBOARD_PITCH_M
  const z =
    rowIndex < 5
      ? -0.01524 + rowIndex * BREADBOARD_PITCH_M
      : 0.00508 + (rowIndex - 5) * BREADBOARD_PITCH_M
  return [x, 0, z]
}

export function breadboardRailPosition(rail: (typeof RAIL_NAMES)[number], index: number): Vec3 {
  return [(index - 25.5) * BREADBOARD_PITCH_M, 0, RAIL_Z[rail]]
}

export function breadboardTerminalId(row: string, column: number): string {
  return `${row}${column}`
}

export function breadboardRailId(rail: (typeof RAIL_NAMES)[number], index: number): string {
  return `${rail}-${index}`
}

let cachedPorts: PortSpec[] | null = null
let cachedNets: BreadboardNetSpec[] | null = null

export function breadboardPorts(): PortSpec[] {
  if (cachedPorts) {
    return cachedPorts
  }
  const ports: PortSpec[] = []
  for (let column = 1; column <= BREADBOARD_COLUMNS; column += 1) {
    for (const row of BREADBOARD_ROWS) {
      ports.push(
        elec(
          breadboardTerminalId(row, column),
          pose(breadboardTerminalPosition(row, column)),
          'passive',
        ),
      )
    }
  }
  for (const rail of RAIL_NAMES) {
    for (let index = 1; index <= BREADBOARD_RAIL_HOLES; index += 1) {
      ports.push(
        elec(breadboardRailId(rail, index), pose(breadboardRailPosition(rail, index)), 'passive'),
      )
    }
  }
  cachedPorts = ports
  return ports
}

export function breadboardNets(): BreadboardNetSpec[] {
  if (cachedNets) {
    return cachedNets
  }
  const nets: BreadboardNetSpec[] = []
  for (let column = 1; column <= BREADBOARD_COLUMNS; column += 1) {
    nets.push({
      id: `terminal-${column}-upper`,
      kind: 'terminal-column',
      ports: ['a', 'b', 'c', 'd', 'e'].map((row) => breadboardTerminalId(row, column)),
    })
    nets.push({
      id: `terminal-${column}-lower`,
      kind: 'terminal-column',
      ports: ['f', 'g', 'h', 'i', 'j'].map((row) => breadboardTerminalId(row, column)),
    })
  }
  for (const rail of RAIL_NAMES) {
    const left: string[] = []
    const right: string[] = []
    for (let index = 1; index <= BREADBOARD_RAIL_HOLES; index += 1) {
      if (index <= 25) {
        left.push(breadboardRailId(rail, index))
      } else {
        right.push(breadboardRailId(rail, index))
      }
    }
    nets.push({ id: `${rail}-left`, kind: 'power-rail', ports: left })
    nets.push({ id: `${rail}-right`, kind: 'power-rail', ports: right })
  }
  cachedNets = nets
  return nets
}
