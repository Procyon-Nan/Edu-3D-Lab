import { randomUUID } from 'node:crypto'
import { createOpenAICompatible } from '@ai-sdk/openai-compatible'
import type { OpenAICompatibleProviderSettings } from '@ai-sdk/openai-compatible'
import type {
  ModelAssignments,
  ModelAssignmentsView,
  ModelProviderConfig,
  ModelProviderView,
  ModelPurpose,
} from '@edu/contracts'
import { parseModelAssignments } from '@edu/contracts'
import { AiError, forbiddenError, revisionConflictError, validationError } from '../errors'
import type { AiErrorIssue } from '../errors'
import { decryptApiKey, encryptApiKey } from './crypto'
import type { AiModuleTransactions, PlatformActorContext, ResolvedModel } from '../types'

const PURPOSES: readonly ModelPurpose[] = ['assistant', 'compaction', 'review']

type UsageConverter = NonNullable<OpenAICompatibleProviderSettings['convertUsage']>
type RawUsage = NonNullable<ReturnType<UsageConverter>['raw']>

const convertOpenAICompatibleUsage: UsageConverter = (usage) => {
  if (usage === null || usage === undefined) {
    return {
      inputTokens: {
        total: undefined,
        noCache: undefined,
        cacheRead: undefined,
        cacheWrite: undefined,
      },
      outputTokens: {
        total: undefined,
        text: undefined,
        reasoning: undefined,
      },
    }
  }
  const promptTokens = usage.prompt_tokens ?? undefined
  const completionTokens = usage.completion_tokens ?? undefined
  const cachedTokens = usage.prompt_tokens_details?.cached_tokens ?? undefined
  const reasoningTokens = usage.completion_tokens_details?.reasoning_tokens ?? undefined
  return {
    inputTokens: {
      total: promptTokens,
      noCache:
        promptTokens !== undefined && cachedTokens !== undefined
          ? promptTokens - cachedTokens
          : undefined,
      cacheRead: cachedTokens,
      cacheWrite: undefined,
    },
    outputTokens: {
      total: completionTokens,
      text:
        completionTokens !== undefined && reasoningTokens !== undefined
          ? Math.max(0, completionTokens - reasoningTokens)
          : undefined,
      reasoning: reasoningTokens,
    },
    raw: usage as RawUsage,
  }
}

interface ProviderRow {
  provider_id: string
  name: string
  base_url: string
  api_key_ciphertext: string
  api_key_iv: string
  api_key_tag: string
  revision: number
  created_at: Date | string
}

interface AssignmentRow {
  purpose: ModelPurpose
  provider_id: string
  model_id: string
  revision: number
}

export interface ModelProviderServiceOptions {
  transactions: AiModuleTransactions
  encryptionKey: string
  fetch?: typeof fetch
}

export interface ModelProviderService {
  listProviders(actor: PlatformActorContext): Promise<ModelProviderView[]>
  createProvider(
    actor: PlatformActorContext,
    input: ModelProviderConfig & { apiKey: string },
  ): Promise<ModelProviderView>
  updateProvider(
    actor: PlatformActorContext,
    providerId: string,
    input: ModelProviderConfig & { expectedRevision: number; apiKey?: string },
  ): Promise<ModelProviderView>
  getModelAssignments(actor: PlatformActorContext): Promise<ModelAssignmentsView>
  updateModelAssignments(
    actor: PlatformActorContext,
    input: { expectedRevision: number; assignments: ModelAssignments },
  ): Promise<ModelAssignmentsView>
  resolveModel(purpose: ModelPurpose): Promise<ResolvedModel>
}

function requireOperations(actor: PlatformActorContext): void {
  if (!actor.roles.includes('operations')) {
    throw forbiddenError('需要平台运营角色')
  }
}

function validateProviderConfig(config: ModelProviderConfig): void {
  const issues: AiErrorIssue[] = []
  if (typeof config.name !== 'string' || config.name.trim().length === 0) {
    issues.push({ field: 'name', message: '供应商名称不能为空' })
  }
  let validUrl = false
  if (typeof config.baseUrl === 'string') {
    try {
      const url = new URL(config.baseUrl)
      validUrl = url.protocol === 'http:' || url.protocol === 'https:'
    } catch {
      validUrl = false
    }
  }
  if (!validUrl) {
    issues.push({ field: 'baseUrl', message: 'baseUrl 必须是有效的 HTTP(S) 地址' })
  }
  if (!Array.isArray(config.modelIds) || config.modelIds.length === 0) {
    issues.push({ field: 'modelIds', message: 'modelIds 至少包含一个模型' })
  } else {
    const seen = new Set<string>()
    config.modelIds.forEach((modelId, index) => {
      if (typeof modelId !== 'string' || modelId.trim().length === 0) {
        issues.push({ field: `modelIds[${index}]`, message: '模型 ID 不能为空' })
      } else if (seen.has(modelId)) {
        issues.push({ field: `modelIds[${index}]`, message: `模型 ID 重复: ${modelId}` })
      } else {
        seen.add(modelId)
      }
    })
  }
  if (issues.length > 0) {
    throw validationError(issues[0].message, issues[0].field, issues)
  }
}

