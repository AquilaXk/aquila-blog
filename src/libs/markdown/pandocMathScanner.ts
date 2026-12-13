import {
  isAsciiAlphaNumericCode,
  isAsciiDigitCode,
  isAsciiMathPrefixCode,
  isAsciiSpaceCode,
  isUnicodeWhitespaceChar,
  isUnicodeWhitespaceCode,
  matchLowerAsciiPrefixAt,
} from "./asciiScannerTable"
import {
  countCodePointRun,
  extractAlphaNumericOutsideAngles,
  extractAsciiAlphaNumeric,
  findContainingSortedRangeEnd,
  findLineEndOffset,
  findLineStartOffset,
  hasBlankLineBetween,
  isEscapedMarkdownAt,
  matchAutolinkEnd,
  matchBareUrlEnd,
  matchHtmlCommentEnd,
  matchLinkDestinationEnd,
  mergeSortedSpanRanges,
  normalizeCommonMarkCodeSpanContent,
  overlapsSortedRanges,
  scanInlineCodeSpanEnd,
  type MathSpanRange,
} from "./pandocMarkdownSpanHelpers"

export {
  countCodePointRun,
  extractAlphaNumericOutsideAngles,
  extractAsciiAlphaNumeric,
  findContainingSortedRangeEnd,
  findLineEndOffset,
  findLineStartOffset,
  hasBlankLineBetween,
  isAsciiAlphaNumericCode,
  isEscapedMarkdownAt,
  isUnicodeWhitespaceChar,
  matchAutolinkEnd,
  matchBareUrlEnd,
  matchHtmlCommentEnd,
  matchLinkDestinationEnd,
  mergeSortedSpanRanges,
  normalizeCommonMarkCodeSpanContent,
  overlapsSortedRanges,
  scanInlineCodeSpanEnd,
  type MathSpanRange,
}
export type CommonMarkContainerRangeSnapshot = {
  asideRanges: MathSpanRange[]
  containerCloseRanges: MathSpanRange[]
}
export type ScannedPandocMathToken = { kind: "inline" | "display"; from: number; to: number; math: string }

export const DEFAULT_MAX_INLINE_MATH_LENGTH = 2048
export const DEFAULT_MAX_DISPLAY_MATH_LENGTH = 16384
export const DIRECTIVE_CLOSE_LINE_PATTERN = /^:{3,}[ \t\r]*$/
export const SUPPORTED_DIRECTIVE_OPEN_PATTERN =
  /^:{3,}(?:callout|toggle|bookmark|embed|video|youtube|file|attachment|pdf)(?:[ \t\r]|$)/i
export const ASIDE_TAG_CASE_INSENSITIVE_PATTERN = /<aside/i

const THEMATIC_BREAK_LINE_PATTERN = /^(?:\*[ \t]*){3,}$|^(?:-[ \t]*){3,}$|^(?:_[ \t]*){3,}$/
const LIST_MARKER_LINE_PATTERN = /^(?:[-+*]|\d+[.)])[ \t]/
const HTML_OPEN_TAG_LINE_PATTERN = /^<[a-zA-Z!/]/

export const hasCommonMarkCodeIndent = (line: string): boolean => {
  const limit = line.length < 4 ? line.length : 4
  for (let i = 0; i < limit; i += 1) {
    const code = line.charCodeAt(i)
    if (code === 9) return true
    if (code !== 32) return false
  }
  return limit === 4
}

export const extractAsideOpenTail = (line: string): string | null => {
  const trimmedStart = line.trimStart()
  if (!matchLowerAsciiPrefixAt(trimmedStart, 0, "<aside")) return null
  if (trimmedStart.length <= 6) return null
  const nextCode = trimmedStart.charCodeAt(6)
  if (nextCode === 62) return trimmedStart.slice(7)
  if (!isUnicodeWhitespaceCode(nextCode)) return null
  const closeAngle = trimmedStart.indexOf(">", 7)
  return closeAngle < 0 ? null : trimmedStart.slice(closeAngle + 1)
}

export const stripClosingAsideTag = (value: string): string | null => {
  const trimmedEnd = value.trimEnd()
  const tailStart = trimmedEnd.length - 8
  if (tailStart < 0 || !matchLowerAsciiPrefixAt(trimmedEnd, tailStart, "</aside>")) return null
  return trimmedEnd.slice(0, tailStart).trimEnd()
}

