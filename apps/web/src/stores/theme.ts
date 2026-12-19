import { ref } from 'vue'
import { defineStore } from 'pinia'
import { applyTheme, type ThemeName } from '@edu/ui'

export const useThemeStore = defineStore('theme', () => {
  const theme = ref<ThemeName>('light')
  function toggle() {
    theme.value = theme.value === 'light' ? 'dark' : 'light'
    applyTheme(theme.value)
  }
  return { theme, toggle }
})
