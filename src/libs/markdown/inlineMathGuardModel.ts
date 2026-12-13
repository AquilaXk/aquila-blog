import { isAsciiAlphaNumericCode } from "./asciiScannerTable"
import { parseCommonMarkBlockRanges, type CommonMarkBlockRanges } from "./commonMarkCodeBlockRanges"
import {
  countCodePointRun,
  isEscapedMarkdownAt,
  matchAutolinkEnd,
  matchBareUrlEnd,
  matchHtmlCommentEnd,
  matchLinkDestinationEnd,
  scanInlineCodeSpanEnd,
  scanPandocDisplayMathAt,
  scanPandocInlineMathAt,
  type MathSpanRange,
} from "./pandocMathScanner"

const ESCAPED_DOLLAR_TOKEN = String.raw`\$`

const skipUnescapedBacktickAt = (text: string, index: number): number => {
  if (isEscapedMarkdownAt(text, index)) return -1
  const codeEnd = scanInlineCodeSpanEnd(text, index)
  return codeEnd > index ? codeEnd : index + countCodePointRun(text, index, 96)
}

const skipAngleConstructAt = (text: string, index: number): number => {
  const commentEnd = matchHtmlCommentEnd(text, index)
  return commentEnd > index ? commentEnd : matchAutolinkEnd(text, index)
}

const advanceMonotonicRangeEnd = (
  ranges: readonly MathSpanRange[],
  cursor: { idx: number },
  offset: number
): number => {
  let idx = cursor.idx
  while (idx < ranges.length && ranges[idx]!.to <= offset) {
    idx += 1
  }
  cursor.idx = idx
  if (idx < ranges.length && ranges[idx]!.from <= offset) {
    return ranges[idx]!.to
  }
  return -1
}

const trySkipLiteralConstructAt = (
  text: string,
  index: number,
  codeBlockRanges: readonly MathSpanRange[],
  rangeCursor: { idx: number }
): number => {
  const codeBlockEnd = advanceMonotonicRangeEnd(codeBlockRanges, rangeCursor, index)
  if (codeBlockEnd > index) return codeBlockEnd
  const code = text.charCodeAt(index)
  if (code === 96) return skipUnescapedBacktickAt(text, index)
  if (code === 60) return skipAngleConstructAt(text, index)
  if (code === 93) return matchLinkDestinationEnd(text, index)
  if (code === 104 || code === 72) return matchBareUrlEnd(text, index)
  return -1
}

const handleDollarSequenceAt = (
  markdown: string,
  index: number,
  blockRanges: CommonMarkBlockRanges
): { validMathEnd: number; nextIndex: number; escapeCount: number } => {
  const codeBlockRanges = blockRanges.codeBlockRanges
  const runLen = countCodePointRun(markdown, index, 36)
  if (runLen > 2) {
    return { validMathEnd: -1, nextIndex: index + runLen, escapeCount: runLen }
  }
  if (runLen === 2) {
    const displayToken = scanPandocDisplayMathAt(markdown, index, {
      excludedRanges: codeBlockRanges,
      containerRanges: blockRanges,
    })
    if (displayToken) {
      return { validMathEnd: displayToken.to, nextIndex: displayToken.to, escapeCount: 0 }
    }
    return { validMathEnd: -1, nextIndex: index + 2, escapeCount: 2 }
  }
  const inlineToken = scanPandocInlineMathAt(markdown, index, {
    excludedRanges: codeBlockRanges,
  })
  if (inlineToken) {
    return { validMathEnd: inlineToken.to, nextIndex: inlineToken.to, escapeCount: 0 }
  }
  return { validMathEnd: -1, nextIndex: index + 1, escapeCount: 1 }
}

