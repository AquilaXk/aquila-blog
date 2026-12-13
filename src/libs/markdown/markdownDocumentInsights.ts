import { stepCodeFenceState, type ActiveCodeFenceState } from "@shared/utils"
import {
  ASCII_CHAR_FLAGS,
  ASCII_FENCE_BIT,
  ASCII_HEADING_SYNTAX_BIT,
  ASCII_SPACE_BIT,
  isUnicodeWhitespaceCode,
} from "./asciiScannerTable"
import { stripMarkdownHighlightDelimiters } from "./inlineHighlightModel"
import {
  createMarkdownHeadingSlugAllocator,
  slugifyMarkdownHeading,
  toMarkdownHeadingSlug,
} from "./markdownHeadingSlug"
import { estimateMixedReadingStats } from "./readingTimeModel"
import {
  hasUnclosedHtmlCommentOutsideBackticks,
  isUntitledCalloutDirectiveOpenLine,
} from "./sharedDirectiveContainerParser"
import {
  findWikilinkSpans,
  replaceRawBrTags,
  stripDoubleBraceColorTokensOnce,
  stripSingleBraceColorTokensOnce,
} from "./inlineTokenScanners"
import {
  countCodePointRun,
  isEscapedMarkdownAt,
  normalizeCommonMarkCodeSpanContent,
  scanInlineCodeSpanEnd,
  scanPandocDisplayMathAt,
  scanPandocInlineMathAt,
  type CommonMarkContainerRangeSnapshot,
  type MathSpanRange,
} from "./pandocMathScanner"

export type MarkdownSourceRange = {
  start: number
  end: number
}

export type MarkdownDocumentHeading = {
  level: 1 | 2 | 3 | 4
  label: string
  offset: number
  range: MarkdownSourceRange
  slug: string
  id: string
}

export type MarkdownDocumentInsights = {
  characterCount: number
  wordCount: number
  readingMinutes: number
  headings: MarkdownDocumentHeading[]
}

export const countCodePoints = (text: string): number => {
  let count = 0
  for (let index = 0; index < text.length; index += 1) {
    const unit = text.charCodeAt(index)
    if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length) {
      const next = text.charCodeAt(index + 1)
      if (next >= 0xdc00 && next <= 0xdfff) index += 1
    }
    count += 1
  }
  return count
}

type WordRunAccumulator = {
  wordCount: number
  characterCount: number
  inWord: boolean
}

const accumulateWhitespaceWordRun = (
  text: string,
  start: number,
  end: number,
  acc: WordRunAccumulator
): void => {
  let wordCount = acc.wordCount
  let characterCount = acc.characterCount
  let inWord = acc.inWord
  for (let pos = start; pos < end; pos += 1) {
    const unit = text.charCodeAt(pos)
    let isSpace = false
    if (unit < 128) {
      isSpace = (ASCII_CHAR_FLAGS[unit]! & ASCII_SPACE_BIT) !== 0
    } else {
      if (unit >= 0xd800 && unit <= 0xdbff && pos + 1 < end) {
        const low = text.charCodeAt(pos + 1)
        if (low >= 0xdc00 && low <= 0xdfff) pos += 1
      }
      isSpace = isUnicodeWhitespaceCode(unit)
    }
    if (isSpace) {
      inWord = false
    } else if (!inWord) {
      inWord = true
      wordCount += 1
    }
    characterCount += 1
  }
  acc.wordCount = wordCount
  acc.characterCount = characterCount
  acc.inWord = inWord
}

export const countWords = (text: string): number => {
  const { start, end } = findTrimmedTextBounds(text)
  if (start >= end) return 0
  const acc: WordRunAccumulator = { wordCount: 0, characterCount: 0, inWord: false }
  accumulateWhitespaceWordRun(text, start, end, acc)
  return acc.wordCount
}

