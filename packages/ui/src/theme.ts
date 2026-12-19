export type ThemeName = 'light' | 'dark'

export const THEME_ATTRIBUTE = 'data-theme'

/** 在指定根节点写入 data-theme，浅色与深色变量随之切换。 */
export function applyTheme(theme: ThemeName, root: HTMLElement = document.documentElement): void {
  root.setAttribute(THEME_ATTRIBUTE, theme)
}

export function readTheme(root: HTMLElement = document.documentElement): ThemeName {
  return root.getAttribute(THEME_ATTRIBUTE) === 'dark' ? 'dark' : 'light'
}

export function observeTheme(
  listener: (theme: ThemeName) => void,
  root: HTMLElement = document.documentElement,
): () => void {
  let current = readTheme(root)
  const observer = new MutationObserver(() => {
    const next = readTheme(root)
    if (next === current) return
    current = next
    listener(next)
  })
  observer.observe(root, { attributes: true, attributeFilter: [THEME_ATTRIBUTE] })
  return () => observer.disconnect()
}
