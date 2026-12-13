/**
 * Inline HAST transforms (sibling-spanning {{color:...|...}}, ==highlight==,
 * [[wikilinks]], inline soft breaks / <br> tags, and protected escape restoration)
 * for build-time static post pre-rendering.
 */
import { resolveInlineColorValue } from "./inlineColor"
import { findMarkdownHighlightSpans } from "./inlineHighlightModel"
import {
  DEFAULT_PROTECTED_INLINE_SENTINELS,
  hasProtectedInlineSentinel,
  restoreProtectedInlineText,
  type ProtectedInlineSentinels,
} from "./inlineMathGuardModel"
import {
  findDoubleBraceColorSpans,
  findRawBrTagSpans,
  findWikilinkSpans,
} from "./inlineTokenScanners"
import { resolveInternalWikilinkHref } from "./internalWikilinkResolver"
import { slugifyMarkdownHeading } from "./markdownDocumentInsights"
import { normalizeSafeRelativeMarkdownPath } from "./safeMarkdownUrl"

export type StaticHastNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: StaticHastNode[]
  data?: Record<string, unknown>
  position?: {
    start?: { offset?: number }
    end?: { offset?: number }
  }
}

export const INLINE_SOFT_BREAK_PARENT_TAGS = new Set([
  "p",
  "span",
  "strong",
  "em",
  "del",
  "mark",
  "a",
  "td",
  "th",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
])

const isCodeElement = (node: StaticHastNode): boolean =>
  node.type === "element" && (node.tagName === "code" || node.tagName === "pre")

const serializeNodesWithSlots = (
  children: readonly StaticHastNode[]
): { combined: string; elementSlots: StaticHastNode[] } => {
  const elementSlots: StaticHastNode[] = []
  let combined = ""
  for (const child of children) {
    if (child.type === "text" && typeof child.value === "string") {
      combined += child.value
    } else {
      const idx = elementSlots.length
      elementSlots.push(child)
      combined += `\uE030${idx}\uE031`
    }
  }
  return { combined, elementSlots }
}

const rehydrateFragment = (fragment: string, elementSlots: readonly StaticHastNode[]): StaticHastNode[] => {
  const out: StaticHastNode[] = []
  const re = /\uE030(\d+)\uE031/g
  let cursor = 0
  let m: RegExpExecArray | null
  while ((m = re.exec(fragment)) !== null) {
    if (m.index > cursor) out.push({ type: "text", value: fragment.slice(cursor, m.index) })
    const slot = elementSlots[Number(m[1])]
    if (slot) out.push(slot)
    cursor = m.index + m[0].length
  }
  if (cursor < fragment.length) out.push({ type: "text", value: fragment.slice(cursor) })
  return out
}

export const splitTextWithSoftBreaksAndBrTags = (text: string): StaticHastNode[] => {
  if (!text.includes("\n") && !text.includes("<")) {
    return [{ type: "text", value: text }]
  }
  const brSpans = findRawBrTagSpans(text)
  const pieces: string[] = []
  if (brSpans.length > 0) {
    let cursor = 0
    for (const span of brSpans) {
      if (span.from > cursor) pieces.push(text.slice(cursor, span.from))
      pieces.push("\n")
      cursor = span.to
    }
    if (cursor < text.length) pieces.push(text.slice(cursor))
  } else {
    pieces.push(text)
  }
  const joined = pieces.join("")
  if (!joined.includes("\n")) return [{ type: "text", value: joined }]
  const lines = joined.split("\n")
  const out: StaticHastNode[] = []
  for (let i = 0; i < lines.length; i += 1) {
    if (lines[i]) out.push({ type: "text", value: lines[i]! })
    if (i < lines.length - 1) out.push({ type: "element", tagName: "br", properties: {}, children: [] })
  }
  return out
}

export const resolveSiblingDoubleBraceColors = (children: StaticHastNode[]): StaticHastNode[] => {
  let hasOpenBrace = false
  for (const child of children) {
    if (child.type === "text" && typeof child.value === "string" && child.value.includes("{{")) {
      hasOpenBrace = true
      break
    }
  }
  if (!hasOpenBrace) return children

  const { combined, elementSlots } = serializeNodesWithSlots(children)
  const spans = findDoubleBraceColorSpans(combined, {
    trimTrailingContentWhitespace: false,
    allowEmptyContent: false,
  })
  if (spans.length === 0) return children

  const output: StaticHastNode[] = []
  let cursor = 0
  for (const span of spans) {
    const resolvedColor = resolveInlineColorValue(span.colorToken)
    if (!resolvedColor) continue
    if (span.from > cursor) output.push(...rehydrateFragment(combined.slice(cursor, span.from), elementSlots))
    output.push({
      type: "element",
      tagName: "span",
      properties: {
        className: ["aq-inline-color"],
        style: `color:${resolvedColor}`,
        "data-aq-color": resolvedColor,
      },
      children: resolveSiblingDoubleBraceColors(rehydrateFragment(span.content, elementSlots)),
    })
    cursor = span.to
  }
  if (cursor === 0) return children
  if (cursor < combined.length) output.push(...rehydrateFragment(combined.slice(cursor), elementSlots))
  return output
}