export const stripLineQuoteAndIndent = (line: string): string => {
  let cursor = 0
  const len = line.length
  while (cursor < len) {
    const spaces = Math.min(3, countCodePointRun(line, cursor, 32))
    if (cursor + spaces >= len || line.charCodeAt(cursor + spaces) !== 62) break
    cursor += spaces + 1
    if (cursor < len && line.charCodeAt(cursor) === 32) cursor += 1
  }
  const indent = Math.min(3, countCodePointRun(line, cursor, 32))
  return line.slice(cursor + indent)
}

export const parseDedicatedLineQuoteDepth = (line: string): { quoteDepth: number; rest: string } | null => {
  if (hasCommonMarkCodeIndent(line)) return null
  let cursor = 0
  let quoteDepth = 0
  const len = line.length
  while (cursor < len) {
    const spaces = countCodePointRun(line, cursor, 32)
    if (spaces > 3 || cursor + spaces >= len || line.charCodeAt(cursor + spaces) !== 62) break
    quoteDepth += 1
    cursor += spaces + 1
    if (cursor < len && line.charCodeAt(cursor) === 32) cursor += 1
  }
  const afterQuotes = cursor === 0 ? line : line.slice(cursor)
  if (hasCommonMarkCodeIndent(afterQuotes)) return null
  const indent = Math.min(3, countCodePointRun(afterQuotes, 0, 32))
  return { quoteDepth, rest: indent === 0 ? afterQuotes : afterQuotes.slice(indent) }
}

export const stripLeadingQuoteMarkers = (line: string, count: number): string | null => {
  if (count === 0) return line
  let cursor = 0
  const len = line.length
  for (let i = 0; i < count; i += 1) {
    const spaces = countCodePointRun(line, cursor, 32)
    if (spaces > 3 || cursor + spaces >= len || line.charCodeAt(cursor + spaces) !== 62) return null
    cursor += spaces + 1
    if (cursor < len && line.charCodeAt(cursor) === 32) cursor += 1
  }
  return line.slice(cursor)
}

export const parseOpeningCodeFence = (line: string): { markerCode: number; length: number } | null => {
  const stripped = stripLineQuoteAndIndent(line)
  if (stripped.length === 0) return null
  const firstCode = stripped.charCodeAt(0)
  if (firstCode !== 96 && firstCode !== 126) return null
  const runLen = countCodePointRun(stripped, 0, firstCode)
  if (runLen < 3) return null
  if (firstCode === 96 && stripped.indexOf("`", runLen) >= 0) return null
  return { markerCode: firstCode, length: runLen }
}

const isDedicatedMathFlowFenceLine = (line: string): boolean => {
  const parsed = parseDedicatedLineQuoteDepth(line)
  return parsed !== null && parsed.rest.startsWith("$$") && parsed.rest.slice(2).trim() === ""
}

const isMarkdownBlockBoundaryLine = (line: string): boolean => {
  if (hasCommonMarkCodeIndent(line) || isDedicatedMathFlowFenceLine(line)) return true
  const trimmed = line.trim()
  if (!trimmed) return true
  return (
    trimmed.startsWith("#") ||
    trimmed.startsWith(">") ||
    trimmed.startsWith(":::") ||
    trimmed.startsWith("|") ||
    trimmed.startsWith("```") ||
    trimmed.startsWith("~~~") ||
    HTML_OPEN_TAG_LINE_PATTERN.test(trimmed) ||
    THEMATIC_BREAK_LINE_PATTERN.test(trimmed) ||
    LIST_MARKER_LINE_PATTERN.test(trimmed)
  )
}

export const hasParagraphOrBlockBreakBetween = (text: string, from: number, to: number): boolean => {
  let cursor = text.indexOf("\n", from)
  while (cursor >= 0 && cursor < to) {
    const nextLineStart = cursor + 1
    const nextBreak = text.indexOf("\n", nextLineStart)
    const lineEnd = nextBreak < 0 ? text.length : nextBreak
    if (isMarkdownBlockBoundaryLine(text.slice(nextLineStart, lineEnd))) return true
    cursor = nextBreak
  }
  return false
}

