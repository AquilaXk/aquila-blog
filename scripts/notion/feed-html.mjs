/**
 * Canonical unified/remark/rehype Markdown -> safe RSS/JSON Feed HTML converter.
 * Reuses the repository's unified + remark-gfm + remark-rehype pipeline
 * while handling Aquila directives (callout, toggle, bookmark, file, embed),
 * inline colors, ==highlights==, [[wikilinks]], and fail-closed URL sanitization.
 */
import {
  escapeXmlText as escapeHtml,
  isCodeFenceClosing,
  parseCodeFenceOpening,
} from "../../packages/shared-utils/src/index.mjs"
import {
  CALLOUT_KIND_TO_LABEL_KO,
  collectCalloutDirectiveBody,
  extractPromotedCalloutTitle,
  parseCalloutDirectiveOpening,
} from "./callout-syntax.mjs"
import { renderPlainMarkdownChunkToFeedHtml, toSafeFeedUrl } from "./feed-html-ast.mjs"

export { toSafeFeedUrl }

// 임의·조정 가능 값: 피드 HTML 중첩 콜아웃·토글·인용문 재귀 변환 깊이 상한(Fail-Closed).
const MAX_FEED_NESTING_DEPTH = 4

const DIRECTIVE_OPEN_RE = /^(:{3,})([a-zA-Z0-9_-]+)(?:\s+(.*))?$/
const DIRECTIVE_META_COMMENT_RE = /^\s*<!--\s*aq-(?:bookmark|file|embed)\s+(\{[\s\S]*\})\s*-->\s*$/i

