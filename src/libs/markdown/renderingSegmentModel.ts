import { hasUniformFenceMarker } from "@shared/utils"
import type { CalloutKind, MarkdownSegment } from "src/libs/markdown/renderingTypes"
import {
  getCallout,
  parseBlockquoteCalloutToken,
  resolveCalloutBlockquote,
  resolveCalloutHeaderLine,
} from "src/libs/markdown/calloutRegistry"
import { parseCommonMarkBlockRanges } from "src/libs/markdown/commonMarkCodeBlockRanges"
import { parseStandaloneMarkdownImageLine } from "src/libs/markdown/renderingImageModel"
import {
  buildCustomDirectiveSegment,
  collectTripleColonBody,
  extractAsideOpenTail,
  extractPromotedCalloutTitle,
  isDedicatedFormulaFenceLine,
  isLineStartInCommentRanges,
  isTopLevelFormulaStopLine,
  parseCardMetadataComment,
  stripClosingAsideTag,
  type PendingDirectiveMetadata,
} from "src/libs/markdown/renderingDirectiveModel"
import {
  hasCommonMarkCodeIndent,
  overlapsSortedRanges,
  type MathSpanRange,
} from "src/libs/markdown/pandocMathScanner"
import {
  parseOpeningDirectiveLine,
  parseCustomDirectiveFromOpening,
  resolveCalloutDirectiveRawHeader,
} from "src/libs/markdown/sharedDirectiveContainerParser"
import { trimMarkdownPreservingCodeIndent } from "src/libs/markdown/renderingNormalizeModel"

type ParsedCalloutHeader = {
  kind: CalloutKind
  title: string
  emoji: string
  foldable?: boolean
  defaultCollapsed?: boolean
  explicitTitle?: boolean
}

const LEADING_SPACE_OR_TAB_PATTERN = /^[ \t]/

export { hasUniformFenceMarker }

const parseCalloutHeader = (
  raw: string,
  options?: { allowLegacyEmoji?: boolean }
): ParsedCalloutHeader | null => resolveCalloutHeaderLine(raw, options)

const infoCalloutMarker = getCallout("info").marker

const parseAsideCalloutHeader = (raw: string): ParsedCalloutHeader | null => {
  const header = parseCalloutHeader(raw)
  if (header) return header

  const blockquoteToken = parseBlockquoteCalloutToken(raw)
  if (!blockquoteToken) return null
  return {
    kind: "info",
    title: blockquoteToken.title,
    emoji: infoCalloutMarker,
    ...(blockquoteToken.foldable
      ? {
           foldable: true,
           defaultCollapsed: blockquoteToken.defaultCollapsed,
         }
      : {}),
  }
}

const buildCalloutSegment = (
  header: ParsedCalloutHeader,
  bodyLines: string[]
): MarkdownSegment => {
  const promoted = header.explicitTitle ? { title: "", bodyLines } : extractPromotedCalloutTitle(bodyLines)
  const resolvedTitle = header.explicitTitle ? header.title : promoted.title || header.title

  return {
    type: "callout",
    kind: header.kind,
    title: resolvedTitle,
    emoji: header.emoji,
    content: trimMarkdownPreservingCodeIndent(promoted.bodyLines.join("\n")),
    ...(header.foldable
      ? {
          foldable: true,
          defaultCollapsed: Boolean(header.defaultCollapsed),
        }
      : {}),
  }
}

const resolveDirectiveCalloutHeader = (rawHeader: string): ParsedCalloutHeader => {
  const parsed = parseCalloutHeader(rawHeader)
  if (parsed) return parsed
  const firstSpace = rawHeader.search(/\s/)
  const firstToken = firstSpace === -1 ? rawHeader : rawHeader.slice(0, firstSpace)
  const restTitle = firstSpace === -1 ? "" : rawHeader.slice(firstSpace).trim()
  const tokenCallout = firstToken ? resolveCalloutBlockquote(firstToken) : null
  if (tokenCallout) {
    return {
      kind: tokenCallout.kind,
      title: restTitle,
      emoji: tokenCallout.callout.marker,
    }
  }
  return {
    kind: "info",
    title: rawHeader,
    emoji: infoCalloutMarker,
  }
}

const scanAsideClosingLines = (
  lines: readonly string[],
  startIndex: number,
  bodyLines: string[],
  lineStarts: ArrayLike<number>,
  asideRanges: readonly MathSpanRange[]
): { closedIndex: number; bodyLines: string[] } | null => {
  const openStart = lineStarts[startIndex]!
  const matchedRange = asideRanges.find((range) => range.from === openStart)
  if (!matchedRange) return null
  for (let cursor = startIndex + 1; cursor < lines.length; cursor += 1) {
    const currentLine = lines[cursor]!
    if (lineStarts[cursor] === matchedRange.to) {
      const closedLine = stripClosingAsideTag(currentLine)
      if (closedLine && closedLine.length > 0) bodyLines.push(closedLine)
      return { closedIndex: cursor, bodyLines }
    }
    bodyLines.push(currentLine)
  }
  return null
}

