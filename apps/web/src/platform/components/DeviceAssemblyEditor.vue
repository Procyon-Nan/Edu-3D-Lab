<script setup lang="ts">
import { computed, ref } from 'vue'
import { Plus, Trash2 } from 'lucide-vue-next'
import type { AssemblyConnection, DeviceDefinition, JointSpec, PortSpec, Pose } from '@edu/contracts'
import { UiButton, UiDialog, UiSelect } from '@edu/ui'
import { clonePose, identityPose } from '../pose'
import { assetRefKey, cloneValue, nextLocalId } from '../shared'
import JointEditor from './JointEditor.vue'
import PoseEditor from './PoseEditor.vue'

type Endpoint = { partPath: string[]; portId?: string }
type Choice = { label: string; value: string; partPath: string[]; port?: PortSpec }
type Side = 'a' | 'b'
const sides = ['a', 'b'] as const
const props = defineProps<{
  definition: DeviceDefinition
  definitions: readonly DeviceDefinition[]
}>()
const emit = defineEmits<{ 'update:connections': [value: AssemblyConnection[]] }>()

const connections = computed(() => props.definition.assemblyConnections ?? [])
const jointLabels = { fixed: '固定关节', revolute: '旋转关节', prismatic: '滑动关节' }
const open = ref(false)
const editing = ref<AssemblyConnection | null>(null)
const kind = ref<AssemblyConnection['kind']>('wire')
const ends = ref({ a: '', b: '' })
const poses = ref<Record<Side, Pose>>({ a: identityPose(), b: identityPose() })
const joint = ref<JointSpec>({ kind: 'fixed' })

function endpointKey({ partPath, portId }: Endpoint): string {
  return JSON.stringify([partPath, portId])
}

function endpointLabel({ partPath, portId }: Endpoint): string {
  const part = partPath.length ? partPath.join(' / ') : '根部件'
  return `${part} · ${portId ?? '自由锚点'}`
}

// 整体替换件开放自身端口，只有可拆装件向下展开。
const choices = computed(() => {
  const byRef = new Map(props.definitions.map(item => [assetRefKey(item.ref), item]))
  const wire: Choice[] = []
  const joint: Choice[] = []
  function visit(definition: DeviceDefinition, partPath: string[], expand: boolean) {
    joint.push({ partPath, value: endpointKey({ partPath }), label: endpointLabel({ partPath }) })
    for (const port of definition.ports) {
      const endpoint = { partPath, portId: port.id }
      const list = port.kind === 'electrical' ? wire : joint
      list.push({ port, partPath, value: endpointKey(endpoint), label: endpointLabel(endpoint) })
    }
    if (!expand) return
    for (const part of definition.parts) {
      if (part.access === 'sealed') continue
      const child = byRef.get(assetRefKey(part.definition))!
      visit(child, [...partPath, part.key], part.access === 'assembly')
    }
  }
  visit(props.definition, [], true)
  return { wire, joint }
})

const options = computed(() => choices.value[kind.value])
const byKey = computed(() => new Map(options.value.map(item => [item.value, item])))
const ready = computed(() =>
  sides.every(side => byKey.value.has(ends.value[side])) && ends.value.a !== ends.value.b,
)

function missingEndpoint(connection: AssemblyConnection) {
  return sides.some(side => !choices.value[connection.kind].some(
    item => item.value === endpointKey(connection[side]),
  ))
}

function showEditor(type: AssemblyConnection['kind'], connection: AssemblyConnection | null = null) {
  editing.value = connection
  kind.value = type
  for (const side of sides) {
    ends.value[side] = connection ? endpointKey(connection[side]) : ''
    poses.value[side] = connection?.kind === 'joint' ? clonePose(connection[side].local) : identityPose()
  }
  joint.value = connection?.kind === 'joint' ? cloneValue(connection.joint) : { kind: 'fixed' }
  open.value = true
}

function selectEnd(side: Side, key: string) {
  ends.value[side] = key
  if (kind.value === 'wire') return
  const { port } = byKey.value.get(key)!
  poses.value[side] = port ? clonePose(port.local) : identityPose()
  if (port?.kind === 'mechanical' && port.mount) joint.value = cloneValue(port.mount.joint)
}

