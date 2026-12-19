<script setup lang="ts">
import { computed, onBeforeUnmount, ref } from 'vue'
import { UiButton, UiDialog, UiInput } from '@edu/ui'

const open = ref(false)
const heading = ref('')
const title = ref('')
const name = computed(() => title.value.trim())
let finish: (value: string | null) => void

function request(headingText: string): Promise<string | null> {
  title.value = '新建项目'
  heading.value = headingText
  open.value = true
  return new Promise(resolve => { finish = resolve })
}

function close(value: string | null = null): void {
  if (!open.value) return
  open.value = false
  finish(value)
}

onBeforeUnmount(() => close())
defineExpose({ request, close })
</script>

<template>
  <UiDialog :model-value="open" :title="heading" size="sm" @update:model-value="close()">
    <form @submit.prevent="name && close(name)">
      <UiInput
        v-model="title"
        label="项目名称"
        required
        autofocus
        :invalid="!name"
        :message="name ? '' : '请填写项目名称'"
        @focus="($event.target as HTMLInputElement).select()"
      />
    </form>
    <template #actions>
      <UiButton variant="secondary" @click="close()">取消</UiButton>
      <UiButton :disabled="!name" @click="close(name)">创建项目</UiButton>
    </template>
  </UiDialog>
</template>
