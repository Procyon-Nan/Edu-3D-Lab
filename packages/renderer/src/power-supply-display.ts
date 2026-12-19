import * as THREE from 'three/webgpu'
import { DETAIL_TIERS } from './palette'
import type { DetailLevel } from './types'

export type PowerSupplyDisplayMode = 'off' | 'set' | 'live'

export interface PowerSupplyDisplayState {
  mode: PowerSupplyDisplayMode
  voltageV: number | null
  currentA: number | null
}

export interface PowerSupplyDisplay {
  readonly texture: THREE.CanvasTexture
  update(state: PowerSupplyDisplayState): void
  dispose(): void
}

const DISPLAY_WIDTH_M = 0.075
const DISPLAY_HEIGHT_M = 0.024

const COLOR_READING = '#7de0d0'
const COLOR_LABEL = '#a6d1cc'
const COLOR_DIVIDER = '#3f6865'
const COLOR_SET = '#f0b74e'

function formatReading(value: number | null, precision: number): string {
  if (value === null) return '—'
  const text = value.toFixed(precision)
  return Number(text) === 0 ? text.replace('-', '') : text
}

function displayReadings(state: PowerSupplyDisplayState) {
  const current = state.currentA
  const milli = state.mode === 'live' && current !== null && Math.abs(current) < 0.1
  return {
    mode: state.mode,
    voltage: formatReading(state.voltageV, 2),
    current: milli ? formatReading(current * 1000, 2) : formatReading(current, 3),
    unit: milli ? 'mA' : 'A',
  }
}

function drawPowerSupplyDisplay(
  pen: CanvasRenderingContext2D,
  width: number,
  height: number,
  state: ReturnType<typeof displayReadings>,
): void {
  pen.clearRect(0, 0, width, height)
  pen.textBaseline = 'middle'

  if (state.mode === 'off') {
    pen.fillStyle = COLOR_SET
    pen.textAlign = 'center'
    pen.font = `700 ${Math.round(height * 0.44)}px "Consolas", "Courier New", monospace`
    pen.fillText('OFF', width * 0.5, height * 0.52)
    return
  }

  const setMode = state.mode === 'set'
  const valueColor = setMode ? COLOR_SET : COLOR_READING
  const row1Y = height * 0.31
  const row2Y = height * 0.80
  const dividerY = height * 0.51
  const padX = width * 0.05

  pen.strokeStyle = COLOR_DIVIDER
  pen.lineWidth = Math.max(1, height * 0.012)
  pen.beginPath()
  pen.moveTo(padX, dividerY)
  pen.lineTo(width * 0.955, dividerY)
  pen.stroke()

  const badgeX0 = width * 0.80
  const badgeX1 = width * 0.955
  const badgeY0 = height * 0.07
  const badgeY1 = height * 0.24
  pen.strokeStyle = valueColor
  pen.lineWidth = Math.max(1, height * 0.012)
  pen.strokeRect(badgeX0, badgeY0, badgeX1 - badgeX0, badgeY1 - badgeY0)

  pen.fillStyle = valueColor
  pen.textAlign = 'center'
  pen.font = `700 ${Math.round(height * 0.135)}px "Consolas", "Courier New", monospace`
  pen.fillText(setMode ? 'SET' : 'ON', (badgeX0 + badgeX1) / 2, (badgeY0 + badgeY1) / 2)

  pen.fillStyle = COLOR_LABEL
  pen.textAlign = 'left'
  pen.font = `700 ${Math.round(height * 0.115)}px Arial, sans-serif`
  pen.fillText('VOLTAGE', padX, row1Y)
  pen.fillText('CURRENT', padX, row2Y)

  pen.fillStyle = valueColor
  pen.font = `700 ${Math.round(height * 0.32)}px "Consolas", "Courier New", monospace`
  pen.textAlign = 'right'
  pen.fillText(state.voltage, width * 0.70, row1Y, width * 0.37)
  pen.fillText(state.current, width * 0.70, row2Y, width * 0.37)

  pen.textAlign = 'left'
  pen.font = `700 ${Math.round(height * 0.20)}px Arial, sans-serif`
  pen.fillText('V', width * 0.725, row1Y)
  pen.fillText(state.unit, width * 0.725, row2Y)
}

export function createPowerSupplyDisplay(detail: DetailLevel): PowerSupplyDisplay {
  const width = DETAIL_TIERS[detail].maxTextureSize
  const height = Math.round((width * DISPLAY_HEIGHT_M) / DISPLAY_WIDTH_M)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const pen = canvas.getContext('2d')
  if (pen === null) throw new Error('无法创建 2D 画布上下文')
  const texture = new THREE.CanvasTexture(canvas)
  texture.colorSpace = THREE.SRGBColorSpace
  texture.anisotropy = 8
  let lastKey = ''
  const display: PowerSupplyDisplay = {
    texture,
    update(state) {
      const reading = displayReadings(state)
      const key = `${reading.mode}|${reading.voltage}|${reading.current}|${reading.unit}`
      if (key === lastKey) return
      lastKey = key
      drawPowerSupplyDisplay(pen, width, height, reading)
      texture.needsUpdate = true
    },
    dispose() {
      texture.dispose()
      canvas.width = 0
      canvas.height = 0
    },
  }
  display.update({ mode: 'off', voltageV: null, currentA: null })
  return display
}