export const resolveDedicatedMathOpen = (
  text: string,
  openIndex: number,
  openLine: string,
  containerRanges?: CommonMarkContainerRangeSnapshot | null
): { quoteDepth: number; rest: string; allowAsideIndent: boolean } | null => {
  const inAside =
    containerRanges != null &&
    containerRanges.asideRanges.length > 0 &&
    overlapsSortedRanges(containerRanges.asideRanges, openIndex, openIndex + 1)
  const parsed = parseDedicatedLineQuoteDepth(inAside ? openLine.trimStart() : openLine)
  return parsed ? { ...parsed, allowAsideIndent: inAside } : null
}

export const isDedicatedMathCloseLine = (line: string, openQuoteDepth: number, allowAsideIndent: boolean): boolean => {
  const parsedClose = parseDedicatedLineQuoteDepth(allowAsideIndent ? line.trimStart() : line)
  return (
    parsedClose !== null &&
    parsedClose.quoteDepth === openQuoteDepth &&
    parsedClose.rest.startsWith("$$") &&
    parsedClose.rest.slice(2).trim() === ""
  )
}

export const isDedicatedFormulaBoundaryLine = (
  _text: string,
  lineStart: number,
  lineEnd: number,
  strippedLine: string,
  openQuoteDepth: number,
  containerRanges?: CommonMarkContainerRangeSnapshot | null
): boolean => {
  if (openQuoteDepth > 0) return false
  if (SUPPORTED_DIRECTIVE_OPEN_PATTERN.test(strippedLine) || (!hasCommonMarkCodeIndent(strippedLine) && extractAsideOpenTail(strippedLine) !== null)) {
    return true
  }
  if (DIRECTIVE_CLOSE_LINE_PATTERN.test(strippedLine) || stripClosingAsideTag(strippedLine) !== null) {
    if (containerRanges == null) {
      return DIRECTIVE_CLOSE_LINE_PATTERN.test(strippedLine) || (!hasCommonMarkCodeIndent(strippedLine) && stripClosingAsideTag(strippedLine) !== null)
    }
    return overlapsSortedRanges(containerRanges.containerCloseRanges, lineStart, Math.max(lineStart + 1, lineEnd))
  }
  return false
}

const tryResolveDedicatedMathAtCloseLine = (
  text: string,
  openIndex: number,
  cursor: number,
  lineEnd: number,
  interiorLines: readonly string[],
  openQuoteDepth: number,
  excludedRanges: readonly MathSpanRange[]
): ScannedPandocMathToken | null => {
  const closePos = text.indexOf("$$", cursor)
  if (closePos < 0 || closePos > lineEnd) return null
  const to = closePos + 2
  const math = openQuoteDepth > 0 ? interiorLines.join("\n") : text.slice(openIndex + 2, closePos)
  if (!math.trim() || overlapsSortedRanges(excludedRanges, openIndex, openIndex + 2) || overlapsSortedRanges(excludedRanges, closePos, to)) return null
  return { kind: "display", from: openIndex, to, math }
}

const matchDedicatedDisplayMathToken = (
  text: string,
  openIndex: number,
  openQuoteDepth: number,
  excludedRanges: readonly MathSpanRange[],
  allowAsideIndent = false,
  containerRanges?: CommonMarkContainerRangeSnapshot | null
): ScannedPandocMathToken | null => {
  let cursor = Math.min(text.length, findLineEndOffset(text, openIndex) + 1)
  const limit = Math.min(text.length, openIndex + 2 + DEFAULT_MAX_DISPLAY_MATH_LENGTH)
  const interiorLines: string[] = []
  while (cursor < limit) {
    const lineEnd = findLineEndOffset(text, cursor)
    const line = text.slice(cursor, lineEnd)
    const normalizedLine = allowAsideIndent ? line.trimStart() : line
    const stripped = stripLeadingQuoteMarkers(normalizedLine, openQuoteDepth)
    if (
      stripped === null ||
      parseOpeningCodeFence(normalizedLine) !== null ||
      isDedicatedFormulaBoundaryLine(text, cursor, lineEnd, stripped, openQuoteDepth, containerRanges)
    ) {
      return null
    }
    if (isDedicatedMathCloseLine(line, openQuoteDepth, allowAsideIndent)) {
      return tryResolveDedicatedMathAtCloseLine(text, openIndex, cursor, lineEnd, interiorLines, openQuoteDepth, excludedRanges)
    }
    interiorLines.push(stripped)
    cursor = Math.min(text.length, lineEnd + 1)
  }
  return null
}

