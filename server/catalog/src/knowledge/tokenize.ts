export type QueryTokenKind = 'identifier' | 'cjk'

export interface QueryToken {
  readonly term: string
  readonly kind: QueryTokenKind
}

const CJK_CHAR = /[\u3400-\u4dbf\u4e00-\u9fff\uf900-\ufaff]/u
const ASCII_ALNUM = /[a-z0-9]/
const IDENTIFIER_BODY = /[a-z0-9._/#+-]/
const IDENTIFIER_SPLIT = /[-_/#+]+/
const TRAILING_PUNCTUATION = /[._/#-]+$/

function isCjk(char: string): boolean {
  return CJK_CHAR.test(char)
}

function isAsciiAlnum(char: string): boolean {
  return ASCII_ALNUM.test(char)
}

export function normalizeText(input: string): string {
  return input.normalize('NFKC').toLowerCase().replace(/\s+/gu, ' ').trim()
}

function scanRawTokens(input: string, indexCharacters: boolean): QueryToken[] {
  const text = normalizeText(input)
  const chars = [...text]
  const tokens: QueryToken[] = []
  let index = 0
  while (index < chars.length) {
    const char = chars[index]
    if (isCjk(char)) {
      let end = index + 1
      while (end < chars.length && isCjk(chars[end])) end += 1
      const run = chars.slice(index, end)
      // 单字查询匹配连续汉字内部，长查询仍按相邻双字检索。
      if (indexCharacters || run.length === 1) {
        for (const term of run) tokens.push({ term, kind: 'cjk' })
      }
      for (let i = 0; i + 1 < run.length; i += 1) {
        tokens.push({ term: run[i] + run[i + 1], kind: 'cjk' })
      }
      index = end
      continue
    }
    if (isAsciiAlnum(char)) {
      let end = index + 1
      while (end < chars.length && IDENTIFIER_BODY.test(chars[end])) end += 1
      const raw = chars.slice(index, end).join('').replace(TRAILING_PUNCTUATION, '')
      if (raw.length > 0) {
        tokens.push({ term: raw, kind: 'identifier' })
        for (const part of raw.split(IDENTIFIER_SPLIT)) {
          if (part.length > 0 && part !== raw) {
            tokens.push({ term: part, kind: 'identifier' })
          }
        }
      }
      index = end
      continue
    }
    index += 1
  }
  return tokens
}

export function tokenizeText(input: string): string[] {
  const seen = new Set<string>()
  const terms: string[] = []
  for (const token of scanRawTokens(input, true)) {
    if (seen.has(token.term)) continue
    seen.add(token.term)
    terms.push(token.term)
  }
  return terms
}

export function tokenizeQuery(input: string): QueryToken[] {
  const seen = new Set<string>()
  const tokens: QueryToken[] = []
  for (const token of scanRawTokens(input, false)) {
    if (seen.has(token.term)) continue
    seen.add(token.term)
    tokens.push(token)
  }
  return tokens
}
