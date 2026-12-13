import {
  extractAlphaNumericOutsideAngles,
  extractAsciiAlphaNumeric,
  isAsciiAlphaNumericCode,
  isAsciiHorizontalSpaceCode,
  isUnicodeWhitespaceChar,
  matchLowerAsciiPrefixAt,
} from "./asciiScannerTable"

export {
  extractAlphaNumericOutsideAngles,
  extractAsciiAlphaNumeric,
  isAsciiAlphaNumericCode,
  isUnicodeWhitespaceChar,
}

export type MathSpanRange = { from: number; to: number }

const skipSpacesAndTabs = (text: string, start: number): number => {
  let cursor = start
  while (cursor < text.length && isAsciiHorizontalSpaceCode(text.charCodeAt(cursor))) {
    cursor += 1
  }
  return cursor
}

export const isEscapedMarkdownAt = (text: string, index: number): boolean => {
  let slashCount = 0
  for (let cursor = index - 1; cursor >= 0 && text.charCodeAt(cursor) === 92; cursor -= 1) slashCount += 1
  return (slashCount & 1) === 1
}

export const countCodePointRun = (text: string, start: number, targetCode: number, limit = text.length): number => {
  const end = Math.min(text.length, limit)
  let cursor = start
  while (cursor < end && text.charCodeAt(cursor) === targetCode) cursor += 1
  return cursor - start
}

export const findLineStartOffset = (text: string, index: number): number => {
  let pos = index
  while (pos > 0 && text.charCodeAt(pos - 1) !== 10) pos -= 1
  return pos
}

export const findLineEndOffset = (text: string, from: number): number => {
  const nlIndex = text.indexOf("\n", from)
  return nlIndex < 0 ? text.length : nlIndex
}

const isBlankRange = (text: string, from: number, to: number): boolean => {
  for (let i = from; i < to; i += 1) {
    const c = text.charCodeAt(i)
    if (c !== 32 && (c < 9 || c > 13)) return false
  }
  return true
}

export const hasBlankLineBetween = (text: string, from: number, to: number): boolean => {
  let cursor = text.indexOf("\n", from)
  while (cursor >= 0 && cursor < to) {
    const nextLineStart = cursor + 1
    const nextBreak = text.indexOf("\n", nextLineStart)
    if (nextBreak >= 0 && nextBreak <= to && isBlankRange(text, nextLineStart, nextBreak)) {
      return true
    }
    cursor = nextBreak
  }
  return false
}

export const scanInlineCodeSpanEnd = (text: string, openIndex: number, limit = text.length): number => {
  const bound = Math.min(text.length, limit)
  const runLen = countCodePointRun(text, openIndex, 96, bound)
  if (runLen === 0) return -1
  let cursor = openIndex + runLen
  while (cursor < bound) {
    const ch = text.charCodeAt(cursor)
    if (ch === 10) {
      const nextEnd = Math.min(bound, findLineEndOffset(text, cursor + 1))
      if (isBlankRange(text, cursor + 1, nextEnd)) return -1
    } else if (ch === 96) {
      const candidateLen = countCodePointRun(text, cursor, 96, bound)
      if (candidateLen === runLen) return cursor + candidateLen
      cursor += candidateLen
      continue
    }
    cursor += 1
  }
  return -1
}

export const normalizeCommonMarkCodeSpanContent = (rawContent: string): string => {
  const collapsed = rawContent.replaceAll("\r\n", " ").replaceAll("\n", " ")
  if (
    collapsed.length >= 2 &&
    collapsed.startsWith(" ") &&
    collapsed.endsWith(" ") &&
    collapsed.trim().length > 0
  ) {
    return collapsed.slice(1, -1)
  }
  return collapsed
}

export const matchHtmlCommentEnd = (text: string, index: number): number => {
  if (!text.startsWith("<!--", index)) return -1
  const closeIdx = text.indexOf("-->", index + 4)
  return closeIdx < 0 ? text.length : closeIdx + 3
}

const scanAutolinkClosingAngle = (text: string, start: number): number => {
  for (let cursor = start; cursor < text.length; cursor += 1) {
    const code = text.charCodeAt(cursor)
    if (code === 62) return cursor + 1
    if (code <= 32 || code === 60) return -1
  }
  return -1
}

