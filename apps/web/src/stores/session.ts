import { computed, ref } from 'vue'
import { defineStore } from 'pinia'
import type { PlatformSessionView, SessionView } from '@edu/contracts'
import { ApiError, request } from '../api'

export const useSessionStore = defineStore('session', () => {
  const school = ref<SessionView | null>(null)
  const platform = ref<PlatformSessionView | null>(null)
  const schoolAdmin = computed(() => school.value?.roles.includes('school-admin') ?? false)
  const aiReviewEnabled = computed(() => school.value?.services.includes('ai-review') === true)
  const teacher = computed(() => schoolAdmin.value || school.value?.roles.includes('teacher') === true)

  async function restore(isPlatform: boolean) {
    try {
      if (isPlatform) {
        if (!platform.value) platform.value = await request('GET /platform/session')
      } else if (!school.value) {
        school.value = await request('GET /session')
      }
      return true
    } catch (error) {
      if (error instanceof ApiError && error.status === 401) return false
      throw error
    }
  }

  async function logout(isPlatform: boolean) {
    if (isPlatform) {
      await request('DELETE /platform/session')
      platform.value = null
    } else {
      await request('DELETE /session')
      school.value = null
    }
  }

  return { school, platform, schoolAdmin, teacher, aiReviewEnabled, restore, logout }
})
