/**
 * Converts Notion API block trees and rich_text arrays into aquila-blog Markdown.
 * Supports headings (H1-H4, including toggleable headings), nested lists, code/mermaid,
 * tables (with has_column_header / has_row_header), quotes, callouts, toggles,
 * inline colors, equations, mentions (page/date/link_preview), images, files/pdf/audio,
 * bookmarks, link_preview, link_to_page, and embeds.
 */
import {
  NOTION_EXPLICIT_QUOTE_MARKER,
  parseCalloutHeaderLine,
  parseExplicitCalloutTokenHeader,
} from "./callout-syntax.mjs"
import {
  chooseCodeFence,
  chooseDirectiveFence,
  escapeQuotedAttr,
  escapeTableCell,
  extractFilenameFromUrl,
  formatFileMetadataComment,
  formatMarkdownLinkDest,
  indentLines,
  normalizeCodeLang,
  resolveCalloutKind,
  richTextToMarkdown,
  richTextToPlainText,
} from "./notion-rich-text-to-markdown.mjs"

export { escapeTableCell, richTextToMarkdown, richTextToPlainText }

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

const renderQuoteBlock = async (block, children, options, depth) => {
  const text = richTextToMarkdown(block.quote?.rich_text, options).trim()
  const firstTextLine = text.split("\n").find((line) => line.trim().length > 0)
  const textCalloutHeader = firstTextLine ? parseExplicitCalloutTokenHeader(firstTextLine) : null
  const willEmitDirectiveCallout = Boolean(
    textCalloutHeader && !textCalloutHeader.foldable && !options._inList && !options._inQuote
  )
  const childOptions =
    willEmitDirectiveCallout || options._inQuote ? options : { ...options, _inQuote: true }
  const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, childOptions, depth + 1) : ""
  const body = [text, childMd].filter(Boolean).join("\n\n")
  if (!body) return null

  const quoteLines = body.split("\n")
  const firstNonBlankIdx = quoteLines.findIndex((line) => line.trim().length > 0)
  const parsedCallout =
    firstNonBlankIdx >= 0 ? parseExplicitCalloutTokenHeader(quoteLines[firstNonBlankIdx]) : null
  if (parsedCallout && !parsedCallout.foldable) {
    const innerBody = quoteLines.slice(firstNonBlankIdx + 1).join("\n").trim()
    if (options._inList || options._inQuote) {
      const headerLine = `> [!${parsedCallout.kind.toUpperCase()}]${parsedCallout.title ? ` ${parsedCallout.title}` : ""}`
      const bodyQuoted = innerBody
        ? "\n" + innerBody.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n")
        : ""
      return `${headerLine}${bodyQuoted}`
    }
    const fence = chooseDirectiveFence(innerBody)
    const titlePart = parsedCallout.title
      ? ` title="${escapeQuotedAttr(parsedCallout.title)}"`
      : ""
    return `${fence}callout ${parsedCallout.kind}${titlePart}\n${innerBody ? `${innerBody}\n` : ""}${fence}`
  }

  const hasSubsequentBody =
    firstNonBlankIdx >= 0 &&
    quoteLines.slice(firstNonBlankIdx + 1).some((line) => line.trim().length > 0)
  const needsExplicitQuoteMarker =
    !parsedCallout &&
    firstNonBlankIdx >= 0 &&
    hasSubsequentBody &&
    parseCalloutHeaderLine(quoteLines[firstNonBlankIdx], { allowLegacyEmoji: true })?.source ===
      "legacy-emoji"
  const outputLines = needsExplicitQuoteMarker
    ? [NOTION_EXPLICIT_QUOTE_MARKER, ...quoteLines]
    : quoteLines
  return outputLines.map((line) => (line ? `> ${line}` : ">")).join("\n")
}