const stepDisplayMathInnerConstructAt = (text: string, cursor: number): number => {
  const code = text.codePointAt(cursor) ?? 0
  if (code === 96 && !isEscapedMarkdownAt(text, cursor)) return scanInlineCodeSpanEnd(text, cursor)
  if (code === 60) {
    const commentEnd = matchHtmlCommentEnd(text, cursor)
    return commentEnd > cursor ? commentEnd : matchAutolinkEnd(text, cursor)
  }
  if (code === 93) return matchLinkDestinationEnd(text, cursor)
  if (code === 104 || code === 72) return matchBareUrlEnd(text, cursor)
  return -1
}

const findClosingDoubleDollarOffset = (
  text: string,
  openIndex: number,
  singleLineOnly: boolean,
  excludedRanges: readonly MathSpanRange[]
): number => {
  const scanLimit = Math.min(text.length - 1, openIndex + 2 + DEFAULT_MAX_DISPLAY_MATH_LENGTH)
  let cursor = openIndex + 2
  while (cursor < scanLimit) {
    const code = text.codePointAt(cursor) ?? 0
    if (singleLineOnly && (code === 10 || code === 13)) return -1
    if (overlapsSortedRanges(excludedRanges, cursor, cursor + 1)) return -1
    const skippedEnd = stepDisplayMathInnerConstructAt(text, cursor)
    if (skippedEnd > cursor) {
      if (text.slice(cursor, skippedEnd).includes("$$")) return -1
      cursor = skippedEnd
      continue
    }
    if (code === 36 && text.codePointAt(cursor + 1) === 36 && text.codePointAt(cursor + 2) !== 36 && !isEscapedMarkdownAt(text, cursor)) {
      return cursor
    }
    cursor += 1
  }
  return -1
}

const isValidDisplayMathOpenAt = (text: string, openIndex: number): boolean => {
  if (text.codePointAt(openIndex) !== 36 || text.codePointAt(openIndex + 1) !== 36 || text.codePointAt(openIndex + 2) === 36 || isEscapedMarkdownAt(text, openIndex)) {
    return false
  }
  return !(openIndex > 0 && text.codePointAt(openIndex - 1) === 36 && !isEscapedMarkdownAt(text, openIndex - 1))
}

export const scanPandocDisplayMathAt = (
  text: string,
  openIndex: number,
  options?: {
    excludedRanges?: readonly MathSpanRange[]
    singleLineOnly?: boolean
    containerRanges?: CommonMarkContainerRangeSnapshot | null
  }
): ScannedPandocMathToken | null => {
  if (!isValidDisplayMathOpenAt(text, openIndex)) return null
  const excluded = options?.excludedRanges ?? []
  const singleLineOnly = options?.singleLineOnly === true
  const containerRanges = options?.containerRanges ?? null
  const openLineStart = findLineStartOffset(text, openIndex)
  const openLineEnd = findLineEndOffset(text, openIndex)
  const openLine = text.slice(openLineStart, openLineEnd)
  const parsedOpen = resolveDedicatedMathOpen(text, openIndex, openLine, containerRanges)
  const isAtStrippedLineStart = parsedOpen !== null && openIndex === openLineStart + (openLine.length - parsedOpen.rest.length)
  if (isAtStrippedLineStart && !text.slice(openIndex + 2, openLineEnd).includes("$")) {
    if (singleLineOnly || parsedOpen.rest.slice(2).trim() !== "") return null
    return matchDedicatedDisplayMathToken(
      text,
      openIndex,
      parsedOpen.quoteDepth,
      excluded,
      parsedOpen.allowAsideIndent,
      containerRanges
    )
  }
  const closePos = findClosingDoubleDollarOffset(text, openIndex, singleLineOnly, excluded)
  if (closePos < 0) return null
  if (!singleLineOnly && hasParagraphOrBlockBreakBetween(text, openIndex + 2, closePos)) return null
  const to = closePos + 2
  const math = text.slice(openIndex + 2, closePos)
  if (!math.trim() || overlapsSortedRanges(excluded, openIndex, to)) return null
  return { kind: "display", from: openIndex, to, math }
}

export const isAllowedPandocInlineMathPrefix = (text: string, openIndex: number): boolean => {
  if (openIndex === 0) return true
  const prevCode = text.charCodeAt(openIndex - 1)
  if (prevCode >= 0x80 || isAsciiSpaceCode(prevCode)) return true
  if (prevCode === 92) return !isEscapedMarkdownAt(text, openIndex)
  return isAsciiMathPrefixCode(prevCode)
}