const resolveHighlightsInDirectNodes = (children: StaticHastNode[]): StaticHastNode[] => {
  let hasMark = false
  for (const child of children) {
    if (child.type === "text" && typeof child.value === "string" && child.value.includes("==")) {
      hasMark = true
      break
    }
  }
  if (!hasMark) return children

  const { combined, elementSlots } = serializeNodesWithSlots(children)
  const spans = findMarkdownHighlightSpans(combined)
  if (spans.length === 0) return children

  const output: StaticHastNode[] = []
  let cursor = 0
  for (const span of spans) {
    if (span.from > cursor) {
      output.push(...rehydrateFragment(combined.slice(cursor, span.from), elementSlots))
    }
    output.push({
      type: "element",
      tagName: "mark",
      properties: { className: ["aq-inline-highlight"] },
      children: resolveHighlightsInDirectNodes(
        rehydrateFragment(combined.slice(span.contentFrom, span.contentTo), elementSlots)
      ),
    })
    cursor = span.to
  }
  if (cursor === 0) return children
  if (cursor < combined.length) {
    output.push(...rehydrateFragment(combined.slice(cursor), elementSlots))
  }
  return output
}

const resolveSiblingHighlights = (
  children: StaticHastNode[],
  recurseIntoExistingElements = false
): StaticHastNode[] => {
  const transformedSelf = resolveHighlightsInDirectNodes(children)
  if (!recurseIntoExistingElements) {
    return transformedSelf.map((child) => {
      if (
        child.type === "element" &&
        child.tagName === "span" &&
        Array.isArray(child.properties?.className) &&
        (child.properties.className as string[]).includes("aq-inline-color") &&
        Array.isArray(child.children)
      ) {
        return { ...child, children: resolveSiblingHighlights(child.children, false) }
      }
      return child
    })
  }
  return transformedSelf.map((child) => {
    if (child.type === "element" && !isCodeElement(child) && Array.isArray(child.children)) {
      return { ...child, children: resolveSiblingHighlights(child.children, true) }
    }
    return child
  })
}

const resolveWikilinkFallback = (
  rawTarget: string,
  rawAlias: string | undefined,
  sentinels: ProtectedInlineSentinels
): { href: string; label: string } | null => {
  const target = restoreProtectedInlineText(rawTarget, sentinels).trim()
  if (!target) return null
  const alias = restoreProtectedInlineText(rawAlias ?? "", sentinels).trim()
  const fallbackLabel = target.startsWith("#") ? target.slice(1) : target
  const label = (alias || fallbackLabel).trim()
  if (!label) return null

  if (target.startsWith("#")) {
    return { href: `#${slugifyMarkdownHeading(target.slice(1))}`, label }
  }
  const safePath = target.startsWith("/") ? normalizeSafeRelativeMarkdownPath(target) : ""
  if (safePath) return { href: safePath, label }
  return { href: `/?q=${encodeURIComponent(target)}`, label }
}

const resolveWikilinksInNodes = (
  children: StaticHastNode[],
  internalLinkTargets: Readonly<Record<string, string>> | undefined,
  sentinels: ProtectedInlineSentinels
): StaticHastNode[] => {
  const output: StaticHastNode[] = []
  for (const child of children) {
    if (child.type === "text" && typeof child.value === "string" && child.value.includes("[[")) {
      const spans = findWikilinkSpans(child.value)
      if (spans.length === 0) {
        output.push(child)
        continue
      }
      let cursor = 0
      for (const span of spans) {
        const fallback = resolveWikilinkFallback(span.rawTarget, span.rawAlias, sentinels)
        if (!fallback) continue
        if (span.from > cursor) {
          output.push({ type: "text", value: child.value.slice(cursor, span.from) })
        }
        const resolved = resolveInternalWikilinkHref(
          span.rawTarget,
          fallback.href,
          internalLinkTargets
        )
        output.push({
          type: "element",
          tagName: "a",
          properties: {
            href: resolved.href,
            className: ["aq-wikilink"],
            ...(resolved.href.startsWith("/posts/") ? { "data-internal-link": "true" } : {}),
            "data-wikilink-resolved": resolved.isResolvedPost ? "true" : "false",
          },
          children: [{ type: "text", value: fallback.label }],
        })
        cursor = span.to
      }
      if (cursor === 0) {
        output.push(child)
      } else if (cursor < child.value.length) {
        output.push({ type: "text", value: child.value.slice(cursor) })
      }
      continue
    }

    if (
      child.type === "element" &&
      !isCodeElement(child) &&
      child.tagName !== "a" &&
      Array.isArray(child.children)
    ) {
      output.push({
        ...child,
        children: resolveWikilinksInNodes(child.children, internalLinkTargets, sentinels),
      })
      continue
    }

    output.push(child)
  }
  return output
}

