import remarkGfm from "remark-gfm"
import remarkParse from "remark-parse"
import { unified } from "unified"
import {
  findDedicatedFormulaCloseIndex,
  LINE_BIT_CONTAINER,
  LINE_BIT_MATH,
  markMaskRangeBits,
} from "./commonMarkLineMaskScanner"
import {
  isExcludedTopLevelLine,
  recordUndoAndSetLine,
  refreshPipelineRanges,
  resolveContainerCloseWithBoundedFormulas,
  rollbackMaskUndoLog,
  tryMaskAsideBlockAt,
  tryMaskBlockquoteCalloutAt,
  type CommonMarkBlockRanges,
  type MaskPipelineState,
  type MaskUndoEntry,
} from "./commonMarkMaskPipelineHelpers"
import {
  mergeSortedSpanRanges,
  type MathSpanRange,
} from "./pandocMathScanner"
import {
  ASIDE_TAG_CASE_INSENSITIVE_PATTERN,
  findDirectiveCloseLineIndex,
  findPromotedCalloutTitleLineIndex,
  isDedicatedFormulaFenceLine,
  maskLinesInRange,
  maskLineWithBreakAndHeading,
} from "./renderingDirectiveModel"
import { parseStandaloneMarkdownImageLine } from "./renderingImageModel"
import {
  parseCustomDirectiveFromOpening,
  parseOpeningDirectiveLine,
} from "./sharedDirectiveContainerParser"

export type { CommonMarkBlockRanges }

type CommonMarkAstNode = {
  type: string
  value?: string
  children?: CommonMarkAstNode[]
  position?: {
    start?: { offset?: number }
    end?: { offset?: number }
  }
}

const LEADING_SPACE_OR_TAB_PATTERN = /^[ \t]/
const MAX_BLOCK_RANGE_CACHE_ENTRIES = 8
const EMPTY_BLOCK_RANGES: CommonMarkBlockRanges = {
  codeBlockRanges: [],
  commentRanges: [],
  listRanges: [],
  asideRanges: [],
  containerCloseRanges: [],
}

const commonMarkProcessor = unified().use(remarkParse).use(remarkGfm).freeze()
const blockRangeCache = new Map<string, CommonMarkBlockRanges>()

const computeLineStarts = (lines: readonly string[]): Int32Array => {
  const starts = new Int32Array(lines.length)
  let offset = 0
  for (let i = 0; i < lines.length; i += 1) {
    starts[i] = offset
    offset += lines[i]!.length + 1
  }
  return starts
}

const walkCommonMarkBlockRanges = (
  node: CommonMarkAstNode,
  rawCodeRanges: MathSpanRange[],
  rawCommentRanges: MathSpanRange[],
  rawListRanges: MathSpanRange[]
): void => {
  const start = node.position?.start?.offset
  const end = node.position?.end?.offset
  const hasValidRange = typeof start === "number" && typeof end === "number" && end > start

  if (node.type === "code") {
    if (hasValidRange) rawCodeRanges.push({ from: start, to: end })
    return
  }

  if (
    node.type === "html" &&
    hasValidRange &&
    typeof node.value === "string" &&
    node.value.trimStart().startsWith("<!--")
  ) {
    rawCommentRanges.push({ from: start, to: end })
    return
  }

  if (node.type === "list" && hasValidRange) {
    rawListRanges.push({ from: start, to: end })
  }

  if (!Array.isArray(node.children)) return
  for (const child of node.children) {
    walkCommonMarkBlockRanges(child, rawCodeRanges, rawCommentRanges, rawListRanges)
  }
}

const parseRawCommonMarkRanges = (
  source: string,
  asideRanges: MathSpanRange[] = [],
  containerCloseRanges: MathSpanRange[] = [],
  extraCodeRanges: MathSpanRange[] = []
): CommonMarkBlockRanges => {
  const tree = commonMarkProcessor.parse(source) as CommonMarkAstNode
  const rawCodeRanges: MathSpanRange[] = [...extraCodeRanges]
  const rawCommentRanges: MathSpanRange[] = []
  const rawListRanges: MathSpanRange[] = []
  walkCommonMarkBlockRanges(tree, rawCodeRanges, rawCommentRanges, rawListRanges)
  return {
    codeBlockRanges: mergeSortedSpanRanges(rawCodeRanges),
    commentRanges: mergeSortedSpanRanges(rawCommentRanges),
    listRanges: mergeSortedSpanRanges(rawListRanges),
    asideRanges,
    containerCloseRanges: mergeSortedSpanRanges(containerCloseRanges),
  }
}