const collectAsideBodyLines = (
  lines: readonly string[],
  startIndex: number,
  openingTail: string,
  lineStarts: ArrayLike<number>,
  asideRanges: readonly MathSpanRange[]
): { closedIndex: number; bodyLines: string[] } | null => {
  const inlineClosed = stripClosingAsideTag(openingTail)
  if (inlineClosed !== null) {
    return { closedIndex: startIndex, bodyLines: inlineClosed.length > 0 ? [inlineClosed] : [] }
  }
  const bodyLines = openingTail.length > 0 ? [openingTail] : []
  return scanAsideClosingLines(lines, startIndex, bodyLines, lineStarts, asideRanges)
}

const dedentLinesPreservingRelativeIndent = (rows: readonly string[]): string[] => {
  let minIndent = Number.POSITIVE_INFINITY
  for (const row of rows) {
    if (!row.trim()) continue
    const leading = row.length - row.trimStart().length
    if (leading < minIndent) minIndent = leading
  }
  if (!Number.isFinite(minIndent) || minIndent <= 0) {
    return rows.map((row) => (row.trim() ? row.trimEnd() : ""))
  }
  return rows.map((row) => (row.trim() ? row.slice(minIndent).trimEnd() : ""))
}

const tryParseAsideBlock = (
  lines: readonly string[],
  startIndex: number,
  lineStarts: ArrayLike<number>,
  asideRanges: readonly MathSpanRange[]
): { nextIndex: number; segment: MarkdownSegment | null; fallbackLines: string[] } | null => {
  const line = lines[startIndex]!
  const openingTail = extractAsideOpenTail(line)
  if (openingTail === null) return null

  const collected = collectAsideBodyLines(lines, startIndex, openingTail, lineStarts, asideRanges)
  if (!collected) {
    return { nextIndex: startIndex + 1, segment: null, fallbackLines: [line] }
  }

  const normalizedBodyLines = dedentLinesPreservingRelativeIndent(collected.bodyLines)
  const firstContentIndex = normalizedBodyLines.findIndex((row) => row.trim().length > 0)
  const header =
    firstContentIndex >= 0 ? parseAsideCalloutHeader(normalizedBodyLines[firstContentIndex]!.trim()) : null
  const segment: MarkdownSegment = header
    ? buildCalloutSegment(header, normalizedBodyLines.slice(firstContentIndex + 1))
    : {
        type: "callout",
        kind: "info",
        title: "",
        emoji: infoCalloutMarker,
        content: trimMarkdownPreservingCodeIndent(normalizedBodyLines.join("\n")),
      }
  return { nextIndex: collected.closedIndex + 1, segment, fallbackLines: [] }
}

const tryParseFormulaBlock = (
  lines: readonly string[],
  startIndex: number,
  lineStarts: ArrayLike<number>,
  excludedRanges: readonly MathSpanRange[]
): { closedIndex: number; formula: string } => {
  const bodyLines: string[] = []
  for (let index = startIndex + 1; index < lines.length; index += 1) {
    const line = lines[index]!
    if (isTopLevelFormulaStopLine(line)) return { closedIndex: -1, formula: "" }
    const lineStart = lineStarts[index]!
    if (
      isDedicatedFormulaFenceLine(line) &&
      !overlapsSortedRanges(excludedRanges, lineStart, lineStart + Math.max(1, line.length))
    ) {
      return { closedIndex: index, formula: bodyLines.join("\n").trim() }
    }
    bodyLines.push(line)
  }
  return { closedIndex: -1, formula: "" }
}

const consumeBlockquoteCalloutOrLines = (
  lines: readonly string[],
  startIndex: number
): { nextIndex: number; calloutSegment: MarkdownSegment | null; rawBlock: string } => {
  const quoteLines: string[] = []
  let cursor = startIndex
  while (cursor < lines.length && lines[cursor]!.trimStart().startsWith(">")) {
    quoteLines.push(lines[cursor]!.replace(/^\s*>\s?/, ""))
    cursor += 1
  }
  const firstContentIndex = quoteLines.findIndex((row) => row.trim().length > 0)
  if (firstContentIndex >= 0 && !hasCommonMarkCodeIndent(quoteLines[firstContentIndex]!)) {
    const header = parseCalloutHeader(quoteLines[firstContentIndex]!.trim(), {
      allowLegacyEmoji: false,
    })
    if (header) {
      return {
        nextIndex: cursor,
        calloutSegment: buildCalloutSegment(header, quoteLines.slice(firstContentIndex + 1)),
        rawBlock: "",
      }
    }
  }
  return {
    nextIndex: cursor,
    calloutSegment: null,
    rawBlock: lines.slice(startIndex, cursor).join("\n"),
  }
}

