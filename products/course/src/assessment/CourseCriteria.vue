<script setup lang="ts">
import { computed, ref } from 'vue'
import type { Criterion } from '@edu/contracts'
import { UiReadonlyHint } from '@edu/ui'
import type { WorkbenchContext } from '@edu/workbench'
import CriteriaEditor from './CriteriaEditor.vue'
import { cloneJson } from '../author/draft'

const props = defineProps<{ ctx: WorkbenchContext }>()

const criteriaPort = props.ctx.teaching.criteria
if (!criteriaPort) throw new Error('测评配置上下文未提供')
const source: NonNullable<typeof criteriaPort> = criteriaPort

const editable = computed(
  () => !props.ctx.policy.readOnly && props.ctx.policy.assignment === undefined,
)
const design = computed(() => props.ctx.design.read())
const criteria = ref<Criterion[]>(cloneJson([...source.read()]))
const updateError = ref<string | null>(null)

function onUpdate(items: Criterion[]): void {
  if (!editable.value) return
  try {
    const next = cloneJson(items)
    source.update(next)
    criteria.value = next
    updateError.value = null
  } catch (error) {
    updateError.value = error instanceof Error ? error.message : String(error)
  }
}
</script>

<template>
  <div class="course-criteria">
    <header class="course-criteria-head">
      <div>
        <h4>可视化测评规则</h4>
        <p>按当前设计深度与场景对象配置自动检查项，或添加人工评价项。</p>
      </div>
    </header>

    <UiReadonlyHint
      v-if="!editable"
      label="只读"
      message="当前工作台处于只读或作业约束状态，评分规则不可修改。"
    />

    <p v-if="updateError" class="course-criteria-alert" role="alert">
      {{ updateError }}
    </p>

    <CriteriaEditor
      :model-value="criteria"
      :design="design"
      :definitions="ctx.definitions"
      :readonly="!editable"
      @update:model-value="onUpdate"
    />
  </div>
</template>

<style scoped>
.course-criteria {
  display: flex;
  flex-direction: column;
  gap: var(--ui-space-3);
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: var(--ui-space-3);
  color: var(--ui-color-text);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.course-criteria-head h4 {
  margin: 0;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-lg);
  font-weight: 650;
}

.course-criteria-head p {
  margin: 4px 0 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-sm);
  line-height: 1.5;
}

.course-criteria-alert {
  margin: 0;
  padding: var(--ui-space-2) var(--ui-space-3);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-danger-soft);
  color: var(--ui-color-danger);
  font-size: var(--ui-font-size-sm);
}
</style>
