/**
 * Inline rich_text, escaping, and formatting helpers for Notion -> Markdown conversion.
 */
import { stripHtmlCommentEnders } from "./bookmark-unfurl.mjs"
import { CALLOUT_EMOJI_TO_KIND } from "./callout-syntax.mjs"

/** @type {Record<string, string>} */
const NOTION_COLOR_TO_TOKEN = {
  gray: "slate",
  brown: "brown",
  orange: "orange",
  yellow: "amber",
  green: "green",
  blue: "blue",
  purple: "violet",
  pink: "rose",
  red: "red",
}

const NOTION_BACKGROUND_COLORS = new Set([
  "gray_background",
  "brown_background",
  "orange_background",
  "yellow_background",
  "green_background",
  "blue_background",
  "purple_background",
  "pink_background",
  "red_background",
])

/** @type {Record<string, string>} */
const NOTION_CODE_LANG_MAP = {
  "plain text": "text",
  "c++": "cpp",
  "c#": "csharp",
  "f#": "fsharp",
  "objective-c": "objectivec",
  "visual basic": "vbnet",
  "assembly": "asm",
  "shell": "bash",
  "mermaid": "mermaid",
}

/** @param {string} rawHref */
export const formatMarkdownLinkDest = (rawHref) => {
  const trimmed = String(rawHref || "").trim()
  if (!trimmed) return ""
  return /[()\s<>]/.test(trimmed) ? `<${trimmed.replace(/[<>]/g, (c) => encodeURIComponent(c))}>` : trimmed
}

/** @param {unknown} value */
export const escapeQuotedAttr = (value) =>
  String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, " ")
    .trim()

/**
 * Escapes GFM table cell pipe delimiters without corrupting unrelated backslashes
 * (such as inline code paths or KaTeX commands). Any contiguous backslash run
 * immediately before `|` is doubled before escaping `|` so `foo\|bar` cannot collapse
 * into an unescaped cell boundary.
 *
 * @param {unknown} value
 */
export const escapeTableCell = (value) => {
  const text = String(value ?? "")
  let out = ""
  let pendingBackslashes = 0
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i]
    if (ch === "\\") {
      pendingBackslashes += 1
      continue
    }
    if (ch === "|") {
      if (pendingBackslashes > 0) {
        out += "\\".repeat(pendingBackslashes * 2)
        pendingBackslashes = 0
      }
      out += "\\|"
      continue
    }
    if (pendingBackslashes > 0) {
      out += "\\".repeat(pendingBackslashes)
      pendingBackslashes = 0
    }
    if (ch === "\r") {
      if (text[i + 1] === "\n") i += 1
      out += "<br />"
      continue
    }
    if (ch === "\n") {
      out += "<br />"
      continue
    }
    out += ch
  }
  if (pendingBackslashes > 0) {
    out += "\\".repeat(pendingBackslashes)
  }
  return out.trim()
}