type SegmentLineStepResult = { nextIndex: number }

type SegmentConsumerContext = {
  lines: readonly string[]
  lineStarts: Int32Array
  codeBlockRanges: readonly MathSpanRange[]
  commentRanges: readonly MathSpanRange[]
  asideRanges: readonly MathSpanRange[]
  pendingDirectiveMetadata: PendingDirectiveMetadata | null
  flushAndPush: (segment: MarkdownSegment) => void
  markdownBuffer: string[]
}

const tryConsumeImageLine = (
  trimmed: string,
  index: number,
  ctx: SegmentConsumerContext
): SegmentLineStepResult | null => {
  const standaloneImage = parseStandaloneMarkdownImageLine(trimmed)
  if (!standaloneImage) return null
  ctx.flushAndPush({ type: "image", ...standaloneImage })
  return { nextIndex: index + 1 }
}

const tryConsumeColonBlockAt = (
  line: string,
  _trimmed: string,
  index: number,
  ctx: SegmentConsumerContext
): SegmentLineStepResult | null => {
  if (!line.startsWith(":::")) return null
  const open = parseOpeningDirectiveLine(line)
  if (!open) return null

  const customDirective = parseCustomDirectiveFromOpening(open)
  if (customDirective) {
    const { closedIndex, bodyLines } = collectTripleColonBody(
      ctx.lines,
      index + 1,
      ctx.lineStarts,
      ctx.codeBlockRanges,
      ctx.commentRanges,
      open.fenceLength
    )
    if (closedIndex >= 0) {
      const metadata =
        ctx.pendingDirectiveMetadata?.kind === customDirective.directive
          ? ctx.pendingDirectiveMetadata.attrs
          : {}
      ctx.flushAndPush(
        buildCustomDirectiveSegment(
          customDirective.directive,
          customDirective.rawUrl,
          customDirective.inlineTitle,
          bodyLines,
          metadata
        )
      )
      return { nextIndex: closedIndex + 1 }
    }
    ctx.markdownBuffer.push(line)
    return { nextIndex: index + 1 }
  }

  if (open.kind === "callout") {
    const { closedIndex, bodyLines } = collectTripleColonBody(
      ctx.lines,
      index + 1,
      ctx.lineStarts,
      ctx.codeBlockRanges,
      ctx.commentRanges,
      open.fenceLength
    )
    if (closedIndex >= 0) {
      const baseHeader = resolveDirectiveCalloutHeader(resolveCalloutDirectiveRawHeader(open))
      const hasQuotedTitle = open.quotedTitle !== null && open.quotedTitle.length > 0
      const header: ParsedCalloutHeader = hasQuotedTitle
        ? { ...baseHeader, title: open.quotedTitle!, explicitTitle: true }
        : baseHeader
      ctx.flushAndPush(buildCalloutSegment(header, bodyLines))
      return { nextIndex: closedIndex + 1 }
    }
    ctx.markdownBuffer.push(line)
    return { nextIndex: index + 1 }
  }

  if (open.kind === "toggle") {
    const title = (open.quotedTitle !== null ? open.quotedTitle : open.remainder).trim()
    const { closedIndex, bodyLines } = collectTripleColonBody(
      ctx.lines,
      index + 1,
      ctx.lineStarts,
      ctx.codeBlockRanges,
      ctx.commentRanges,
      open.fenceLength
    )
    if (closedIndex >= 0) {
      ctx.flushAndPush({
        type: "toggle",
        title,
        content: trimMarkdownPreservingCodeIndent(bodyLines.join("\n")),
      })
      return { nextIndex: closedIndex + 1 }
    }
    ctx.markdownBuffer.push(line)
    return { nextIndex: index + 1 }
  }

  return null
}

const tryConsumeFormulaBlockAt = (
  line: string,
  index: number,
  ctx: SegmentConsumerContext
): SegmentLineStepResult => {
  const formulaResult = tryParseFormulaBlock(
    ctx.lines,
    index,
    ctx.lineStarts,
    ctx.codeBlockRanges
  )
  if (formulaResult.closedIndex >= 0) {
    ctx.flushAndPush({ type: "formula", formula: formulaResult.formula })
    return { nextIndex: formulaResult.closedIndex + 1 }
  }
  ctx.markdownBuffer.push(line)
  return { nextIndex: index + 1 }
}

