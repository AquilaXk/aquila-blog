/**
 * Fail-Closed server-side validator for pre-rendered Mermaid SVGs loaded from disk cache.
 * Rejects dangerous elements, inline `on*` event handlers, active URI schemes, external `<use>`,
 * XML prolog/entity directives, and active CSS expressions before HTML injection.
 */
import { MERMAID_FORBIDDEN_TAGS } from "@shared/utils"

// 근거·제약 고정 값: 비신뢰 캐시 SVG의 최대 크기(2 MiB) 및 태그/속성 스캔 예산 상한.
const MAX_PRERENDERED_MERMAID_SVG_BYTES = 2 * 1024 * 1024

const SERVER_FORBIDDEN_SVG_TAGS = new Set<string>([
  ...MERMAID_FORBIDDEN_TAGS,
  "audio",
  "video",
  "source",
  "track",
  "portal",
  "template",
  "noscript",
  "frameset",
  "frame",
  "animate",
  "set",
  "animatemotion",
  "animatetransform",
  "handler",
  "listener",
])

const FORBIDDEN_XML_CONSTRUCT_RE = /<!(?:doctype|entity|\[cdata\[)|<\?/i
const DANGEROUS_CSS_RE =
  /(?:javascript|vbscript)\s*:|data\s*:|expression\s*\(|@import\b|behavior\s*:|-moz-binding\s*:/i
const CSS_COMMENT_RE = /\/\*[\s\S]*?\*\//g
const CSS_ESCAPE_RE = /\\([0-9a-fA-F]{1,6})\s?|\\([^\r\n\f0-9a-fA-F])/g
const HTML_ENTITY_RE = /&(?:#x([0-9a-fA-F]+)|#(\d+)|([a-zA-Z]+));?/g
const NAMED_ENTITY_MAP: Readonly<Record<string, string>> = {
  colon: ":",
  tab: "\t",
  newline: "\n",
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
}

const URI_OR_STYLE_ATTRS = new Set([
  "href",
  "xlink:href",
  "src",
  "action",
  "formaction",
  "poster",
  "background",
  "style",
  "from",
  "to",
  "values",
  "by",
])

const decodeHtmlEntitiesForAudit = (raw: string): string =>
  raw.replace(HTML_ENTITY_RE, (full, hex?: string, dec?: string, name?: string) => {
    if (hex) {
      const cp = Number.parseInt(hex, 16)
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
    }
    if (dec) {
      const cp = Number.parseInt(dec, 10)
      return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
    }
    if (name) {
      const mapped = NAMED_ENTITY_MAP[name.toLowerCase()]
      if (mapped !== undefined) return mapped
    }
    return full
  })

const normalizeCssForAudit = (cssText: string): string =>
  cssText
    .replace(CSS_COMMENT_RE, "")
    .replace(CSS_ESCAPE_RE, (_full, hex?: string, literal?: string) => {
      if (hex) {
        const cp = Number.parseInt(hex, 16)
        return cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
      }
      return literal ?? ""
    })

export const validateSafeMermaidStyleCss = (cssText: string): boolean => {
  if (typeof cssText !== "string") return false
  if (cssText.includes("<")) return false
  const normalized = normalizeCssForAudit(cssText)
  return !DANGEROUS_CSS_RE.test(normalized)
}

const isSafeSvgAttribute = (tagName: string, attrName: string, attrValue: string): boolean => {
  const lowerName = attrName.toLowerCase()
  if (lowerName.startsWith("on")) return false

  const decoded = decodeHtmlEntitiesForAudit(attrValue)
  const compact = decoded.replace(/[\x00-\x20]+/g, "").toLowerCase()

  if (
    compact.includes("javascript:") ||
    compact.includes("vbscript:") ||
    compact.includes("data:text/html") ||
    compact.includes("data:image/svg") ||
    compact.includes("data:application/xhtml") ||
    compact.includes("data:text/javascript")
  ) {
    return false
  }

  if (URI_OR_STYLE_ATTRS.has(lowerName)) {
    if (compact.includes("data:")) return false
    if (lowerName === "style" && !validateSafeMermaidStyleCss(decoded)) {
      return false
    }
  }

  if (tagName === "use" && (lowerName === "href" || lowerName === "xlink:href")) {
    if (!compact.startsWith("#")) return false
  }

  return true
}

const parseAndValidateOpeningTagAttributes = (tagName: string, attrSlice: string): boolean => {
  const len = attrSlice.length
  let i = 0
  while (i < len) {
    while (i < len && /[\s/]/.test(attrSlice[i]!)) i += 1
    if (i >= len) break

    const nameStart = i
    while (i < len && !/[\s=/>"'<]/.test(attrSlice[i]!)) i += 1
    const attrName = attrSlice.slice(nameStart, i)
    if (!attrName) return false

    while (i < len && /\s/.test(attrSlice[i]!)) i += 1
    let attrValue = ""
    if (i < len && attrSlice[i] === "=") {
      i += 1
      while (i < len && /\s/.test(attrSlice[i]!)) i += 1
      if (i < len && (attrSlice[i] === '"' || attrSlice[i] === "'")) {
        const quote = attrSlice[i]!
        i += 1
        const valStart = i
        while (i < len && attrSlice[i] !== quote) i += 1
        if (i >= len) return false
        attrValue = attrSlice.slice(valStart, i)
        i += 1
      } else {
        const valStart = i
        while (i < len && !/[\s/>]/.test(attrSlice[i]!)) i += 1
        attrValue = attrSlice.slice(valStart, i)
      }
    }

    if (!isSafeSvgAttribute(tagName, attrName, attrValue)) return false
  }
  return true
}

const findTagCloseIndex = (svg: string, start: number): number => {
  const len = svg.length
  let quote: string | null = null
  for (let i = start; i < len; i += 1) {
    const ch = svg[i]!
    if (quote) {
      if (ch === quote) quote = null
      continue
    }
    if (ch === '"' || ch === "'") {
      quote = ch
    } else if (ch === ">") {
      return i
    }
  }
  return -1
}

/**
 * Validates that a pre-rendered Mermaid SVG from cache is safe for direct static HTML injection.
 * Returns the trimmed SVG string on success, or `null` (Fail-Closed) if any rule is violated.
 */
export const validateSafePrerenderedMermaidSvg = (rawSvg: unknown): string | null => {
  if (typeof rawSvg !== "string") return null
  const svg = rawSvg.trim()
  if (!svg || Buffer.byteLength(svg, "utf8") > MAX_PRERENDERED_MERMAID_SVG_BYTES) return null
  if (!/^<svg[\s>]/i.test(svg) || !/<\/svg>$/i.test(svg)) return null
  if (FORBIDDEN_XML_CONSTRUCT_RE.test(svg)) return null

  const len = svg.length
  let i = 0
  while (i < len) {
    const open = svg.indexOf("<", i)
    if (open < 0) break

    // HTML/XML comment `<!-- ... -->`
    if (svg.startsWith("<!--", open)) {
      const commentEnd = svg.indexOf("-->", open + 4)
      if (commentEnd < 0) return null
      i = commentEnd + 3
      continue
    }

    const close = findTagCloseIndex(svg, open + 1)
    if (close < 0) return null

    const rawTag = svg.slice(open + 1, close)
    const isClosing = rawTag.startsWith("/")
    const body = isClosing ? rawTag.slice(1).trim() : rawTag
    const nameMatch = /^([A-Za-z][A-Za-z0-9:_-]*)/.exec(body)
    if (!nameMatch) return null
    const tagName = nameMatch[1]!.toLowerCase()
    if (SERVER_FORBIDDEN_SVG_TAGS.has(tagName)) return null

    if (!isClosing) {
      const attrSlice = body.slice(nameMatch[0].length)
      if (!parseAndValidateOpeningTagAttributes(tagName, attrSlice)) return null

      if (tagName === "style" && !attrSlice.trimEnd().endsWith("/")) {
        const lowerRest = svg.slice(close + 1).toLowerCase()
        const styleCloseRel = lowerRest.indexOf("</style>")
        if (styleCloseRel < 0) return null
        const styleContent = svg.slice(close + 1, close + 1 + styleCloseRel)
        if (!validateSafeMermaidStyleCss(styleContent)) return null
        i = close + 1 + styleCloseRel + "</style>".length
        continue
      }
    }

    i = close + 1
  }

  return svg
}