const findTrimmedTextBounds = (text: string): { start: number; end: number } => {
  const len = text.length
  let start = 0
  while (start < len) {
    const unit = text.charCodeAt(start)
    if (unit < 128) {
      if ((ASCII_CHAR_FLAGS[unit]! & ASCII_SPACE_BIT) === 0) break
      start += 1
      continue
    }
    if (!isUnicodeWhitespaceCode(unit)) break
    start += 1
  }
  let end = len
  while (end > start) {
    const prevIndex = end - 1
    const unit = text.charCodeAt(prevIndex)
    if (unit < 128) {
      if ((ASCII_CHAR_FLAGS[unit]! & ASCII_SPACE_BIT) === 0) break
      end -= 1
      continue
    }
    if (!isUnicodeWhitespaceCode(unit)) break
    end = prevIndex
  }
  return { start, end }
}

export const hasHeadingInlineSyntax = (text: string): boolean => {
  for (let index = 0; index < text.length; index += 1) {
    const code = text.charCodeAt(index)
    if (code < 128 && (ASCII_CHAR_FLAGS[code]! & ASCII_HEADING_SYNTAX_BIT) !== 0) return true
  }
  return false
}

const collapseAsciiWhitespace = (text: string): string =>
  text.replace(/[ \t]+/g, " ").trim()

const stripInlineColorHeadingTokens = (value: string): string => {
  let current = value
  let previous = ""
  while (current !== previous) {
    previous = current
    current = stripSingleBraceColorTokensOnce(stripDoubleBraceColorTokensOnce(current))
  }
  return current
}

const stripWikilinkHeadingTokens = (value: string): string => {
  const spans = findWikilinkSpans(value)
  if (spans.length === 0) return value
  let output = ""
  let cursor = 0
  for (const span of spans) {
    if (span.from > cursor) output += value.slice(cursor, span.from)
    const fallback = span.rawTarget.startsWith("#") ? span.rawTarget.slice(1) : span.rawTarget
    output += (span.rawAlias || fallback).trim()
    cursor = span.to
  }
  if (cursor < value.length) output += value.slice(cursor)
  return output
}

const createHeadingCodeSpanSentinelPrefix = (text: string): string => {
  let candidate = "\uE000AQHCODE"
  let attempt = 0
  while (text.includes(candidate)) {
    attempt += 1
    candidate = `\uE000AQHCODE${attempt}X`
  }
  return candidate
}

const restoreHeadingCodeSpanSentinels = (
  text: string,
  prefix: string,
  protectedSpans: readonly string[]
): string => {
  if (protectedSpans.length === 0) return text
  let restored = text
  for (const [index, span] of protectedSpans.entries()) {
    restored = restored.replaceAll(`${prefix}${index}\uE001`, () => span)
  }
  return restored
}

const matchHeadingCodeSpanAt = (
  text: string,
  cursor: number
): { nextCursor: number; replacementValue: string | null } => {
  const runLen = countCodePointRun(text, cursor, 96)
  const closeEnd = scanInlineCodeSpanEnd(text, cursor)
  if (closeEnd < 0) return { nextCursor: cursor + runLen, replacementValue: null }
  return {
    nextCursor: closeEnd,
    replacementValue: normalizeCommonMarkCodeSpanContent(
      text.slice(cursor + runLen, closeEnd - runLen)
    ),
  }
}

const matchHeadingMathSpanAt = (
  text: string,
  cursor: number
): { nextCursor: number; replacementValue: string | null } => {
  const runLen = countCodePointRun(text, cursor, 36)
  if (runLen === 2) {
    const display = scanPandocDisplayMathAt(text, cursor, { singleLineOnly: true })
    return display
      ? { nextCursor: display.to, replacementValue: text.slice(display.from, display.to) }
      : { nextCursor: cursor + 2, replacementValue: null }
  }
  if (runLen === 1) {
    const inline = scanPandocInlineMathAt(text, cursor)
    return inline
      ? { nextCursor: inline.to, replacementValue: text.slice(inline.from, inline.to) }
      : { nextCursor: cursor + 1, replacementValue: null }
  }
  return { nextCursor: cursor + runLen, replacementValue: null }
}

