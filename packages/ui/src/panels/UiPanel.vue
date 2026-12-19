<script setup lang="ts">
interface Props {
  title?: string
  description?: string
  padding?: 'none' | 'sm' | 'md' | 'lg'
  variant?: 'card' | 'flat'
}

withDefaults(defineProps<Props>(), {
  padding: 'md',
  variant: 'card',
})
</script>

<template>
  <section class="ui-panel" :class="[`ui-panel--${variant}`, `ui-panel--padding-${padding}`]">
    <header v-if="title || description || $slots.header || $slots.actions" class="ui-panel__header">
      <div class="ui-panel__heading">
        <slot name="header">
          <h3 v-if="title" class="ui-panel__title">{{ title }}</h3>
          <p v-if="description" class="ui-panel__description">{{ description }}</p>
        </slot>
      </div>
      <div v-if="$slots.actions" class="ui-panel__actions">
        <slot name="actions" />
      </div>
    </header>
    <div class="ui-panel__body">
      <slot />
    </div>
    <footer v-if="$slots.footer" class="ui-panel__footer">
      <slot name="footer" />
    </footer>
  </section>
</template>
