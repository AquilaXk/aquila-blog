import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import remarkParse from "remark-parse"
import { hashString } from "src/libs/markdown/renderingCodeModel"
import type { MarkdownSegment } from "src/libs/markdown/renderingTypes"
import { unified } from "unified"

type MarkdownAstNode = {
  type: string
  identifier?: string
  children?: MarkdownAstNode[]
  position?: { start: { offset?: number }; end: { offset?: number } }
}

type MarkdownCapableSegment = Extract<MarkdownSegment, { content: string }>
type ParsedSegment = { index: number; segment: MarkdownCapableSegment; tree: MarkdownAstNode }
type DefinitionRecord = { node: MarkdownAstNode; raw: string; blockquoteDepth: number; segmentIndex: number }
type ReferenceRecord = { segmentIndex: number; node: MarkdownAstNode }
type CombinedSegmentRange = { segmentIndex: number; start: number; end: number }
type SourcePatch = { start: number; end: number; replacement: string }

export type MarkdownFootnote = Readonly<{
  identifier: string
  number: number
  content: string
  targetId: string
  referenceIds: readonly string[]
}>

export type DocumentFootnoteModel = Readonly<{
  footnotes: readonly MarkdownFootnote[]
  marker: string
  segments: MarkdownSegment[]
}>

const footnoteTargetId = (number: number) => `aq-footnote-${number}`
const footnoteReferenceId = (number: number, occurrence: number) => `aq-footnote-ref-${number}-${occurrence}`
const combinedSegmentBoundary = "\n\n---\n\n"
const FOOTNOTE_LABEL_PREFIX_RE = /^[ \t]{0,3}\[\^[^\]\r\n]+\]:[ \t]*/

const MARKDOWN_AST_PARSER = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .freeze()

const parseMarkdownAst = (markdown: string) =>
  MARKDOWN_AST_PARSER.parse(markdown) as MarkdownAstNode

const getOffsets = (node: MarkdownAstNode) => {
  const start = node.position?.start.offset
  const end = node.position?.end.offset
  return typeof start === "number" && typeof end === "number" ? { start, end } : null
}

const isMarkdownCapableSegment = (segment: MarkdownSegment): segment is MarkdownCapableSegment =>
  segment.type === "markdown" || segment.type === "toggle" || segment.type === "callout"

const visitNodes = (
  node: MarkdownAstNode,
  callback: (candidate: MarkdownAstNode, blockquoteDepth: number) => void,
  blockquoteDepth = 0
) => {
  callback(node, blockquoteDepth)
  const nextDepth = node.type === "blockquote" ? blockquoteDepth + 1 : blockquoteDepth
  node.children?.forEach((child) => visitNodes(child, callback, nextDepth))
}

const visitRootVisibleNodes = (node: MarkdownAstNode, callback: (candidate: MarkdownAstNode) => void) => {
  callback(node)
  if (node.type === "footnoteDefinition") return
  node.children?.forEach((child) => visitRootVisibleNodes(child, callback))
}

const applySourcePatches = (markdown: string, patches: SourcePatch[]): string => {
  if (patches.length === 0) return markdown
  patches.sort((left, right) => left.start - right.start || right.end - left.end)
  const chunks: string[] = []
  let cursor = 0
  for (let i = 0; i < patches.length; i += 1) {
    const patch = patches[i]!
    if (patch.start < cursor) {
      if (patch.end > cursor) cursor = patch.end
      continue
    }
    if (patch.start > cursor) {
      chunks.push(markdown.slice(cursor, patch.start))
    }
    if (patch.replacement.length > 0) {
      chunks.push(patch.replacement)
    }
    cursor = patch.end
  }
  if (cursor < markdown.length) {
    chunks.push(markdown.slice(cursor))
  }
  return chunks.join("")
}

type StripBlockquoteResult = {
  text: string
  column: number
}

