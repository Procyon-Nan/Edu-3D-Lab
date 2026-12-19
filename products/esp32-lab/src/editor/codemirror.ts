import { cpp } from '@codemirror/lang-cpp'
import { python } from '@codemirror/lang-python'
import {
  HighlightStyle,
  getIndentUnit,
  indentString,
  syntaxHighlighting,
} from '@codemirror/language'
import {
  Annotation,
  EditorSelection,
  Prec,
  RangeSet,
  StateEffect,
  StateField,
  type EditorState,
  type Range,
  type Text,
} from '@codemirror/state'
import {
  Decoration,
  EditorView,
  GutterMarker,
  gutter,
  keymap,
  type Command,
  type DecorationSet,
} from '@codemirror/view'
import { tags } from '@lezer/highlight'
import type { EditorIssueSeverity } from './diagnostics'
import type { TextLanguage } from '../languages/languages'

export const externalSync = Annotation.define<boolean>()

export function languageSupportFor(language: TextLanguage) {
  return language === 'micropython' ? python() : cpp()
}

const highlight = HighlightStyle.define([
  {
    tag: [
      tags.keyword,
      tags.definitionKeyword,
      tags.moduleKeyword,
      tags.controlKeyword,
      tags.operatorKeyword,
    ],
    color: 'var(--ui-color-accent)',
    fontWeight: '550',
  },
  { tag: [tags.self, tags.null, tags.atom, tags.bool], color: 'var(--ui-color-warning)' },
  {
    tag: [tags.string, tags.character, tags.special(tags.string), tags.regexp, tags.escape],
    color: 'var(--ui-color-success)',
  },
  { tag: [tags.number, tags.integer, tags.float], color: 'var(--ui-color-warning)' },
  {
    tag: [tags.comment, tags.lineComment, tags.blockComment, tags.docComment],
    color: 'var(--ui-color-text-muted)',
    fontStyle: 'italic',
  },
  { tag: [tags.typeName, tags.className, tags.namespace], color: 'var(--ui-color-channel-4)' },
  {
    tag: [tags.definition(tags.variableName), tags.function(tags.variableName)],
    color: 'var(--ui-color-channel-5)',
  },
  {
    tag: [tags.propertyName, tags.attributeName, tags.macroName, tags.labelName],
    color: 'var(--ui-color-channel-6)',
  },
  { tag: [tags.meta, tags.processingInstruction], color: 'var(--ui-color-channel-4)' },
  { tag: [tags.operator, tags.punctuation, tags.bracket], color: 'var(--ui-color-text-muted)' },
  { tag: tags.invalid, color: 'var(--ui-color-danger)' },
])

export const editorSyntaxHighlighting = syntaxHighlighting(highlight)