const recordContainerCloseLine = (
  containerCloseRanges: MathSpanRange[],
  lineStarts: ArrayLike<number>,
  lines: readonly string[],
  closeIndex: number
): void => {
  const closeStart = lineStarts[closeIndex]!
  containerCloseRanges.push({
    from: closeStart,
    to: closeStart + Math.max(1, lines[closeIndex]!.length),
  })
}

const tryMaskColonDirectiveAt = (
  state: MaskPipelineState,
  index: number,
  line: string,
  ranges: CommonMarkBlockRanges
): { nextIndex: number; mutated: boolean } | null => {
  if (!line.startsWith(":::")) return null
  const open = parseOpeningDirectiveLine(line)
  if (!open) return null
  const { lines, lineStarts, lineMasks, containerCloseRanges } = state

  if (parseCustomDirectiveFromOpening(open) !== null) {
    const closeIndex = findDirectiveCloseLineIndex(
      lines,
      index + 1,
      lineStarts,
      ranges.codeBlockRanges,
      ranges.commentRanges,
      open.fenceLength
    )
    if (closeIndex >= 0) {
      recordContainerCloseLine(containerCloseRanges, lineStarts, lines, closeIndex)
      maskLinesInRange(lines, index, closeIndex)
      markMaskRangeBits(lineMasks, index, closeIndex, LINE_BIT_CONTAINER)
      return { nextIndex: closeIndex + 1, mutated: true }
    }
    return { nextIndex: index + 1, mutated: false }
  }

  if (open.kind === "callout" || open.kind === "toggle") {
    const candidatePromotedIndex =
      open.kind === "callout" && !open.quotedTitle
        ? findPromotedCalloutTitleLineIndex(lines, index + 1, lines.length)
        : -1
    const undoLog: MaskUndoEntry[] = []
    recordUndoAndSetLine(undoLog, lines, lineMasks, index, maskLineWithBreakAndHeading(line), LINE_BIT_CONTAINER)
    if (candidatePromotedIndex >= 0) {
      recordUndoAndSetLine(
        undoLog,
        lines,
        lineMasks,
        candidatePromotedIndex,
        maskLineWithBreakAndHeading(lines[candidatePromotedIndex]!),
        LINE_BIT_CONTAINER
      )
    }
    const closeIndex = resolveContainerCloseWithBoundedFormulas(
      state,
      index + 1,
      () => false,
      false,
      open.fenceLength,
      undoLog
    )
    if (closeIndex < 0) {
      rollbackMaskUndoLog(undoLog, lines, lineMasks)
      return { nextIndex: index + 1, mutated: false }
    }
    recordContainerCloseLine(containerCloseRanges, lineStarts, lines, closeIndex)
    lines[closeIndex] = maskLineWithBreakAndHeading(lines[closeIndex]!)
    lineMasks[closeIndex]! |= LINE_BIT_CONTAINER
    return { nextIndex: index + 1, mutated: true }
  }

  return null
}

const tryMaskCustomBlockStepAt = (
  state: MaskPipelineState,
  index: number,
  currentRanges: CommonMarkBlockRanges
): { nextIndex: number; mutated: boolean } => {
  const { lines, lineStarts, lineMasks } = state
  const line = lines[index]!
  const trimmed = line.trim()
  if (trimmed.startsWith("![") && parseStandaloneMarkdownImageLine(trimmed)) {
    lines[index] = maskLineWithBreakAndHeading(line)
    lineMasks[index]! |= LINE_BIT_CONTAINER
    return { nextIndex: index + 1, mutated: true }
  }
  const colonStep = tryMaskColonDirectiveAt(state, index, line, currentRanges)
  if (colonStep) return colonStep
  if (isDedicatedFormulaFenceLine(line)) {
    const closeIndex = findDedicatedFormulaCloseIndex(
      lines,
      index,
      lineStarts,
      currentRanges.codeBlockRanges
    )
    if (closeIndex >= 0) {
      maskLinesInRange(lines, index, closeIndex)
      markMaskRangeBits(lineMasks, index, closeIndex, LINE_BIT_MATH)
      return { nextIndex: closeIndex + 1, mutated: true }
    }
    return { nextIndex: index + 1, mutated: false }
  }
  if (trimmed.startsWith("<")) {
    const asideStep = tryMaskAsideBlockAt(state, index, currentRanges)
    if (asideStep) return asideStep
  }
  if (trimmed.startsWith(">")) {
    return tryMaskBlockquoteCalloutAt(state, index)
  }
  return { nextIndex: index + 1, mutated: false }
}

