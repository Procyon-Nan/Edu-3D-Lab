import type { StyleValue } from 'vue'

export function controlAttrs(attrs: Record<string, unknown>): Record<string, unknown> {
  const rest = { ...attrs }
  delete rest.class
  delete rest.style
  return rest
}

export function rootStyle(attrs: Record<string, unknown>): StyleValue | undefined {
  return attrs.style as StyleValue | undefined
}