const renderCalloutBlock = async (block, children, options, depth) => {
  let kind = resolveCalloutKind(block)
  const headerText = richTextToMarkdown(block.callout?.rich_text, options).trim()
  const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
  const lines = [headerText, childMd].filter(Boolean)
  let body = lines.join("\n\n")
  let explicitTitle = ""
  let foldModifier = ""
  if (body) {
    const bodyLines = body.split("\n")
    const firstNonBlankIdx = bodyLines.findIndex((line) => line.trim().length > 0)
    const explicitHeader =
      firstNonBlankIdx >= 0 ? parseExplicitCalloutTokenHeader(bodyLines[firstNonBlankIdx]) : null
    if (explicitHeader) {
      kind = explicitHeader.kind
      explicitTitle = explicitHeader.title
      if (explicitHeader.foldable) {
        foldModifier = explicitHeader.defaultCollapsed ? "-" : "+"
      }
      body = bodyLines.slice(firstNonBlankIdx + 1).join("\n").trim()
    }
  }
  if (options._inList || options._inQuote || foldModifier) {
    const headerLine = `> [!${kind.toUpperCase()}]${foldModifier}${explicitTitle ? ` ${explicitTitle}` : ""}`
    const bodyQuoted = body
      ? "\n" + body.split("\n").map((line) => (line ? `> ${line}` : ">")).join("\n")
      : ""
    return `${headerLine}${bodyQuoted}`
  }
  const fence = chooseDirectiveFence(body)
  const titlePart = explicitTitle ? ` title="${escapeQuotedAttr(explicitTitle)}"` : ""
  return `${fence}callout ${kind}${titlePart}\n${body ? `${body}\n` : ""}${fence}`
}

const renderTableBlock = (block, children, options) => {
  const rows = children.filter((child) => child?.type === "table_row")
  if (rows.length === 0) return null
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

  const tableMeta = {}
  if (!hasColumnHeader) tableMeta.headerRow = false
  if (hasRowHeader) tableMeta.headerColumn = true
  const tableMetaLine =
    Object.keys(tableMeta).length > 0 ? `<!-- aq-table ${JSON.stringify(tableMeta)} -->` : ""

  const sep = `| ${Array.from({ length: colCount }, () => "---").join(" | ")} |`
  if (hasColumnHeader) {
    const header = padRow(parsedRows[0])
    const bodyRows = parsedRows.slice(1).map((row) => padRow(applyRowHeader(row)))
    return [tableMetaLine, header, sep, ...bodyRows].filter(Boolean).join("\n")
  }
  const emptyHeader = padRow(Array.from({ length: colCount }, () => ""))
  const bodyRows = parsedRows.map((row) => padRow(applyRowHeader(row)))
  return [tableMetaLine, emptyHeader, sep, ...bodyRows].filter(Boolean).join("\n")
}

const renderMediaAttachmentBlock = async (block, type, index, options, resolveMedia) => {
  const media = block[type] || {}
  const isNotionHosted = media.type === "file"
  const rawUrl = String(isNotionHosted ? media.file?.url || "" : media.external?.url || media.url || "").trim()
  if (!rawUrl) return null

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
  if (!finalUrl) return null

  const displayName = resolvedObj.name || fallbackName
  if (options._inList || options._inQuote) {
    return `[${displayName}](${formatMarkdownLinkDest(finalUrl)})`
  }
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
  return `:::file ${finalUrl}${titlePart}\n${bodyPart}:::`
}

