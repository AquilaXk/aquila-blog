import { resolveCalloutBlockquote, resolveCalloutLegacyEmoji } from "./calloutRegistry"
import {
  findBoundedFormulaCloseInContainer,
  isContainerLineExcluded,
  LINE_BIT_CONTAINER,
  LINE_BIT_MATH,
  markMaskRangeBits,
  scanMaskedLineBitmaskRanges,
} from "./commonMarkLineMaskScanner"
import {
  hasCommonMarkCodeIndent,
  overlapsSortedRanges,
  type MathSpanRange,
} from "./pandocMathScanner"
import {
  extractAsideOpenTail,
  findBlockquoteHeaderAndPromotedIndex,
  findFirstBlankLineIndex,
  hasExcludedAsideCloseOrFenceBeforeBlank,
  isDedicatedFormulaFenceLine,
  isLineStartInCommentRanges,
  isValidAsideCloseCandidate,
  maskBlockquoteHeaderLine,
  maskLinesInRange,
  maskLineWithBreakAndHeading,
  neutralizeAsideOpenTagPreservingLength,
  stripClosingAsideTag,
  unindentLinePreservingLength,
} from "./renderingDirectiveModel"
import {
  parseOpeningDirectiveLine,
  resolveClosingDirectiveFenceLength,
} from "./sharedDirectiveContainerParser"

export type CommonMarkBlockRanges = {
  codeBlockRanges: MathSpanRange[]
  commentRanges: MathSpanRange[]
  listRanges: MathSpanRange[]
  asideRanges: MathSpanRange[]
  containerCloseRanges: MathSpanRange[]
}

export type MaskPipelineState = {
  lines: string[]
  lineStarts: readonly number[]
  lineMasks: Uint8Array
  initialListRanges: readonly MathSpanRange[]
  asideRanges: MathSpanRange[]
  containerCloseRanges: MathSpanRange[]
  extraCodeRanges: MathSpanRange[]
}

const LEADING_SPACE_OR_TAB_PATTERN = /^[ \t]/
const BLOCKQUOTE_CALLOUT_TOKEN_PATTERN = /^\[!([A-Za-z0-9_-]+)\]([+-])?/

export const refreshPipelineRanges = (state: MaskPipelineState): CommonMarkBlockRanges =>
  scanMaskedLineBitmaskRanges(state)

export const isExcludedTopLevelLine = (
  line: string,
  lineStart: number,
  ranges: CommonMarkBlockRanges
): boolean => {
  const lineEnd = lineStart + Math.max(1, line.length)
  if (overlapsSortedRanges(ranges.codeBlockRanges, lineStart, lineEnd)) return true
  if (isLineStartInCommentRanges(ranges.commentRanges, line, lineStart)) return true
  if (hasCommonMarkCodeIndent(line)) return true
  return LEADING_SPACE_OR_TAB_PATTERN.test(line) && overlapsSortedRanges(ranges.listRanges, lineStart, lineEnd)
}

const isValidBlockquoteCalloutLine = (rawLine: string): boolean => {
  const line = rawLine.trim()
  if (!line) return false
  const tokenMatch = BLOCKQUOTE_CALLOUT_TOKEN_PATTERN.exec(line)
  if (tokenMatch) return Boolean(resolveCalloutBlockquote(tokenMatch[1] ?? ""))
  const unbracketed = line.replace(/^\[([^\s\]]+)\](?=\s|$)/, "$1")
  return Boolean(resolveCalloutLegacyEmoji(unbracketed))
}

export const resolveContainerCloseWithBoundedFormulas = (
  state: MaskPipelineState,
  startIndex: number,
  isCloseLine: (candidate: string, lineIndex: number) => boolean,
  isAside = false,
  initialDirectiveFenceLength?: number
): number => {
  const { lines, lineStarts, lineMasks } = state
  let ranges = refreshPipelineRanges(state)
  let cursor = startIndex
  const fenceStack =
    initialDirectiveFenceLength !== undefined ? [Math.max(3, initialDirectiveFenceLength)] : null
  while (cursor < lines.length) {
    const line = lines[cursor]!
    const lineStart = lineStarts[cursor]!
    if (!isContainerLineExcluded(line, lineStart, ranges, isAside, true)) {
      if (fenceStack) {
        const closeLen = resolveClosingDirectiveFenceLength(line)
        if (closeLen >= 3) {
          while (fenceStack.length > 0 && closeLen >= fenceStack[fenceStack.length - 1]!) {
            fenceStack.pop()
            if (fenceStack.length === 0) return cursor
          }
          cursor += 1
          continue
        }
        const nestedOpen = parseOpeningDirectiveLine(line)
        const topFence = fenceStack[fenceStack.length - 1] ?? 3
        if (nestedOpen && nestedOpen.fenceLength < topFence) {
          fenceStack.push(nestedOpen.fenceLength)
        }
      } else if (isCloseLine(line, cursor)) {
        return cursor
      }
    }
    if (!isContainerLineExcluded(line, lineStart, ranges, isAside, false) && isDedicatedFormulaFenceLine(line)) {
      const topFence = fenceStack ? (fenceStack[fenceStack.length - 1] ?? 3) : 0
      const formulaBoundaryClose = fenceStack
        ? (candidate: string) => resolveClosingDirectiveFenceLength(candidate) >= topFence
        : isCloseLine
      const formulaClose = findBoundedFormulaCloseInContainer(
        lines,
        cursor,
        lineStarts,
        ranges.codeBlockRanges,
        formulaBoundaryClose
      )
      if (formulaClose >= 0) {
        maskLinesInRange(lines, cursor, formulaClose)
        markMaskRangeBits(lineMasks, cursor, formulaClose, LINE_BIT_MATH)
        ranges = refreshPipelineRanges(state)
        cursor = formulaClose + 1
        continue
      }
    }
    cursor += 1
  }
  return -1
}