const stripOneBlockquotePrefix = (line: string, startColumn = 0): StripBlockquoteResult => {
  let index = 0
  let indentSpaces = 0
  let column = startColumn
  while (index < line.length && indentSpaces < 3) {
    const code = line.charCodeAt(index)
    if (code === 32) {
      indentSpaces += 1
      column += 1
      index += 1
    } else {
      break
    }
  }
  if (index >= line.length || line.charCodeAt(index) !== 62) {
    return { text: line, column: startColumn }
  }
  index += 1
  column += 1
  if (index < line.length) {
    const nextCode = line.charCodeAt(index)
    if (nextCode === 32) {
      index += 1
      column += 1
    } else if (nextCode === 9) {
      const tabWidth = 4 - (column & 3)
      const remaining = tabWidth - 1
      column += 1
      return {
        text: (remaining > 0 ? " ".repeat(remaining) : "") + line.slice(index + 1),
        column,
      }
    }
  }
  return { text: line.slice(index), column }
}

const stripAncestorBlockquotes = (line: string, blockquoteDepth: number): StripBlockquoteResult => {
  let current: StripBlockquoteResult = { text: line, column: 0 }
  for (let depth = 0; depth < blockquoteDepth; depth += 1) {
    const next = stripOneBlockquotePrefix(current.text, current.column)
    if (next.text === current.text && next.column === current.column) break
    current = next
  }
  return current
}

const stripAncestorBlockquotesFromDefinitionRaw = (raw: string, blockquoteDepth: number): string => {
  if (blockquoteDepth <= 0) return raw
  const normalized = raw.replace(/\r\n?/g, "\n")
  const lines = normalized.split("\n")
  return [
    lines[0] ?? "",
    ...lines.slice(1).map((line) => stripAncestorBlockquotes(line, blockquoteDepth).text),
  ].join("\n")
}

const dedentContinuationLine = (line: string, startColumn = 0): string => {
  let index = 0
  let removed = 0
  let column = startColumn
  while (index < line.length && removed < 4) {
    const code = line.charCodeAt(index)
    if (code === 32) {
      removed += 1
      column += 1
      index += 1
    } else if (code === 9) {
      const tabAdvance = 4 - (column & 3)
      if (removed + tabAdvance > 4) {
        return " ".repeat(removed + tabAdvance - 4) + line.slice(index + 1)
      }
      removed += tabAdvance
      column += tabAdvance
      index += 1
    } else {
      break
    }
  }
  return line.slice(index)
}

const extractFootnoteDefinitionBody = (raw: string, blockquoteDepth = 0): string => {
  const normalized = raw.replace(/\r\n?/g, "\n")
  const lines = normalized.split("\n")
  const firstLine = (lines[0] ?? "").replace(FOOTNOTE_LABEL_PREFIX_RE, "")
  const restLines = lines.slice(1).map((line) => {
    const stripped = stripAncestorBlockquotes(line, blockquoteDepth)
    return dedentContinuationLine(stripped.text, stripped.column)
  })
  const bodyLines = [firstLine, ...restLines]
  let start = 0
  while (start < bodyLines.length && bodyLines[start]!.trim() === "") {
    start += 1
  }
  let end = bodyLines.length
  while (end > start && bodyLines[end - 1]!.trim() === "") {
    end -= 1
  }
  if (start >= end) return ""
  const trimmed = bodyLines.slice(start, end)
  trimmed[trimmed.length - 1] = trimmed[trimmed.length - 1]!.trimEnd()
  return trimmed.join("\n")
}

const collectReferencedDefinitionIdentifiers = (definition: MarkdownAstNode) => {
  const identifiers = new Set<string>()
  visitNodes(definition, (node) => {
    if (node.type === "linkReference" && node.identifier) {
      identifiers.add(node.identifier)
    }
  })
  return identifiers
}

const appendReferencedDefinitions = (
  content: string,
  definition: MarkdownAstNode,
  ordinaryDefinitions: ReadonlyMap<string, DefinitionRecord>
) => {
  const supportingDefinitions = [...collectReferencedDefinitionIdentifiers(definition)]
    .map((identifier) => ordinaryDefinitions.get(identifier)?.raw.trim() || "")
    .filter(Boolean)
  return [content, ...supportingDefinitions].filter(Boolean).join("\n\n")
}

