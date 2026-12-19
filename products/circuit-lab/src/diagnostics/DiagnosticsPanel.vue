<script setup lang="ts">
import { computed } from 'vue'
import { AlertTriangle, Info, Stethoscope } from 'lucide-vue-next'
import { UiButton, UiReadonlyHint } from '@edu/ui'
import type { Target } from '@edu/contracts'
import { targetLabel } from '../model'
import { useCircuitStore } from '../ui/context'
import StoreNotice from '../ui/StoreNotice.vue'

const store = useCircuitStore()

const invalidRows = computed(() =>
  store.invalidSummary().map((entry) => ({
    ...entry,
    channelName: store.channelName(entry.channelId),
    message: store.diagnosticMessage(entry.diagnosticId),
  })),
)

const report = computed(() => store.state.diagnosis)

const focused = computed(() => store.state.focusedDiagnostic)

const policyInfo = computed(() => {
  void store.state.design
  void store.state.runState
  void store.state.projectStatus
  const policy = store.policy()
  return {
    readOnly: policy.readOnly || store.state.projectStatus === 'submitted',
    submitted: store.state.projectStatus === 'submitted',
    assignment: policy.assignment ?? null,
  }
})

const assistantText = computed(() => {
  const assignment = policyInfo.value.assignment
  if (assignment === null) return '自由实验未附加作业助手限制'
  if (assignment.assistantMode === 'off') return '作业已关闭实验助手'
  if (assignment.assistantMode === 'guide') return '作业助手为仅指导模式（可解释与高亮，不写入设计）'
  return '作业助手为完整模式（写入受平台命令与硬件锁定策略约束）'
})

function locateDiagnostic(target: Target | undefined): void {
  if (target === undefined) return
  store.selectTarget(target, { stageWire: false })
}
</script>

<template>
  <div class="cl-diagnostics">
    <header class="cl-diag-head">
      <div>
        <strong>电路故障诊断</strong>
        <small>运行时标记求解异常。点击分析可检查接线和仪表读数。</small>
      </div>
      <UiButton variant="primary" size="sm" @click="store.requestDiagnosis()">
        <Stethoscope :size="14" aria-hidden="true" />
        分析当前故障
      </UiButton>
    </header>

    <StoreNotice />

    <UiReadonlyHint
      v-if="policyInfo.readOnly"
      :label="policyInfo.submitted ? '已提交' : '只读'"
      :message="
        policyInfo.submitted
          ? '项目已提交，不能修改设计；仍可运行、测量与查看诊断。'
          : '当前项目为只读状态；仍可运行、测量与查看诊断。'
      "
    />
    <div class="cl-policy-row">
      <span v-if="policyInfo.assignment">
        编程方式：{{ policyInfo.assignment.language === 'free' ? '自由' : policyInfo.assignment.language }}
      </span>
      <span v-if="policyInfo.assignment?.lockHardware">硬件锁定</span>
      <span>{{ assistantText }}</span>
    </div>

    <section v-if="store.state.topologyError" class="cl-diag-block is-error">
      <strong>网络拓扑不可用</strong>
      <p>{{ store.state.topologyError }}</p>
    </section>

    <section v-if="store.state.measurementError" class="cl-diag-block is-error">
      <strong>采样读取失败</strong>
      <p>{{ store.state.measurementError }}</p>
    </section>

    <section v-if="invalidRows.length > 0" class="cl-diag-block is-error">
      <strong>受影响通道（{{ invalidRows.length }}）</strong>
      <ul class="cl-diag-list">
        <li v-for="row in invalidRows" :key="`${row.channelId}-${row.diagnosticId}`">
          <span>{{ row.channelName }}</span>
          <small>
            {{ row.firstTime }}–{{ row.lastTime }} s · {{ row.count }} 点 · {{ row.message }}
          </small>
        </li>
      </ul>
    </section>

    <section v-if="store.state.runDiagnostics.length > 0" class="cl-diag-block">
      <strong>运行诊断（{{ store.state.runDiagnostics.length }}）</strong>
      <ul class="cl-diag-list">
        <li v-for="entry in store.state.runDiagnostics" :key="entry.diagnostic.id">
          <div class="cl-diag-row">
            <span>{{ entry.diagnostic.message }}</span>
            <UiButton
              v-if="entry.diagnostic.target"
              variant="ghost"
              size="sm"
              @click="locateDiagnostic(entry.diagnostic.target)"
            >
              定位
            </UiButton>
          </div>
          <small>
            {{ entry.time }} s
            <template v-if="entry.diagnostic.target">
              · 对象 {{ targetLabel(entry.diagnostic.target) }}
            </template>
          </small>
        </li>
      </ul>
    </section>

    <section v-if="focused" class="cl-diag-block">
      <strong>控制台选中诊断</strong>
      <p>{{ focused.diagnostic.message }}</p>
      <small>
        {{ focused.stale ? '来源版本已变化' : '当前版本' }}
        <template v-if="focused.location"> · {{ focused.location }}</template>
        · 诊断 ID {{ focused.diagnostic.id }}
      </small>
    </section>

    <section v-if="report" class="cl-diag-report">
      <header class="cl-report-head">
        <strong>故障解释</strong>
        <small>基于当前网络与保留采样</small>
      </header>
      <p class="cl-report-summary">{{ report.summary }}</p>
      <ul v-if="report.items.length > 0" class="cl-report-items">
        <li v-for="(item, index) in report.items" :key="`${item.title}-${index}`" :class="`is-${item.severity}`">
          <AlertTriangle v-if="item.severity !== 'info'" :size="14" aria-hidden="true" />
          <Info v-else :size="14" aria-hidden="true" />
          <div>
            <strong>{{ item.title }}</strong>
            <p>{{ item.detail }}</p>
          </div>
        </li>
      </ul>
      <dl class="cl-report-stats">
        <dt>节点</dt>
        <dd>{{ report.nodeCount }}</dd>
        <dt>支路</dt>
        <dd>{{ report.branchCount }}</dd>
        <dt>连接</dt>
        <dd>{{ report.connectionCount }}</dd>
      </dl>
    </section>

    <section v-else class="cl-diag-empty">
      <p>
        点击“分析当前故障”检查供电、短接、反向偏置和悬空端点。
      </p>
    </section>
  </div>
