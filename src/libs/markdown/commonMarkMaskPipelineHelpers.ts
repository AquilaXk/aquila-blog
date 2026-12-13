import { resolveCalloutHeaderLine } from "./calloutRegistry"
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
  lineStarts: Int32Array
  lineMasks: Uint8Array
  initialListRanges: readonly MathSpanRange[]
  asideRanges: MathSpanRange[]
  containerCloseRanges: MathSpanRange[]
  extraCodeRanges: MathSpanRange[]
}

export type MaskUndoEntry = {
  index: number
  line: string
  mask: number
}

export const recordUndoAndSetLine = (
  undoLog: MaskUndoEntry[],
  lines: string[],
  lineMasks: Uint8Array,
  targetIndex: number,
  nextLine: string,
  nextMaskBits: number
): void => {
  undoLog.push({
    index: targetIndex,
    line: lines[targetIndex]!,
    mask: lineMasks[targetIndex]!,
  })
  lines[targetIndex] = nextLine
  lineMasks[targetIndex]! |= nextMaskBits
}

export const rollbackMaskUndoLog = (
  undoLog: readonly MaskUndoEntry[],
  lines: string[],
  lineMasks: Uint8Array
): void => {
  for (let i = undoLog.length - 1; i >= 0; i -= 1) {
    const entry = undoLog[i]!
    lines[entry.index] = entry.line
    lineMasks[entry.index] = entry.mask
  }
}

const LEADING_SPACE_OR_TAB_PATTERN = /^[ \t]/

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

const isValidBlockquoteCalloutLine = (rawLine: string, allowLegacyEmoji: boolean): boolean =>
  Boolean(resolveCalloutHeaderLine(rawLine, { allowLegacyEmoji }))

export const resolveContainerCloseWithBoundedFormulas = (
  state: MaskPipelineState,
  startIndex: number,
  isCloseLine: (candidate: string, lineIndex: number) => boolean,
  isAside = false,
  initialDirectiveFenceLength?: number,
  undoLog?: MaskUndoEntry[]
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
        if (undoLog) {
          for (let k = cursor; k <= formulaClose; k += 1) {
            undoLog.push({ index: k, line: lines[k]!, mask: lineMasks[k]! })
          }
        }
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
  const undoLog: MaskUndoEntry[] = []
  const originalUnindented = new Map<number, string>()
  recordUndoAndSetLine(undoLog, lines, lineMasks, index, maskLineWithBreakAndHeading(line), LINE_BIT_CONTAINER)
  for (let cursor = index + 1; cursor < lines.length; cursor += 1) {
    const prevLine = lines[cursor]!
    const shifted = unindentLinePreservingLength(prevLine)
    if (shifted !== prevLine) {
      originalUnindented.set(cursor, prevLine)
      undoLog.push({ index: cursor, line: prevLine, mask: lineMasks[cursor]! })
      lines[cursor] = shifted
    }
  }
  const getOriginalLine = (targetIndex: number): string =>
    targetIndex === index ? line : (originalUnindented.get(targetIndex) ?? lines[targetIndex]!)
  const closeIndex = resolveContainerCloseWithBoundedFormulas(
    state,
    index + 1,
    (candidate, cursor) =>
      isValidAsideCloseCandidate(
        candidate,
        cursor,
        index,
        blankIndex,
        getOriginalLine,
        lineStarts,
        currentRanges.codeBlockRanges
      ),
    true,
    undefined,
    undoLog
  )
  if (closeIndex < 0) {
    rollbackMaskUndoLog(undoLog, lines, lineMasks)
    if (hasExcludedAsideCloseOrFenceBeforeBlank(lines, index + 1, blankIndex)) {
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
  for (const [targetIndex, originalLine] of originalUnindented) {
    if (targetIndex > closeIndex) {
      lines[targetIndex] = originalLine
    }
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
  let hasBodyLine = false
  if (headerLineIndex >= 0) {
    for (let idx = headerLineIndex + 1; idx < cursor; idx += 1) {
      if (lines[idx]!.replace(/^\s*>\s?/, "").trim().length > 0) {
        hasBodyLine = true
        break
      }
    }
  }
  if (headerLineIndex < 0 || !isValidBlockquoteCalloutLine(firstContent, hasBodyLine)) {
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
