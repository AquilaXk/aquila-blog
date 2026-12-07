/**
 * Converts Notion API block trees and rich_text arrays into aquila-blog Markdown.
 * Supports headings (H1-H4, including toggleable headings), nested lists, code/mermaid,
 * tables (with has_column_header / has_row_header), quotes, callouts, toggles,
 * inline colors, equations, mentions (page/date/link_preview), images, files/pdf/audio,
 * bookmarks, link_preview, link_to_page, and embeds.
 *
 * References:
 * - souvikinator/notion-to-md (MIT, src/notion-to-md.ts)
 * - otoyo/astro-notion-blog (MIT, src/lib/notion/client.ts)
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
const formatFileMetadataComment = (meta) => {
  if (!meta || typeof meta !== "object") return ""
  /** @type {Record<string, unknown>} */
  const filtered = {}
  for (const key of ["url", "name", "description", "mimeType"]) {
    const val = meta[key]
    if (typeof val === "string" && val.trim()) {
      filtered[key] = val.trim().replace(/-->/g, " ")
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
      if (item.type === "mention" && item.mention?.type === "date") {
        return formatMentionDate(item.mention)
      }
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

/** @param {string} rawUrl */
const extractFilenameFromUrl = (rawUrl) => {
  try {
    const pathname = new URL(rawUrl).pathname
    const base = pathname.split("/").filter(Boolean).pop() || ""
    return decodeURIComponent(base)
  } catch {
    return ""
  }
}

/**
 * @param {number} level
 * @param {Record<string, any> | undefined} headingData
 * @param {Array<Record<string, any>>} children
 * @param {Record<string, any>} options
 * @param {number} depth
 */
const renderHeadingBlock = async (level, headingData, children, options, depth) => {
  const prefix = "#".repeat(level)
  const text = richTextToMarkdown(headingData?.rich_text, options).trim()
  const plainTitle = richTextToPlainText(headingData?.rich_text).trim()
  const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
  const isToggleable = Boolean(headingData?.is_toggleable)
  const out = []

  if (text) out.push(`${prefix} ${text}`)
  if (childMd) {
    if (isToggleable && options.toggleableHeadingStyle === "toggle") {
      const fence = chooseDirectiveFence(childMd)
      const toggleTitle = plainTitle || "자세히 보기"
      out.push(`${fence}toggle title="${escapeQuotedAttr(toggleTitle)}"\n${childMd}\n${fence}`)
    } else {
      out.push(childMd)
    }
  }
  return out
}

/**
 * Converts a tree of Notion blocks (each block optionally carrying `.children`) to Markdown.
 *
 * @param {Array<Record<string, any>>} blocks
 * @param {{
 *   resolveImage?: (url: string, context: { blockId: string, caption: string }) => Promise<string>,
 *   resolveMedia?: (url: string, context: { blockId: string, kind: "file" | "pdf" | "audio" | "video", name: string, caption: string, isNotionHosted: boolean }) => Promise<{ url: string, name?: string, mimeType?: string, sizeBytes?: number } | string>,
 *   resolveBookmark?: (url: string, context: { blockId: string, caption: string }) => Promise<string | null>,
 *   resolvePageLink?: (pageId: string) => { slug?: string, title?: string, href?: string } | null,
 *   toggleableHeadingStyle?: "inline" | "toggle",
 * }} [options]
 * @param {number} [depth]
 * @returns {Promise<string>}
 */
export const notionBlocksToMarkdown = async (blocks, options = {}, depth = 0) => {
  if (!Array.isArray(blocks) || blocks.length === 0) return ""
  if (depth > 16) return ""

  const resolveImage = options.resolveImage ?? (async (url) => url)
  const resolveMedia = options.resolveMedia ?? (async (url) => ({ url }))
  const resolveBookmark = options.resolveBookmark ?? null
  const resolvePageLink = typeof options.resolvePageLink === "function" ? options.resolvePageLink : null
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
      case "heading_1":
      case "heading_2":
      case "heading_3":
      case "heading_4": {
        const level = Number(type.slice("heading_".length))
        const rendered = await renderHeadingBlock(level, block[type], children, options, depth)
        for (const piece of rendered) segments.push(piece)
        break
      }
      case "paragraph": {
        const text = richTextToMarkdown(block.paragraph?.rich_text, options)
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        const combined = [text, childMd].filter((part) => part.trim().length > 0).join("\n\n")
        if (combined) segments.push(combined)
        break
      }
      case "bulleted_list_item": {
        const text = richTextToMarkdown(block.bulleted_list_item?.rich_text, options).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        let item = `- ${text}`
        if (childMd) item += `\n${indentLines(childMd, "  ")}`
        segments.push({ list: true, text: item })
        break
      }
      case "numbered_list_item": {
        orderedCounter += 1
        const text = richTextToMarkdown(block.numbered_list_item?.rich_text, options).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        let item = `${orderedCounter}. ${text}`
        if (childMd) item += `\n${indentLines(childMd, "   ")}`
        segments.push({ list: true, text: item })
        break
      }
      case "to_do": {
        const checked = block.to_do?.checked ? "x" : " "
        const text = richTextToMarkdown(block.to_do?.rich_text, options).trim()
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        let item = `- [${checked}] ${text}`
        if (childMd) item += `\n${indentLines(childMd, "  ")}`
        segments.push({ list: true, text: item })
        break
      }
      case "quote": {
        const text = richTextToMarkdown(block.quote?.rich_text, options).trim()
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
        const headerText = richTextToMarkdown(block.callout?.rich_text, options).trim()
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
          const hasColumnHeader = block.table?.has_column_header !== false
          const hasRowHeader = Boolean(block.table?.has_row_header)
          /** @type {string[][]} */
          const parsedRows = rows.map((row) =>
            (row.table_row?.cells || []).map(
              /** @param {any[]} cell */
              (cell) => escapeTableCell(richTextToMarkdown(cell, options))
            )
          )
          const colCount = Math.max(...parsedRows.map((r) => r.length), 1)
          /** @param {string[]} row */
          const padRow = (row) => {
            const out = [...row]
            while (out.length < colCount) out.push("")
            return `| ${out.join(" | ")} |`
          }
          /** @param {string[]} row */
          const applyRowHeader = (row) => {
            if (!hasRowHeader || row.length === 0) return row
            const first = row[0] ?? ""
            if (!first || (first.startsWith("**") && first.endsWith("**"))) return row
            return [`**${first}**`, ...row.slice(1)]
          }

          const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`
          if (hasColumnHeader) {
            const header = padRow(parsedRows[0])
            const bodyRows = parsedRows.slice(1).map((row) => padRow(applyRowHeader(row)))
            segments.push([header, sep, ...bodyRows].join("\n"))
          } else {
            const emptyHeader = padRow(Array.from({ length: colCount }, () => ""))
            const bodyRows = parsedRows.map((row) => padRow(applyRowHeader(row)))
            segments.push([emptyHeader, sep, ...bodyRows].join("\n"))
          }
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
      case "file":
      case "pdf":
      case "audio": {
        const media = block[type] || {}
        const isNotionHosted = media.type === "file"
        const rawUrl = String(isNotionHosted ? media.file?.url || "" : media.external?.url || media.url || "").trim()
        if (rawUrl) {
          const caption = richTextToPlainText(media.caption).trim()
          const explicitName = typeof media.name === "string" ? media.name.trim() : ""
          const fallbackName = explicitName || caption || extractFilenameFromUrl(rawUrl) || `${type}-attachment`
          const resolved = await resolveMedia(rawUrl, {
            blockId: String(block.id || `${type}-${index}`),
            kind: type,
            name: fallbackName,
            caption,
            isNotionHosted,
          })
          const resolvedObj = typeof resolved === "string" ? { url: resolved } : resolved || { url: rawUrl }
          const finalUrl = String(resolvedObj.url || rawUrl).trim()
          if (finalUrl) {
            const displayName = resolvedObj.name || fallbackName
            const defaultMime =
              type === "pdf" ? "application/pdf" : type === "audio" ? "audio/mpeg" : undefined
            const metaComment = formatFileMetadataComment({
              url: finalUrl,
              name: displayName,
              ...(caption && caption !== displayName ? { description: caption } : {}),
              ...(resolvedObj.mimeType || defaultMime ? { mimeType: resolvedObj.mimeType || defaultMime } : {}),
              ...(typeof resolvedObj.sizeBytes === "number" ? { sizeBytes: resolvedObj.sizeBytes } : {}),
            })
            const titlePart = displayName ? ` title="${escapeQuotedAttr(displayName)}"` : ""
            const bodyLines = [metaComment].filter(Boolean)
            const bodyPart = bodyLines.length > 0 ? `${bodyLines.join("\n")}\n` : ""
            segments.push(`:::file ${finalUrl}${titlePart}\n${bodyPart}:::`)
          }
        }
        break
      }
      case "bookmark":
      case "link_preview": {
        const url = String(block[type]?.url || "").trim()
        const caption = type === "bookmark" ? richTextToPlainText(block.bookmark?.caption).trim() : ""
        if (url) {
          const titlePart = caption ? ` title="${escapeQuotedAttr(caption)}"` : ""
          const metaComment = resolveBookmark
            ? await resolveBookmark(url, { blockId: String(block.id || `${type}-${index}`), caption })
            : null
          const bodyPart = metaComment ? `${metaComment}\n` : ""
          segments.push(`:::bookmark ${url}${titlePart}\n${bodyPart}:::`)
        }
        break
      }
      case "link_to_page": {
        const target = block.link_to_page || {}
        const targetPageId = String(target.page_id || target.database_id || "").trim()
        if (targetPageId && resolvePageLink) {
          const resolved = resolvePageLink(targetPageId)
          if (resolved?.slug) {
            const label = resolved.title && resolved.title !== resolved.slug ? `|${resolved.title}` : ""
            segments.push(`[[${resolved.slug}${label}]]`)
          } else if (resolved?.href) {
            segments.push(`[${resolved.title || resolved.href}](${resolved.href})`)
          }
        }
        break
      }
      case "embed":
      case "video": {
        const media = block[type] || {}
        const isNotionHosted = type === "video" && media.type === "file"
        const rawUrl = String(media.url || media.external?.url || media.file?.url || "").trim()
        const caption = richTextToPlainText(media.caption).trim()
        if (rawUrl) {
          if (isNotionHosted) {
            const fallbackName = caption || extractFilenameFromUrl(rawUrl) || "video-attachment"
            const resolved = await resolveMedia(rawUrl, {
              blockId: String(block.id || `video-${index}`),
              kind: "video",
              name: fallbackName,
              caption,
              isNotionHosted: true,
            })
            const resolvedObj = typeof resolved === "string" ? { url: resolved } : resolved || { url: rawUrl }
            const finalUrl = String(resolvedObj.url || rawUrl).trim()
            const displayName = resolvedObj.name || fallbackName
            const metaComment = formatFileMetadataComment({
              url: finalUrl,
              name: displayName,
              ...(caption && caption !== displayName ? { description: caption } : {}),
              mimeType: resolvedObj.mimeType || "video/mp4",
              ...(typeof resolvedObj.sizeBytes === "number" ? { sizeBytes: resolvedObj.sizeBytes } : {}),
            })
            const titlePart = displayName ? ` title="${escapeQuotedAttr(displayName)}"` : ""
            const bodyPart = metaComment ? `${metaComment}\n` : ""
            segments.push(`:::file ${finalUrl}${titlePart}\n${bodyPart}:::`)
          } else {
            const titlePart = caption ? ` title="${escapeQuotedAttr(caption)}"` : ""
            segments.push(`:::embed ${rawUrl}${titlePart}\n:::`)
          }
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