const advancePastNonDollarAt = (
  markdown: string,
  index: number,
  codeBlockRanges: readonly MathSpanRange[],
  rangeCursor: { idx: number }
): number => {
  const skippedEnd = trySkipLiteralConstructAt(markdown, index, codeBlockRanges, rangeCursor)
  if (skippedEnd > index) return skippedEnd
  if (markdown.charCodeAt(index) !== 36 || isEscapedMarkdownAt(markdown, index)) {
    return index + 1
  }
  return index
}

export const hasValidMarkdownMath = (markdown: string): boolean => {
  if (!markdown.includes("$")) return false
  const blockRanges = parseCommonMarkBlockRanges(markdown)
  const codeBlockRanges = blockRanges.codeBlockRanges
  const rangeCursor = { idx: 0 }
  let index = 0
  while (index < markdown.length) {
    const next = advancePastNonDollarAt(markdown, index, codeBlockRanges, rangeCursor)
    if (next > index) {
      index = next
      continue
    }
    const step = handleDollarSequenceAt(markdown, index, blockRanges)
    if (step.validMathEnd > index) return true
    index = step.nextIndex
  }
  return false
}

export type ProtectedInlineSentinels = {
  prefix: string
  eq: string
  lt: string
  lb: string
  rb: string
  entityPattern: RegExp
  internalLinkTargets?: Readonly<Record<string, string>>
}

export type ProtectedInlineTokenEntry = {
  token: string
  raw: string
  unescaped: string
}

export type ProtectedMarkdownState = {
  markdown: string
  sentinels: ProtectedInlineSentinels
  tokens: readonly ProtectedInlineTokenEntry[]
}

const BACKSLASH_CHAR = String.fromCodePoint(92)
const NUMERIC_ENTITY_PROBE_PATTERN = /&#(?:[xX]([\da-fA-F]+)|(\d+));/g

const isValidUnicodeScalar = (codePoint: number): boolean =>
  Number.isInteger(codePoint) &&
  codePoint > 0 &&
  codePoint <= 0x10ffff &&
  (codePoint < 0xd800 || codePoint > 0xdfff)

const decodeNumericEntitiesForSentinelProbe = (source: string): string =>
  source.replace(NUMERIC_ENTITY_PROBE_PATTERN, (raw, hex?: string, dec?: string) => {
    const codePoint = hex ? Number.parseInt(hex, 16) : Number.parseInt(dec ?? "", 10)
    return isValidUnicodeScalar(codePoint) ? String.fromCodePoint(codePoint) : raw
  })

const buildProtectedInlineSentinels = (nonce: number): ProtectedInlineSentinels => {
  const prefix = `\uE000aqp${nonce}z`
  return {
    prefix,
    eq: `${prefix}eq\uE001`,
    lt: `${prefix}lt\uE001`,
    lb: `${prefix}lb\uE001`,
    rb: `${prefix}rb\uE001`,
    entityPattern: new RegExp(`${prefix}ent[0-9]+e\uE001`, "g"),
  }
}

export const DEFAULT_PROTECTED_INLINE_SENTINELS = buildProtectedInlineSentinels(0)

const MAX_32BIT_MASKED_NONCE = 31

type SentinelCollisionScanResult = {
  usedMask: number
  overflowNonces: Set<number> | null
}

