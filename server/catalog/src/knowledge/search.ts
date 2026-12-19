import type { AssetRef, CourseEdition, Id } from '@edu/contracts'
import type { AccessEvaluator } from '../access'
import { loadAssetRecord, assetLabel } from '../assets/store'
import { describePort, summarizeParameters } from '../assets/validate'
import { parseJson } from '../db'
import {
  assetVersionMissingError,
  notFoundError,
  validationError,
} from '../errors'
import type {
  ActorContext,
  CatalogQueryable,
  KnowledgePassage,
  KnowledgeSearchHit,
  KnowledgeSource,
} from '../types'
import { parseDeviceDefinitionValue } from '../validation'
import { loadKnowledgeDocuments } from './index'
import { tokenizeQuery } from './tokenize'

export const SEARCH_RESULT_LIMIT = 10

function escapeRegExp(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function portAliases(portId: string): string[] {
  const aliases = [portId]
  const ioMatch = /^IO(\d+)$/i.exec(portId)
  if (ioMatch !== null) aliases.push(`GPIO${ioMatch[1]}`)
  return aliases
}

function annotationMentionsPort(text: string, portId: string): boolean {
  for (const alias of portAliases(portId)) {
    const pattern = new RegExp(`(?<![A-Za-z0-9])${escapeRegExp(alias)}(?![A-Za-z0-9])`, 'i')
    if (pattern.test(text)) return true
  }
  return false
}

export async function lookupDevicePassages(
  db: CatalogQueryable,
  access: AccessEvaluator,
  actor: ActorContext,
  ref: AssetRef,
  portId?: Id,
): Promise<KnowledgePassage[]> {
  const record = await loadAssetRecord(db, ref)
  if (record === null) {
    throw assetVersionMissingError([assetLabel(ref)])
  }
  if (record.kind !== 'device') {
    throw assetVersionMissingError([assetLabel(ref)], '不是设备资产')
  }
  if (record.publishedAt === null) {
    throw assetVersionMissingError([assetLabel(ref)], '未发布或不可用')
  }
  if (record.content === null) {
    throw assetVersionMissingError([assetLabel(ref)], '缺少设备定义内容')
  }
  await access.assetAccess(actor, ref)

  const definition = parseDeviceDefinitionValue(record.content, `asset(${assetLabel(ref)})`)
  const title = record.title
  const normalizedRef: AssetRef = { assetId: ref.assetId, version: ref.version }
  const passages: KnowledgePassage[] = []

  if (portId !== undefined) {
    const port = definition.ports.find((item) => item.id === portId)
    if (port === undefined) {
      throw validationError(`设备端口不存在: ${portId}`, 'portId')
    }
    const lines = [describePort(port)]
    for (const annotation of definition.annotations) {
      if (annotationMentionsPort(annotation.text, portId)) {
        lines.push(annotation.text)
      }
    }
    passages.push({
      title: `${title} · ${portId}`,
      text: lines.join('\n'),
      source: { kind: 'asset', ref: normalizedRef, portId },
    })
    return passages
  }

  passages.push({
    title: `${title} · 规格参数`,
    text: summarizeParameters(definition),
    source: { kind: 'asset', ref: normalizedRef },
  })
  for (const annotation of definition.annotations) {
    if (annotation.text.trim().length === 0) continue
    passages.push({
      title,
      text: annotation.text,
      source: { kind: 'asset', ref: normalizedRef },
    })
  }
  for (const port of definition.ports) {
    const lines = [describePort(port)]
    passages.push({
      title: `${title} · ${port.id}`,
      text: lines.join('\n'),
      source: { kind: 'asset', ref: normalizedRef, portId: port.id },
    })
  }
  return passages
}

export function chapterStepPassages(
  edition: CourseEdition,
  chapterId: Id,
  stepId?: Id,
): KnowledgePassage[] {
  const chapter = edition.chapters.find((item) => item.id === chapterId)
  if (chapter === undefined) {
    throw notFoundError(`课程章节不存在: ${chapterId}`)
  }
  if (stepId !== undefined) {
    const step = chapter.steps.find((item) => item.id === stepId)
    if (step === undefined) {
      throw notFoundError(`课程步骤不存在: ${stepId}`)
    }
    return [
      {
        title: chapter.title,
        text: step.text,
        source: {
          kind: 'course',
          courseId: edition.courseId,
          version: edition.version,
          chapterId: chapter.id,
          stepId: step.id,
        },
      },
    ]
  }
  return chapter.steps.map((step) => ({
    title: chapter.title,
    text: step.text,
    source: {
      kind: 'course',
      courseId: edition.courseId,
      version: edition.version,
      chapterId: chapter.id,
      stepId: step.id,
    },
  }))
}

interface PostingRow {
  document_id: string
  layer: 'document' | 'section' | 'passage'
  node_id: string
  term: string
}

interface SectionRow {
  document_id: string
  section_id: string
  parent_section_id: string | null
  title: string
  position: number
  heading_path: string[]
}

interface PassageMetaRow {
  document_id: string
  passage_id: string
  section_id: string | null
  position: number
}

interface PassageTextRow {
  document_id: string
  passage_id: string
  section_id: string | null
  text: string
  source: unknown
}

interface Candidate {
  readonly documentId: Id
  readonly passageId: Id
  readonly identifierMatches: number
  readonly coverage: number
  readonly titleHits: number
  readonly passageHits: number
  readonly position: number
}

function mapKey(documentId: string, nodeId: string): string {
  return `${documentId}\u0000${nodeId}`
}

function addTerm(map: Map<string, Set<string>>, key: string, term: string): void {
  const existing = map.get(key)
  if (existing === undefined) {
    map.set(key, new Set([term]))
  } else {
    existing.add(term)
  }
}

function canSeeTeacherContent(actor: ActorContext): boolean {
  return actor.roles.some(
    (role) => role === 'teacher' || role === 'school-admin' || role === 'content-author',
  )
}

export async function searchKnowledgeHits(
  db: CatalogQueryable,
  access: AccessEvaluator,
  actor: ActorContext,
  query: string,
  refs: readonly AssetRef[],
): Promise<KnowledgeSearchHit[]> {
  const tokens = tokenizeQuery(query)
  if (tokens.length === 0) return []

  const documents = await loadKnowledgeDocuments(db)
  const refSet = new Set(refs.map((ref) => `${ref.assetId}@${ref.version}`))
  const hasCourseRefs = documents.some(
    (doc) =>
      doc.sourceKind === 'course' &&
      refSet.has(`${doc.sourceId}@${doc.sourceVersion}`),
  )
  const teacherAllowed = canSeeTeacherContent(actor)

  const filtered = documents.filter((doc) => {
    if (doc.visibility === 'teacher' && !teacherAllowed) return false
    if (doc.sourceKind === 'course') {
      if (hasCourseRefs && !refSet.has(`${doc.sourceId}@${doc.sourceVersion}`)) {
        return false
      }
      return true
    }
    if (refs.length > 0) {
      return refSet.has(`${doc.sourceId}@${doc.sourceVersion}`)
    }
    return true
  })
  if (filtered.length === 0) return []

  const courseIds = [
    ...new Set(
      filtered
        .filter((doc) => doc.sourceKind === 'course')
        .map((doc) => doc.sourceId),
    ),
  ]
  const allowedCourses = await access.allowedCourses(actor, courseIds)
  const anyProduct = await access.anyProduct(actor)
  const allowedCourseDeps = new Set<string>()
  if (allowedCourses.size > 0) {
    const depResult = await db.query<{ asset_id: string; asset_version: string }>(
      `SELECT DISTINCT asset_id, asset_version
       FROM lab_course_edition_asset
       WHERE course_id = ANY($1::text[])`,
      [[...allowedCourses]],
    )
    for (const row of depResult.rows) {
      allowedCourseDeps.add(`${row.asset_id}@${row.asset_version}`)
    }
  }

  const allowedDocs = filtered.filter((doc) => {
    if (doc.sourceKind === 'course') {
      return allowedCourses.has(doc.sourceId)
    }
    if (anyProduct !== null) return true
    return allowedCourseDeps.has(`${doc.sourceId}@${doc.sourceVersion}`)
  })
  if (allowedDocs.length === 0) return []

  const docIds = allowedDocs.map((doc) => doc.documentId)
  const docById = new Map(allowedDocs.map((doc) => [doc.documentId, doc]))
  const terms = tokens.map((token) => token.term)

  const postingResult = await db.query<PostingRow>(
    `SELECT document_id, layer, node_id, term
     FROM lab_knowledge_posting
     WHERE document_id = ANY($1::text[]) AND term = ANY($2::text[])`,
    [docIds, terms],
  )
  const docPostings = new Map<string, Set<string>>()
  const sectionPostings = new Map<string, Set<string>>()
  const passagePostings = new Map<string, Set<string>>()
  for (const row of postingResult.rows) {
    if (row.layer === 'document') {
      addTerm(docPostings, row.document_id, row.term)
    } else if (row.layer === 'section') {
      addTerm(sectionPostings, mapKey(row.document_id, row.node_id), row.term)
    } else {
      addTerm(passagePostings, mapKey(row.document_id, row.node_id), row.term)
    }
  }

  const sectionResult = await db.query<SectionRow>(
    `SELECT document_id, section_id, parent_section_id, title, position, heading_path
     FROM lab_knowledge_section
     WHERE document_id = ANY($1::text[])
     ORDER BY document_id, position, section_id`,
    [docIds],
  )
  const sectionsByDoc = new Map<string, Map<string, SectionRow>>()
  for (const row of sectionResult.rows) {
    let sections = sectionsByDoc.get(row.document_id)
    if (sections === undefined) {
      sections = new Map()
      sectionsByDoc.set(row.document_id, sections)
    }
    sections.set(row.section_id, row)
  }

  const passageMetaResult = await db.query<PassageMetaRow>(
    `SELECT document_id, passage_id, section_id, position
     FROM lab_knowledge_passage
     WHERE document_id = ANY($1::text[])
     ORDER BY document_id, position, passage_id`,
    [docIds],
  )

  const pathTermsCache = new Map<string, Set<string>>()
  function pathTerms(documentId: string, sectionId: string | null): Set<string> {
    if (sectionId === null) return new Set()
    const key = mapKey(documentId, sectionId)
    const cached = pathTermsCache.get(key)
    if (cached !== undefined) return cached
    const sections = sectionsByDoc.get(documentId)
    const collected = new Set<string>()
    const visited = new Set<string>()
    let current: string | null | undefined = sectionId
    while (current !== null && current !== undefined && !visited.has(current)) {
      visited.add(current)
      const terms = sectionPostings.get(mapKey(documentId, current))
      if (terms !== undefined) {
        for (const term of terms) collected.add(term)
      }
      current = sections?.get(current)?.parent_section_id
    }
    pathTermsCache.set(key, collected)
    return collected
  }

  const candidates: Candidate[] = []
  const queryTermSet = new Set(terms)
  for (const passage of passageMetaResult.rows) {
    if (!docById.has(passage.document_id)) continue
    const documentTerms = docPostings.get(passage.document_id) ?? new Set<string>()
    const sectionTerms = pathTerms(passage.document_id, passage.section_id)
    const passageTerms =
      passagePostings.get(mapKey(passage.document_id, passage.passage_id)) ?? new Set<string>()
    let matched = 0
    let identifierMatches = 0
    let titleHits = 0
    let passageHits = 0
    for (const token of tokens) {
      const inDocument = documentTerms.has(token.term)
      const inSection = sectionTerms.has(token.term)
      const inPassage = passageTerms.has(token.term)
      if (!inDocument && !inSection && !inPassage) continue
      matched += 1
      if (token.kind === 'identifier') identifierMatches += 1
      if (inDocument || inSection) titleHits += 1
      if (inPassage) passageHits += 1
    }
    if (matched === 0) continue
    candidates.push({
      documentId: passage.document_id,
      passageId: passage.passage_id,
      identifierMatches,
      coverage: matched / queryTermSet.size,
      titleHits,
      passageHits,
      position: passage.position,
    })
  }

  candidates.sort((left, right) => {
    if (left.identifierMatches !== right.identifierMatches) {
      return right.identifierMatches - left.identifierMatches
    }
    if (left.coverage !== right.coverage) return right.coverage - left.coverage
    if (left.titleHits !== right.titleHits) return right.titleHits - left.titleHits
    if (left.passageHits !== right.passageHits) return right.passageHits - left.passageHits
    if (left.documentId !== right.documentId) {
      return left.documentId.localeCompare(right.documentId)
    }
    if (left.position !== right.position) return left.position - right.position
    return left.passageId.localeCompare(right.passageId)
  })

  const selected = candidates.slice(0, SEARCH_RESULT_LIMIT)
  if (selected.length === 0) return []

  const textResult = await db.query<PassageTextRow>(
    `SELECT p.document_id, p.passage_id, p.section_id, p.text, p.source
     FROM lab_knowledge_passage p
     JOIN unnest($1::text[], $2::text[]) AS selected(document_id, passage_id)
       ON p.document_id = selected.document_id AND p.passage_id = selected.passage_id`,
    [selected.map((item) => item.documentId), selected.map((item) => item.passageId)],
  )
  const textByKey = new Map(
    textResult.rows.map((row) => [mapKey(row.document_id, row.passage_id), row]),
  )

  const hits: KnowledgeSearchHit[] = []
  for (const candidate of selected) {
    const row = textByKey.get(mapKey(candidate.documentId, candidate.passageId))
    if (row === undefined) continue
    const document = docById.get(candidate.documentId)
    if (document === undefined) continue
    const section =
      row.section_id === null
        ? undefined
        : sectionsByDoc.get(row.document_id)?.get(row.section_id)
    const source = parseJson<KnowledgeSource>(row.source)
    hits.push({
      title: document.title,
      text: row.text,
      source,
      location: {
        headingPath: section === undefined ? [] : [...section.heading_path],
        passageId: row.passage_id,
      },
    })
  }
  return hits
}