const tryConsumeBlockquoteAt = (index: number, ctx: SegmentConsumerContext): SegmentLineStepResult => {
  const quoteStep = consumeBlockquoteCalloutOrLines(ctx.lines, index)
  if (quoteStep.calloutSegment) ctx.flushAndPush(quoteStep.calloutSegment)
  else ctx.markdownBuffer.push(quoteStep.rawBlock)
  return { nextIndex: quoteStep.nextIndex }
}

const tryConsumeAsideAt = (
  index: number,
  ctx: SegmentConsumerContext
): SegmentLineStepResult | null => {
  const asideStep = tryParseAsideBlock(ctx.lines, index, ctx.lineStarts, ctx.asideRanges)
  if (!asideStep) return null
  if (asideStep.segment) ctx.flushAndPush(asideStep.segment)
  else ctx.markdownBuffer.push(asideStep.fallbackLines.join("\n"))
  return { nextIndex: asideStep.nextIndex }
}

const tryConsumeStructuredBlockAt = (
  index: number,
  ctx: SegmentConsumerContext
): SegmentLineStepResult | null => {
  const line = ctx.lines[index]!
  const trimmed = line.trim()
  const firstCode = trimmed.length > 0 ? trimmed.charCodeAt(0) : -1
  if (firstCode === 33) return tryConsumeImageLine(trimmed, index, ctx)
  if (firstCode === 58) return tryConsumeColonBlockAt(line, trimmed, index, ctx)
  if (isDedicatedFormulaFenceLine(line)) return tryConsumeFormulaBlockAt(line, index, ctx)
  if (firstCode === 62) return tryConsumeBlockquoteAt(index, ctx)
  if (firstCode === 60) return tryConsumeAsideAt(index, ctx)
  return null
}

export const parseMarkdownSegments = (content: string): MarkdownSegment[] => {
  const lines = content.split("\n")
  const { codeBlockRanges, commentRanges, listRanges, asideRanges } =
    parseCommonMarkBlockRanges(content)
  const lineStarts = new Int32Array(lines.length)
  let nextLineStart = 0
  for (let i = 0; i < lines.length; i += 1) {
    lineStarts[i] = nextLineStart
    nextLineStart += lines[i]!.length + 1
  }
  const segments: MarkdownSegment[] = []
  const markdownBuffer: string[] = []
  let pendingDirectiveMetadata: PendingDirectiveMetadata | null = null

  const flushMarkdown = () => {
    const text = trimMarkdownPreservingCodeIndent(markdownBuffer.join("\n"))
    if (text) segments.push({ type: "markdown", content: text })
    markdownBuffer.length = 0
  }

  const flushAndPush = (segment: MarkdownSegment) => {
    flushMarkdown()
    segments.push(segment)
  }

  const consumerCtx: SegmentConsumerContext = {
    lines,
    lineStarts,
    codeBlockRanges,
    commentRanges,
    asideRanges,
    pendingDirectiveMetadata: null,
    flushAndPush,
    markdownBuffer,
  }

  let index = 0
  while (index < lines.length) {
    const line = lines[index]!
    const lineStart = lineStarts[index]!
    const lineEnd = lineStart + Math.max(1, line.length)
    if (
      overlapsSortedRanges(codeBlockRanges, lineStart, lineEnd) ||
      hasCommonMarkCodeIndent(line) ||
      (LEADING_SPACE_OR_TAB_PATTERN.test(line) &&
        overlapsSortedRanges(listRanges, lineStart, lineEnd))
    ) {
      pendingDirectiveMetadata = null
      markdownBuffer.push(line)
      index += 1
      continue
    }
    const trimmed = line.trim()
    const firstCode = trimmed.length > 0 ? trimmed.charCodeAt(0) : -1

    const metadataComment = firstCode === 60 ? parseCardMetadataComment(trimmed) : null
    if (metadataComment) {
      pendingDirectiveMetadata = metadataComment
      index += 1
      continue
    }
    if (isLineStartInCommentRanges(commentRanges, line, lineStart)) {
      pendingDirectiveMetadata = null
      markdownBuffer.push(line)
      index += 1
      continue
    }

    consumerCtx.pendingDirectiveMetadata = pendingDirectiveMetadata
    const structuredStep = tryConsumeStructuredBlockAt(index, consumerCtx)
    pendingDirectiveMetadata = null
    if (structuredStep) {
      index = structuredStep.nextIndex
      continue
    }

    markdownBuffer.push(line)
    index += 1
  }

  flushMarkdown()
  return segments
}
