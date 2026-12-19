<script setup lang="ts">
import { computed, ref } from 'vue'
import { useRouter } from 'vue-router'
import { Lock, Plus, School, UserPlus } from 'lucide-vue-next'
import { UiButton, UiDialog, UiEmptyState, UiInput } from '@edu/ui'
import type { ClassMember, SchoolAccount, TeachingClass } from '@edu/contracts'
import { request, requestWithAccess } from '../api'
import { useSessionStore } from '../stores/session'
import GateStates from './GateStates.vue'
import MembershipEditor from './MembershipEditor.vue'
import {
  collectAll,
  earliestAccess,
  newId,
  reportApiError,
  useAccessData,
  type MembershipDraft,
} from './lib'

interface ClassesData {
  classes: TeachingClass[]
  accounts: SchoolAccount[]
}

const store = useSessionStore()
const router = useRouter()

async function loadClasses() {
  const classesRes = await collectAll((query) => requestWithAccess('GET /classes', query))
  let accounts: SchoolAccount[] = []
  let accessUntil = classesRes.accessUntil
  if (store.schoolAdmin) {
    const accountsRes = await collectAll((query) => requestWithAccess('GET /accounts', query))
    accounts = accountsRes.items
    accessUntil = earliestAccess(accessUntil, accountsRes.accessUntil)
  }
  return { data: { classes: classesRes.items, accounts }, accessUntil }
}

const { data, loading, error, expired, load } = useAccessData<ClassesData>(loadClasses)
void load()

const notice = ref('')
const suggestions = computed(() => (data.value?.accounts ?? []).map((item) => item.loginId))

const createOpen = ref(false)
const createBusy = ref(false)
const createError = ref('')
const createForm = ref({
  classId: '',
  name: '',
  gradeLevel: '',
  department: '',
  major: '',
})
const createMembers = ref<MembershipDraft[]>([])

const assignOpen = ref(false)
const assignBusy = ref(false)
const assignError = ref('')
const assignClass = ref<TeachingClass | null>(null)
const assignMembers = ref<MembershipDraft[]>([])
const assignTitle = computed(() =>
  assignClass.value ? `分配成员 · ${assignClass.value.name}` : '分配成员',
)
const assignDescription = computed(() =>
  assignClass.value
    ? `选择本校账号加入班级，已加入的成员会保留原有身份。`
    : '',
)

const pageDescription = computed(() =>
  store.schoolAdmin
    ? '管理全校教学班，使用本校学号或工号分配师生。'
    : '查看本人任教的教学班。教学班与成员由院校管理员创建和分配。',
)

function classMeta(cls: TeachingClass) {
  return [cls.gradeLevel, cls.department, cls.major].filter(Boolean).join(' · ')
}

function openCreate() {
  createForm.value = {
    classId: newId('class'),
    name: '',
    gradeLevel: '',
    department: '',
    major: '',
  }
  createMembers.value = []
  createError.value = ''
  createOpen.value = true
}

async function submitCreate() {
  if (createBusy.value) return
  const form = createForm.value
  const name = form.name.trim()
  if (!name) {
    createError.value = '请输入教学班名称'
    return
  }
  const cls: TeachingClass = { classId: form.classId, name }
  if (form.gradeLevel.trim()) cls.gradeLevel = form.gradeLevel.trim()
  if (form.department.trim()) cls.department = form.department.trim()
  if (form.major.trim()) cls.major = form.major.trim()
  const memberships = createMembers.value.map((member) => ({
    classId: cls.classId,
    loginId: member.loginId,
    relation: member.relation,
  }))
  createBusy.value = true
  createError.value = ''
  try {
    const result = await request('POST /classes/import', { classes: [cls], memberships })
    createOpen.value = false
    notice.value =
      result.membershipCount > 0
        ? `已创建教学班「${cls.name}」，并添加 ${result.membershipCount} 条成员关系。`
        : `已创建教学班「${cls.name}」。`
    await load()
  } catch (cause) {
    createError.value = reportApiError(cause)
  } finally {
    createBusy.value = false
  }
}

const rosterOpen = ref(false)
const rosterClass = ref<TeachingClass>()
const roster = useAccessData<ClassMember[]>(async () => {
  const id = rosterClass.value!.classId
  const page = await collectAll(query => requestWithAccess('GET /classes/:id/members', query, { id }))
  return { data: page.items, accessUntil: page.accessUntil }
})

