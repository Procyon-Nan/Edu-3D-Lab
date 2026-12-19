<script setup lang="ts">
import type { Component } from 'vue'
import { Inbox } from 'lucide-vue-next'

interface Props {
  title: string
  description?: string
  icon?: Component
}

withDefaults(defineProps<Props>(), {
  icon: () => Inbox,
})
</script>

<template>
  <div class="ui-state ui-empty-state">
    <div class="ui-state__icon" aria-hidden="true">
      <slot name="icon">
        <component :is="icon" :size="24" />
      </slot>
    </div>
    <p class="ui-state__title">{{ title }}</p>
    <p v-if="description" class="ui-state__description">{{ description }}</p>
    <div v-if="$slots.actions" class="ui-state__actions">
      <slot name="actions" />
    </div>
  </div>
</template>
