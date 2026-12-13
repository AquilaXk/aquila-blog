/**
 * Callout icon shapes, Korean default titles, and lightweight inline Markdown renderer
 * for callout and toggle titles (supporting `code`, **bold**, *italic*, ~~del~~, ==highlight==,
 * and safe links while keeping plain text for `aria-label`).
 */
import { translations } from "src/libs/language/translations"
import type { CalloutKind } from "./rendering"
import { normalizeSafeMarkdownLinkHref } from "./safeMarkdownUrl"
import type { StaticHastNode } from "./staticMarkdownInline.server"
import { escapeHtmlAttr, escapeHtmlText } from "./staticMarkdownShiki.server"

export const CALLOUT_TITLES_KO: Record<CalloutKind, string> = {
  summary: translations.ko.calloutTitleSummary,
  info: translations.ko.calloutTitleInfo,
  tip: translations.ko.calloutTitleTip,
  warning: translations.ko.calloutTitleWarning,
  danger: translations.ko.calloutTitleDanger,
  example: translations.ko.calloutTitleExample,
  outline: translations.ko.calloutTitleOutline,
  important: translations.ko.calloutTitleImportant,
  success: translations.ko.calloutTitleSuccess,
  question: translations.ko.calloutTitleQuestion,
  quote: translations.ko.calloutTitleQuote,
}

export type SvgShapeSpec =
  | { tag: "path"; d: string }
  | { tag: "circle"; cx: string; cy: string; r: string }

export const CALLOUT_ICON_SHAPES: Record<CalloutKind, readonly SvgShapeSpec[]> = {
  tip: [
    { tag: "path", d: "M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5" },
    { tag: "path", d: "M9 18h6" },
    { tag: "path", d: "M10 22h4" },
  ],
  danger: [
    { tag: "path", d: "M12 16h.01" },
    { tag: "path", d: "M12 8v4" },
    { tag: "path", d: "M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z" },
  ],
  warning: [
    { tag: "path", d: "m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3" },
    { tag: "path", d: "M12 9v4" },
    { tag: "path", d: "M12 17h.01" },
  ],
  example: [
    { tag: "circle", cx: "12", cy: "12", r: "10" },
    { tag: "path", d: "m9 12 2 2 4-4" },
  ],
  summary: [
    { tag: "path", d: "M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2 2 0 0 1 20 8v12a2 2 0 0 1-2 2z" },
    { tag: "path", d: "M14 2v5a1 1 0 0 0 1 1h5" },
    { tag: "path", d: "M10 9H8" },
    { tag: "path", d: "M16 13H8" },
    { tag: "path", d: "M16 17H8" },
  ],
  outline: [
    { tag: "path", d: "M3 5h.01" },
    { tag: "path", d: "M3 12h.01" },
    { tag: "path", d: "M3 19h.01" },
    { tag: "path", d: "M8 5h13" },
    { tag: "path", d: "M8 12h13" },
    { tag: "path", d: "M8 19h13" },
  ],
  info: [
    { tag: "circle", cx: "12", cy: "12", r: "10" },
    { tag: "path", d: "M12 16v-4" },
    { tag: "path", d: "M12 8h.01" },
  ],
  important: [
    { tag: "path", d: "M21 15a2 2 0 0 1-2 2H7l-4 4V5a2 2 0 0 1 2-2h14a2 2 0 0 1 2 2z" },
    { tag: "path", d: "M12 7v4" },
    { tag: "path", d: "M12 15h.01" },
  ],
  success: [
    { tag: "circle", cx: "12", cy: "12", r: "10" },
    { tag: "path", d: "m9 12 2 2 4-4" },
  ],
  question: [
    { tag: "circle", cx: "12", cy: "12", r: "10" },
    { tag: "path", d: "M9.09 9a3 3 0 0 1 5.83 1c0 2-3 3-3 3" },
    { tag: "path", d: "M12 17h.01" },
  ],
  quote: [
    { tag: "path", d: "M16 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" },
    { tag: "path", d: "M5 3a2 2 0 0 0-2 2v6a2 2 0 0 0 2 2 1 1 0 0 1 1 1v1a2 2 0 0 1-2 2 1 1 0 0 0-1 1v2a1 1 0 0 0 1 1 6 6 0 0 0 6-6V5a2 2 0 0 0-2-2z" },
  ],
}