function anchor(side: Side) {
  const { partPath, port } = byKey.value.get(ends.value[side])!
  const local = clonePose(poses.value[side])
  return port ? { partPath, portId: port.id, local } : { partPath, local }
}

function save() {
  const previous = editing.value
  const id = previous?.id ?? nextLocalId(kind.value, connections.value.map(item => item.id))
  const parameters = previous?.parameters ?? {}
  let connection: AssemblyConnection
  if (kind.value === 'wire') {
    const a = byKey.value.get(ends.value.a)!
    const b = byKey.value.get(ends.value.b)!
    connection = {
      id, parameters, kind: 'wire',
      a: { partPath: a.partPath, portId: a.port!.id },
      b: { partPath: b.partPath, portId: b.port!.id },
    }
  } else {
    connection = { id, parameters, kind: 'joint', a: anchor('a'), b: anchor('b'), joint: cloneValue(joint.value) }
  }
  const next = previous
    ? connections.value.map(item => item.id === id ? connection : item)
    : [...connections.value, connection]
  emit('update:connections', next)
  open.value = false
}

function remove(id: string) {
  emit('update:connections', connections.value.filter(item => item.id !== id))
}
</script>

<template>
  <div class="plat-stack plat-stack--sm">
    <span class="plat-label">预装连接（{{ connections.length }}）</span>
    <p class="plat-caption">加入项目时随设备一起装配，学生可以拆换或重新接线。</p>
    <article v-for="item in connections" :key="item.id" class="plat-card plat-card--subtle">
      <div class="plat-row plat-row--between">
        <strong class="plat-section-title">
          {{ item.kind === 'wire' ? '内部导线' : jointLabels[item.joint.kind] }}
        </strong>
        <div class="plat-row">
          <UiButton variant="ghost" size="sm" @click="showEditor(item.kind, item)">编辑连接</UiButton>
          <UiButton variant="ghost" icon-only size="sm" aria-label="移除预装连接" @click="remove(item.id)">
            <Trash2 :size="14" aria-hidden="true" />
          </UiButton>
        </div>
      </div>
      <p class="plat-caption">{{ endpointLabel(item.a) }} ↔ {{ endpointLabel(item.b) }}</p>
      <p v-if="missingEndpoint(item)" class="plat-field-error">端点已失效，请重新选择或删除连接。</p>
    </article>
    <div class="plat-row plat-row--wrap">
      <UiButton size="sm" variant="secondary" @click="showEditor('wire')">
        <Plus :size="14" aria-hidden="true" />内部导线
      </UiButton>
      <UiButton size="sm" variant="secondary" @click="showEditor('joint')">
        <Plus :size="14" aria-hidden="true" />机械关节
      </UiButton>
    </div>
    <UiDialog v-model="open" :title="kind === 'wire' ? '内部导线' : '机械关节'" size="md">
      <div class="plat-dialog-form">
        <p v-if="kind === 'wire' && options.length < 2" class="plat-caption">请先为设备或部件设置两个电气端口。</p>
        <div v-for="side in sides" :key="side" class="plat-stack plat-stack--sm">
          <UiSelect
            :label="'端点 ' + side.toUpperCase()"
            :model-value="ends[side]"
            :options="options"
            placeholder="选择连接位置"
            :invalid="Boolean(ends[side]) && !byKey.has(ends[side])"
            @update:model-value="selectEnd(side, $event)"
          />
          <PoseEditor
            v-if="kind === 'joint' && byKey.has(ends[side])"
            v-model="poses[side]"
            :label="'锚点 ' + side.toUpperCase() + ' 局部坐标'"
          />
        </div>
        <p v-if="ends.a && ends.a === ends.b" class="plat-field-error">请选择两个不同的连接位置。</p>
        <JointEditor v-if="kind === 'joint'" v-model="joint" />
      </div>
      <template #actions>
        <div class="plat-dialog-actions">
          <UiButton variant="secondary" @click="open = false">取消</UiButton>
          <UiButton variant="primary" :disabled="!ready" @click="save">确认连接</UiButton>
        </div>
      </template>
    </UiDialog>
  </div>
</template>
