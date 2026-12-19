import type { Sample } from '@edu/contracts'
import type { ThemeName } from '../theme'

export interface SignalSeries {
  id: string
  label: string
  unit: string
  /** 按仿真时间升序排列的只读采样，valid=false 表示该处缺失并在图中留空。 */
  samples: readonly Sample[]
  color?: string
}

export interface SignalTimeWindow {
  start: number
  end: number
}

export type SignalPlotMode = 'waveform' | 'digital'

/** 离屏导出 PNG 的输入；输出包含坐标轴、单位与当前选中通道的图例。 */
export interface SignalPngOptions {
  mode?: SignalPlotMode | undefined
  series: readonly SignalSeries[]
  view?: SignalTimeWindow | undefined
  selected?: readonly string[] | undefined
  title?: string | undefined
  timeUnit?: string | undefined
  timeDivisions?: number | undefined
  /** 按单位分区绘制。没有指定量程的单位按可见样本自动计算。 */
  unitRanges?: Readonly<Record<string, { min: number; max: number }>> | undefined
  width?: number | undefined
  height?: number | undefined
  pixelRatio?: number | undefined
  theme?: ThemeName | undefined
  yMin?: number | undefined
  yMax?: number | undefined
  includeZero?: boolean | undefined
  cursorTime?: number | undefined
}