const matchHeadingProtectedSpanAt = (
  text: string,
  cursor: number
): { nextCursor: number; replacementValue: string | null } => {
  const code = text.charCodeAt(cursor)
  if (code === 96 && !isEscapedMarkdownAt(text, cursor)) {
    return matchHeadingCodeSpanAt(text, cursor)
  }
  if (code === 36 && !isEscapedMarkdownAt(text, cursor)) {
    return matchHeadingMathSpanAt(text, cursor)
  }
  return { nextCursor: cursor + 1, replacementValue: null }
}

const protectHeadingCodeAndMathSpans = (
  text: string,
  sentinelPrefix: string,
  protectedSpans: string[]
): string => {
  if (!text.includes("`") && !text.includes("$")) return text
  let output = ""
  let copyFrom = 0
  let cursor = 0
  while (cursor < text.length) {
    const step = matchHeadingProtectedSpanAt(text, cursor)
    if (step.replacementValue !== null) {
      const token = `${sentinelPrefix}${protectedSpans.length}\uE001`
      protectedSpans.push(step.replacementValue)
      output += text.slice(copyFrom, cursor) + token
      copyFrom = step.nextCursor
    }
    cursor = step.nextCursor
  }
  return copyFrom === 0 ? text : output + text.slice(copyFrom)
}

export const formatMarkdownHeadingLabel = (text: string): string => {
  if (!hasHeadingInlineSyntax(text)) {
    return collapseAsciiWhitespace(text)
  }
  const protectedSpans: string[] = []
  const sentinelPrefix = createHeadingCodeSpanSentinelPrefix(text)
  const withPlaceholders = protectHeadingCodeAndMathSpans(text, sentinelPrefix, protectedSpans)
  const afterColor = stripInlineColorHeadingTokens(withPlaceholders)
  const afterBr = replaceRawBrTags(afterColor, " ")
  const afterWikilinks = stripWikilinkHeadingTokens(afterBr)
  const afterHighlights = stripMarkdownHighlightDelimiters(afterWikilinks)
  const stripped = afterHighlights
    .replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/\*\*(.*?)\*\*/g, "$1")
    .replace(/\*([^*\s](?:[^*]*[^*\s])?)\*/g, "$1")
    .replace(/(^|[^\p{L}\p{N}_])__([^_\s](?:[^_]*[^_\s])?)__(?=$|[^\p{L}\p{N}_])/gu, "$1$2")
    .replace(/(^|[^\p{L}\p{N}_])_([^_\s](?:[^_]*[^_\s])?)_(?=$|[^\p{L}\p{N}_])/gu, "$1$2")
    .replace(/~~(.*?)~~/g, "$1")
  const formatted = restoreHeadingCodeSpanSentinels(stripped, sentinelPrefix, protectedSpans)
  return collapseAsciiWhitespace(formatted)
}

export {
  createMarkdownHeadingSlugAllocator,
  slugifyMarkdownHeading,
  toMarkdownHeadingSlug,
}

type ActiveFenceState = ActiveCodeFenceState | null

const updateActiveFenceState = (line: string, activeFence: ActiveFenceState): ActiveFenceState =>
  stepCodeFenceState(line, activeFence)

const hasAtxHeadingPrefixAt = (markdown: string, firstNonSpace: number, lineEnd: number): boolean => {
  let cursor = firstNonSpace
  while (cursor < lineEnd && cursor - firstNonSpace < 5 && markdown.charCodeAt(cursor) === 0x23) {
    cursor += 1
  }
  const hashCount = cursor - firstNonSpace
  if (hashCount < 1 || hashCount > 4 || cursor >= lineEnd) return false
  const nextCode = markdown.charCodeAt(cursor)
  return nextCode === 0x20 || nextCode === 0x09
}

const stripOptionalAtxClosingHashes = (trimmedBody: string): string => {
  let hashStart = trimmedBody.length
  while (hashStart > 0 && trimmedBody.charCodeAt(hashStart - 1) === 0x23) {
    hashStart -= 1
  }
  if (hashStart === trimmedBody.length) return trimmedBody
  if (hashStart === 0) return ""
  const beforeCode = trimmedBody.charCodeAt(hashStart - 1)
  if (beforeCode !== 0x20 && beforeCode !== 0x09) return trimmedBody
  return trimmedBody.slice(0, hashStart).trimEnd()
}