// Single-pass dual-FSM scan: tracks both full-stream and outside-angle-bracket matches simultaneously
const scanSentinelCollisionMaskSinglePass = (
  text: string,
  initialMask: number,
  initialOverflow: Set<number> | null
): SentinelCollisionScanResult => {
  let usedMask = initialMask
  let overflowNonces = initialOverflow

  // FSM 1: full stream
  let allState = 0
  let allNonce = 0
  let allLeadingZero = false

  // FSM 2: outside <...> angle brackets
  let inAngle = false
  let outState = 0
  let outNonce = 0
  let outLeadingZero = false

  const recordNonce = (nonce: number): void => {
    if (nonce <= MAX_32BIT_MASKED_NONCE) {
      usedMask |= 1 << nonce
    } else {
      overflowNonces ??= new Set<number>()
      overflowNonces.add(nonce)
    }
  }

  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 60) {
      inAngle = true
      continue
    }
    if (code === 62 || code === 10 || code === 13 || code === 0xe000) {
      inAngle = false
      continue
    }
    if (!isAsciiAlphaNumericCode(code)) continue

    // Step FSM 1 (all)
    if (allState === 3) {
      if (code >= 48 && code <= 57) {
        allNonce = code - 48
        allLeadingZero = code === 48
        allState = 4
      } else {
        allState = code === 97 ? 1 : 0
      }
    } else if (allState === 4) {
      if (code >= 48 && code <= 57) {
        if (allLeadingZero) {
          allState = 0
        } else {
          const nextNonce = allNonce * 10 + (code - 48)
          if (nextNonce <= Number.MAX_SAFE_INTEGER) allNonce = nextNonce
          else allState = 0
        }
      } else if (code === 122) {
        recordNonce(allNonce)
        allState = 0
      } else {
        allState = code === 97 ? 1 : 0
      }
    } else if (code === 97) {
      allState = 1
    } else if (allState === 1 && code === 113) {
      allState = 2
    } else if (allState === 2 && code === 112) {
      allState = 3
    } else {
      allState = 0
    }

    // Step FSM 2 (outside angles)
    if (!inAngle) {
      if (outState === 3) {
        if (code >= 48 && code <= 57) {
          outNonce = code - 48
          outLeadingZero = code === 48
          outState = 4
        } else {
          outState = code === 97 ? 1 : 0
        }
      } else if (outState === 4) {
        if (code >= 48 && code <= 57) {
          if (outLeadingZero) {
            outState = 0
          } else {
            const nextNonce = outNonce * 10 + (code - 48)
            if (nextNonce <= Number.MAX_SAFE_INTEGER) outNonce = nextNonce
            else outState = 0
          }
        } else if (code === 122) {
          recordNonce(outNonce)
          outState = 0
        } else {
          outState = code === 97 ? 1 : 0
        }
      } else if (code === 97) {
        outState = 1
      } else if (outState === 1 && code === 113) {
        outState = 2
      } else if (outState === 2 && code === 112) {
        outState = 3
      } else {
        outState = 0
      }
    }
  }

  return { usedMask, overflowNonces }
}

export const createProtectedInlineSentinels = (source: string): ProtectedInlineSentinels => {
  const hasNumericEntity = source.includes("&#")
  if (!hasNumericEntity && !source.includes("a")) {
    return DEFAULT_PROTECTED_INLINE_SENTINELS
  }
  let scan = scanSentinelCollisionMaskSinglePass(source, 0, null)
  if (hasNumericEntity) {
    const decoded = decodeNumericEntitiesForSentinelProbe(source)
    scan = scanSentinelCollisionMaskSinglePass(decoded, scan.usedMask, scan.overflowNonces)
  }
  const freeMask = ~scan.usedMask
  if (freeMask !== 0) {
    const lowestFreeBit = freeMask & -freeMask
    const nonce = 31 - Math.clz32(lowestFreeBit)
    return nonce === 0 ? DEFAULT_PROTECTED_INLINE_SENTINELS : buildProtectedInlineSentinels(nonce)
  }
  let nonce = 32
  while (scan.overflowNonces?.has(nonce)) nonce += 1
  return buildProtectedInlineSentinels(nonce)
}

const resolveBackslashProtectedEntry = (
  nextCode: number,
  sentinels: ProtectedInlineSentinels
): ProtectedInlineTokenEntry | null => {
  if (nextCode === 61) return { token: sentinels.eq, raw: String.raw`\=`, unescaped: "=" }
  if (nextCode === 60) return { token: sentinels.lt, raw: String.raw`\<`, unescaped: "<" }
  if (nextCode === 123) return { token: sentinels.lb, raw: String.raw`\{`, unescaped: "{" }
  if (nextCode === 125) return { token: sentinels.rb, raw: String.raw`\}`, unescaped: "}" }
  return null
}

