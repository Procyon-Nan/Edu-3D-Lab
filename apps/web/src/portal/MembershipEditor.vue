<script setup lang="ts">
import { ref, useId } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import { UiButton, UiInput, UiSelect } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import type { MembershipDraft } from './lib'

const props = defineProps<{
  modelValue: MembershipDraft[]
  suggestions: string[]
}>()

const emit = defineEmits<{
  'update:modelValue': [value: MembershipDraft[]]
}>()

const listId = `membership-accounts-${useId()}`
const loginId = ref('')
const relation = ref<MembershipDraft['relation']>('student')
const invalid = ref(false)

const relationOptions: UiSelectOption<MembershipDraft['relation']>[] = [
  { value: 'student', label: '学生' },
  { value: 'teacher', label: '教师' },
]

function add() {
  const value = loginId.value.trim()
  if (!value) {
    invalid.value = true
    return
  }
  invalid.value = false
  emit('update:modelValue', [...props.modelValue, { loginId: value, relation: relation.value }])
  loginId.value = ''
}

function remove(index: number) {
  emit(
    'update:modelValue',
    props.modelValue.filter((_, itemIndex) => itemIndex !== index),
  )
}
</script>

<template>
  <div class="p-membership-editor">
    <div class="p-inline-add">
      <UiInput
        v-model="loginId"
        label="学号或工号"
        placeholder="输入本校学号或工号"
        :list="listId"
        :invalid="invalid"
        :message="invalid ? '请输入学号或工号' : ''"
        @update:model-value="invalid = false"
      />
      <datalist :id="listId">
        <option v-for="login in suggestions" :key="login" :value="login" />
      </datalist>
      <UiSelect v-model="relation" label="班级关系" :options="relationOptions" />
      <UiButton variant="secondary" @click="add"><Plus :size="15" />添加</UiButton>
    </div>

    <p v-if="modelValue.length === 0" class="p-hint">
      还没有添加成员。可以先提交空名单，稍后再在教学班中分配。
    </p>
    <ul v-else class="p-membership-list">
      <li v-for="(member, index) in modelValue" :key="`${member.loginId}-${member.relation}-${index}`">
        <span class="p-mono">{{ member.loginId }}</span>
        <span class="p-badge" :class="member.relation === 'teacher' ? 'is-accent' : 'is-neutral'">
          {{ member.relation === 'teacher' ? '教师' : '学生' }}
        </span>
        <UiButton
          variant="ghost"
          size="sm"
          icon-only
          aria-label="移除成员"
          title="移除成员"
          @click="remove(index)"
        >
          <Trash2 :size="14" />
        </UiButton>
      </li>
    </ul>
  </div>
</template>