const buildCombinedSource = (parsedSegments: ParsedSegment[]) => {
  const ranges: CombinedSegmentRange[] = []
  let combinedSource = ""
  parsedSegments.forEach((parsed, index) => {
    if (index > 0) combinedSource += combinedSegmentBoundary
    const start = combinedSource.length
    combinedSource += parsed.segment.content
    ranges.push({ segmentIndex: parsed.index, start, end: combinedSource.length })
  })
  return { combinedSource, ranges }
}

const FOOTNOTE_DEFINITION_PATTERN = /\[\^[^\]\r\n]+\]:/

export const createDocumentFootnoteModel = ({
  source,
  segments,
}: {
  source: string
  segments: MarkdownSegment[]
}): DocumentFootnoteModel => {
  const buildUnchangedResult = (markerValue: string): DocumentFootnoteModel =>
    Object.freeze({
      footnotes: Object.freeze([]),
      marker: markerValue,
      segments: segments.map((segment) =>
        isMarkdownCapableSegment(segment) ? { ...segment } : segment
      ),
    })

  if (!source.includes("[^") || !FOOTNOTE_DEFINITION_PATTERN.test(source)) {
    return buildUnchangedResult(`aq-footnote:${source.length}:0`)
  }

  const scopeId = hashString(source)
  const marker = `aq-footnote:${source.length}:${scopeId}`

  const parsedSegments: ParsedSegment[] = segments.flatMap((segment, index) => {
    if (!isMarkdownCapableSegment(segment)) return []
    const { content } = segment
    if (!content.includes("[^")) return []
    return [{ index, segment, tree: parseMarkdownAst(content) }]
  })
  const footnoteDefinitions = new Map<string, DefinitionRecord>()
  const ordinaryDefinitions = new Map<string, DefinitionRecord>()
  const references: ReferenceRecord[] = []

  for (const parsed of parsedSegments) {
    visitNodes(parsed.tree, (node, blockquoteDepth) => {
      if (node.type === "footnoteDefinition" && node.identifier && !footnoteDefinitions.has(node.identifier)) {
        const offsets = getOffsets(node)
        const raw = offsets ? parsed.segment.content.slice(offsets.start, offsets.end) : ""
        footnoteDefinitions.set(node.identifier, {
          node,
          raw,
          blockquoteDepth,
          segmentIndex: parsed.index,
        })
      }
      if (node.type === "definition" && node.identifier && !ordinaryDefinitions.has(node.identifier)) {
        const offsets = getOffsets(node)
        const raw = offsets
          ? stripAncestorBlockquotesFromDefinitionRaw(
              parsed.segment.content.slice(offsets.start, offsets.end),
              blockquoteDepth
            ).trim()
          : ""
        ordinaryDefinitions.set(node.identifier, {
          node,
          raw,
          blockquoteDepth,
          segmentIndex: parsed.index,
        })
      }
    })
  }

  if (footnoteDefinitions.size === 0) {
    return buildUnchangedResult(marker)
  }

  const parsedIndices = new Set(parsedSegments.map((item) => item.index))
  segments.forEach((segment, index) => {
    if (parsedIndices.has(index) || !isMarkdownCapableSegment(segment)) return
    const { content } = segment
    if (!content.includes("]:")) return
    visitNodes(parseMarkdownAst(content), (node, blockquoteDepth) => {
      if (node.type === "definition" && node.identifier && !ordinaryDefinitions.has(node.identifier)) {
        const offsets = getOffsets(node)
        const raw = offsets
          ? stripAncestorBlockquotesFromDefinitionRaw(
              content.slice(offsets.start, offsets.end),
              blockquoteDepth
            ).trim()
          : ""
        ordinaryDefinitions.set(node.identifier, {
          node,
          raw,
          blockquoteDepth,
          segmentIndex: index,
        })
      }
    })
  })
  if (ordinaryDefinitions.size > 0) {
    for (const [identifier, record] of footnoteDefinitions.entries()) {
      const otherSegmentDefs: string[] = []
      for (const def of ordinaryDefinitions.values()) {
        if (def.segmentIndex !== record.segmentIndex && def.raw) {
          otherSegmentDefs.push(def.raw)
        }
      }
      if (otherSegmentDefs.length === 0) continue
      const sourceText = stripAncestorBlockquotesFromDefinitionRaw(record.raw, record.blockquoteDepth)
      if (!sourceText) continue
      const reparsed = parseMarkdownAst(`${sourceText}\n\n${otherSegmentDefs.join("\n\n")}`)
      visitNodes(reparsed, (node) => {
        if (node.type === "footnoteDefinition" && node.identifier === identifier) {
          footnoteDefinitions.set(identifier, {
            node,
            raw: record.raw,
            blockquoteDepth: record.blockquoteDepth,
            segmentIndex: record.segmentIndex,
          })
        }
      })
    }
  }

  const { combinedSource, ranges } = buildCombinedSource(parsedSegments)
  const combinedTree =
    parsedSegments.length === 1 ? parsedSegments[0].tree : parseMarkdownAst(combinedSource)
  let rangeCursor = 0
  visitRootVisibleNodes(combinedTree, (node) => {
    if (node.type !== "footnoteReference" || !node.identifier) return
    const offsets = getOffsets(node)
    if (!offsets) return
    while (rangeCursor < ranges.length && offsets.start >= ranges[rangeCursor].end) rangeCursor += 1
    const range = ranges[rangeCursor]
    if (!range || offsets.start < range.start || offsets.end > range.end) return
    references.push({
      segmentIndex: range.segmentIndex,
      node: {
        ...node,
        position: {
          start: { offset: offsets.start - range.start },
          end: { offset: offsets.end - range.start },
        },
      },
    })
  })

  const patchesBySegment = new Map<number, SourcePatch[]>()
  const addPatch = (segmentIndex: number, patch: SourcePatch) => {
    const patches = patchesBySegment.get(segmentIndex) || []
    patches.push(patch)
    patchesBySegment.set(segmentIndex, patches)
  }
  for (const parsed of parsedSegments) {
    visitNodes(parsed.tree, (node) => {
      if (node.type !== "footnoteDefinition") return
      const offsets = getOffsets(node)
      if (offsets) addPatch(parsed.index, { ...offsets, replacement: "" })
    })
  }

  const footnotes: Array<{
    identifier: string
    number: number
    content: string
    targetId: string
    referenceIds: string[]
  }> = []
  const footnotesByIdentifier = new Map<string, (typeof footnotes)[number]>()
  const referenceOccurrences = new Map<string, number>()

  for (const reference of references) {
    const identifier = reference.node.identifier
    const definition = identifier ? footnoteDefinitions.get(identifier) : undefined
    const offsets = getOffsets(reference.node)
    if (!identifier || !definition || !offsets) continue

    let footnote = footnotesByIdentifier.get(identifier)
    if (!footnote) {
      footnote = {
        identifier,
        number: footnotes.length + 1,
        content: appendReferencedDefinitions(
          extractFootnoteDefinitionBody(definition.raw, definition.blockquoteDepth),
          definition.node,
          ordinaryDefinitions
        ),
        targetId: footnoteTargetId(footnotes.length + 1),
        referenceIds: [],
      }
      footnotesByIdentifier.set(identifier, footnote)
      footnotes.push(footnote)
    }

    const occurrence = (referenceOccurrences.get(identifier) || 0) + 1
    referenceOccurrences.set(identifier, occurrence)
    const referenceId = footnoteReferenceId(footnote.number, occurrence)
    footnote.referenceIds.push(referenceId)
    addPatch(reference.segmentIndex, {
      ...offsets,
      replacement: `[${footnote.number}](#${footnote.targetId} "${marker}:${referenceId}")`,
    })
  }

  const transformedSegments = segments.map((segment, index) => {
    if (!isMarkdownCapableSegment(segment)) return segment
    const patches = patchesBySegment.get(index)
    if (!patches || patches.length === 0) return { ...segment }
    return { ...segment, content: applySourcePatches(segment.content, patches) }
  })
  const immutableFootnotes = Object.freeze(
    footnotes.map((footnote) => Object.freeze({ ...footnote, referenceIds: Object.freeze([...footnote.referenceIds]) }))
  )

  return Object.freeze({ footnotes: immutableFootnotes, marker, segments: transformedSegments })
}
