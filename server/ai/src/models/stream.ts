import { streamText } from 'ai'
import type { ResolvedModel } from '../types'

export async function streamTextToText(input: {
  model: ResolvedModel
  system: string
  prompt: string
  abortSignal?: AbortSignal
}): Promise<string> {
  const options: Parameters<typeof streamText>[0] = {
    model: input.model,
    system: input.system,
    prompt: input.prompt,
    maxRetries: 0,
    ...(input.abortSignal !== undefined ? { abortSignal: input.abortSignal } : {}),
  }
  const result = streamText(options)
  let text = ''
  let streamError: unknown = null
  for await (const part of result.fullStream) {
    if (part.type === 'text-delta') {
      text += part.text
    } else if (part.type === 'error') {
      streamError = part.error
    }
  }
  if (streamError !== null) {
    throw streamError
  }
  const finishReason = await result.finishReason
  if (finishReason === 'length') {
    throw new Error('模型输出被截断')
  }
  if (finishReason === 'content-filter' || finishReason === 'error') {
    throw new Error(`模型生成失败: ${finishReason}`)
  }
  return text
}
