<script setup lang="ts">
import { Bot } from 'lucide-vue-next'
import type { GradingItem, ReviewItem } from '@edu/contracts'

const props = defineProps<{
  item: GradingItem
  suggestion: ReviewItem | null
}>()

function statusLabel() {
  if (props.item.status === 'scored') return '自动评分'
  if (props.item.status === 'needsVerification') return '待核验'
  return '人工评价'
}

function statusTone() {
  if (props.item.status === 'scored') return 'is-success'
  if (props.item.status === 'needsVerification') return 'is-warning'
  return 'is-accent'
}

function scoreText() {
  if (props.item.status === 'scored') return `${props.item.score} / ${props.item.criterion.points} 分`
  return `${props.item.criterion.points} 分`
}
</script>

<template>
  <article class="p-grading-item" :class="`is-${item.status}`">
    <div class="p-grading-item-head">
      <div class="p-grading-item-title">
        <span class="p-badge" :class="statusTone()">{{ statusLabel() }}</span>
        <strong>{{ item.criterion.description || '未填写评分说明' }}</strong>
      </div>
      <span class="p-grading-score">{{ scoreText() }}</span>
    </div>

    <p v-if="item.status === 'scored'" class="p-grading-evidence">{{ item.evidence }}</p>
    <p v-else-if="item.status === 'needsVerification'" class="p-alert is-warning">
      待核验原因：{{ item.reason }}
    </p>
    <p
      v-if="item.status === 'scored' && item.criterion.kind === 'simulation'"
      class="p-hint"
    >
      原测量来源：学生端浏览器（提交时测评摘要）
    </p>

    <div v-if="item.status === 'manual' && suggestion" class="p-ai-suggestion">
      <div class="p-ai-suggestion-head">
        <Bot :size="15" />
        <span>AI 建议</span>
      </div>
      <template v-if="suggestion.status === 'suggested'">
        <p class="p-ai-score">建议分 {{ suggestion.suggestedScore }} / {{ item.criterion.points }} 分</p>
        <p>{{ suggestion.feedback }}</p>
        <ul v-if="suggestion.evidence.length > 0" class="p-evidence-list">
          <li v-for="(evidence, index) in suggestion.evidence" :key="index">
            <strong>{{ evidence.source }}</strong>：{{ evidence.observation }}
          </li>
        </ul>
      </template>
      <p v-else class="p-hint">AI 待核验：{{ suggestion.reason }}</p>
    </div>
  </article>
</template>