</template>

<style scoped>
.cl-diagnostics {
  display: flex;
  flex-direction: column;
  gap: 8px;
  height: 100%;
  min-height: 0;
  overflow: auto;
  padding: 10px 14px 14px;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-sm);
  scrollbar-width: thin;
  scrollbar-color: var(--ui-color-border) transparent;
}

.cl-diag-head {
  display: flex;
  align-items: flex-start;
  justify-content: space-between;
  gap: 10px;
}

.cl-diag-head > div {
  display: flex;
  flex-direction: column;
  gap: 2px;
  min-width: 0;
}

.cl-diag-head strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-base);
  font-weight: 650;
}

.cl-diag-head small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.cl-policy-row {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
}

.cl-policy-row span {
  display: inline-flex;
  align-items: center;
  min-height: 20px;
  padding: 1px 7px;
  border-radius: var(--ui-radius-pill);
  background: var(--ui-color-surface-strong);
  color: var(--ui-color-text-muted);
  font-size: 10.5px;
}

.cl-diag-block,
.cl-diag-report,
.cl-diag-empty {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 8px 10px;
  border: 1px solid var(--ui-color-border);
  border-radius: var(--ui-radius-md);
  background: var(--ui-color-surface-subtle);
}

.cl-diag-block.is-error {
  border-color: var(--ui-color-danger);
  background: var(--ui-color-danger-soft);
}

.cl-diag-block > strong,
.cl-report-head strong {
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-sm);
}

.cl-diag-block p,
.cl-diag-empty p,
.cl-report-summary {
  margin: 0;
  color: var(--ui-color-text);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
  word-break: break-word;
}

.cl-diag-list {
  display: flex;
  flex-direction: column;
  gap: 5px;
  margin: 0;
  padding: 0;
  list-style: none;
}

.cl-diag-list li {
  display: flex;
  flex-direction: column;
  gap: 1px;
  padding: 5px 6px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface);
  font-size: var(--ui-font-size-xs);
}

.cl-diag-list span {
  color: var(--ui-color-text-strong);
}

.cl-diag-list small {
  color: var(--ui-color-text-muted);
  line-height: 1.4;
  word-break: break-word;
}

.cl-diag-row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
}

.cl-report-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 8px;
}

.cl-report-head small {
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
}

.cl-report-items {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin: 4px 0 0;
  padding: 0;
  list-style: none;
}

.cl-report-items li {
  display: flex;
  align-items: flex-start;
  gap: 6px;
  padding: 6px 8px;
  border-radius: var(--ui-radius-sm);
  background: var(--ui-color-surface);
  border-left: 3px solid var(--ui-color-border-strong);
}

.cl-report-items li svg {
  flex: none;
  margin-top: 2px;
}

.cl-report-items li.is-error {
  border-left-color: var(--ui-color-danger);
}

.cl-report-items li.is-error svg {
  color: var(--ui-color-danger);
}

.cl-report-items li.is-warning {
  border-left-color: var(--ui-color-warning);
}

.cl-report-items li.is-warning svg {
  color: var(--ui-color-warning);
}

.cl-report-items li.is-info svg {
  color: var(--ui-color-accent);
}

.cl-report-items li strong {
  display: block;
  color: var(--ui-color-text-strong);
  font-size: var(--ui-font-size-xs);
  font-weight: 650;
}

.cl-report-items li p {
  margin: 1px 0 0;
  color: var(--ui-color-text-muted);
  font-size: var(--ui-font-size-xs);
  line-height: 1.5;
  word-break: break-word;
}

.cl-report-stats {
  display: flex;
  gap: 10px;
  margin: 4px 0 0;
  font-size: var(--ui-font-size-xs);
}

.cl-report-stats dt {
  color: var(--ui-color-text-muted);
}

.cl-report-stats dd {
  margin: 0 4px 0 0;
  color: var(--ui-color-text-strong);
  font-weight: 600;
}
</style>
