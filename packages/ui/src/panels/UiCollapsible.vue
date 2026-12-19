<script setup lang="ts">
import { computed, useId } from 'vue'
import { ChevronRight } from 'lucide-vue-next'

interface Props {
  modelValue?: boolean
  title?: string
  disabled?: boolean
  dense?: boolean
}

const props = withDefaults(defineProps<Props>(), {
  modelValue: true,
  disabled: false,
  dense: false,
})

const emit = defineEmits<{
  'update:modelValue': [value: boolean]
  toggle: [value: boolean]
}>()

const generatedId = useId()
const contentId = computed(() => `ui-collapsible-${generatedId}`)

function toggle(): void {
  if (props.disabled) return
  const next = !props.modelValue
  emit('update:modelValue', next)
  emit('toggle', next)
}
</script>

<template>
  <section
    class="ui-collapsible"
    :class="{ 'is-open': modelValue, 'is-disabled': disabled, 'is-dense': dense }"
  >
    <div class="ui-collapsible__header">
      <button
        type="button"
        class="ui-collapsible__trigger"
        :aria-expanded="modelValue"
        :aria-controls="contentId"
        :disabled="disabled"
        @click="toggle"
      >
        <ChevronRight class="ui-collapsible__chevron" :size="16" aria-hidden="true" />
        <span class="ui-collapsible__title"><slot name="title">{{ title }}</slot></span>
      </button>
      <div v-if="$slots.actions" class="ui-collapsible__actions">
        <slot name="actions" />
      </div>
    </div>
    <div :id="contentId" class="ui-collapsible__region" :inert="!modelValue || undefined">
      <div class="ui-collapsible__region-inner">
        <div class="ui-collapsible__content">
          <slot />
        </div>
      </div>
    </div>
  </section>
</template>
