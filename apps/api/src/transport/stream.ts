import type { Response } from 'express'

const ABORTED = Symbol('aborted')

type NextResult<T> = IteratorResult<T> | typeof ABORTED

function nextOrAbort<T>(
  iterator: AsyncIterator<T>,
  signal: AbortSignal,
): Promise<NextResult<T>> {
  if (signal.aborted) {
    return Promise.resolve(ABORTED)
  }
  return new Promise<NextResult<T>>((resolve, reject) => {
    const onAbort = () => resolve(ABORTED)
    signal.addEventListener('abort', onAbort, { once: true })
    let pending: Promise<IteratorResult<T>>
    try {
      pending = Promise.resolve(iterator.next())
    } catch (error) {
      signal.removeEventListener('abort', onAbort)
      reject(error)
      return
    }
    pending.then(
      (result) => {
        signal.removeEventListener('abort', onAbort)
        resolve(result)
      },
      (error: unknown) => {
        signal.removeEventListener('abort', onAbort)
        reject(error)
      },
    )
  })
}

function waitForDrain(res: Response, signal: AbortSignal): Promise<void> {
  if (signal.aborted || res.destroyed) {
    return Promise.resolve()
  }
  return new Promise((resolve) => {
    const done = () => {
      res.off('drain', done)
      signal.removeEventListener('abort', done)
      resolve()
    }
    res.once('drain', done)
    signal.addEventListener('abort', done, { once: true })
  })
}

export async function streamNdjson<T>(
  res: Response,
  iterable: AsyncIterable<T>,
  signal: AbortSignal,
  requestId: string,
): Promise<void> {
  const iterator = iterable[Symbol.asyncIterator]()
  let started = false
  const startStream = () => {
    if (started) return
    started = true
    res.status(200)
    res.setHeader('Content-Type', 'application/x-ndjson; charset=utf-8')
    res.setHeader('Cache-Control', 'no-cache')
    res.flushHeaders()
  }

  let cancelling = false
  const cancel = () => {
    if (cancelling) return
    cancelling = true
    const returned = iterator.return?.()
    if (returned !== undefined) {
      void Promise.resolve(returned).catch((error: unknown) => {
        if (!signal.aborted) {
          console.error(
            `[api] requestId=${requestId} 取消流失败: ${error instanceof Error ? error.message : String(error)}`,
          )
        }
      })
    }
  }

  try {
    for (;;) {
      const next = await nextOrAbort(iterator, signal)
      if (next === ABORTED) {
        cancel()
        break
      }
      if (next.done === true) {
        startStream()
        break
      }
      const line = `${JSON.stringify(next.value)}\n`
      startStream()
      if (!res.write(line)) {
        await waitForDrain(res, signal)
        if (signal.aborted) {
          cancel()
          break
        }
      }
    }
  } catch (error) {
    cancel()
    if (!started) {
      throw error
    }
    console.error(
      `[api] requestId=${requestId} 流响应失败: ${error instanceof Error ? error.message : String(error)}`,
    )
    if (!res.destroyed) {
      res.destroy(error instanceof Error ? error : undefined)
    }
    return
  }

  if (signal.aborted) {
    if (!res.destroyed) {
      res.destroy()
    }
    return
  }
  if (!res.writableEnded) {
    res.end()
  }
}
