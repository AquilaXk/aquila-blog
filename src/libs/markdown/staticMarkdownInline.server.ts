/**
 * Inline HAST transforms (wikilinks, sibling-spanning {{color:...|...}}, ==highlight==,
 * and inline soft breaks / <br> tags) for build-time static post pre-rendering.
 */
import { resolveInlineColorValue } from "./inlineColor"
import {
  findDoubleBraceColorSpans,
  findRawBrTagSpans,
  findWikilinkSpans,
} from "./inlineTokenScanners"
import { resolveInternalWikilinkHref } from "./internalWikilinkResolver"

export type StaticHastNode = {
  type: string
  tagName?: string
  value?: string
  properties?: Record<string, unknown>
  children?: StaticHastNode[]
  data?: Record<string, unknown>
}

export const INLINE_SOFT_BREAK_PARENT_TAGS = new Set([
  "p",
  "span",
  "strong",
  "em",
  "del",
  "a",
  "td",
  "th",
  "li",
  "h1",
  "h2",
  "h3",
  "h4",
])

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

  const spans = findDoubleBraceColorSpans(combined, {
    trimTrailingContentWhitespace: false,
    allowEmptyContent: false,
  })
  if (spans.length === 0) return children

  const rehydrate = (fragment: string): StaticHastNode[] => {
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

  const output: StaticHastNode[] = []
  let cursor = 0
  for (const span of spans) {
    const resolvedColor = resolveInlineColorValue(span.colorToken)
    if (!resolvedColor) continue
    if (span.from > cursor) output.push(...rehydrate(combined.slice(cursor, span.from)))
    output.push({
      type: "element",
      tagName: "span",
      properties: {
        className: ["aq-inline-color"],
        style: `color:${resolvedColor}`,
        "data-aq-color": resolvedColor,
      },
      children: resolveSiblingDoubleBraceColors(rehydrate(span.content)),
    })
    cursor = span.to
  }
  if (cursor === 0) return children
  if (cursor < combined.length) output.push(...rehydrate(combined.slice(cursor)))
  return output
}

export const transformStaticInlineTextPatterns = (
  text: string,
  internalLinkTargets: Readonly<Record<string, string>> | undefined,
  allowSoftBreaks: boolean
): StaticHastNode[] => {
  const hasWiki = text.includes("[[")
  const hasColor = text.includes("{{color:")
  const hasMark = text.includes("==")
  if (!hasWiki && !hasColor && !hasMark) {
    return allowSoftBreaks ? splitTextWithSoftBreaksAndBrTags(text) : [{ type: "text", value: text }]
  }

  let working = text
  const tokens: Array<{ placeholder: string; node: StaticHastNode }> = []
  const stash = (node: StaticHastNode): string => {
    const placeholder = `\uE010AQTOK${tokens.length}\uE011`
    tokens.push({ placeholder, node })
    return placeholder
  }

  if (hasWiki) {
    const spans = findWikilinkSpans(working)
    if (spans.length > 0) {
      let out = ""
      let cursor = 0
      for (const span of spans) {
        if (span.from > cursor) out += working.slice(cursor, span.from)
        const label = (span.rawAlias || span.rawTarget.replace(/^#/, "")).trim() || span.rawTarget
        const fallbackHref = span.rawTarget.startsWith("#")
          ? `#${encodeURIComponent(span.rawTarget.slice(1).trim())}`
          : `/posts/${encodeURIComponent(span.rawTarget.trim())}`
        const resolved = resolveInternalWikilinkHref(span.rawTarget, fallbackHref, internalLinkTargets)
        out += stash({
          type: "element",
          tagName: "a",
          properties: {
            href: resolved.href,
            className: ["aq-wikilink"],
            "data-internal-link": resolved.href.startsWith("/posts/") ? "true" : undefined,
            "data-wikilink-resolved": resolved.isResolvedPost ? "true" : "false",
          },
          children: [{ type: "text", value: label }],
        })
        cursor = span.to
      }
      if (cursor < working.length) out += working.slice(cursor)
      working = out
    }
  }

  if (working.includes("{{color:")) {
    working = working.replace(
      /\{\{color:([a-zA-Z0-9#(),.\s-]+)\|([^}]+)\}\}/g,
      (full, rawColor: string, innerText: string) => {
        const resolvedColor = resolveInlineColorValue(rawColor)
        if (!resolvedColor) return full
        return stash({
          type: "element",
          tagName: "span",
          properties: {
            className: ["aq-inline-color"],
            style: `color:${resolvedColor}`,
            "data-aq-color": resolvedColor,
          },
          children: [{ type: "text", value: innerText }],
        })
      }
    )
  }

  if (working.includes("==")) {
    working = working.replace(/==([^=\n]+)==/g, (_, innerText: string) =>
      stash({
        type: "element",
        tagName: "mark",
        properties: { className: ["aq-inline-highlight"] },
        children: [{ type: "text", value: innerText }],
      })
    )
  }

  if (tokens.length === 0) {
    return allowSoftBreaks ? splitTextWithSoftBreaksAndBrTags(text) : [{ type: "text", value: text }]
  }

  const result: StaticHastNode[] = []
  let rest = working
  for (const token of tokens) {
    const idx = rest.indexOf(token.placeholder)
    if (idx < 0) continue
    if (idx > 0) {
      const before = rest.slice(0, idx)
      result.push(...(allowSoftBreaks ? splitTextWithSoftBreaksAndBrTags(before) : [{ type: "text", value: before }]))
    }
    result.push(token.node)
    rest = rest.slice(idx + token.placeholder.length)
  }
  if (rest) {
    result.push(...(allowSoftBreaks ? splitTextWithSoftBreaksAndBrTags(rest) : [{ type: "text", value: rest }]))
  }
  return result
}