const needsFreshRangesForLine = (line: string): boolean => {
  if (LEADING_SPACE_OR_TAB_PATTERN.test(line)) return true
  const trimmed = line.trimStart()
  return (
    trimmed.startsWith(":::") ||
    trimmed.startsWith("$$") ||
    trimmed.startsWith("<") ||
    trimmed.startsWith(">") ||
    trimmed.startsWith("![")
  )
}

const runCustomSegmentMaskPipeline = (
  content: string,
  initialRanges: CommonMarkBlockRanges
): { ranges: CommonMarkBlockRanges; state: MaskPipelineState; dirty: boolean } => {
  const lines = content.split("\n")
  const lineStarts = computeLineStarts(lines)
  const state: MaskPipelineState = {
    lines,
    lineStarts,
    lineMasks: new Uint8Array(lines.length),
    initialListRanges: initialRanges.listRanges,
    asideRanges: [],
    containerCloseRanges: [],
    extraCodeRanges: [],
  }
  let currentRanges = initialRanges
  let dirty = false
  let index = 0

  while (index < lines.length) {
    const line = lines[index]!
    const lineStart = lineStarts[index]!
    if (dirty && needsFreshRangesForLine(line)) {
      currentRanges = refreshPipelineRanges(state)
      dirty = false
    }
    if (isExcludedTopLevelLine(line, lineStart, currentRanges)) {
      index += 1
      continue
    }
    const step = tryMaskCustomBlockStepAt(state, index, currentRanges)
    if (step.mutated) dirty = true
    index = step.nextIndex
  }

  const ranges = dirty
    ? refreshPipelineRanges(state)
    : {
        ...currentRanges,
        codeBlockRanges: mergeSortedSpanRanges([
          ...currentRanges.codeBlockRanges,
          ...state.extraCodeRanges,
        ]),
        asideRanges: state.asideRanges,
        containerCloseRanges: mergeSortedSpanRanges(state.containerCloseRanges),
      }
  return { ranges, state, dirty }
}

const maskCustomSegmentsForCommonMark = (
  content: string,
  initialRanges: CommonMarkBlockRanges
): CommonMarkBlockRanges => runCustomSegmentMaskPipeline(content, initialRanges).ranges

export const inspectCommonMarkLineMasks = (content: string): Uint8Array => {
  if (!content) return new Uint8Array(0)
  const initialRanges = parseRawCommonMarkRanges(content)
  if (!hasPotentialCustomSegments(content)) {
    const lines = content.split("\n")
    const state: MaskPipelineState = {
      lines,
      lineStarts: computeLineStarts(lines),
      lineMasks: new Uint8Array(lines.length),
      initialListRanges: initialRanges.listRanges,
      asideRanges: [],
      containerCloseRanges: [],
      extraCodeRanges: [],
    }
    refreshPipelineRanges(state)
    return state.lineMasks
  }
  const { state, dirty } = runCustomSegmentMaskPipeline(content, initialRanges)
  if (!dirty) refreshPipelineRanges(state)
  return state.lineMasks
}

export const hasPotentialCustomSegments = (content: string): boolean =>
  content.includes(":::") ||
  content.includes("$$") ||
  ASIDE_TAG_CASE_INSENSITIVE_PATTERN.test(content) ||
  content.includes("![") ||
  content.includes(">")

export const parseCommonMarkBlockRanges = (content: string): CommonMarkBlockRanges => {
  if (!content) return EMPTY_BLOCK_RANGES
  const cached = blockRangeCache.get(content)
  if (cached) return cached

  const initialRanges = parseRawCommonMarkRanges(content)
  const resolved = hasPotentialCustomSegments(content)
    ? maskCustomSegmentsForCommonMark(content, initialRanges)
    : initialRanges

  if (blockRangeCache.size >= MAX_BLOCK_RANGE_CACHE_ENTRIES) {
    const oldestKey = blockRangeCache.keys().next().value
    if (oldestKey !== undefined) blockRangeCache.delete(oldestKey)
  }
  blockRangeCache.set(content, resolved)
  return resolved
}

export const collectCommonMarkCodeBlockRanges = (content: string): MathSpanRange[] =>
  parseCommonMarkBlockRanges(content).codeBlockRanges
