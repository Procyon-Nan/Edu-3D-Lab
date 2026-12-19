<script setup lang="ts">
import { computed, ref } from 'vue'
import type { BoardProgram, Language, TextProgram } from '@edu/contracts'
import { LANGUAGES } from '@edu/contracts'
import { Plus, Trash2 } from 'lucide-vue-next'
import { UiButton, UiInput, UiSelect, UiTextarea } from '@edu/ui'
import type { UiSelectOption } from '@edu/ui'
import { cloneValue, decodeTextBase64, encodeTextBase64 } from '../shared'

const program = defineModel<BoardProgram>({ required: true })
const props = defineProps<{
  boardOptions: readonly UiSelectOption<string>[]
}>()

const emit = defineEmits<{
  remove: []
}>()

const LANGUAGE_LABELS: Record<Language, string> = {
  blocks: 'MicroBlocks 积木',
  micropython: 'MicroPython',
  arduino: 'Arduino C++',
}
const languageOptions: readonly UiSelectOption<Language>[] = LANGUAGES.map((language) => ({
  value: language,
  label: LANGUAGE_LABELS[language],
}))

function emptyTextProgram(language: 'micropython' | 'arduino'): TextProgram {
  const entry = language === 'micropython' ? 'main.py' : 'sketch.ino'
  return { entry, files: { [entry]: '' } }
}

function update(next: BoardProgram): void {
  program.value = next
}

function changeBoard(boardId: string): void {
  const next = cloneValue(program.value)
  next.boardId = boardId
  update(next)
}

function changeLanguage(language: Language): void {
  const next = cloneValue(program.value)
  next.activeLanguage = language
  if (language === 'blocks') {
    if (!next.sources.blocks) {
      next.sources.blocks = { ubp: '' }
    }
  } else if (!next.sources[language]) {
    next.sources[language] = emptyTextProgram(language)
  }
  update(next)
}

const blocksText = computed({
  get: () => {
    const blocks = program.value.sources.blocks
    return blocks ? decodeTextBase64(blocks.ubp) : ''
  },
  set: (value: string) => {
    const next = cloneValue(program.value)
    next.sources.blocks = { ubp: encodeTextBase64(value) }
    update(next)
  },
})

const textSource = computed<TextProgram | null>(() => {
  const language = program.value.activeLanguage
  if (language === 'blocks') return null
  return program.value.sources[language] ?? null
})

const fileNames = computed(() => (textSource.value ? Object.keys(textSource.value.files) : []))
const entryOptions = computed<UiSelectOption<string>[]>(() =>
  fileNames.value.map((name) => ({ value: name, label: name })),
)

const newFileName = ref('')
const fileError = ref('')

function updateTextSource(mutate: (source: TextProgram) => void): void {
  const language = program.value.activeLanguage
  if (language === 'blocks') return
  const next = cloneValue(program.value)
  const source = next.sources[language]
  if (source === undefined) return
  mutate(source)
  next.sources[language] = source
  update(next)
}

function updateEntry(value: string): void {
  updateTextSource((source) => {
    source.entry = value
  })
}

function updateFile(name: string, value: string): void {
  updateTextSource((source) => {
    source.files = { ...source.files, [name]: value }
  })
}

function addFile(): void {
  const name = newFileName.value.trim()
  if (!name) {
    fileError.value = '请输入文件名'
    return
  }
  if (fileNames.value.includes(name)) {
    fileError.value = `文件 ${name} 已存在`
    return
  }
  fileError.value = ''
  updateTextSource((source) => {
    source.files = { ...source.files, [name]: '' }
  })
  newFileName.value = ''
}

function removeFile(name: string): void {
  if (fileNames.value.length <= 1) return
  updateTextSource((source) => {
    const nextFiles = { ...source.files }
    delete nextFiles[name]
    source.files = nextFiles
    if (source.entry === name) {
      const firstOther = Object.keys(nextFiles)[0]
      if (firstOther !== undefined) source.entry = firstOther
    }
  })
}