const parseAtxHeadingLine = (
  line: string
): { level: MarkdownDocumentHeading["level"]; rawContent: string } | null => {
  const firstNonSpace = findFirstNonSpaceWithinIndent(line, 0, line.length)
  if (!hasAtxHeadingPrefixAt(line, firstNonSpace, line.length)) return null
  let cursor = firstNonSpace
  while (cursor < line.length && line.charCodeAt(cursor) === 0x23) {
    cursor += 1
  }
  const level = (cursor - firstNonSpace) as MarkdownDocumentHeading["level"]
  const rawContent = stripOptionalAtxClosingHashes(line.slice(cursor).trim())
  return rawContent ? { level, rawContent } : null
}

const appendMarkdownHeadingInsight = (
  line: string,
  offset: number,
  lineLength: number,
  slugAllocator: ReturnType<typeof createMarkdownHeadingSlugAllocator>,
  headings: MarkdownDocumentHeading[]
): void => {
  const parsed = parseAtxHeadingLine(line)
  if (!parsed) return
  const label = formatMarkdownHeadingLabel(parsed.rawContent)
  if (!label) return
  const slug = slugAllocator.allocate(label)
  const headingItem = {
    level: parsed.level,
    label,
    offset,
    range: { start: offset, end: offset + lineLength },
    slug,
  } as MarkdownDocumentHeading
  Object.defineProperty(headingItem, "id", {
    value: slug,
    enumerable: false,
  })
  headings.push(headingItem)
}

const findFirstNonSpaceWithinIndent = (markdown: string, lineStart: number, lineEnd: number): number => {
  let firstNonSpace = lineStart
  while (
    firstNonSpace < lineEnd &&
    firstNonSpace - lineStart < 3 &&
    markdown.charCodeAt(firstNonSpace) === 32
  ) {
    firstNonSpace += 1
  }
  return firstNonSpace
}

const isRangeOnlyWhitespace = (text: string, from: number, to: number): boolean => {
  for (let i = from; i < to; i += 1) {
    if (!isUnicodeWhitespaceCode(text.charCodeAt(i))) return false
  }
  return true
}

const hasSubstringInRange = (text: string, needle: string, from: number, to: number): boolean => {
  const idx = text.indexOf(needle, from)
  return idx >= 0 && idx + needle.length <= to
}

const isDedicatedMathFenceLine = (
  markdown: string,
  firstNonSpace: number,
  lineEnd: number
): boolean =>
  firstNonSpace + 1 < lineEnd &&
  markdown.charCodeAt(firstNonSpace) === 36 &&
  markdown.charCodeAt(firstNonSpace + 1) === 36 &&
  isRangeOnlyWhitespace(markdown, firstNonSpace + 2, lineEnd)

const resolveLineContentEnd = (markdown: string, lineStart: number, nextBreak: number): number => {
  const rawLineEnd = nextBreak === -1 ? markdown.length : nextBreak
  if (rawLineEnd > lineStart && markdown.charCodeAt(rawLineEnd - 1) === 13) {
    return rawLineEnd - 1
  }
  return rawLineEnd
}

export type MarkdownDocumentInsightBlockRanges = CommonMarkContainerRangeSnapshot & {
  codeBlockRanges: readonly MathSpanRange[]
}