/** @param {string} text */
const escapeInlineCode = (text) => {
  const maxRun = (text.match(/`+/g) || []).reduce((m, s) => Math.max(m, s.length), 0)
  const fence = "`".repeat(maxRun + 1)
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : ""
  return `${fence}${pad}${text}${pad}${fence}`
}

/** @param {Record<string, any>} mention */
const formatMentionDate = (mention) => {
  const date = mention?.date
  if (!date || typeof date.start !== "string" || !date.start.trim()) return ""
  const start = date.start.trim()
  const end = typeof date.end === "string" && date.end.trim() ? date.end.trim() : ""
  return end ? `${start} ~ ${end}` : start
}

/**
 * Formats file metadata into a `<!-- aq-file {...} -->` comment line.
 *
 * @param {Record<string, unknown>} meta
 * @returns {string}
 */
export const formatFileMetadataComment = (meta) => {
  if (!meta || typeof meta !== "object") return ""
  /** @type {Record<string, unknown>} */
  const filtered = {}
  for (const key of ["url", "name", "description", "mimeType"]) {
    const val = meta[key]
    if (typeof val === "string" && val.trim()) {
      filtered[key] = stripHtmlCommentEnders(val.trim())
    }
  }
  if (typeof meta.sizeBytes === "number" && Number.isFinite(meta.sizeBytes) && meta.sizeBytes >= 0) {
    filtered.sizeBytes = Math.round(meta.sizeBytes)
  }
  if (Object.keys(filtered).length === 0) return ""
  return `<!-- aq-file ${JSON.stringify(filtered)} -->`
}

/**
 * Converts a Notion rich_text array into Markdown inline text.
 *
 * @param {Array<Record<string, any>>} richText
 * @param {{ resolvePageLink?: (pageId: string) => { slug?: string, title?: string, href?: string } | null }} [options]
 * @returns {string}
 */
export const richTextToMarkdown = (richText, options = {}) => {
  if (!Array.isArray(richText) || richText.length === 0) return ""
  const resolvePageLink = typeof options.resolvePageLink === "function" ? options.resolvePageLink : null
  let out = ""

  for (const item of richText) {
    if (!item || typeof item !== "object") continue
    if (item.type === "equation" && item.equation?.expression) {
      out += `$${String(item.equation.expression).trim()}$`
      continue
    }

    if (item.type === "mention" && item.mention && typeof item.mention === "object") {
      const mention = item.mention
      const plainLabel = typeof item.plain_text === "string" ? item.plain_text.trim() : ""

      if (mention.type === "page" && mention.page?.id) {
        const resolved = resolvePageLink ? resolvePageLink(String(mention.page.id)) : null
        if (resolved?.slug) {
          const alias = plainLabel || resolved.title || ""
          out += alias && alias !== resolved.slug ? `[[${resolved.slug}|${alias}]]` : `[[${resolved.slug}]]`
          continue
        }
        if (resolved?.href) {
          const label = plainLabel || resolved.title || resolved.href
          out += `[${label}](${resolved.href})`
          continue
        }
        if (item.href && plainLabel) {
          out += `[${plainLabel}](${item.href})`
          continue
        }
        if (plainLabel) {
          out += plainLabel
          continue
        }
      }

      if (mention.type === "date") {
        const formattedDate = formatMentionDate(mention) || plainLabel
        if (formattedDate) out += formattedDate
        continue
      }

      if (mention.type === "link_preview" && mention.link_preview?.url) {
        const url = String(mention.link_preview.url).trim()
        const label = plainLabel || url
        out += `[${label}](${url})`
        continue
      }

      if (mention.type === "link_mention" && mention.link_mention?.href) {
        const url = String(mention.link_mention.href).trim()
        const label = plainLabel || String(mention.link_mention.title || url).trim()
        out += `[${label}](${url})`
        continue
      }

      if (mention.type === "user") {
        const name = plainLabel || String(mention.user?.name || "").trim()
        if (name) out += name
        continue
      }
    }

    const rawText = typeof item.plain_text === "string"
      ? item.plain_text
      : typeof item.text?.content === "string"
        ? item.text.content
        : ""
    if (!rawText) continue

    const annotations = item.annotations || {}
    const href = item.href || item.text?.link?.url || null

    const leadingSpace = rawText.match(/^\s+/)?.[0] ?? ""
    const trailingSpace = rawText.slice(leadingSpace.length).match(/\s+$/)?.[0] ?? ""
    const core = rawText.slice(leadingSpace.length, rawText.length - trailingSpace.length)
    if (!core) {
      out += rawText
      continue
    }

    let formatted = core
    if (annotations.code) {
      formatted = escapeInlineCode(core)
    } else {
      const hasInlineStyle = Boolean(
        annotations.bold || annotations.italic || annotations.strikethrough || annotations.underline
      )
      const wrapStyledText = (segment) => {
        let styled = segment
        if (annotations.bold && annotations.italic) {
          styled = `***${styled}***`
        } else if (annotations.bold) {
          styled = `**${styled}**`
        } else if (annotations.italic) {
          styled = `*${styled}*`
        }
        if (annotations.strikethrough) {
          styled = `~~${styled}~~`
        }
        if (annotations.underline) {
          styled = `<u>${styled}</u>`
        }
        return styled
      }
      if (hasInlineStyle && !href && core.includes("\n")) {
        formatted = core
          .split("\n")
          .map((linePart) => {
            const lead = linePart.match(/^\s+/)?.[0] ?? ""
            const trail = linePart.slice(lead.length).match(/\s+$/)?.[0] ?? ""
            const inner = linePart.slice(lead.length, linePart.length - trail.length)
            return inner ? `${lead}${wrapStyledText(inner)}${trail}` : linePart
          })
          .join("\n")
      } else if (hasInlineStyle) {
        formatted = wrapStyledText(core)
      }
    }

    if (href && typeof href === "string") {
      formatted = `[${formatted}](${formatMarkdownLinkDest(href)})`
    }

    const color = typeof annotations.color === "string" ? annotations.color : "default"
    if (color && color !== "default") {
      if (NOTION_BACKGROUND_COLORS.has(color)) {
        formatted = `==${formatted}==`
      } else if (Object.hasOwn(NOTION_COLOR_TO_TOKEN, color)) {
        const token = NOTION_COLOR_TO_TOKEN[color]
        formatted = `{{color:${token}|${formatted}}}`
      }
    }

    out += `${leadingSpace}${formatted}${trailingSpace}`
  }

  return out
}

/** @param {Array<Record<string, any>> | undefined} richText */
export const richTextToPlainText = (richText) => {
  if (!Array.isArray(richText)) return ""
  return richText
    .map((item) => {
      if (!item || typeof item !== "object") return ""
      if (typeof item.plain_text === "string") return item.plain_text
      if (typeof item.text?.content === "string") return item.text.content
      if (typeof item.equation?.expression === "string") return item.equation.expression
      if (item.type === "mention" && item.mention?.type === "date") {
        return formatMentionDate(item.mention)
      }
      return ""
    })
    .join("")
}

/** @param {Record<string, any>} block */
export const resolveCalloutKind = (block) => {
  const emoji = block.callout?.icon?.type === "emoji" ? block.callout.icon.emoji : ""
  if (emoji && Object.hasOwn(CALLOUT_EMOJI_TO_KIND, emoji)) {
    return CALLOUT_EMOJI_TO_KIND[emoji]
  }
  const color = block.callout?.color || ""
  if (color.startsWith("red")) return "danger"
  if (color.startsWith("yellow") || color.startsWith("orange")) return "warning"
  if (color.startsWith("green")) return "tip"
  if (color.startsWith("purple")) return "example"
  return "info"
}

/** @param {unknown} rawLang */
export const normalizeCodeLang = (rawLang) => {
  const lower = String(rawLang || "").trim().toLowerCase()
  if (!lower) return ""
  return Object.hasOwn(NOTION_CODE_LANG_MAP, lower) ? NOTION_CODE_LANG_MAP[lower] : lower
}

/**
 * @param {string} text
 * @param {string} prefix
 */
export const indentLines = (text, prefix) =>
  text
    .split("\n")
    .map((line) => (line.length > 0 ? `${prefix}${line}` : ""))
    .join("\n")

/** @param {string} codeText */
export const chooseCodeFence = (codeText) => {
  const maxTicks = (codeText.match(/`{3,}/g) || []).reduce((m, s) => Math.max(m, s.length), 0)
  return "`".repeat(Math.max(3, maxTicks + 1))
}

/**
 * Picks an outer container directive fence strictly longer than any nested `:::` line in `body`
 * so `sharedDirectiveContainerParser` matches nested callouts/toggles/bookmarks cleanly.
 *
 * @param {string} body
 */
export const chooseDirectiveFence = (body) => {
  const matches = String(body || "").match(/^:{3,}/gm) || []
  const maxInner = matches.reduce((m, s) => Math.max(m, s.length), 0)
  return ":".repeat(Math.max(3, maxInner + 1))
}

/** @param {string} rawUrl */
export const extractFilenameFromUrl = (rawUrl) => {
  try {
    const pathname = new URL(rawUrl).pathname
    const base = pathname.split("/").filter(Boolean).pop() || ""
    return decodeURIComponent(base)
  } catch {
    return ""
  }
}
