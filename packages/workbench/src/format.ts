export function formatSimulationClock(seconds: number): string {
  const safe = Number.isFinite(seconds) ? Math.max(0, seconds) : 0
  const units = Math.round(safe * 100)
  const minutes = Math.floor(units / 6000)
  const remainder = units % 6000
  const secs = Math.floor(remainder / 100)
  const centis = remainder % 100
  const pad = (value: number): string => String(value).padStart(2, '0')
  return `${pad(minutes)}:${pad(secs)}.${pad(centis)}`
}

export function formatReadingValue(value: number): string {
  if (!Number.isFinite(value)) return '—'
  if (value === 0) return '0'
  const abs = Math.abs(value)
  if (abs >= 1000) return String(Number(value.toFixed(1)))
  if (abs >= 1) return String(Number(value.toFixed(2)))
  if (abs >= 0.001) return String(Number(value.toFixed(3)))
  return value.toExponential(2)
}

export function safeFilename(name: string): string {
  const cleaned = name.replace(/[\\/:*?"<>|]/g, '_').trim()
  return cleaned.length > 0 ? cleaned : '工作台'
}

export function errorMessage(error: unknown): string {
  if (error instanceof Error) return error.message
  return String(error)
}
