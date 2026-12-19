import { ref } from 'vue'
import { createRouter, createWebHistory } from 'vue-router'
import { errorMessage, request } from '../api'
import { useSessionStore } from '../stores/session'
import SignIn from '../views/SignIn.vue'

const portal = () => import('../portal/Portal.vue')
const platform = () => import('../platform/Platform.vue')
const experiment = () => import('../session/Experiment.vue')
export const startupError = ref('')

export const router = createRouter({
  history: createWebHistory(),
  routes: [
    { path: '/login', component: SignIn, props: { mode: 'school' } },
    { path: '/platform/login', component: SignIn, props: { mode: 'platform' } },
    { path: '/platform/setup', component: SignIn, props: { mode: 'setup' } },
    { path: '/platform/:section?/:id?', component: platform },
    { path: '/projects/:id', name: 'project', component: experiment, props: true },
    { path: '/templates/:id/edit', name: 'prepare', component: experiment, props: true },
    { path: '/', component: portal },
    { path: '/:section(assignments|courses|projects|templates|classes|accounts|entitlements|grading|statistics)/:id?', component: portal },
    { path: '/:pathMatch(.*)*', redirect: '/' }
  ]
})

let initialized = false

router.beforeEach(async to => {
  if (!initialized || to.path === '/platform/setup') {
    const { required } = await request('GET /platform/setup')
    if (required) return to.path === '/platform/setup' || '/platform/setup'
    initialized = true
    if (to.path === '/platform/setup') return '/platform/login'
  }
  const isPlatform = to.path.startsWith('/platform')
  const entry = isPlatform ? '/platform/login' : '/login'
  if (to.path === entry) return true
  const active = await useSessionStore().restore(isPlatform)
  if (!active) return { path: entry, query: { next: to.fullPath } }
})

router.onError(error => {
  startupError.value = errorMessage(error)
})