function resetSource(): void {
  const next = cloneValue(program.value)
  const language = next.activeLanguage
  if (language === 'blocks') {
    next.sources.blocks = { ubp: '' }
  } else {
    next.sources[language] = emptyTextProgram(language)
  }
  update(next)
}
</script>

<template>
  <article class="program-card">
    <div class="plat-row plat-row--between">
      <div class="program-card__head">
        <UiSelect
          :model-value="program.boardId"
          label="板卡实例"
          :options="props.boardOptions"
          size="sm"
          @update:model-value="changeBoard"
        />
        <UiSelect
          :model-value="program.activeLanguage"
          label="激活语言"
          :options="languageOptions"
          size="sm"
          @update:model-value="changeLanguage"
        />
      </div>
      <UiButton variant="ghost" size="sm" icon-only aria-label="移除程序" title="移除程序" @click="emit('remove')">
        <Trash2 :size="14" aria-hidden="true" />
      </UiButton>
    </div>

    <template v-if="program.activeLanguage === 'blocks'">
      <UiTextarea
        v-model="blocksText"
        label="MicroBlocks 工程（.ubp XML）"
        :rows="8"
        class="plat-code-input"
        placeholder="<xml ...>…</xml>"
      />
    </template>

    <template v-else-if="textSource">
      <div class="plat-form-grid">
        <UiSelect
          :model-value="textSource.entry"
          label="入口文件"
          :options="entryOptions"
          size="sm"
          @update:model-value="updateEntry"
        />
        <div class="program-card__file-add">
          <UiInput
            v-model="newFileName"
            label="新增文件"
            placeholder="例如 utils.py"
            size="sm"
            @update:model-value="fileError = ''"
          />
          <UiButton variant="secondary" size="sm" @click="addFile">
            <Plus :size="14" aria-hidden="true" />
            添加文件
          </UiButton>
        </div>
      </div>
      <p v-if="fileError" class="plat-field-error" role="alert">{{ fileError }}</p>
      <div v-for="name in fileNames" :key="name" class="program-card__file">
        <div class="plat-row plat-row--between">
          <div class="plat-row">
            <code class="plat-code">{{ name }}</code>
            <span v-if="name === textSource.entry" class="plat-chip plat-chip--accent">入口</span>
          </div>
          <UiButton
            variant="ghost"
            size="sm"
            icon-only
            :disabled="fileNames.length <= 1"
            :aria-label="`移除文件 ${name}`"
            :title="fileNames.length <= 1 ? '至少保留一个文件' : '移除文件'"
            @click="removeFile(name)"
          >
            <Trash2 :size="14" aria-hidden="true" />
          </UiButton>
        </div>
        <UiTextarea
          :model-value="textSource.files[name]"
          :rows="8"
          class="plat-code-input"
          :aria-label="`${name} 源码`"
          @update:model-value="(value) => updateFile(name, value)"
        />
      </div>
      <div class="plat-row plat-row--between">
        <span class="plat-caption">
          {{ program.activeLanguage === 'micropython' ? 'MicroPython' : 'Arduino C++' }} 源文件保存在实验设计中。
        </span>
        <UiButton variant="ghost" size="sm" @click="resetSource">清空当前语言来源</UiButton>
      </div>
    </template>
  </article>
</template>

<style scoped>
.program-card {
  display: flex;
  flex-direction: column;
  gap: 12px;
  padding: 14px;
  background: var(--ui-color-surface-subtle);
  border: 1px solid var(--ui-color-border-subtle);
  border-radius: var(--ui-radius-lg);
}

.program-card__head {
  display: grid;
  grid-template-columns: minmax(0, 1fr) minmax(0, 1fr);
  gap: 10px;
  min-width: 0;
}

.program-card__file-add {
  display: grid;
  grid-template-columns: minmax(0, 1fr) auto;
  gap: 8px;
  align-items: end;
}

.program-card__file {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding-top: 8px;
  border-top: 1px dashed var(--ui-color-border-subtle);
}
</style>