// Zero-allocation ASCII matcher equivalent to /^&(?:lt|LT|#0*60|#[xX]0*3[cC]);/ within 32 chars
const matchLtEntityLengthAt = (markdown: string, index: number): number => {
  const len = markdown.length
  if (index + 3 >= len || markdown.charCodeAt(index) !== 38 || isEscapedMarkdownAt(markdown, index)) {
    return 0
  }
  const c1 = markdown.charCodeAt(index + 1)
  if (c1 === 108) {
    return markdown.charCodeAt(index + 2) === 116 && markdown.charCodeAt(index + 3) === 59 ? 4 : 0
  }
  if (c1 === 76) {
    return markdown.charCodeAt(index + 2) === 84 && markdown.charCodeAt(index + 3) === 59 ? 4 : 0
  }
  if (c1 !== 35) return 0

  const limit = Math.min(len, index + 32)
  let cursor = index + 2
  if (cursor >= limit) return 0
  const c2 = markdown.charCodeAt(cursor)
  if (c2 === 120 || c2 === 88) {
    cursor += 1
    while (cursor < limit && markdown.charCodeAt(cursor) === 48) cursor += 1
    if (cursor + 2 >= limit) return 0
    const h1 = markdown.charCodeAt(cursor)
    const h2 = markdown.charCodeAt(cursor + 1)
    if (h1 === 51 && (h2 === 99 || h2 === 67) && markdown.charCodeAt(cursor + 2) === 59) {
      return cursor + 3 - index
    }
    return 0
  }
  while (cursor < limit && markdown.charCodeAt(cursor) === 48) cursor += 1
  if (cursor + 2 >= limit) return 0
  if (
    markdown.charCodeAt(cursor) === 54 &&
    markdown.charCodeAt(cursor + 1) === 48 &&
    markdown.charCodeAt(cursor + 2) === 59
  ) {
    return cursor + 3 - index
  }
  return 0
}

type TokenRegistry = {
  seenTokens: Map<string, ProtectedInlineTokenEntry>
  entityByRaw: Map<string, ProtectedInlineTokenEntry>
}

const registerProtectedEntry = (
  registry: TokenRegistry,
  entry: ProtectedInlineTokenEntry
): ProtectedInlineTokenEntry => {
  if (!registry.seenTokens.has(entry.token)) {
    registry.seenTokens.set(entry.token, entry)
  }
  return entry
}

const registerEntityToken = (
  registry: TokenRegistry,
  sentinels: ProtectedInlineSentinels,
  raw: string
): ProtectedInlineTokenEntry => {
  const existing = registry.entityByRaw.get(raw)
  if (existing) return existing
  const entry: ProtectedInlineTokenEntry = {
    token: `${sentinels.prefix}ent${registry.entityByRaw.size}e\uE001`,
    raw,
    unescaped: "<",
  }
  registry.entityByRaw.set(raw, entry)
  return registerProtectedEntry(registry, entry)
}

const matchProtectedInlineTokenAt = (
  markdown: string,
  index: number,
  sentinels: ProtectedInlineSentinels,
  registry: TokenRegistry
): { length: number; token: string } | null => {
  const code = markdown.charCodeAt(index)
  if (code === 92 && index + 1 < markdown.length && !isEscapedMarkdownAt(markdown, index)) {
    const entry = resolveBackslashProtectedEntry(markdown.charCodeAt(index + 1), sentinels)
    if (entry) {
      return { length: 2, token: registerProtectedEntry(registry, entry).token }
    }
  }
  if (code === 38) {
    const entityLen = matchLtEntityLengthAt(markdown, index)
    if (entityLen > 0) {
      const rawEntity = markdown.slice(index, index + entityLen)
      return {
        length: entityLen,
        token: registerEntityToken(registry, sentinels, rawEntity).token,
      }
    }
  }
  return null
}

