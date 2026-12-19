import { readTheme, type ThemeName } from '../theme'
import type { SignalSeries } from './types'

export interface ChartPalette {
  surface: string
  heading: string
  grid: string
  axis: string
  text: string
  muted: string
  zero: string
  crosshair: string
  pointRing: string
  accent: string
  channels: readonly string[]
}

export const CHANNEL_COUNT = 8

/**
 * Canvas 配色与 src/style.css 中 --ui-chart-*、--ui-channel-* 变量保持一致。
 * 运行时画布优先读取元素上的 CSS 变量，使主题切换和局部覆盖同步生效。
 */
export const CHART_THEMES: Record<ThemeName, ChartPalette> = {
  light: {
    surface: '#ffffff',
    heading: '#19263b',
    grid: '#e7ecf3',
    axis: '#cfd8e5',
    text: '#738199',
    muted: '#68778e',
    zero: '#9aabc1',
    crosshair: '#8495af',
    pointRing: '#ffffff',
    accent: '#205cea',
    channels: ['#205cea', '#e57a22', '#16866e', '#7a55d9', '#0f8ea3', '#c2477a', '#a97600', '#5d6b82'],
  },
  dark: {
    surface: '#192233',
    heading: '#edf4ff',
    grid: '#2c3a50',
    axis: '#3c4b63',
    text: '#a1b0c9',
    muted: '#9caec5',
    zero: '#63758f',
    crosshair: '#8495af',
    pointRing: '#192233',
    accent: '#8aacff',
    channels: ['#8aacff', '#ffa25e', '#51d4ad', '#b39bff', '#58cfe0', '#f08bb4', '#e7c45a', '#aab7cc'],
  },
}

export function resolveChartPalette(element: Element): ChartPalette {
  const styles = getComputedStyle(element)
  const fallback = CHART_THEMES[readTheme()]
  const read = (name: string, base: string): string => styles.getPropertyValue(name).trim() || base
  const channels = fallback.channels.map((base, index) => read(`--ui-channel-${index + 1}`, base))
  return {
    surface: read('--ui-chart-surface', fallback.surface),
    heading: read('--ui-color-text-strong', fallback.heading),
    grid: read('--ui-chart-grid', fallback.grid),
    axis: read('--ui-chart-axis', fallback.axis),
    text: read('--ui-chart-text', fallback.text),
    muted: read('--ui-chart-muted', fallback.muted),
    zero: read('--ui-chart-zero', fallback.zero),
    crosshair: read('--ui-chart-crosshair', fallback.crosshair),
    pointRing: read('--ui-chart-point-ring', fallback.pointRing),
    accent: read('--ui-color-accent', fallback.accent),
    channels,
  }
}

export function resolveSeriesColor(series: SignalSeries, index: number, palette: ChartPalette): string {
  return series.color ?? palette.channels[index % palette.channels.length]
}

export function seriesColorStyle(index: number, color?: string): Record<string, string> {
  return {
    '--ui-series-color': color ?? `var(--ui-channel-${(index % CHANNEL_COUNT) + 1})`,
  }
}