export const matchAutolinkEnd = (text: string, index: number): number => {
  if (index >= text.length || text.charCodeAt(index) !== 60) return -1
  const next = text.charCodeAt(index + 1) | 0x20
  const hasScheme =
    (next === 104 && (matchLowerAsciiPrefixAt(text, index + 1, "http://") || matchLowerAsciiPrefixAt(text, index + 1, "https://"))) ||
    (next === 102 && matchLowerAsciiPrefixAt(text, index + 1, "ftp://")) ||
    (next === 109 && matchLowerAsciiPrefixAt(text, index + 1, "mailto:"))
  return hasScheme ? scanAutolinkClosingAngle(text, index + 2) : -1
}

const isBareUrlStopCode = (code: number): boolean =>
  code <= 32 || code === 60 || code === 62 || code === 41

export const matchBareUrlEnd = (text: string, index: number): number => {
  if (!matchLowerAsciiPrefixAt(text, index, "http://") && !matchLowerAsciiPrefixAt(text, index, "https://")) return -1
  if (index > 0 && isAsciiAlphaNumericCode(text.charCodeAt(index - 1))) return -1
  let cursor = index + 7
  while (cursor < text.length && !isBareUrlStopCode(text.charCodeAt(cursor))) cursor += 1
  return cursor
}

const resolveAngleDestinationClose = (text: string, angleClose: number): number => {
  const closeParen = text.indexOf(")", angleClose + 1)
  if (closeParen < 0 || hasBlankLineBetween(text, angleClose + 1, closeParen)) return -1
  return closeParen + 1
}

const scanAngleBracketDestination = (text: string, openAngle: number): number => {
  for (let cursor = openAngle + 1; cursor < text.length; cursor += 1) {
    const code = text.charCodeAt(cursor)
    if (code === 10 || code === 13 || code === 60) return -1
    if (code === 62 && !isEscapedMarkdownAt(text, cursor)) return resolveAngleDestinationClose(text, cursor)
  }
  return -1
}

const isBlankLineAfterNewline = (text: string, newlinePos: number): boolean =>
  isBlankRange(text, newlinePos + 1, findLineEndOffset(text, newlinePos + 1))

const adjustParenDepthAt = (text: string, pos: number, depth: number): number => {
  if (isEscapedMarkdownAt(text, pos)) return depth
  const code = text.charCodeAt(pos)
  if (code === 40) return depth + 1
  return code === 41 ? depth - 1 : depth
}

const scanBalancedParenDestination = (text: string, start: number): number => {
  let depth = 1
  for (let pos = start; pos < text.length; pos += 1) {
    if (text.charCodeAt(pos) === 10 && isBlankLineAfterNewline(text, pos)) return -1
    depth = adjustParenDepthAt(text, pos, depth)
    if (depth === 0) return pos + 1
  }
  return -1
}

export const matchLinkDestinationEnd = (text: string, index: number): number => {
  if (
    index + 1 >= text.length ||
    text.charCodeAt(index) !== 93 ||
    text.charCodeAt(index + 1) !== 40 ||
    isEscapedMarkdownAt(text, index)
  ) {
    return -1
  }
  const cursor = skipSpacesAndTabs(text, index + 2)
  return cursor < text.length && text.charCodeAt(cursor) === 60
    ? scanAngleBracketDestination(text, cursor)
    : scanBalancedParenDestination(text, cursor)
}

export const mergeSortedSpanRanges = (ranges: readonly MathSpanRange[]): MathSpanRange[] => {
  const filtered = ranges.filter((range) => range.to > range.from)
  filtered.sort((a, b) => (a.from !== b.from ? a.from - b.from : a.to - b.to))
  const merged: MathSpanRange[] = []
  for (const current of filtered) {
    const prev = merged.at(-1)
    if (prev && current.from <= prev.to) {
      if (current.to > prev.to) prev.to = current.to
    } else {
      merged.push({ ...current })
    }
  }
  return merged
}

export const findContainingSortedRangeEnd = (ranges: readonly MathSpanRange[], offset: number): number => {
  let low = 0
  let high = ranges.length - 1
  while (low <= high) {
    const mid = (low + high) >>> 1
    const range = ranges[mid]!
    if (range.to <= offset) low = mid + 1
    else if (range.from > offset) high = mid - 1
    else return range.to
  }
  return -1
}

export const overlapsSortedRanges = (
  ranges: readonly MathSpanRange[],
  from: number,
  to: number
): boolean => {
  let low = 0
  let high = ranges.length - 1
  while (low <= high) {
    const mid = (low + high) >>> 1
    const range = ranges[mid]!
    if (range.to <= from) low = mid + 1
    else if (range.from >= to) high = mid - 1
    else return true
  }
  return false
}