const BLOCK_SIBLING_TAGS = new Set([
  "p",
  "ul",
  "ol",
  "li",
  "div",
  "blockquote",
  "pre",
  "table",
  "aside",
  "details",
  "figure",
  "hr",
  "br",
  "h1",
  "h2",
  "h3",
  "h4",
  "h5",
  "h6",
])

const isInlineSiblingNode = (node: StaticHastNode | undefined): boolean => {
  if (!node) return false
  if (node.type === "text") return true
  if (node.type === "element") {
    const tag = (node.tagName || "").toLowerCase()
    return tag.length > 0 && !BLOCK_SIBLING_TAGS.has(tag)
  }
  return false
}

const applySoftBreaksToDirectNodes = (
  children: StaticHastNode[],
  allowSoftBreaks: boolean
): StaticHastNode[] => {
  const output: StaticHastNode[] = []
  for (let i = 0; i < children.length; i += 1) {
    const child = children[i]!
    if (child.type === "text" && typeof child.value === "string") {
      const textVal = child.value
      const hasInlineSoftBreakOnly =
        textVal.includes("\n") &&
        isInlineSiblingNode(children[i - 1]) &&
        isInlineSiblingNode(children[i + 1])
      if (allowSoftBreaks && (textVal.trim().length > 0 || hasInlineSoftBreakOnly)) {
        output.push(...splitTextWithSoftBreaksAndBrTags(textVal))
      } else {
        output.push(child)
      }
      continue
    }

    if (
      child.type === "element" &&
      (child.tagName === "span" || child.tagName === "mark") &&
      Array.isArray(child.properties?.className) &&
      ((child.properties.className as string[]).includes("aq-inline-color") ||
        (child.properties.className as string[]).includes("aq-inline-highlight")) &&
      Array.isArray(child.children)
    ) {
      output.push({
        ...child,
        children: applySoftBreaksToDirectNodes(child.children, allowSoftBreaks),
      })
      continue
    }

    output.push(child)
  }
  return output
}

/**
 * Restores protected escape sentinels (`\=`, `\<`, `\[`, `\]`, etc.) across the
 * finalized HAST tree after all inline syntax transforms have completed.
 */
export const restoreProtectedSentinelsInTree = (
  node: StaticHastNode,
  sentinels: ProtectedInlineSentinels = DEFAULT_PROTECTED_INLINE_SENTINELS
): void => {
  if (!Array.isArray(node.children)) return
  for (const child of node.children) {
    if (
      child.type === "text" &&
      typeof child.value === "string" &&
      hasProtectedInlineSentinel(child.value, sentinels)
    ) {
      child.value = restoreProtectedInlineText(child.value, sentinels)
    } else if (child.type === "element" && !isCodeElement(child)) {
      restoreProtectedSentinelsInTree(child, sentinels)
    }
  }
}

/**
 * Applies order-independent, nesting-safe inline transforms across sibling HAST nodes:
 * 1. `{{color:...|...}}` (sibling-spanning & nested)
 * 2. `==highlight==` (sibling-spanning & nested)
 * 3. `[[wikilink]]` (resolved internal post, heading slug, or `/?q=...` fallback)
 * 4. Soft breaks / `<br>` tags.
 * Protected escape sentinels are restored in a final tree pass via `restoreProtectedSentinelsInTree`.
 */
export const transformStaticInlineChildren = (
  children: StaticHastNode[],
  internalLinkTargets: Readonly<Record<string, string>> | undefined,
  allowSoftBreaks: boolean,
  sentinels: ProtectedInlineSentinels = DEFAULT_PROTECTED_INLINE_SENTINELS
): StaticHastNode[] => {
  const afterColors = resolveSiblingDoubleBraceColors(children)
  const afterHighlights = resolveSiblingHighlights(afterColors, false)
  const afterWikilinks = resolveWikilinksInNodes(afterHighlights, internalLinkTargets, sentinels)
  return applySoftBreaksToDirectNodes(afterWikilinks, allowSoftBreaks)
}

export const transformStaticInlineTextPatterns = (
  text: string,
  internalLinkTargets: Readonly<Record<string, string>> | undefined,
  allowSoftBreaks: boolean,
  sentinels: ProtectedInlineSentinels = DEFAULT_PROTECTED_INLINE_SENTINELS
): StaticHastNode[] => {
  const root: StaticHastNode = {
    type: "root",
    children: transformStaticInlineChildren(
      [{ type: "text", value: text }],
      internalLinkTargets,
      allowSoftBreaks,
      sentinels
    ),
  }
  restoreProtectedSentinelsInTree(root, sentinels)
  return root.children ?? []
}
