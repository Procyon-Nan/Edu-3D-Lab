<script setup lang="ts">
import { computed } from 'vue'
import type { Component } from 'vue'
import { useRouter } from 'vue-router'
import { BookOpen, Boxes, Building2, Bot } from 'lucide-vue-next'
import { UiButton } from '@edu/ui'
import { useSessionStore } from '../../stores/session'
import rover from '../../art/rover.webp'
import type { PlatformRole } from '../shared'

interface QuickCard {
  title: string
  text: string
  icon: Component
  actions: { label: string; to: string; primary?: boolean }[]
}

const router = useRouter()
const session = useSessionStore()
const roles = computed<PlatformRole[]>(() => session.platform?.roles ?? [])

const cards = computed<QuickCard[]>(() => {
  const result: QuickCard[] = []
  if (roles.value.includes('operations')) {
    result.push({
      title: '院校开通与套餐授权',
      text: '开通院校及首任管理员，按合同开通套餐并管理授权有效期。',
      icon: Building2,
      actions: [
        { label: '开通院校', to: '/platform/tenants', primary: true },
        { label: '权益与授权', to: '/platform/grants' },
      ],
    })
    result.push({
      title: '账号与模型配置',
      text: '创建平台账号并分配角色，维护模型供应商与场景选模。',
      icon: Bot,
      actions: [
        { label: '平台账号', to: '/platform/accounts', primary: true },
        { label: '模型配置', to: '/platform/ai' },
      ],
    })
  }
  if (roles.value.includes('content-author')) {
    result.push({
      title: '课程制作',
      text: '编辑课程章节、实验设计与教学步骤，保存并发布版本。',
      icon: BookOpen,
      actions: [{ label: '进入课程制作', to: '/platform/courses', primary: true }],
    })
  }
  if (roles.value.includes('device-author')) {
    result.push({
      title: '设备制作',
      text: '上传外观资产，标定端口与部件，试运行后发布设备版本。',
      icon: Boxes,
      actions: [{ label: '进入设备制作', to: '/platform/devices', primary: true }],
    })
  }
  return result
})
</script>

<template>
  <div class="plat-page">
    <section class="plat-hero">
      <div class="plat-hero__copy">
        <p class="plat-hero__eyebrow">EDU-3D-LAB</p>
        <h1 class="plat-hero__title">平台管理后台</h1>
        <p class="plat-hero__text">学校开通、套餐授权、课程制作与设备发布统一在此管理。</p>
      </div>
      <div class="plat-hero__art" aria-hidden="true">
        <img :src="rover" alt="" />
      </div>
    </section>

    <section class="plat-quick-grid" aria-label="常用入口">
      <article v-for="card in cards" :key="card.title" class="plat-panel plat-quick-card">
        <span class="plat-quick-card__icon">
          <component :is="card.icon" :size="20" aria-hidden="true" />
        </span>
        <h2 class="plat-panel__title">{{ card.title }}</h2>
        <p class="plat-card__text">{{ card.text }}</p>
        <div class="plat-quick-card__links">
          <UiButton
            v-for="action in card.actions"
            :key="action.to"
            :variant="action.primary ? 'primary' : 'secondary'"
            @click="router.push(action.to)"
          >
            {{ action.label }}
          </UiButton>
        </div>
      </article>
    </section>
  </div>
</template>
