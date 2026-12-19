import type { AssetRef, CourseEdition, DeviceDefinition, Id } from '@edu/contracts'
import { validationError } from '../errors'
import type {
  CatalogQueryable,
  KnowledgeSource,
} from '../types'
import { describePort, summarizeParameters } from '../assets/validate'
import { tokenizeText } from './tokenize'

export type KnowledgeVisibility = 'all' | 'teacher'

export interface KnowledgeSectionInput {
  readonly sectionId: Id
  readonly parentSectionId?: Id
  readonly title: string
  readonly position: number
  readonly headingPath: string[]
}

export interface KnowledgePassageInput {
  readonly passageId: Id
  readonly sectionId?: Id
  readonly position: number
  readonly text: string
  readonly source: KnowledgeSource
}

export interface KnowledgeDocumentInput {
  readonly documentId: Id
  readonly sourceKind: 'course' | 'asset'
  readonly sourceId: Id
  readonly sourceVersion: string
  readonly title: string
  readonly visibility?: KnowledgeVisibility
  readonly model?: string
  readonly applicableCourses?: readonly string[]
  readonly sections: readonly KnowledgeSectionInput[]
  readonly passages: readonly KnowledgePassageInput[]
}

interface PostingInput {
  readonly layer: 'document' | 'section' | 'passage'
  readonly nodeId: Id
  readonly term: string
}

function addPostings(
  postings: PostingInput[],
  layer: PostingInput['layer'],
  nodeId: Id,
  text: string,
): void {
  for (const term of tokenizeText(text)) {
    postings.push({ layer, nodeId, term })
  }
}

export async function indexKnowledgeDocument(
  db: CatalogQueryable,
  input: KnowledgeDocumentInput,
): Promise<void> {
  if (input.documentId.length === 0 || input.title.trim().length === 0) {
    throw validationError('知识文档缺少标识或标题')
  }
  const sectionIds = new Set<string>()
  for (const section of input.sections) {
    if (sectionIds.has(section.sectionId)) {
      throw new Error(`知识章节 ID 重复: ${section.sectionId}`)
    }
    sectionIds.add(section.sectionId)
  }
  for (const section of input.sections) {
    if (
      section.parentSectionId !== undefined &&
      !sectionIds.has(section.parentSectionId)
    ) {
      throw new Error(`知识章节父级不存在: ${section.parentSectionId}`)
    }
  }
  const passageIds = new Set<string>()
  for (const passage of input.passages) {
    if (passageIds.has(passage.passageId)) {
      throw new Error(`知识片段 ID 重复: ${passage.passageId}`)
    }
    passageIds.add(passage.passageId)
    if (passage.sectionId !== undefined && !sectionIds.has(passage.sectionId)) {
      throw new Error(`知识片段引用不存在的章节: ${passage.sectionId}`)
    }
  }

  const documentPhrases = [
    input.title,
    input.sourceId,
    input.sourceVersion,
    input.model ?? '',
    ...(input.applicableCourses ?? []),
  ]
  const postings: PostingInput[] = []
  addPostings(postings, 'document', input.documentId, documentPhrases.join(' '))
  for (const section of input.sections) {
    addPostings(
      postings,
      'section',
      section.sectionId,
      [section.title, ...section.headingPath].join(' '),
    )
  }
  for (const passage of input.passages) {
    addPostings(postings, 'passage', passage.passageId, passage.text)
  }

  const visibility = input.visibility ?? 'all'
  await db.query(
    `INSERT INTO lab_knowledge_document (
       document_id, source_kind, source_id, source_version, title, visibility, updated_at
     ) VALUES ($1, $2, $3, $4, $5, $6, now())
     ON CONFLICT (document_id) DO UPDATE
       SET source_kind = EXCLUDED.source_kind,
           source_id = EXCLUDED.source_id,
           source_version = EXCLUDED.source_version,
           title = EXCLUDED.title,
           visibility = EXCLUDED.visibility,
           updated_at = now()`,
    [
      input.documentId,
      input.sourceKind,
      input.sourceId,
      input.sourceVersion,
      input.title,
      visibility,
    ],
  )
  await db.query('DELETE FROM lab_knowledge_posting WHERE document_id = $1', [input.documentId])
  await db.query('DELETE FROM lab_knowledge_passage WHERE document_id = $1', [input.documentId])
  await db.query('DELETE FROM lab_knowledge_section WHERE document_id = $1', [input.documentId])

  const pendingSections = [...input.sections].sort(
    (left, right) => left.headingPath.length - right.headingPath.length || left.position - right.position,
  )
  const insertedSections = new Set<string>()
  while (pendingSections.length > 0) {
    let progressed = false
    for (let index = pendingSections.length - 1; index >= 0; index -= 1) {
      const section = pendingSections[index]
      if (
        section.parentSectionId !== undefined &&
        !insertedSections.has(section.parentSectionId)
      ) {
        continue
      }
      await db.query(
        `INSERT INTO lab_knowledge_section (
           document_id, section_id, parent_section_id, title, position, heading_path
         ) VALUES ($1, $2, $3, $4, $5, $6::text[])`,
        [
          input.documentId,
          section.sectionId,
          section.parentSectionId ?? null,
          section.title,
          section.position,
          section.headingPath,
        ],
      )
      insertedSections.add(section.sectionId)
      pendingSections.splice(index, 1)
      progressed = true
    }
    if (!progressed) {
      throw new Error(`知识章节存在循环父级: ${input.documentId}`)
    }
  }

  for (const passage of input.passages) {
    await db.query(
      `INSERT INTO lab_knowledge_passage (
         document_id, passage_id, section_id, position, text, source
       ) VALUES ($1, $2, $3, $4, $5, $6::jsonb)`,
      [
        input.documentId,
        passage.passageId,
        passage.sectionId ?? null,
        passage.position,
        passage.text,
        JSON.stringify(passage.source),
      ],
    )
  }

  if (postings.length > 0) {
    await db.query(
      `INSERT INTO lab_knowledge_posting (document_id, layer, node_id, term)
       SELECT $1, posting.layer, posting.node_id, posting.term
       FROM unnest($2::text[], $3::text[], $4::text[])
         AS posting(layer, node_id, term)
       ON CONFLICT (document_id, layer, node_id, term) DO NOTHING`,
      [
        input.documentId,
        postings.map((posting) => posting.layer),
        postings.map((posting) => posting.nodeId),
        postings.map((posting) => posting.term),
      ],
    )
  }
}