const departingTeacher = ref<ClassMember>()
const revokeBusy = ref(false)
const revokeError = ref('')

function confirmRevocation(member: ClassMember) {
  departingTeacher.value = member
  revokeError.value = ''
}

async function revokeTeaching() {
  const id = rosterClass.value!.classId
  const { memberId, loginId } = departingTeacher.value!
  revokeBusy.value = true
  revokeError.value = ''
  try {
    await request('DELETE /classes/:id/teachers/:memberId', undefined, { id, memberId })
    departingTeacher.value = undefined
    notice.value = `已撤销「${loginId}」在「${rosterClass.value!.name}」的任教关系。`
    await roster.load()
  } catch (cause) {
    revokeError.value = reportApiError(cause)
  } finally {
    revokeBusy.value = false
  }
}

function openRoster(cls: TeachingClass) {
  departingTeacher.value = undefined
  rosterClass.value = cls
  rosterOpen.value = true
  void roster.load()
}

function openAssign(cls: TeachingClass) {
  assignClass.value = cls
  assignMembers.value = []
  assignError.value = ''
  assignOpen.value = true
}

async function submitAssign() {
  const cls = assignClass.value
  if (!cls || assignBusy.value) return
  if (assignMembers.value.length === 0) {
    assignError.value = '请先添加至少一名成员'
    return
  }
  const memberships = assignMembers.value.map((member) => ({
    classId: cls.classId,
    loginId: member.loginId,
    relation: member.relation,
  }))
  assignBusy.value = true
  assignError.value = ''
  try {
    const result = await request('POST /classes/import', { classes: [], memberships })
    assignOpen.value = false
    notice.value = `已为「${cls.name}」更新 ${result.membershipCount} 条成员关系。`
    await load()
  } catch (cause) {
    assignError.value = reportApiError(cause)
  } finally {
    assignBusy.value = false
  }
}
</script>