export const tryMaskAsideBlockAt = (
  state: MaskPipelineState,
  index: number,
  currentRanges: CommonMarkBlockRanges
): { nextIndex: number; mutated: boolean } | null => {
  const { lines, lineStarts, lineMasks, asideRanges, containerCloseRanges, extraCodeRanges } = state
  const line = lines[index]!
  const openingTail = extractAsideOpenTail(line)
  if (openingTail === null) return null
  if (stripClosingAsideTag(openingTail) !== null) {
    lines[index] = maskLineWithBreakAndHeading(line)
    lineMasks[index]! |= LINE_BIT_CONTAINER
    return { nextIndex: index + 1, mutated: true }
  }
  const blankIndex = findFirstBlankLineIndex(lines, index + 1)
  const snapshot = lines.slice(index)
  const maskSnapshot = lineMasks.slice(index)
  lines[index] = maskLineWithBreakAndHeading(line)
  lineMasks[index]! |= LINE_BIT_CONTAINER
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    lines[cursor] = unindentLinePreservingLength(lines[cursor]!)
  }
  const closeIndex = resolveContainerCloseWithBoundedFormulas(
    state,
    index + 1,
    (candidate, cursor) =>
      isValidAsideCloseCandidate(
        candidate,
        cursor,
        index,
        blankIndex,
        snapshot,
        lineStarts,
        currentRanges.codeBlockRanges
      ),
    true
  )
  if (closeIndex < 0) {
    lines.splice(index, snapshot.length, ...snapshot)
    lineMasks.set(maskSnapshot, index)
    if (hasExcludedAsideCloseOrFenceBeforeBlank(snapshot.slice(1, blankIndex - index))) {
      const lastPreBlank = blankIndex - 1
      extraCodeRanges.push({
        from: lineStarts[index]!,
        to: lineStarts[lastPreBlank]! + Math.max(1, lines[lastPreBlank]!.length),
      })
      maskLinesInRange(lines, index, lastPreBlank)
      markMaskRangeBits(lineMasks, index, lastPreBlank, LINE_BIT_CONTAINER)
    } else {
      lines[index] = neutralizeAsideOpenTagPreservingLength(line)
    }
    return { nextIndex: index + 1, mutated: true }
  }
  const closeStart = lineStarts[closeIndex]!
  const closeEnd = closeStart + Math.max(1, lines[closeIndex]!.length)
  asideRanges.push({ from: lineStarts[index]!, to: closeStart })
  containerCloseRanges.push({ from: closeStart, to: closeEnd })
  lines[closeIndex] = maskLineWithBreakAndHeading(lines[closeIndex]!)
  lineMasks[closeIndex]! |= LINE_BIT_CONTAINER
  const afterCloseOffset = closeIndex - index + 1
  if (afterCloseOffset < snapshot.length) {
    lines.splice(
      closeIndex + 1,
      snapshot.length - afterCloseOffset,
      ...snapshot.slice(afterCloseOffset)
    )
  }
  return { nextIndex: closeIndex + 1, mutated: true }
}

const shouldMaskBlockquoteTailLine = (
  refreshed: CommonMarkBlockRanges,
  lastLine: string,
  lastLineStart: number
): boolean =>
  !overlapsSortedRanges(
    refreshed.codeBlockRanges,
    lastLineStart,
    lastLineStart + Math.max(1, lastLine.length)
  )

export const tryMaskBlockquoteCalloutAt = (
  state: MaskPipelineState,
  startIndex: number
): { nextIndex: number; mutated: boolean } => {
  const { lines, lineStarts, lineMasks } = state
  const { cursor, headerLineIndex, promotedLineIndex, firstContent } =
    findBlockquoteHeaderAndPromotedIndex(lines, startIndex)
  if (headerLineIndex < 0 || !isValidBlockquoteCalloutLine(firstContent)) {
    return { nextIndex: cursor, mutated: false }
  }
  const lastQuoteIndex = cursor - 1
  const hasFollowingNonBlankLine = cursor < lines.length && lines[cursor]!.trim().length > 0
  if (lastQuoteIndex === headerLineIndex && hasFollowingNonBlankLine) {
    lines[headerLineIndex] = maskLineWithBreakAndHeading(lines[headerLineIndex]!)
    lineMasks[headerLineIndex]! |= LINE_BIT_CONTAINER
    return { nextIndex: cursor, mutated: true }
  }
  lines[headerLineIndex] = maskBlockquoteHeaderLine(lines[headerLineIndex]!)
  lineMasks[headerLineIndex]! |= LINE_BIT_CONTAINER
  if (promotedLineIndex >= 0) {
    lines[promotedLineIndex] = maskBlockquoteHeaderLine(lines[promotedLineIndex]!)
    lineMasks[promotedLineIndex]! |= LINE_BIT_CONTAINER
  }
  if (hasFollowingNonBlankLine && lastQuoteIndex > headerLineIndex) {
    const refreshed = refreshPipelineRanges(state)
    const lastLine = lines[lastQuoteIndex]!
    if (shouldMaskBlockquoteTailLine(refreshed, lastLine, lineStarts[lastQuoteIndex]!)) {
      lines[lastQuoteIndex] = maskLineWithBreakAndHeading(lastLine)
      lineMasks[lastQuoteIndex]! |= LINE_BIT_CONTAINER
    }
  }
  return { nextIndex: cursor, mutated: true }
}