function providerView(row: {
  providerId: string
  name: string
  baseUrl: string
  modelIds: string[]
  revision: number
}): ModelProviderView {
  return {
    providerId: row.providerId,
    name: row.name,
    baseUrl: row.baseUrl,
    modelIds: row.modelIds,
    revision: row.revision,
    keyConfigured: true,
  }
}

export function createModelProviderService(
  options: ModelProviderServiceOptions,
): ModelProviderService {
  const { transactions, encryptionKey } = options

  async function listProviders(actor: PlatformActorContext): Promise<ModelProviderView[]> {
    requireOperations(actor)
    return transactions.withPlatformContext(async (db) => {
      const providers = await db.query<ProviderRow>(
        `SELECT provider_id, name, base_url, api_key_ciphertext, api_key_iv, api_key_tag, revision
         FROM model_provider
         ORDER BY created_at ASC, provider_id ASC`,
      )
      const models = await db.query<{ provider_id: string; model_id: string }>(
        `SELECT provider_id, model_id
         FROM provider_model
         ORDER BY provider_id ASC, position ASC, model_id ASC`,
      )
      const modelsByProvider = new Map<string, string[]>()
      for (const row of models.rows) {
        const list = modelsByProvider.get(row.provider_id)
        if (list === undefined) modelsByProvider.set(row.provider_id, [row.model_id])
        else list.push(row.model_id)
      }
      return providers.rows.map((row) =>
        providerView({
          providerId: row.provider_id,
          name: row.name,
          baseUrl: row.base_url,
          modelIds: modelsByProvider.get(row.provider_id) ?? [],
          revision: row.revision,
        }),
      )
    })
  }

  async function createProvider(
    actor: PlatformActorContext,
    input: ModelProviderConfig & { apiKey: string },
  ): Promise<ModelProviderView> {
    requireOperations(actor)
    validateProviderConfig(input)
    if (typeof input.apiKey !== 'string' || input.apiKey.length === 0) {
      throw validationError('apiKey 不能为空', 'apiKey')
    }
    const encrypted = encryptApiKey(input.apiKey, encryptionKey)
    const providerId = randomUUID()
    return transactions.withPlatformContext(async (db) => {
      await db.query(
        `INSERT INTO model_provider (
           provider_id, name, base_url, api_key_ciphertext, api_key_iv, api_key_tag,
           revision, created_by, updated_by
         ) VALUES ($1, $2, $3, $4, $5, $6, 1, $7, $7)`,
        [
          providerId,
          input.name,
          input.baseUrl,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.tag,
          actor.platformAccountId,
        ],
      )
      for (let index = 0; index < input.modelIds.length; index += 1) {
        await db.query(
          `INSERT INTO provider_model (provider_id, model_id, position)
           VALUES ($1, $2, $3)`,
          [providerId, input.modelIds[index], index],
        )
      }
      return providerView({
        providerId,
        name: input.name,
        baseUrl: input.baseUrl,
        modelIds: [...input.modelIds],
        revision: 1,
      })
    })
  }

  async function updateProvider(
    actor: PlatformActorContext,
    providerId: string,
    input: ModelProviderConfig & { expectedRevision: number; apiKey?: string },
  ): Promise<ModelProviderView> {
    requireOperations(actor)
    validateProviderConfig(input)
    if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw validationError('expectedRevision 必须是非负整数', 'expectedRevision')
    }
    if (input.apiKey !== undefined && (typeof input.apiKey !== 'string' || input.apiKey.length === 0)) {
      throw validationError('apiKey 不能为空', 'apiKey')
    }
    return transactions.withPlatformContext(async (db) => {
      const currentResult = await db.query<ProviderRow>(
        `SELECT provider_id, name, base_url, api_key_ciphertext, api_key_iv, api_key_tag,
                revision, created_at
         FROM model_provider
         WHERE provider_id = $1
         FOR UPDATE`,
        [providerId],
      )
      const current = currentResult.rows[0]
      if (current === undefined) {
        throw new AiError(404, 'NOT_FOUND', '模型供应商不存在')
      }
      if (current.revision !== input.expectedRevision) {
        throw revisionConflictError(current.revision)
      }
      if (input.baseUrl !== current.base_url && input.apiKey === undefined) {
        throw validationError('更换 Base URL 须同时提交对应地址的密钥', 'apiKey')
      }
      const assigned = await db.query<{ purpose: ModelPurpose; model_id: string }>(
        `SELECT purpose, model_id FROM model_assignment WHERE provider_id = $1`,
        [providerId],
      )
      const nextModels = new Set(input.modelIds)
      const blocked = assigned.rows.filter((row) => !nextModels.has(row.model_id))
      if (blocked.length > 0) {
        const issues = blocked.map((row) => ({
          field: 'modelIds',
          message: `模型 ${row.model_id} 仍被用途 ${row.purpose} 选用`,
        }))
        throw validationError(issues[0].message, 'modelIds', issues)
      }
      let cipher = current.api_key_ciphertext
      let iv = current.api_key_iv
      let tag = current.api_key_tag
      if (input.apiKey !== undefined) {
        const encrypted = encryptApiKey(input.apiKey, encryptionKey)
        cipher = encrypted.ciphertext
        iv = encrypted.iv
        tag = encrypted.tag
      }
      const nextRevision = current.revision + 1
      await db.query(
        `UPDATE model_provider
         SET name = $2, base_url = $3, api_key_ciphertext = $4, api_key_iv = $5,
             api_key_tag = $6, revision = $7, updated_by = $8, updated_at = now()
         WHERE provider_id = $1`,
        [providerId, input.name, input.baseUrl, cipher, iv, tag, nextRevision, actor.platformAccountId],
      )
      const existingModels = await db.query<{ model_id: string }>(
        `SELECT model_id FROM provider_model WHERE provider_id = $1`,
        [providerId],
      )
      const existingSet = new Set(existingModels.rows.map((row) => row.model_id))
      for (const row of existingModels.rows) {
        if (!nextModels.has(row.model_id)) {
          await db.query(
            `DELETE FROM provider_model WHERE provider_id = $1 AND model_id = $2`,
            [providerId, row.model_id],
          )
        }
      }
      for (let index = 0; index < input.modelIds.length; index += 1) {
        const modelId = input.modelIds[index]
        if (existingSet.has(modelId)) {
          await db.query(
            `UPDATE provider_model SET position = $3
             WHERE provider_id = $1 AND model_id = $2`,
            [providerId, modelId, index],
          )
        } else {
          await db.query(
            `INSERT INTO provider_model (provider_id, model_id, position)
             VALUES ($1, $2, $3)`,
            [providerId, modelId, index],
          )
        }
      }
      return providerView({
        providerId,
        name: input.name,
        baseUrl: input.baseUrl,
        modelIds: [...input.modelIds],
        revision: nextRevision,
      })
    })
  }

  async function getModelAssignments(actor: PlatformActorContext): Promise<ModelAssignmentsView> {
    requireOperations(actor)
    return transactions.withPlatformContext(async (db) => {
      const result = await db.query<AssignmentRow>(
        `SELECT purpose, provider_id, model_id, revision
         FROM model_assignment
         ORDER BY purpose ASC`,
      )
      if (result.rows.length === 0) {
        return { revision: 0, assignments: null }
      }
      const assignments = {} as Record<ModelPurpose, { providerId: string; modelId: string }>
      let revision = 0
      for (const row of result.rows) {
        assignments[row.purpose] = { providerId: row.provider_id, modelId: row.model_id }
        revision = Math.max(revision, row.revision)
      }
      for (const purpose of PURPOSES) {
        if (assignments[purpose] === undefined) {
          throw new Error(`模型用途配置不完整: ${purpose}`)
        }
      }
      return { revision, assignments: assignments as ModelAssignments }
    })
  }

  async function updateModelAssignments(
    actor: PlatformActorContext,
    input: { expectedRevision: number; assignments: ModelAssignments },
  ): Promise<ModelAssignmentsView> {
    requireOperations(actor)
    if (!Number.isInteger(input.expectedRevision) || input.expectedRevision < 0) {
      throw validationError('expectedRevision 必须是非负整数', 'expectedRevision')
    }
    let assignments: ModelAssignments
    try {
      assignments = parseModelAssignments(input.assignments)
    } catch (error) {
      const field = (error as { field?: string }).field
      const message = error instanceof Error ? error.message : '模型配置无效'
      throw validationError(message, field ?? 'assignments')
    }
    return transactions.withPlatformContext(async (db) => {
      await db.query('LOCK TABLE model_assignment IN EXCLUSIVE MODE')
      const currentResult = await db.query<{ revision: number | null }>(
        `SELECT MAX(revision) AS revision FROM model_assignment`,
      )
      const rawRevision = currentResult.rows[0]?.revision
      const currentRevision = rawRevision === null || rawRevision === undefined ? 0 : Number(rawRevision)
      if (currentRevision !== input.expectedRevision) {
        throw revisionConflictError(currentRevision)
      }
      const issues: AiErrorIssue[] = []
      for (const purpose of PURPOSES) {
        const selection = assignments[purpose]
        if (selection === undefined) {
          issues.push({ field: `assignments.${purpose}`, message: `缺少用途 ${purpose} 的模型选择` })
          continue
        }
        if (typeof selection.providerId !== 'string' || selection.providerId.length === 0) {
          issues.push({
            field: `assignments.${purpose}.providerId`,
            message: '供应商 ID 不能为空',
          })
          continue
        }
        if (typeof selection.modelId !== 'string' || selection.modelId.length === 0) {
          issues.push({
            field: `assignments.${purpose}.modelId`,
            message: '模型 ID 不能为空',
          })
          continue
        }
        const modelResult = await db.query<{ exists: boolean }>(
          `SELECT EXISTS (
             SELECT 1 FROM provider_model
             WHERE provider_id = $1 AND model_id = $2
           ) AS exists`,
          [selection.providerId, selection.modelId],
        )
        if (modelResult.rows[0]?.exists !== true) {
          issues.push({
            field: `assignments.${purpose}.modelId`,
            message: `供应商 ${selection.providerId} 的模型列表中不存在 ${selection.modelId}`,
          })
        }
      }
      if (issues.length > 0) {
        throw validationError(issues[0].message, issues[0].field, issues)
      }
      const nextRevision = currentRevision + 1
      for (const purpose of PURPOSES) {
        const selection = assignments[purpose]
        await db.query(
          `INSERT INTO model_assignment (purpose, provider_id, model_id, revision, platform_account_id, updated_at)
           VALUES ($1, $2, $3, $4, $5, now())
           ON CONFLICT (purpose) DO UPDATE
           SET provider_id = EXCLUDED.provider_id,
               model_id = EXCLUDED.model_id,
               revision = EXCLUDED.revision,
               platform_account_id = EXCLUDED.platform_account_id,
               updated_at = now()`,
          [purpose, selection.providerId, selection.modelId, nextRevision, actor.platformAccountId],
        )
      }
      return { revision: nextRevision, assignments }
    })
  }

  async function loadModelConfig(purpose: ModelPurpose): Promise<{
    providerId: string
    providerName: string
    baseUrl: string
    modelId: string
    apiKey: string
  }> {
    if (!PURPOSES.includes(purpose)) {
      throw validationError(`未知的模型用途: ${String(purpose)}`, 'purpose')
    }
    return transactions.withPlatformContext(async (db) => {
      const result = await db.query<{
        provider_id: string
        model_id: string
        name: string
        base_url: string
        api_key_ciphertext: string
        api_key_iv: string
        api_key_tag: string
      }>(
        `SELECT a.provider_id, a.model_id, p.name, p.base_url,
                p.api_key_ciphertext, p.api_key_iv, p.api_key_tag
         FROM model_assignment a
         JOIN model_provider p ON p.provider_id = a.provider_id
         WHERE a.purpose = $1`,
        [purpose],
      )
      const row = result.rows[0]
      if (row === undefined) {
        throw new AiError(503, 'MODEL_NOT_CONFIGURED', `未配置模型用途: ${purpose}`)
      }
      const apiKey = decryptApiKey(
        { ciphertext: row.api_key_ciphertext, iv: row.api_key_iv, tag: row.api_key_tag },
        encryptionKey,
      )
      return {
        providerId: row.provider_id,
        providerName: row.name,
        baseUrl: row.base_url,
        modelId: row.model_id,
        apiKey,
      }
    })
  }

  async function resolveModel(purpose: ModelPurpose): Promise<ResolvedModel> {
    const config = await loadModelConfig(purpose)
    const providerOptions = {
      name: config.providerName,
      baseURL: config.baseUrl,
      apiKey: config.apiKey,
      includeUsage: true,
      convertUsage: convertOpenAICompatibleUsage,
      ...(options.fetch !== undefined ? { fetch: options.fetch } : {}),
    }
    const provider = createOpenAICompatible(providerOptions)
    return provider.languageModel(config.modelId)
  }

  return {
    listProviders,
    createProvider,
    updateProvider,
    getModelAssignments,
    updateModelAssignments,
    resolveModel,
  }
}