export const createMarkdownDocumentInsights = (
  markdown: string,
  options?: { blockRanges?: MarkdownDocumentInsightBlockRanges | null }
): MarkdownDocumentInsights => {
  const { start: trimStart, end: trimEnd } = findTrimmedTextBounds(markdown)
  if (trimStart >= trimEnd) {
    return {
      characterCount: 0,
      wordCount: 0,
      readingMinutes: 0,
      headings: [],
    }
  }

  const headings: MarkdownDocumentHeading[] = []
  const slugAllocator = createMarkdownHeadingSlugAllocator()
  const len = markdown.length
  let lineStart = 0
  let offset = 0
  let activeFence: ActiveFenceState = null
  let mathFenceEnd = -1
  let inHtmlComment = false
  let expectingCalloutPromotedHeading = false
  const wordRun: WordRunAccumulator = { wordCount: 0, characterCount: 0, inWord: false }

  while (lineStart <= len) {
    const nextBreak = markdown.indexOf("\n", lineStart)
    const lineEnd = resolveLineContentEnd(markdown, lineStart, nextBreak)
    const lineLength = lineEnd - lineStart
    const firstNonSpace = findFirstNonSpaceWithinIndent(markdown, lineStart, lineEnd)
    if (firstNonSpace < lineEnd) {
      const firstUnit = markdown.charCodeAt(firstNonSpace)
      const firstClass = firstUnit < 128 ? ASCII_CHAR_FLAGS[firstUnit]! : 0
      const inMathFence = lineStart < mathFenceEnd

      if (inHtmlComment) {
        if (hasSubstringInRange(markdown, "-->", firstNonSpace, lineEnd)) {
          inHtmlComment = false
        }
      } else if (!inMathFence && (firstClass & ASCII_FENCE_BIT) !== 0) {
        activeFence = updateActiveFenceState(markdown.slice(lineStart, lineEnd), activeFence)
        expectingCalloutPromotedHeading = false
      } else if (
        !activeFence &&
        !inMathFence &&
        firstUnit === 60 &&
        firstNonSpace + 4 <= lineEnd &&
        markdown.startsWith("<!--", firstNonSpace)
      ) {
        if (!hasSubstringInRange(markdown, "-->", firstNonSpace + 4, lineEnd)) {
          inHtmlComment = true
        }
      } else if (
        !activeFence &&
        !inMathFence &&
        firstUnit === 36 &&
        isDedicatedMathFenceLine(markdown, firstNonSpace, lineEnd)
      ) {
        const blockRanges = options?.blockRanges ?? null
        mathFenceEnd =
          scanPandocDisplayMathAt(markdown, firstNonSpace, {
            excludedRanges: blockRanges?.codeBlockRanges,
            containerRanges: blockRanges,
          })?.to ?? -1
        expectingCalloutPromotedHeading = false
      } else if (
        !activeFence &&
        !inMathFence &&
        firstUnit === 58 &&
        isUntitledCalloutDirectiveOpenLine(markdown.slice(lineStart, lineEnd))
      ) {
        expectingCalloutPromotedHeading = true
      } else if (
        !activeFence &&
        !inMathFence &&
        firstUnit === 35 &&
        hasAtxHeadingPrefixAt(markdown, firstNonSpace, lineEnd)
      ) {
        if (expectingCalloutPromotedHeading) {
          expectingCalloutPromotedHeading = false
        } else {
          appendMarkdownHeadingInsight(
            markdown.slice(lineStart, lineEnd),
            offset,
            lineLength,
            slugAllocator,
            headings
          )
        }
      } else if (!activeFence && !inMathFence) {
        expectingCalloutPromotedHeading = false
        if (
          hasSubstringInRange(markdown, "<!--", firstNonSpace, lineEnd) &&
          hasUnclosedHtmlCommentOutsideBackticks(markdown.slice(lineStart, lineEnd))
        ) {
          inHtmlComment = true
        }
      }
    }

    const stepEnd = nextBreak === -1 ? len : nextBreak + 1
    const scanStart = lineStart > trimStart ? lineStart : trimStart
    const scanEnd = stepEnd < trimEnd ? stepEnd : trimEnd
    if (scanStart < scanEnd) {
      accumulateWhitespaceWordRun(markdown, scanStart, scanEnd, wordRun)
    }

    offset += lineLength + 1
    if (nextBreak === -1) break
    lineStart = nextBreak + 1
  }

  const readingStats = estimateMixedReadingStats(markdown)

  return {
    characterCount: wordRun.characterCount,
    wordCount: wordRun.wordCount,
    readingMinutes: wordRun.characterCount ? readingStats.readingMinutes : 0,
    headings,
  }
}