export function courseDocumentId(courseId: Id, version: string): string {
  return `course:${courseId}:${version}`
}

export function assetDocumentId(assetId: Id, version: string): string {
  return `asset:${assetId}:${version}`
}

function splitParagraphs(text: string): string[] {
  return text
    .replace(/\r\n?/gu, '\n')
    .split(/\n+/u)
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
}

export function buildCourseKnowledgeDocument(
  edition: CourseEdition,
): KnowledgeDocumentInput {
  const sections: KnowledgeSectionInput[] = []
  const passages: KnowledgePassageInput[] = []
  let passagePosition = 0
  edition.chapters.forEach((chapter, chapterIndex) => {
    sections.push({
      sectionId: chapter.id,
      title: chapter.title,
      position: chapterIndex,
      headingPath: [chapter.title],
    })
    for (const step of chapter.steps) {
      const paragraphs = splitParagraphs(step.text)
      if (paragraphs.length === 0) continue
      paragraphs.forEach((paragraph, paragraphIndex) => {
        const passageId =
          paragraphs.length === 1
            ? `step:${step.id}`
            : `step:${step.id}:${paragraphIndex}`
        passages.push({
          passageId,
          sectionId: chapter.id,
          position: passagePosition,
          text: paragraph,
          source: {
            kind: 'course',
            courseId: edition.courseId,
            version: edition.version,
            chapterId: chapter.id,
            stepId: step.id,
          },
        })
        passagePosition += 1
      })
    }
  })
  return {
    documentId: courseDocumentId(edition.courseId, edition.version),
    sourceKind: 'course',
    sourceId: edition.courseId,
    sourceVersion: edition.version,
    title: edition.title,
    sections,
    passages,
  }
}

export async function indexCourseEdition(
  db: CatalogQueryable,
  edition: CourseEdition,
  visibility: KnowledgeVisibility = 'all',
): Promise<void> {
  const document = buildCourseKnowledgeDocument(edition)
  await indexKnowledgeDocument(db, { ...document, visibility })
}