/** @param {string} rest */
const extractQuotedTitleAttr = (rest) => {
  const match = /(?:^|\s)title=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')(?=\s|$)/i.exec(rest)
  if (!match) return ""
  return (match[1] ?? match[2] ?? "").replace(/\\(["'\\])/g, "$1").trim()
}

/** @param {string} rawRest */
const stripTitleAttr = (rawRest) =>
  rawRest
    .replace(/(?:^|\s)title=(?:"(?:\\.|[^"\\])*"|'(?:\\.|[^'\\])*')(?=\s|$)/gi, " ")
    .replace(/\s+/g, " ")
    .trim()

/** @param {string[]} bodyLines */
const parseKeyValueFields = (bodyLines) => {
  /** @type {Record<string, string>} */
  const fields = {}
  for (const line of bodyLines) {
    const metaMatch = DIRECTIVE_META_COMMENT_RE.exec(line)
    if (metaMatch) {
      try {
        const parsed = JSON.parse(metaMatch[1])
        if (parsed && typeof parsed === "object" && !Array.isArray(parsed)) {
          for (const [k, v] of Object.entries(parsed)) {
            const key = String(k).toLowerCase()
            if (typeof v === "string" && v.trim() && !Object.hasOwn(fields, key)) {
              fields[key] = v.trim()
            }
          }
        }
      } catch {
        // ignore malformed metadata JSON
      }
      continue
    }
    const match = /^\s*([a-zA-Z][a-zA-Z0-9_-]*)\s*:\s*(.*)$/.exec(line)
    if (!match) continue
    const key = match[1].toLowerCase()
    const val = match[2].trim()
    if (val && !Object.hasOwn(fields, key)) {
      fields[key] = val
    }
  }
  return fields
}

/**
 * Deterministic Markdown -> safe RSS/JSON-Feed HTML converter backed by unified/remark-gfm/rehype.
 *
 * @param {string} markdown
 * @param {string} siteUrl
 * @param {number} [depth]
 * @returns {string}
 */
export const markdownToFeedHtml = (markdown, siteUrl, depth = 0) => {
  const normalizedSite = String(siteUrl || "").replace(/\/+$/, "")
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n")
  const htmlParts = []
  let buffer = []
  let activeFence = null

  const flushBuffer = () => {
    if (buffer.length === 0) return
    const chunk = buffer.join("\n")
    buffer = []
    const rendered = renderPlainMarkdownChunkToFeedHtml(chunk, normalizedSite)
    if (rendered) htmlParts.push(rendered)
  }

  const renderNested = (bodyMd) => {
    if (!bodyMd.trim()) return ""
    if (depth < MAX_FEED_NESTING_DEPTH) {
      return markdownToFeedHtml(bodyMd, normalizedSite, depth + 1)
    }
    return renderPlainMarkdownChunkToFeedHtml(bodyMd, normalizedSite)
  }

  const renderCallout = (kind, title, bodyMd) => {
    const safeKind = escapeHtml(kind || "info")
    let effectiveTitle = title
    let effectiveBodyMd = bodyMd
    if (!effectiveTitle && effectiveBodyMd.trim()) {
      const promoted = extractPromotedCalloutTitle(effectiveBodyMd.split("\n"))
      if (promoted.title) {
        effectiveTitle = promoted.title
        effectiveBodyMd = promoted.bodyLines.join("\n")
      }
    }
    const resolvedTitle =
      effectiveTitle || CALLOUT_KIND_TO_LABEL_KO[kind] || CALLOUT_KIND_TO_LABEL_KO.info
    const innerHtml = renderNested(effectiveBodyMd)
    return `<aside data-callout="${safeKind}"><p><strong>${escapeHtml(resolvedTitle)}</strong></p>${innerHtml ? `\n${innerHtml}` : ""}</aside>`
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmed = line.trim()

    if (activeFence) {
      buffer.push(line)
      if (isCodeFenceClosing(trimmed, activeFence)) {
        activeFence = null
      }
      continue
    }

    const openedFence = parseCodeFenceOpening(trimmed)
    if (openedFence) {
      activeFence = openedFence
      buffer.push(line)
      continue
    }

    // 1. Callout directive (canonical & aliases via callout-syntax.mjs)
    const calloutDir = parseCalloutDirectiveOpening(trimmed)
    if (calloutDir) {
      const { closedIndex, bodyLines } = collectCalloutDirectiveBody(
        lines,
        i + 1,
        calloutDir.fenceLength
      )
      if (closedIndex >= 0) {
        flushBuffer()
        htmlParts.push(renderCallout(calloutDir.kind, calloutDir.title, bodyLines.join("\n")))
        i = closedIndex
        continue
      }
    }

    // 2. Non-callout directives: toggle, bookmark, file, embed
    const dirMatch = DIRECTIVE_OPEN_RE.exec(trimmed)
    if (dirMatch) {
      const fenceLength = dirMatch[1].length
      const dirType = dirMatch[2].toLowerCase()
      const rest = (dirMatch[3] || "").trim()
      if (dirType === "toggle" || dirType === "bookmark" || dirType === "file" || dirType === "embed") {
        const { closedIndex, bodyLines } = collectCalloutDirectiveBody(lines, i + 1, fenceLength)
        if (closedIndex >= 0) {
          flushBuffer()
          if (dirType === "toggle") {
            const title = extractQuotedTitleAttr(rest) || stripTitleAttr(rest) || "펼치기"
            const innerHtml = renderNested(bodyLines.join("\n"))
            htmlParts.push(
              `<details><summary>${escapeHtml(title)}</summary>${innerHtml ? `\n${innerHtml}` : ""}</details>`
            )
          } else {
            const fields = parseKeyValueFields(bodyLines)
            const headerTitle = extractQuotedTitleAttr(rest)
            const headerUrl = stripTitleAttr(rest)
            const rawUrl = fields.url || headerUrl || ""
            const safeUrl = toSafeFeedUrl(rawUrl, normalizedSite, false)
            const label =
              fields.title ||
              fields.name ||
              headerTitle ||
              safeUrl ||
              (dirType === "file" ? "첨부 파일" : dirType === "embed" ? "임베드" : "북마크")
            const desc = fields.description || fields.caption || ""
            if (safeUrl) {
              htmlParts.push(
                `<p><a href="${escapeHtml(safeUrl)}">${escapeHtml(label)}</a>${desc ? ` — ${escapeHtml(desc)}` : ""}</p>`
              )
            } else if (label) {
              htmlParts.push(`<p>${escapeHtml(label)}${desc ? ` — ${escapeHtml(desc)}` : ""}</p>`)
            }
          }
          i = closedIndex
          continue
        }
      }
    }

    buffer.push(line)
  }

  flushBuffer()
  return htmlParts.join("\n")
}