export const editorTheme = EditorView.theme(
  {
    '&': {
      height: '100%',
      color: 'var(--ui-color-text)',
      backgroundColor: 'var(--ui-color-input-bg)',
      fontSize: 'var(--ui-font-size-md)',
    },
    '&.cm-focused': { outline: 'none' },
    '.cm-scroller': {
      fontFamily: 'var(--ui-font-mono)',
      lineHeight: '1.55',
      overflow: 'auto',
    },
    '.cm-content': {
      padding: '8px 0',
      caretColor: 'var(--ui-color-accent)',
    },
    '.cm-line': { padding: '0 10px 0 6px' },
    '.cm-gutters': {
      backgroundColor: 'var(--ui-color-surface-subtle)',
      color: 'var(--ui-color-text-muted)',
      borderRight: '1px solid var(--ui-color-border-subtle)',
    },
    '.cm-lineNumbers .cm-gutterElement': {
      padding: '0 6px 0 8px',
      minWidth: '28px',
    },
    '.cm-activeLine': { backgroundColor: 'var(--ui-color-hover)' },
    '.cm-activeLineGutter': {
      backgroundColor: 'var(--ui-color-hover)',
      color: 'var(--ui-color-text-strong)',
    },
    '&.cm-focused .cm-selectionBackground, .cm-selectionBackground, .cm-content ::selection': {
      backgroundColor: 'var(--ui-color-accent-soft)',
    },
    '.cm-cursor, .cm-dropCursor': {
      borderLeftColor: 'var(--ui-color-accent)',
      borderLeftWidth: '2px',
    },
    '.cm-matchingBracket': {
      backgroundColor: 'var(--ui-color-accent-soft)',
      outline: '1px solid var(--ui-color-accent)',
    },
    '.cm-nonmatchingBracket': { color: 'var(--ui-color-danger)' },
    '.cm-placeholder': { color: 'var(--ui-color-text-muted)' },
    '.cm-tooltip': {
      backgroundColor: 'var(--ui-color-surface)',
      border: '1px solid var(--ui-color-border)',
      color: 'var(--ui-color-text)',
      borderRadius: 'var(--ui-radius-md)',
      boxShadow: 'var(--ui-shadow-sm)',
    },
    '.cm-tooltip-autocomplete > ul > li[aria-selected]': {
      backgroundColor: 'var(--ui-color-accent-soft)',
      color: 'var(--ui-color-accent)',
    },
    '.cm-panels': {
      backgroundColor: 'var(--ui-color-surface-subtle)',
      color: 'var(--ui-color-text)',
    },
    '.cm-panel.cm-search': { padding: '6px 8px' },
    '.cm-textfield': {
      backgroundColor: 'var(--ui-color-input-bg)',
      color: 'var(--ui-color-text)',
      border: '1px solid var(--ui-color-border)',
      borderRadius: 'var(--ui-radius-sm)',
    },
    '.cm-button': {
      backgroundImage: 'none',
      backgroundColor: 'var(--ui-color-surface)',
      color: 'var(--ui-color-text)',
      border: '1px solid var(--ui-color-border)',
      borderRadius: 'var(--ui-radius-sm)',
    },
    '.cm-foldPlaceholder': {
      backgroundColor: 'var(--ui-color-surface-strong)',
      border: '1px solid var(--ui-color-border)',
      color: 'var(--ui-color-text-muted)',
    },
    '.cm-gutter.esp32-cm-issues': {
      minWidth: '14px',
      backgroundColor: 'var(--ui-color-surface-subtle)',
    },
    '.cm-gutter.esp32-cm-issues .cm-gutterElement': {
      display: 'flex',
      alignItems: 'center',
      justifyContent: 'center',
      padding: '0',
    },
    '.esp32-cm-issue-marker': { fontSize: '10px', lineHeight: '1' },
    '.esp32-cm-issue-marker.is-error': { color: 'var(--ui-color-danger)' },
    '.esp32-cm-issue-marker.is-warning': { color: 'var(--ui-color-warning)' },
    '.esp32-cm-issue-marker.is-info': { color: 'var(--ui-color-accent)' },
    '.esp32-cm-issue-line.is-error': { backgroundColor: 'var(--ui-color-danger-soft)' },
    '.esp32-cm-issue-line.is-warning': { backgroundColor: 'var(--ui-color-warning-soft)' },
    '.esp32-cm-issue-line.is-info': { backgroundColor: 'var(--ui-color-accent-soft)' },
  },
  { dark: false },
)

export interface EditorLineIssue {
  line: number
  severity: EditorIssueSeverity
  message: string
}

class IssueGutterMarker extends GutterMarker {
  readonly severity: EditorIssueSeverity
  readonly messages: readonly string[]

  constructor(severity: EditorIssueSeverity, messages: readonly string[]) {
    super()
    this.severity = severity
    this.messages = messages
    this.elementClass = `esp32-cm-issue-marker is-${severity}`
  }

  override eq(other: GutterMarker): boolean {
    return (
      other instanceof IssueGutterMarker &&
      other.severity === this.severity &&
      other.messages.join('\n') === this.messages.join('\n')
    )
  }

  override toDOM(): Node {
    const span = document.createElement('span')
    span.className = `esp32-cm-issue-marker is-${this.severity}`
    span.textContent = '●'
    span.title = this.messages.join('\n')
    return span
  }
}

interface IssueGutterState {
  decorations: DecorationSet
  markers: RangeSet<GutterMarker>
}

const EMPTY_ISSUE_STATE: IssueGutterState = {
  decorations: Decoration.none,
  markers: RangeSet.empty,
}

export const setIssuesEffect = StateEffect.define<readonly EditorLineIssue[]>()

function severityRank(severity: EditorIssueSeverity): number {
  if (severity === 'error') return 3
  if (severity === 'warning') return 2
  return 1
}