const renderEmbedOrVideoBlock = async (block, type, index, options, resolveMedia) => {
  const media = block[type] || {}
  const isNotionHosted = type === "video" && media.type === "file"
  const rawUrl = String(media.url || media.external?.url || media.file?.url || "").trim()
  const caption = richTextToPlainText(media.caption).trim()
  if (!rawUrl) return null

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
    if (options._inList || options._inQuote) {
      return `[${displayName}](${formatMarkdownLinkDest(finalUrl)})`
    }
    const metaComment = formatFileMetadataComment({
      url: finalUrl,
      name: displayName,
      ...(caption && caption !== displayName ? { description: caption } : {}),
      mimeType: resolvedObj.mimeType || "video/mp4",
      ...(typeof resolvedObj.sizeBytes === "number" ? { sizeBytes: resolvedObj.sizeBytes } : {}),
    })
    const titlePart = displayName ? ` title="${escapeQuotedAttr(displayName)}"` : ""
    const bodyPart = metaComment ? `${metaComment}\n` : ""
    return `:::file ${finalUrl}${titlePart}\n${bodyPart}:::`
  }

  if (options._inList || options._inQuote) {
    return `[${caption || rawUrl}](${formatMarkdownLinkDest(rawUrl)})`
  }
  const titlePart = caption ? ` title="${escapeQuotedAttr(caption)}"` : ""
  return `:::embed ${rawUrl}${titlePart}\n:::`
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
        const listOptions = options._inList ? options : { ...options, _inList: true }
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, listOptions, depth + 1) : ""
        let item = `- ${text}`
        if (childMd) item += `\n${indentLines(childMd, "  ")}`
        segments.push({ list: true, text: item })
        break
      }
      case "numbered_list_item": {
        orderedCounter += 1
        const text = richTextToMarkdown(block.numbered_list_item?.rich_text, options).trim()
        const listOptions = options._inList ? options : { ...options, _inList: true }
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, listOptions, depth + 1) : ""
        let item = `${orderedCounter}. ${text}`
        if (childMd) item += `\n${indentLines(childMd, " ".repeat(`${orderedCounter}. `.length))}`
        segments.push({ list: true, text: item })
        break
      }
      case "to_do": {
        const checked = block.to_do?.checked ? "x" : " "
        const text = richTextToMarkdown(block.to_do?.rich_text, options).trim()
        const listOptions = options._inList ? options : { ...options, _inList: true }
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, listOptions, depth + 1) : ""
        let item = `- [${checked}] ${text}`
        if (childMd) item += `\n${indentLines(childMd, "  ")}`
        segments.push({ list: true, text: item })
        break
      }
      case "quote": {
        const rendered = await renderQuoteBlock(block, children, options, depth)
        if (rendered) segments.push(rendered)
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
        if (expr) segments.push(`$$\n${expr}\n$$`)
        break
      }
      case "divider": {
        segments.push("---")
        break
      }
      case "callout": {
        segments.push(await renderCalloutBlock(block, children, options, depth))
        break
      }
      case "toggle": {
        const title = richTextToPlainText(block.toggle?.rich_text).trim() || "자세히 보기"
        const childMd = children.length > 0 ? await notionBlocksToMarkdown(children, options, depth + 1) : ""
        if (options._inList || options._inQuote) {
          segments.push([`**${title}**`, childMd].filter(Boolean).join("\n\n"))
        } else {
          const fence = chooseDirectiveFence(childMd)
          segments.push(`${fence}toggle title="${escapeQuotedAttr(title)}"\n${childMd}\n${fence}`)
        }
        break
      }
      case "table": {
        const rendered = renderTableBlock(block, children, options)
        if (rendered) segments.push(rendered)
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
        const rendered = await renderMediaAttachmentBlock(block, type, index, options, resolveMedia)
        if (rendered) segments.push(rendered)
        break
      }
      case "bookmark":
      case "link_preview": {
        const url = String(block[type]?.url || "").trim()
        const caption = type === "bookmark" ? richTextToPlainText(block.bookmark?.caption).trim() : ""
        if (url) {
          if (options._inList || options._inQuote) {
            segments.push(`[${caption || url}](${formatMarkdownLinkDest(url)})`)
          } else {
            const titlePart = caption ? ` title="${escapeQuotedAttr(caption)}"` : ""
            const metaComment = resolveBookmark
              ? await resolveBookmark(url, { blockId: String(block.id || `${type}-${index}`), caption })
              : null
            const bodyPart = metaComment ? `${metaComment}\n` : ""
            segments.push(`:::bookmark ${url}${titlePart}\n${bodyPart}:::`)
          }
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
        const rendered = await renderEmbedOrVideoBlock(block, type, index, options, resolveMedia)
        if (rendered) segments.push(rendered)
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