const isAbortingInlineMathCode = (text: string, cursor: number, code: number): boolean => {
  if (code === 10 || code === 13) return true
  if (code === 96 && !isEscapedMarkdownAt(text, cursor)) return true
  return code === 93 && text.codePointAt(cursor + 1) === 40 && !isEscapedMarkdownAt(text, cursor)
}

const findClosingSingleDollarOffset = (text: string, openIndex: number, excluded: readonly MathSpanRange[], maxScanLength: number): number => {
  const scanLimit = Math.min(text.length, openIndex + 1 + maxScanLength)
  for (let cursor = openIndex + 1; cursor < scanLimit; cursor += 1) {
    const code = text.codePointAt(cursor) ?? 0
    if (isAbortingInlineMathCode(text, cursor, code) || overlapsSortedRanges(excluded, cursor, cursor + 1)) return -1
    if (code === 36 && !isEscapedMarkdownAt(text, cursor)) return text.codePointAt(cursor + 1) === 36 ? -1 : cursor
  }
  return -1
}

const isValidInlineMathOpenAt = (text: string, openIndex: number): boolean => {
  if (text.codePointAt(openIndex) !== 36 || text.codePointAt(openIndex + 1) === 36 || isEscapedMarkdownAt(text, openIndex)) return false
  if (openIndex > 0 && text.codePointAt(openIndex - 1) === 36 && !isEscapedMarkdownAt(text, openIndex - 1)) return false
  return isAllowedPandocInlineMathPrefix(text, openIndex)
}

export const scanPandocInlineMathAt = (
  text: string,
  openIndex: number,
  options?: { excludedRanges?: readonly MathSpanRange[]; maxScanLength?: number }
): ScannedPandocMathToken | null => {
  if (!isValidInlineMathOpenAt(text, openIndex)) return null
  const firstInner = text[openIndex + 1]
  if (!firstInner || isUnicodeWhitespaceChar(firstInner)) return null
  const excluded = options?.excludedRanges ?? []
  const maxLen = options?.maxScanLength ?? DEFAULT_MAX_INLINE_MATH_LENGTH
  const closePos = findClosingSingleDollarOffset(text, openIndex, excluded, maxLen)
  if (closePos < openIndex + 2) return null
  const lastInner = text[closePos - 1]
  if (!lastInner || isUnicodeWhitespaceChar(lastInner)) return null
  const afterCloseCode = text.codePointAt(closePos + 1) ?? -1
  if (isAsciiDigitCode(afterCloseCode) || afterCloseCode === 36 || overlapsSortedRanges(excluded, openIndex, closePos + 1)) return null
  return { kind: "inline", from: openIndex, to: closePos + 1, math: text.slice(openIndex + 1, closePos) }
}

export type InlineLiteralSkipOptions = { honorEscapes?: boolean; codeScanLimit?: number; singleLineDisplayMath?: boolean }

const skipDollarLiteralConstructAt = (text: string, cursor: number, singleLineDisplayMath?: boolean): number => {
  const run = countCodePointRun(text, cursor, 36)
  if (run === 2) return scanPandocDisplayMathAt(text, cursor, { singleLineOnly: singleLineDisplayMath })?.to ?? cursor + 2
  if (run === 1) return scanPandocInlineMathAt(text, cursor)?.to ?? cursor + 1
  return cursor + run
}

const skipBackslashEscapeAt = (text: string, cursor: number): number => {
  const next = text.codePointAt(cursor + 1)
  if (next === undefined) return Math.min(text.length, cursor + 1)
  return cursor + 1 + (next > 0xffff ? 2 : 1)
}

export const skipInlineLiteralConstructAt = (text: string, cursor: number, options?: InlineLiteralSkipOptions): number => {
  if (options?.honorEscapes === false || isEscapedMarkdownAt(text, cursor)) return -1
  const code = text.codePointAt(cursor) ?? 0
  if (code === 92) return skipBackslashEscapeAt(text, cursor)
  if (code === 96) {
    const end = scanInlineCodeSpanEnd(text, cursor, options?.codeScanLimit)
    return end > cursor ? end : cursor + countCodePointRun(text, cursor, 96, options?.codeScanLimit)
  }
  if (code === 36) return skipDollarLiteralConstructAt(text, cursor, options?.singleLineDisplayMath)
  return -1
}