function buildIssueState(doc: Text, issues: readonly EditorLineIssue[]): IssueGutterState {
  const byLine = new Map<number, { severity: EditorIssueSeverity; messages: string[] }>()
  for (const issue of issues) {
    if (!Number.isFinite(issue.line)) continue
    const lineNumber = Math.min(Math.max(1, Math.trunc(issue.line)), doc.lines)
    const existing = byLine.get(lineNumber)
    if (!existing) {
      byLine.set(lineNumber, { severity: issue.severity, messages: [issue.message] })
    } else {
      existing.messages.push(issue.message)
      if (severityRank(issue.severity) > severityRank(existing.severity)) {
        existing.severity = issue.severity
      }
    }
  }
  const decorRanges: Range<Decoration>[] = []
  const markerRanges: Range<GutterMarker>[] = []
  const sorted = [...byLine.entries()].sort((a, b) => a[0] - b[0])
  for (const [lineNumber, info] of sorted) {
    const line = doc.line(lineNumber)
    decorRanges.push(
      Decoration.line({ class: `esp32-cm-issue-line is-${info.severity}` }).range(line.from),
    )
    markerRanges.push(new IssueGutterMarker(info.severity, info.messages).range(line.from))
  }
  return {
    decorations: decorRanges.length > 0 ? Decoration.set(decorRanges, true) : Decoration.none,
    markers: markerRanges.length > 0 ? RangeSet.of(markerRanges, true) : RangeSet.empty,
  }
}

export const issueStateField = StateField.define<IssueGutterState>({
  create: () => EMPTY_ISSUE_STATE,
  update(value, transaction) {
    let next = value
    if (transaction.docChanged) {
      next = {
        decorations: value.decorations.map(transaction.changes),
        markers: value.markers.map(transaction.changes),
      }
    }
    for (const effect of transaction.effects) {
      if (effect.is(setIssuesEffect)) {
        next = buildIssueState(transaction.state.doc, effect.value)
      }
    }
    return next
  },
  provide: (field) => EditorView.decorations.from(field, (value) => value.decorations),
})

export const issueGutter = gutter({
  class: 'esp32-cm-issues',
  markers: (view) => view.state.field(issueStateField).markers,
  lineMarkerChange: (update) =>
    update.docChanged ||
    update.transactions.some((transaction) =>
      transaction.effects.some((effect) => effect.is(setIssuesEffect)),
    ),
})

function selectedLineNumbers(state: EditorState): number[] {
  const numbers = new Set<number>()
  for (const range of state.selection.ranges) {
    const start = state.doc.lineAt(range.from).number
    const end = state.doc.lineAt(range.to).number
    for (let line = start; line <= end; line += 1) numbers.add(line)
  }
  return [...numbers].sort((a, b) => a - b)
}

export const indentSelection: Command = (view) => {
  const { state } = view
  const unit = indentString(state, getIndentUnit(state))
  const width = getIndentUnit(state)
  const hasSelection = state.selection.ranges.some((range) => !range.empty)
  if (!hasSelection) {
    const changes: { from: number; to: number; insert: string }[] = []
    const ranges = state.selection.ranges.map((range) => {
      const line = state.doc.lineAt(range.from)
      const column = range.from - line.from
      const spaces = width - (column % width)
      changes.push({ from: range.from, to: range.to, insert: ' '.repeat(spaces) })
      return EditorSelection.range(range.from + spaces, range.from + spaces)
    })
    view.dispatch({
      changes,
      selection: EditorSelection.create(ranges),
      userEvent: 'input.indent',
    })
    return true
  }
  const changes: { from: number; insert: string }[] = []
  for (const lineNumber of selectedLineNumbers(state)) {
    const line = state.doc.line(lineNumber)
    if (line.length === 0) continue
    changes.push({ from: line.from, insert: unit })
  }
  if (changes.length > 0) {
    view.dispatch({ changes, userEvent: 'input.indent' })
  }
  return true
}

export const dedentSelection: Command = (view) => {
  const { state } = view
  const width = getIndentUnit(state)
  const changes: { from: number; to: number; insert: string }[] = []
  for (const lineNumber of selectedLineNumbers(state)) {
    const line = state.doc.line(lineNumber)
    const match = /^[ \t]*/.exec(line.text)
    const indent = match ? match[0] : ''
    if (indent.length === 0) continue
    const remove = indent.startsWith('\t') ? 1 : Math.min(width, indent.length)
    changes.push({ from: line.from, to: line.from + remove, insert: '' })
  }
  if (changes.length > 0) {
    view.dispatch({ changes, userEvent: 'delete.dedent' })
  }
  return true
}

export const editorKeymap = Prec.high(
  keymap.of([
    { key: 'Tab', run: indentSelection, preventDefault: true },
    { key: 'Shift-Tab', run: dedentSelection, preventDefault: true },
  ]),
)

export function designHistoryExtension(onUndo: () => void, onRedo: () => void) {
  return Prec.highest(
    EditorView.domEventHandlers({
      keydown(event) {
        if (event.altKey || !(event.ctrlKey || event.metaKey)) return false
        const key = event.key.toLowerCase()
        if (key === 'z') {
          if (event.shiftKey) onRedo()
          else onUndo()
          return true
        }
        if (key === 'y') {
          onRedo()
          return true
        }
        return false
      },
    }),
  )
}