<template>
  <div v-if="!store.teacher" class="p-state">
    <UiEmptyState
      title="教师工作区"
      description="教学班由教师或院校管理员查看与维护。"
      :icon="Lock"
    >
      <template #actions>
        <UiButton variant="secondary" @click="router.push('/')">返回首页</UiButton>
      </template>
    </UiEmptyState>
  </div>

  <GateStates
    v-else
    :expired="expired"
    :error="error"
    :loading="loading"
    label="正在加载教学班…"
    @refresh="load"
  >
    <template v-if="data">
      <div class="p-head">
        <div>
          <h1 class="p-title">教学班</h1>
          <p class="p-sub">{{ pageDescription }}</p>
        </div>
        <div class="p-head-actions">
          <UiButton
            v-if="store.schoolAdmin"
            variant="secondary"
            @click="router.push('/accounts')"
          >
            管理账号
          </UiButton>
          <UiButton v-if="store.schoolAdmin" variant="primary" @click="openCreate">
            <Plus :size="16" />创建班级
          </UiButton>
        </div>
      </div>

      <p v-if="notice" class="p-alert is-success" role="status">{{ notice }}</p>

      <div v-if="data.classes.length === 0" class="panel">
        <UiEmptyState
          title="暂无教学班"
          :description="
            store.schoolAdmin
              ? '创建教学班并分配任教教师与学生名单后，即可发布作业。'
              : '院校管理员将你加入教学班后，班级会显示在这里。'
          "
        >
          <template #actions>
            <UiButton v-if="store.schoolAdmin" variant="primary" @click="openCreate">
              <Plus :size="16" />创建班级
            </UiButton>
          </template>
        </UiEmptyState>
      </div>

      <div v-else class="p-card-grid">
        <article v-for="cls in data.classes" :key="cls.classId" class="p-card panel">
          <div class="p-card-head">
            <span class="p-icon-box is-accent"><School :size="20" /></span>
            <div class="p-card-title">
              <h2>{{ cls.name }}</h2>
              <p v-if="classMeta(cls)">{{ classMeta(cls) }}</p>
            </div>
          </div>
          <div class="p-card-actions">
            <UiButton
              variant="secondary"
              size="sm"
              @click="router.push({ path: '/grading', query: { classId: cls.classId } })"
            >
              班级作业
            </UiButton>
            <UiButton variant="secondary" size="sm" @click="openRoster(cls)">查看名单</UiButton>
            <UiButton
              v-if="store.schoolAdmin"
              variant="secondary"
              size="sm"
              @click="openAssign(cls)"
            >
              <UserPlus :size="15" />分配成员
            </UiButton>
          </div>
        </article>
      </div>

      <UiDialog
        v-model="rosterOpen"
        :title="`${rosterClass?.name} · 班级名单`"
        :dismissible="!revokeBusy"
        size="md"
      >
        <GateStates
          :loading="roster.loading.value"
          :expired="roster.expired.value"
          :error="roster.error.value"
          label="正在读取名单…"
          @refresh="roster.load"
        >
          <template v-if="departingTeacher">
            <p>撤销「{{ departingTeacher.loginId }}」在本班的任教关系？</p>
            <p class="p-sub">撤销后，该账号将失去本班的任课教师权限。已发布的作业、成绩与操作署名保留。</p>
            <p v-if="revokeError" class="p-alert is-danger" role="alert">{{ revokeError }}</p>
            <div class="p-card-actions">
              <UiButton variant="secondary" :disabled="revokeBusy" @click="departingTeacher = undefined">取消</UiButton>
              <UiButton variant="danger" :loading="revokeBusy" @click="revokeTeaching">确认撤销</UiButton>
            </div>
          </template>
          <UiEmptyState v-else-if="!roster.data.value?.length" title="班级尚无成员" />
          <div v-else class="p-table-wrap">
            <table class="p-table">
              <thead>
                <tr>
                  <th>学号或工号</th>
                  <th>班级身份</th>
                  <th>账号状态</th>
                  <th v-if="store.schoolAdmin">操作</th>
                </tr>
              </thead>
              <tbody>
                <tr v-for="member in roster.data.value" :key="member.memberId">
                  <td>{{ member.loginId }}</td>
                  <td>{{ member.relations.map(role => role === 'teacher' ? '任课教师' : '学生').join('、') }}</td>
                  <td>{{ member.enabled ? '正常' : '已停用' }}</td>
                  <td v-if="store.schoolAdmin">
                    <UiButton
                      v-if="member.relations.includes('teacher')"
                      variant="secondary"
                      size="sm"
                      @click="confirmRevocation(member)"
                    >
                      撤销任教
                    </UiButton>
                  </td>
                </tr>
              </tbody>
            </table>
          </div>
        </GateStates>
      </UiDialog>
      <UiDialog
        v-model="createOpen"
        title="创建教学班"
        description="填写教学班名称，可同时添加首批教师和学生成员。"
        size="lg"
        :dismissible="!createBusy"
      >
        <div class="p-dialog-form">
          <div class="p-form-grid p-form-grid--2">
            <UiInput v-model="createForm.name" label="教学班名称" placeholder="例如：2026 级机器人实训 1 班" required />
            <UiInput
              v-model="createForm.gradeLevel"
              label="年级（可选）"
              placeholder="例如：2026 级"
            />
            <UiInput v-model="createForm.department" label="院系（可选）" placeholder="例如：人工智能学院" />
            <UiInput v-model="createForm.major" label="专业（可选）" placeholder="例如：智能科学与技术" />
          </div>
          <div class="p-subsection">
            <h3>初始成员</h3>
            <MembershipEditor v-model="createMembers" :suggestions="suggestions" />
          </div>
          <p v-if="createError" class="p-alert is-danger" role="alert">{{ createError }}</p>
        </div>
        <template #actions>
          <UiButton variant="secondary" :disabled="createBusy" @click="createOpen = false">取消</UiButton>
          <UiButton variant="primary" :loading="createBusy" @click="submitCreate">
            <Plus :size="16" />创建班级
          </UiButton>
        </template>
      </UiDialog>

      <UiDialog
        v-model="assignOpen"
        :title="assignTitle"
        :description="assignDescription"
        size="md"
        :dismissible="!assignBusy"
      >
        <div class="p-dialog-form">
          <MembershipEditor v-model="assignMembers" :suggestions="suggestions" />
          <p v-if="assignError" class="p-alert is-danger" role="alert">{{ assignError }}</p>
        </div>
        <template #actions>
          <UiButton variant="secondary" :disabled="assignBusy" @click="assignOpen = false">取消</UiButton>
          <UiButton
            variant="primary"
            :loading="assignBusy"
            :disabled="assignMembers.length === 0"
            @click="submitAssign"
          >
            <UserPlus :size="16" />提交成员关系
          </UiButton>
        </template>
      </UiDialog>
    </template>
  </GateStates>
</template>