export const escapeNonPandocSingleDollars = (markdown: string): string => {
  if (!markdown.includes("$")) return markdown
  const blockRanges = parseCommonMarkBlockRanges(markdown)
  const codeBlockRanges = blockRanges.codeBlockRanges
  const rangeCursor = { idx: 0 }
  let output = ""
  let copyFrom = 0
  let index = 0
  while (index < markdown.length) {
    const next = advancePastNonDollarAt(markdown, index, codeBlockRanges, rangeCursor)
    if (next > index) {
      index = next
      continue
    }
    const step = handleDollarSequenceAt(markdown, index, blockRanges)
    if (step.escapeCount > 0) {
      output += `${markdown.slice(copyFrom, index)}${ESCAPED_DOLLAR_TOKEN.repeat(step.escapeCount)}`
      copyFrom = index + step.escapeCount
    }
    index = step.nextIndex
  }
  return copyFrom === 0 ? markdown : `${output}${markdown.slice(copyFrom)}`
}

const advancePastSkippedConstructAt = (
  markdown: string,
  index: number,
  blockRanges: CommonMarkBlockRanges,
  rangeCursor: { idx: number }
): number => {
  const skippedEnd = trySkipLiteralConstructAt(markdown, index, blockRanges.codeBlockRanges, rangeCursor)
  if (skippedEnd > index) return skippedEnd
  const code = markdown.charCodeAt(index)
  if (code === 36 && !isEscapedMarkdownAt(markdown, index)) {
    return handleDollarSequenceAt(markdown, index, blockRanges).nextIndex
  }
  if (code === 92 && index + 1 < markdown.length && markdown.charCodeAt(index + 1) === 92) {
    return index + 2
  }
  return -1
}

export const protectEscapedInlineSyntax = (
  markdown: string,
  sentinels: ProtectedInlineSentinels = createProtectedInlineSentinels(markdown)
): ProtectedMarkdownState => {
  if (!markdown.includes(BACKSLASH_CHAR) && !markdown.includes("&")) {
    return { markdown, sentinels, tokens: [] }
  }
  const blockRanges = parseCommonMarkBlockRanges(markdown)
  const rangeCursor = { idx: 0 }
  const registry: TokenRegistry = { seenTokens: new Map(), entityByRaw: new Map() }
  let output = ""
  let copyFrom = 0
  let index = 0
  while (index < markdown.length) {
    const jumped = advancePastSkippedConstructAt(markdown, index, blockRanges, rangeCursor)
    if (jumped > index) {
      index = jumped
      continue
    }
    const matched = matchProtectedInlineTokenAt(markdown, index, sentinels, registry)
    if (matched) {
      output += `${markdown.slice(copyFrom, index)}${matched.token}`
      copyFrom = index + matched.length
      index += matched.length
      continue
    }
    index += 1
  }
  if (copyFrom === 0) return { markdown, sentinels, tokens: [] }
  return {
    markdown: `${output}${markdown.slice(copyFrom)}`,
    sentinels,
    tokens: [...registry.seenTokens.values()],
  }
}

export const hasProtectedInlineSentinel = (
  text: string,
  sentinels: ProtectedInlineSentinels = DEFAULT_PROTECTED_INLINE_SENTINELS
): boolean => text.includes(sentinels.prefix)

export const restoreProtectedInlineText = (
  text: string,
  sentinels: ProtectedInlineSentinels = DEFAULT_PROTECTED_INLINE_SENTINELS
): string => {
  if (!text.includes(sentinels.prefix)) return text
  let restored = text
    .replaceAll(sentinels.eq, "=")
    .replaceAll(sentinels.lt, "<")
    .replaceAll(sentinels.lb, "{")
    .replaceAll(sentinels.rb, "}")
  if (restored.includes(`${sentinels.prefix}ent`)) {
    restored = restored.replace(sentinels.entityPattern, "<")
  }
  return restored
}

export { remarkRestoreProtectedInlineTokens } from "./inlineMathGuardRestore"
