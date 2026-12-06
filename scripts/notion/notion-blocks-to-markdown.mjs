/**
 * Converts Notion API block trees and rich_text arrays into aquila-blog Markdown.
 * Supports headings, nested lists, code/mermaid, tables, quotes, callouts, toggles,
 * inline colors, equations, images, bookmarks, and embeds.
 */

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
  gray_background: "slate",
  brown_background: "brown",
  orange_background: "orange",
  yellow_background: "amber",
  green_background: "green",
  blue_background: "blue",
  purple_background: "violet",
  pink_background: "rose",
  red_background: "red",
}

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

/** @type {Record<string, string>} */
const CALLOUT_EMOJI_TO_KIND = {
  "💡": "tip",
  "✨": "tip",
  "ℹ️": "info",
  "ℹ": "info",
  "⚠️": "warning",
  "⚠": "warning",
  "❗": "warning",
  "🚨": "danger",
  "⛔": "danger",
  "📋": "outline",
  "📝": "outline",
  "📌": "outline",
  "✅": "example",
  "📚": "summary",
  "🧾": "summary",
}

/** @param {unknown} value */
const escapeQuotedAttr = (value) =>
  String(value ?? "")
    .replace(/\\/g, "\\\\")
    .replace(/"/g, '\\"')
    .replace(/\r?\n/g, " ")
    .trim()

/** @param {unknown} value */
const escapeTableCell = (value) =>
  String(value ?? "")
    .replace(/\|/g, "\\|")
    .replace(/\r?\n/g, "<br />")
    .trim()

/** @param {string} text */
const escapeInlineCode = (text) => {
  const maxRun = (text.match(/`+/g) || []).reduce((m, s) => Math.max(m, s.length), 0)
  const fence = "`".repeat(maxRun + 1)
  const pad = text.startsWith("`") || text.endsWith("`") ? " " : ""
  return `${fence}${pad}${text}${pad}${fence}`
}

/**
 * Converts a Notion rich_text array into Markdown inline text.
 *
 * @param {Array<Record<string, any>>} richText
 * @returns {string}
 */
export const richTextToMarkdown = (richText) => {
  if (!Array.isArray(richText) || richText.length === 0) return ""
  let out = ""

  for (const item of richText) {
    if (!item || typeof item !== "object") continue
    if (item.type === "equation" && item.equation?.expression) {
      out += `$${String(item.equation.expression).trim()}$`
      continue
    }

    const rawText = typeof item.plain_text === "string"
      ? item.plain_text
      : typeof item.text?.content === "string"
        ? item.text.content
        : ""
    if (!rawText) continue

    const annotations = item.annotations || {}
    const href = item.href || item.text?.link?.url || null

    // Preserve outer whitespace outside emphasis markers so Markdown renders cleanly.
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
      if (annotations.bold && annotations.italic) {
        formatted = `***${formatted}***`
      } else if (annotations.bold) {
        formatted = `**${formatted}**`
      } else if (annotations.italic) {
        formatted = `*${formatted}*`
      }
      if (annotations.strikethrough) {
        formatted = `~~${formatted}~~`
      }
      if (annotations.underline) {
        formatted = `<u>${formatted}</u>`
      }
    }

    if (href && typeof href === "string") {
      formatted = `[${formatted}](${href})`
    }

    const color = typeof annotations.color === "string" ? annotations.color : "default"
    if (color && color !== "default" && Object.hasOwn(NOTION_COLOR_TO_TOKEN, color)) {
      const token = NOTION_COLOR_TO_TOKEN[color]
      formatted = `{{color:${token}|${formatted}}}`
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
      return ""
    })
    .join("")
}

/** @param {Record<string, any>} block */
const resolveCalloutKind = (block) => {
  const emoji = block.callout?.icon?.type === "emoji" ? block.callout.icon.emoji : ""
  if (emoji && Object.hasOwn(CALLOUT_EMOJI_TO_KIND, emoji)) {
    return CALLOUT_EMOJI_TO_KIND[emoji]
  }
  const color = block.callout?.color || ""
  if (color.startsWith("red")) return "danger"
  if (color.startsWith("yellow") || color.startsWith("orange")) return "warning"
  if (color.startsWith("green")) return "tip"
  return "info"
}

/** @param {unknown} rawLang */
const normalizeCodeLang = (rawLang) => {
  const lower = String(rawLang || "").trim().toLowerCase()
  if (!lower) return ""
  return Object.hasOwn(NOTION_CODE_LANG_MAP, lower) ? NOTION_CODE_LANG_MAP[lower] : lower
}

/**
 * @param {string} text
 * @param {string} prefix
 */
const indentLines = (text, prefix) =>
  text
    .split("\n")
    .map((line) => (line.length > 0 ? `${prefix}${line}` : ""))
    .join("\n")

/** @param {string} codeText */
const chooseCodeFence = (codeText) => {
  const maxTicks = (codeText.match(/`{3,}/g) || []).reduce((m, s) => Math.max(m, s.length), 0)
  return "`".repeat(Math.max(3, maxTicks + 1))
}

/**
 * Picks an outer container directive fence strictly longer than any nested `:::` line in `body`
 * so `sharedDirectiveContainerParser` matches nested callouts/toggles/bookmarks cleanly.
 *
 * @param {string} body
 */
const chooseDirectiveFence = (body) => {
  const matches = String(body || "").match(/^:{3,}/gm) || []
  const maxInner = matches.reduce((m, s) => Math.max(m, s.length), 0)
  return ":".repeat(Math.max(3, maxInner + 1))
}

/**
 * Converts a tree of Notion blocks (each block optionally carrying `.children`) to Markdown.
 *
 * @param {Array<Record<string, any>>} blocks
 * @param {{ resolveImage?: (url: string, context: { blockId: string, caption: string }) => Promise<string> }} [options]
 * @param {number} [depth]
 * @returns {Promise<string>}
 */
export const notionBlocksToMarkdown = async (blocks, options = {}, depth = 0) => {
  if (!Array.isArray(blocks) || blocks.length === 0) return ""
  if (depth > 16) return ""

  const resolveImage = options.resolveImage ?? (async (url) => url)
  const segments = []
  let orderedCounter = 0

  for (let index = 0; index < blocks.length; index += 1) {
    const block = blocks[index]
    if (!block || typeof block !== "object") continue
    const type = block.type
    const children = Array.isArray(block.children) ? block.children : []

    if (type !== "numbered_list_item") {
      orderedCounter = 0
    }

    switch (type) {
      case "heading_1": {
        const text = richTextToMarkdown(block.heading_1?.rich_text).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        if (text) segments.push(`# ${text}`)
        if (childMd) segments.push(childMd)
        break
      }
      case "heading_2": {
        const text = richTextToMarkdown(block.heading_2?.rich_text).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        if (text) segments.push(`## ${text}`)
        if (childMd) segments.push(childMd)
        break
      }
      case "heading_3": {
        const text = richTextToMarkdown(block.heading_3?.rich_text).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        if (text) segments.push(`### ${text}`)
        if (childMd) segments.push(childMd)
        break
      }
      case "paragraph": {
        const text = richTextToMarkdown(block.paragraph?.rich_text)
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        const combined = [text, childMd].filter((part) => part.trim().length > 0).join("\n\n")
        if (combined) segments.push(combined)
        break
      }
      case "bulleted_list_item": {
        const text = richTextToMarkdown(block.bulleted_list_item?.rich_text).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        let item = `- ${text}`
        if (childMd) item += `\n${indentLines(childMd, "  ")}`
        segments.push({ list: true, text: item })
        break
      }
      case "numbered_list_item": {
        orderedCounter += 1
        const text = richTextToMarkdown(block.numbered_list_item?.rich_text).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        let item = `${orderedCounter}. ${text}`
        if (childMd) item += `\n${indentLines(childMd, "   ")}`
        segments.push({ list: true, text: item })
        break
      }
      case "to_do": {
        const checked = block.to_do?.checked ? "x" : " "
        const text = richTextToMarkdown(block.to_do?.rich_text).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        let item = `- [${checked}] ${text}`
        if (childMd) item += `\n${indentLines(childMd, "  ")}`
        segments.push({ list: true, text: item })
        break
      }
      case "quote": {
        const text = richTextToMarkdown(block.quote?.rich_text).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        const body = [text, childMd].filter(Boolean).join("\n\n")
        if (body) {
          segments.push(
            body
              .split("\n")
              .map((line) => (line ? `> ${line}` : ">"))
              .join("\n")
          )
        }
        break
      }
      case "code": {
        const rawCode = richTextToPlainText(block.code?.rich_text)
        const lang = normalizeCodeLang(block.code?.language)
        const caption = richTextToPlainText(block.code?.caption).trim()
        const fence = chooseCodeFence(rawCode)
        const info = caption && lang !== "mermaid" ? `${lang} title="${escapeQuotedAttr(caption)}"` : lang
        segments.push(`${fence}${info}\n${rawCode}\n${fence}`)
        break
      }
      case "equation": {
        const expr = String(block.equation?.expression ?? "").trim()
        if (expr) {
          segments.push(`$$\n${expr}\n$$`)
        }
        break
      }
      case "divider": {
        segments.push("---")
        break
      }
      case "callout": {
        const kind = resolveCalloutKind(block)
        const headerText = richTextToMarkdown(block.callout?.rich_text).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        const lines = [headerText, childMd].filter(Boolean)
        const body = lines.join("\n\n")
        const fence = chooseDirectiveFence(body)
        segments.push(`${fence}callout ${kind}\n${body}\n${fence}`)
        break
      }
      case "toggle": {
        const title = richTextToPlainText(block.toggle?.rich_text).trim() || "자세히 보기"
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        const fence = chooseDirectiveFence(childMd)
        segments.push(`${fence}toggle title="${escapeQuotedAttr(title)}"\n${childMd}\n${fence}`)
        break
      }
      case "table": {
        const rows = children.filter((child) => child?.type === "table_row")
        if (rows.length > 0) {
          /** @type {string[][]} */
          const parsedRows = rows.map((row) =>
            (row.table_row?.cells || []).map(
              /** @param {any[]} cell */
              (cell) => escapeTableCell(richTextToMarkdown(cell))
            )
          )
          const colCount = Math.max(...parsedRows.map((r) => r.length), 1)
          /** @param {string[]} row */
          const padRow = (row) => {
            const out = [...row]
            while (out.length < colCount) out.push("")
            return `| ${out.join(" | ")} |`
          }
          const header = padRow(parsedRows[0])
          const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`
          const bodyRows = parsedRows.slice(1).map(padRow)
          segments.push([header, sep, ...bodyRows].join("\n"))
        }
        break
      }
      case "image": {
        const imageData = block.image || {}
        const rawUrl = imageData.type === "file" ? imageData.file?.url : imageData.external?.url
        if (rawUrl) {
          const caption = richTextToPlainText(imageData.caption).trim()
          const resolvedUrl = await resolveImage(rawUrl, {
            blockId: String(block.id || `img-${index}`),
            caption,
          })
          const safeAlt = caption.replace(/[\[\]]/g, "")
          segments.push(`![${safeAlt}](${resolvedUrl})`)
        }
        break
      }
      case "bookmark": {
        const url = String(block.bookmark?.url || "").trim()
        const caption = richTextToPlainText(block.bookmark?.caption).trim()
        if (url) {
          const titlePart = caption ? ` title="${escapeQuotedAttr(caption)}"` : ""
          segments.push(`:::bookmark ${url}${titlePart}\n:::`)
        }
        break
      }
      case "embed":
      case "video": {
        const media = block[type] || {}
        const url = String(media.url || media.external?.url || media.file?.url || "").trim()
        const caption = richTextToPlainText(media.caption).trim()
        if (url) {
          const titlePart = caption ? ` title="${escapeQuotedAttr(caption)}"` : ""
          segments.push(`:::embed ${url}${titlePart}\n:::`)
        }
        break
      }
      case "column_list":
      case "column":
      case "synced_block": {
        if (children.length > 0) {
          const childMd = await notionBlocksToMarkdown(children, options, depth + 1)
          if (childMd) segments.push(childMd)
        }
        break
      }
      default:
        break
    }
  }

  // Join consecutive list items with a single newline, and other blocks with a blank line.
  let output = ""
  for (let i = 0; i < segments.length; i += 1) {
    const current = segments[i]
    const prev = i > 0 ? segments[i - 1] : null
    const text = typeof current === "string" ? current : current.text
    if (i === 0) {
      output += text
    } else if (typeof current === "object" && typeof prev === "object") {
      output += `\n${text}`
    } else {
      output += `\n\n${text}`
    }
  }
  return output.trim()
}
