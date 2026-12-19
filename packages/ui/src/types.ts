import type { Component } from 'vue'

export type UiSize = 'sm' | 'md' | 'lg'

export type UiTone = 'neutral' | 'accent' | 'success' | 'warning' | 'danger'

export type UiButtonVariant = 'primary' | 'secondary' | 'ghost' | 'danger'

export interface UiSelectOption<T extends string | number = string> {
  value: T
  label: string
  disabled?: boolean
}

export interface UiTabItem {
  id: string
  label: string
  icon?: Component
  disabled?: boolean
  badge?: string | number
}

export interface UiMenuItem {
  id: string
  label: string
  icon?: Component
  disabled?: boolean
  danger?: boolean
  shortcut?: string
  separatorBefore?: boolean
}

export type SaveStatus = 'saved' | 'saving' | 'unsaved' | 'error'

export type DialogSize = 'sm' | 'md' | 'lg'

export type DialogCloseReason = 'escape' | 'backdrop' | 'button'
