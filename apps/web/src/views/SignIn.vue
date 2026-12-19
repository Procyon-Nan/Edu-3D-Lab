<script setup lang="ts">
import { computed, ref, watch } from 'vue'
import { useRoute, useRouter } from 'vue-router'
import { ArrowRight, Building2, KeyRound, UserRound } from 'lucide-vue-next'
import { UiButton, UiInput } from '@edu/ui'
import { errorMessage, request } from '../api'
import { useSessionStore } from '../stores/session'
import ThemeToggle from '../components/ThemeToggle.vue'
import Brand from '../components/Brand.vue'
import rover from '../art/rover.webp'

const props = defineProps<{ mode: 'school' | 'platform' | 'setup' }>()
const store = useSessionStore()
const route = useRoute()
const router = useRouter()
const schoolCode = ref('')
const loginId = ref('')
const password = ref('')
const confirmation = ref('')
const error = ref('')
const busy = ref(false)
const setup = computed(() => props.mode === 'setup')
const school = computed(() => props.mode === 'school')
const headings = {
  school: '院校登录',
  platform: '平台管理登录',
  setup: '创建首个平台账号'
}
const submitLabel = computed(() => setup.value ? '创建账号并进入平台' : '登录')

watch(() => props.mode, () => {
  error.value = ''
  password.value = ''
  confirmation.value = ''
  loginId.value = ''
})

async function submit() {
  if (setup.value && password.value !== confirmation.value) {
    error.value = '两次输入的密码不一致'
    return
  }
  error.value = ''
  busy.value = true
  try {
    const credentials = { loginId: loginId.value.trim(), password: password.value }
    if (school.value) {
      store.school = await request('POST /session', { ...credentials, schoolCode: schoolCode.value.trim() })
    } else {
      const path = setup.value ? 'POST /platform/setup' : 'POST /platform/session'
      store.platform = await request(path, credentials)
    }
    const next = route.query.next
    const landing = school.value ? '/' : '/platform'
    if (typeof next === 'string' && next.startsWith('/') && !next.startsWith('//')
        && next.startsWith('/platform') === !school.value) {
      await router.replace(next)
    } else {
      await router.replace(landing)
    }
  } catch (cause) {
    error.value = errorMessage(cause)
  } finally {
    busy.value = false
  }
}
</script>

<template>
  <main class="sign-in">
    <section class="exhibit" aria-label="Edu-3D-Lab">
      <div class="exhibit-copy">
        <Brand />
        <h1>三维虚拟实训平台</h1>
        <p>电路实验 · 机器人仿真 · 工业实训</p>
      </div>
      <div class="rover">
        <div class="orbit" />
        <img :src="rover" alt="搭载 ESP32 与双传感器的循迹小车" />
      </div>
    </section>
    <section class="entry">
      <div class="theme"><ThemeToggle /></div>
      <form @submit.prevent="submit">
        <header>
          <h2>{{ headings[mode] }}</h2>
          <p v-if="setup">首个账号可管理院校、制作设备和发布课程。</p>
          <p v-else-if="school">使用学校分配的账号进入实验室</p>
          <p v-else>使用运营、教研或设备制作账号登录</p>
        </header>
        <UiInput v-if="school" v-model="schoolCode" label="学校标识" placeholder="请输入学校标识"
          name="schoolCode" autocomplete="organization" size="lg" required>
          <template #prefix><Building2 :size="17" /></template>
        </UiInput>
        <UiInput v-model="loginId" :label="school ? '学号或工号' : '平台账号'"
          :placeholder="school ? '请输入学号或工号' : '请输入平台账号'"
          name="loginId" autocomplete="username" size="lg" required>
          <template #prefix><UserRound :size="17" /></template>
        </UiInput>
        <UiInput v-model="password" label="密码" type="password" :placeholder="setup ? '设置登录密码' : '请输入密码'"
          name="password" :autocomplete="setup ? 'new-password' : 'current-password'" size="lg" required>
          <template #prefix><KeyRound :size="17" /></template>
        </UiInput>
        <UiInput v-if="setup" v-model="confirmation" label="确认密码" type="password"
          name="confirmation" autocomplete="new-password" placeholder="请再次输入密码" size="lg" required>
          <template #prefix><KeyRound :size="17" /></template>
        </UiInput>
        <p v-if="error" class="error" role="alert">{{ error }}</p>
        <UiButton type="submit" variant="primary" size="lg" :loading="busy" block>
          {{ submitLabel }} <ArrowRight :size="18" />
        </UiButton>
        <RouterLink v-if="mode === 'platform'" to="/login">返回院校登录</RouterLink>
      </form>
    </section>
  </main>
</template>

<style scoped>
.sign-in {
  min-height: 100dvh;
  display: grid;
  grid-template-columns: 55fr 45fr;
  background: var(--paper);
}
.exhibit {
  position: relative;
  isolation: isolate;
  overflow: hidden;
  display: grid;
  grid-template-rows: min-content 1fr;
  background: radial-gradient(ellipse at 85% 74%, #69bcff, transparent 57%),
    linear-gradient(150deg, #1235a0 0%, #235bea 52%, #3175ed 100%);
  color: white;
  --ink: white;
  --action: #ffffff27;
}
.exhibit::before {
  content: '';
  position: absolute;
  inset: 0;
  background-image: linear-gradient(#c9e8ff20 1px, transparent 1px),
    linear-gradient(90deg, #c9e8ff20 1px, transparent 1px);
  background-size: 42px 42px;
  mask-image: linear-gradient(150deg, transparent 8%, black 68%);
  z-index: -1;
}
.exhibit-copy { padding: clamp(42px, 7vh, 86px) 0 0 12%; }
.exhibit h1 {
  margin: clamp(64px, 11vh, 142px) 0 14px;
  font-size: clamp(32px, 3.35vw, 58px);
  line-height: 1.2;
  letter-spacing: .025em;
  font-weight: 680;
}
.exhibit p { font-size: clamp(15px, 1.32vw, 22px); color: #deebff; }
.rover {
  display: grid;
  place-items: center;
  min-height: 310px;
  position: relative;
  padding-bottom: 5vh;
}
.rover img {
  width: min(80%, 71vh);
  filter: drop-shadow(0 34px 26px #061d8348);
  position: relative;
}
.orbit, .orbit::before, .orbit::after {
  border: 1px solid #d4eeff78;
  border-radius: 50%;
  position: absolute;
}
.orbit {
  width: 75%;
  aspect-ratio: 1;
  transform: translateY(14%) scaleY(.39);
  background: #abddff21;
}
.orbit::before, .orbit::after { content: ''; inset: -13%; }
.orbit::after { inset: 8%; border-style: dashed; }
.entry { position: relative; display: grid; place-items: center; padding: 72px 42px; }
.theme { position: absolute; right: 32px; top: 26px; }
form { display: grid; width: min(100%, 370px); gap: 22px; }
header { margin-bottom: 10px; }
h2 { color: var(--ink); font-size: 30px; line-height: 1.35; letter-spacing: -.5px; }
header p { color: var(--sub); margin-top: 9px; font-size: 14px; }
.error { color: var(--danger); }
a { color: var(--blue); justify-self: center; text-decoration: none; }
a:hover { text-decoration: underline; }
</style>