const INLINE_TITLE_TOKEN_RE =
  /`([^`\n]+)`|\*\*([^*\n]+)\*\*|__([^_\n]+)__|~~([^~\n]+)~~|==([^=\n]+)==|\*([^*\n]+)\*|(?<![A-Za-z0-9_])_([^_\n]+)_(?![A-Za-z0-9_])|\[([^\]\n]+)\]\(([^)\s]+)\)/g

export const renderInlineTitleToHast = (rawTitle: string): StaticHastNode[] => {
  if (!rawTitle) return []
  const nodes: StaticHastNode[] = []
  let cursor = 0
  INLINE_TITLE_TOKEN_RE.lastIndex = 0
  let match: RegExpExecArray | null
  while ((match = INLINE_TITLE_TOKEN_RE.exec(rawTitle)) !== null) {
    if (match.index > cursor) {
      nodes.push({ type: "text", value: rawTitle.slice(cursor, match.index) })
    }
    if (match[1] !== undefined) {
      nodes.push({ type: "element", tagName: "code", properties: {}, children: [{ type: "text", value: match[1] }] })
    } else if (match[2] !== undefined || match[3] !== undefined) {
      nodes.push({ type: "element", tagName: "strong", properties: {}, children: [{ type: "text", value: (match[2] ?? match[3])! }] })
    } else if (match[4] !== undefined) {
      nodes.push({ type: "element", tagName: "del", properties: {}, children: [{ type: "text", value: match[4] }] })
    } else if (match[5] !== undefined) {
      nodes.push({
        type: "element",
        tagName: "mark",
        properties: { className: ["aq-inline-highlight"] },
        children: [{ type: "text", value: match[5] }],
      })
    } else if (match[6] !== undefined || match[7] !== undefined) {
      nodes.push({ type: "element", tagName: "em", properties: {}, children: [{ type: "text", value: (match[6] ?? match[7])! }] })
    } else if (match[8] !== undefined && match[9] !== undefined) {
      const safeHref = normalizeSafeMarkdownLinkHref(match[9])
      if (safeHref) {
        const isExternal = /^https?:\/\//i.test(safeHref)
        nodes.push({
          type: "element",
          tagName: "a",
          properties: {
            href: safeHref,
            ...(isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {}),
          },
          children: [{ type: "text", value: match[8] }],
        })
      } else {
        nodes.push({ type: "text", value: match[8] })
      }
    }
    cursor = match.index + match[0].length
  }
  if (cursor < rawTitle.length) {
    nodes.push({ type: "text", value: rawTitle.slice(cursor) })
  }
  return nodes.length > 0 ? nodes : [{ type: "text", value: rawTitle }]
}

export const renderInlineTitleToHtml = (rawTitle: string): string => {
  const nodes = renderInlineTitleToHast(rawTitle)
  return nodes
    .map((node) => {
      if (node.type === "text") return escapeHtmlText(node.value || "")
      const tag = node.tagName || "span"
      const inner = (node.children || []).map((c) => escapeHtmlText(c.value || "")).join("")
      if (tag === "mark") return `<mark class="aq-inline-highlight">${inner}</mark>`
      if (tag === "a") {
        const href = typeof node.properties?.href === "string" ? node.properties.href : ""
        const target = node.properties?.target ? ' target="_blank" rel="noopener noreferrer"' : ""
        return `<a href="${escapeHtmlAttr(href)}"${target}>${inner}</a>`
      }
      return `<${tag}>${inner}</${tag}>`
    })
    .join("")
}

export const stripInlineTitleMarkdown = (rawTitle: string): string => {
  INLINE_TITLE_TOKEN_RE.lastIndex = 0
  return rawTitle.replace(
    INLINE_TITLE_TOKEN_RE,
    (_, code, boldStar, boldUnder, del, mark, emStar, emUnder, linkLabel) =>
      code ?? boldStar ?? boldUnder ?? del ?? mark ?? emStar ?? emUnder ?? linkLabel ?? ""
  )
}
