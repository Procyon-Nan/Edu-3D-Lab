import { LANGUAGES } from '@edu/contracts'
import type {
  BoardProgram,
  EffectivePolicy,
  ExperimentDesign,
  Id,
  Language,
  Sources,
  TextProgram,
} from '@edu/contracts'
import { LANGUAGE_LABELS } from '../labels'

export type TextLanguage = 'micropython' | 'arduino'

export const TEXT_LANGUAGES: readonly TextLanguage[] = ['micropython', 'arduino']

const DISPLAY_ORDER: readonly Language[] = ['micropython', 'arduino', 'blocks']

export function isTextLanguage(language: Language): language is TextLanguage {
  return language === 'micropython' || language === 'arduino'
}

export function allowedLanguages(policy: EffectivePolicy): Language[] {
  const products = new Set(policy.products)
  const authorized = new Set<Language>()
  if (products.has('esp32-lab')) {
    authorized.add('micropython')
    authorized.add('arduino')
  }
  if (products.has('microblocks-lab')) authorized.add('blocks')
  const ordered = DISPLAY_ORDER.filter((language) => authorized.has(language) && LANGUAGES.includes(language))
  const assignment = policy.assignment
  if (!assignment || assignment.language === 'free') return ordered
  return ordered.filter((language) => language === assignment.language)
}

export function languageDeniedMessage(policy: EffectivePolicy, language: Language): string {
  const assignment = policy.assignment
  if (assignment && assignment.language !== 'free' && assignment.language !== language) {
    return `作业指定编程方式为 ${LANGUAGE_LABELS[assignment.language]}，不能使用 ${LANGUAGE_LABELS[language]}。`
  }
  return `当前授权未启用 ${LANGUAGE_LABELS[language]}。`
}

export function defaultViewLanguage(
  program: BoardProgram | undefined,
  allowed: readonly Language[],
): Language {
  if (program) return program.activeLanguage
  if (allowed.includes('micropython')) return 'micropython'
  if (allowed.includes('arduino')) return 'arduino'
  if (allowed.includes('blocks')) return 'blocks'
  return 'micropython'
}

export function defaultBlankTextProgram(language: TextLanguage): TextProgram {
  const entry = language === 'micropython' ? 'main.py' : 'sketch.ino'
  return { entry, files: { [entry]: '' } }
}

export function readTextProgram(
  design: ExperimentDesign,
  boardId: Id,
  language: TextLanguage,
): { program: TextProgram; exists: boolean } {
  const boardProgram = design.programs.find((program) => program.boardId === boardId)
  const raw = boardProgram?.sources[language]
  if (!raw) return { program: defaultBlankTextProgram(language), exists: false }
  const keys = Object.keys(raw.files)
  if (keys.length === 0) return { program: defaultBlankTextProgram(language), exists: false }
  const files: Record<string, string> = {}
  for (const key of keys) {
    const text = raw.files[key]
    files[key] = text ?? ''
  }
  const entry = keys.includes(raw.entry) ? raw.entry : keys[0] ?? raw.entry
  return { program: { entry, files }, exists: true }
}

export function singleTextSources(language: TextLanguage, source: TextProgram): Sources {
  if (language === 'micropython') return { micropython: source }
  return { arduino: source }
}

export function sourcesForRestore(
  initial: Sources,
  language: Language,
): { sources: Sources; entry: string | null } {
  if (language === 'blocks') {
    const ubp = initial.blocks?.ubp ?? ''
    return { sources: { blocks: { ubp } }, entry: null }
  }
  const raw = initial[language]
  let program = defaultBlankTextProgram(language)
  if (raw) {
    const keys = Object.keys(raw.files)
    if (keys.length > 0) {
      const files: Record<string, string> = {}
      for (const key of keys) {
        files[key] = raw.files[key] ?? ''
      }
      const entry = keys.includes(raw.entry) ? raw.entry : keys[0] ?? raw.entry
      program = { entry, files }
    }
  }
  return { sources: singleTextSources(language, program), entry: program.entry }
}