export interface DeviceKnowledgeInput {
  readonly assetId: Id
  readonly version: string
  readonly title: string
  readonly definition: DeviceDefinition
  readonly applicableCourses?: readonly string[]
  readonly visibility?: KnowledgeVisibility
}

export function buildDeviceKnowledgeDocument(
  input: DeviceKnowledgeInput,
): KnowledgeDocumentInput {
  const ref: AssetRef = { assetId: input.assetId, version: input.version }
  const sections: KnowledgeSectionInput[] = []
  const passages: KnowledgePassageInput[] = []
  let position = 0
  const parameterEntries = Object.entries(input.definition.parameters)
  if (parameterEntries.length > 0) {
    sections.push({
      sectionId: 'spec',
      title: '规格参数',
      position: 0,
      headingPath: ['规格参数'],
    })
    passages.push({
      passageId: 'parameters',
      sectionId: 'spec',
      position,
      text: summarizeParameters(input.definition),
      source: { kind: 'asset', ref },
    })
    position += 1
  }
  if (input.definition.ports.length > 0) {
    sections.push({
      sectionId: 'ports',
      title: '引脚与端口',
      position: sections.length,
      headingPath: ['引脚与端口'],
    })
    for (const port of input.definition.ports) {
      passages.push({
        passageId: `port:${port.id}`,
        sectionId: 'ports',
        position,
        text: describePort(port),
        source: { kind: 'asset', ref, portId: port.id },
      })
      position += 1
    }
  }
  input.definition.annotations.forEach((annotation, index) => {
    const text = annotation.text.trim()
    if (text.length === 0) return
    passages.push({
      passageId: `annotation:${index}`,
      position,
      text,
      source: { kind: 'asset', ref },
    })
    position += 1
  })
  const document: KnowledgeDocumentInput = {
    documentId: assetDocumentId(input.assetId, input.version),
    sourceKind: 'asset',
    sourceId: input.assetId,
    sourceVersion: input.version,
    title: input.title,
    visibility: input.visibility ?? 'all',
    model: input.assetId,
    sections,
    passages,
  }
  if (input.applicableCourses !== undefined) {
    return { ...document, applicableCourses: input.applicableCourses }
  }
  return document
}

export async function indexDeviceDefinition(
  db: CatalogQueryable,
  input: DeviceKnowledgeInput,
): Promise<void> {
  await indexKnowledgeDocument(db, buildDeviceKnowledgeDocument(input))
}

export async function addDocumentPhrases(
  db: CatalogQueryable,
  documentId: Id,
  phrases: readonly string[],
): Promise<void> {
  const existing = await db.query(
    'SELECT document_id FROM lab_knowledge_document WHERE document_id = $1',
    [documentId],
  )
  if (existing.rows.length === 0) return
  const terms = tokenizeText(phrases.join(' '))
  if (terms.length === 0) return
  await db.query(
    `INSERT INTO lab_knowledge_posting (document_id, layer, node_id, term)
     SELECT $1, 'document', $1, terms.term
     FROM unnest($2::text[]) AS terms(term)
     ON CONFLICT (document_id, layer, node_id, term) DO NOTHING`,
    [documentId, terms],
  )
}

export interface StoredKnowledgeDocument {
  readonly documentId: Id
  readonly sourceKind: 'course' | 'asset'
  readonly sourceId: Id
  readonly sourceVersion: string
  readonly title: string
  readonly visibility: KnowledgeVisibility
}

export async function loadKnowledgeDocuments(
  db: CatalogQueryable,
): Promise<StoredKnowledgeDocument[]> {
  const result = await db.query<{
    document_id: string
    source_kind: 'course' | 'asset'
    source_id: string
    source_version: string
    title: string
    visibility: KnowledgeVisibility
  }>(
    `SELECT document_id, source_kind, source_id, source_version, title, visibility
     FROM lab_knowledge_document
     ORDER BY document_id`,
  )
  return result.rows.map((row) => ({
    documentId: row.document_id,
    sourceKind: row.source_kind,
    sourceId: row.source_id,
    sourceVersion: row.source_version,
    title: row.title,
    visibility: row.visibility,
  }))
}
