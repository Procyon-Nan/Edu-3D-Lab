import type { Id } from '@edu/contracts'

interface TimerRecord {
  period: number
  periodic: boolean
  nextDue: number
  ownerRunId: Id | null
}

const EPSILON = 1e-9

/**
 * 仿真时钟与硬件定时器登记表。
 * 时间只由调度器通过 setTime 推进；暂停期间不调用 setTime，等待与定时器自然冻结。
 */
export class SimClock {
  private time = 0
  private runId: Id | null = null
  private readonly timers = new Map<number, TimerRecord>()

  setTime(seconds: number): void {
    this.time = seconds
  }

  now(): number {
    return this.time
  }

  setRunId(runId: Id): void {
    this.runId = runId
  }

  startTimer(id: number, periodMs: number, periodic: boolean): void {
    const period = periodMs / 1000
    if (!Number.isFinite(period) || period <= 0) {
      throw new RangeError(`Timer period must be positive, got ${periodMs} ms`)
    }
    this.timers.set(id, {
      period,
      periodic,
      nextDue: this.time + period,
      ownerRunId: this.runId,
    })
  }

  stopTimer(id: number): void {
    this.timers.delete(id)
  }

  clearTimers(): void {
    this.timers.clear()
  }

  nextTimerDue(): number | null {
    let next: number | null = null
    for (const timer of this.timers.values()) {
      if (timer.ownerRunId !== this.runId) {
        continue
      }
      if (next === null || timer.nextDue < next) {
        next = timer.nextDue
      }
    }
    return next
  }

  takeDueTimer(): number {
    let selectedId = -1
    let selected: TimerRecord | null = null
    for (const [id, timer] of this.timers) {
      if (timer.ownerRunId !== this.runId) {
        continue
      }
      if (timer.nextDue > this.time + EPSILON) {
        continue
      }
      if (selected === null || timer.nextDue < selected.nextDue) {
        selectedId = id
        selected = timer
      }
    }
    if (selected === null) {
      return -1
    }
    if (!selected.periodic) {
      this.timers.delete(selectedId)
    } else {
      const elapsed = this.time - selected.nextDue
      // 到期判断带容差，浮点边界处 elapsed 可能为极小负数，至少推进一个周期避免重复触发。
      const periods = Math.max(1, Math.floor(elapsed / selected.period) + 1)
      selected.nextDue += periods * selected.period
    }
    return selectedId
  }
}
