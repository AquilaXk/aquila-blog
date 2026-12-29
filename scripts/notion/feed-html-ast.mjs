import rehypeStringify from "rehype-stringify"
import remarkGfm from "remark-gfm"
import remarkParse from "remark-parse"
import remarkRehype from "remark-rehype"
import { unified } from "unified"
import {
  isCodeFenceClosing,
  parseCodeFenceOpening,
} from "../../packages/shared-utils/src/index.mjs"
import {
  CALLOUT_KIND_TO_LABEL_KO,
  parseCalloutHeaderLine,
} from "./callout-syntax.mjs"

const STANDALONE_IMG_WITH_ATTRS_RE =
  /^(!\[[^\]]*\]\()(.+?)(\s+"[^"]*")?(\))(?:\s*\{[^}]*\})?\s*$/
const AQ_QUOTE_COMMENT_AT_RE = /^<!--\s*aq-quote\s*-->/i
const INLINE_COLOR_WRAPPER_RE = /\{\{color:[^|}]+\|([^}\n]+)\}\}/g
const INLINE_HIGHLIGHT_WRAPPER_RE = /==(?=\S)([^=\n]*?\S)==/g

const SOFT_BREAK_PARENTS = new Set(["p", "li", "td", "th", "blockquote", "strong", "em", "del", "a", "mark"])
const COMPACT_LIST_TAGS = new Set(["ul", "ol"])
const SAFE_FEED_BR_RE = /^<br\s*\/?>$/i
const SAFE_FEED_INLINE_OPEN_RE = /^<(u|kbd|sub|sup|mark)>$/i
const SAFE_FEED_INLINE_CLOSE_RE = /^<\/(u|kbd|sub|sup|mark)>$/i

/**
 * @param {string} rawUrl
 * @param {string} normalizedSite
 * @param {boolean} [allowFragment]
 */
export const toSafeFeedUrl = (rawUrl, normalizedSite, allowFragment = true) => {
  const trimmed = String(rawUrl || "").trim()
  if (!trimmed || /[\x00-\x1f\x7f\\]/.test(trimmed)) return ""
  if (allowFragment && trimmed.startsWith("#")) return trimmed
  if (trimmed.startsWith("/") && !trimmed.startsWith("//") && !trimmed.includes("..")) {
    return `${normalizedSite}${trimmed}`
  }
  if (/^https?:\/\//i.test(trimmed)) return trimmed
  return ""
}

/**
 * Unwraps `{{color:...|...}}` and `==...==` outside inline code spans while stripping HTML comments
 * (except `<!-- aq-quote -->`, which must survive into remark so blockquote callout conversion can
 * detect explicit quote markers and rehype `allowDangerousHtml: false` drops the comment safely).
 *
 * @param {string} line
 * @param {boolean} inComment
 * @returns {{ text: string, inComment: boolean }}
 */
const processFeedLineOutsideCodeSpans = (line, inComment) => {
  let out = ""
  let plainBuf = ""
  let i = 0
  let commentOpen = inComment
  let backtickRun = 0

  const flushPlain = () => {
    if (!plainBuf) return
    out += plainBuf
      .replace(INLINE_COLOR_WRAPPER_RE, "$1")
      .replace(INLINE_HIGHLIGHT_WRAPPER_RE, "<mark>$1</mark>")
    plainBuf = ""
  }

  while (i < line.length) {
    if (commentOpen) {
      const endIdx = line.indexOf("-->", i)
      if (endIdx < 0) return { text: out, inComment: true }
      commentOpen = false
      i = endIdx + 3
      continue
    }

    if (line[i] === "`") {
      let run = 1
      while (i + run < line.length && line[i + run] === "`") run += 1
      if (backtickRun === 0) {
        flushPlain()
        backtickRun = run
        out += line.slice(i, i + run)
      } else if (backtickRun === run) {
        backtickRun = 0
        out += line.slice(i, i + run)
      } else {
        out += line.slice(i, i + run)
      }
      i += run
      continue
    }

    if (backtickRun > 0) {
      out += line[i]
      i += 1
      continue
    }

    if (line.startsWith("<!--", i)) {
      const aqQuote = AQ_QUOTE_COMMENT_AT_RE.exec(line.slice(i))
      if (aqQuote) {
        flushPlain()
        out += aqQuote[0]
        i += aqQuote[0].length
        continue
      }
      flushPlain()
      const endIdx = line.indexOf("-->", i + 4)
      if (endIdx < 0) {
        return { text: out, inComment: true }
      }
      i = endIdx + 3
      continue
    }

    plainBuf += line[i]
    i += 1
  }

  flushPlain()
  return { text: out, inComment: commentOpen }
}

/**
 * Strips multi-line HTML comments outside fenced code blocks and cleans standalone image metadata
 * (`{width=... align=...}` and `width=NNN`/`height=NNN` inside title) so remark-parse renders them.
 *
 * @param {string} markdown
 */
const preprocessMarkdownChunk = (markdown) => {
  const lines = markdown.split("\n")
  const out = []
  let activeFence = null
  let inComment = false

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    const trimmed = line.trim()

    if (activeFence) {
      out.push(line)
      if (isCodeFenceClosing(trimmed, activeFence)) {
        activeFence = null
      }
      continue
    }

    if (inComment) {
      const processed = processFeedLineOutsideCodeSpans(line, true)
      inComment = processed.inComment
      if (processed.text.trim()) out.push(processed.text)
      continue
    }

    const openedFence = parseCodeFenceOpening(trimmed)
    if (openedFence) {
      activeFence = openedFence
      out.push(line)
      continue
    }

    // Display math block `$$ ... $$` -> fenced math code block for clean RSS readability.
    if (trimmed === "$$") {
      const mathLines = []
      let closed = -1
      for (let j = i + 1; j < lines.length; j += 1) {
        if (lines[j].trim() === "$$") {
          closed = j
          break
        }
        mathLines.push(lines[j])
      }
      if (closed >= 0) {
        out.push("```math", ...mathLines, "```")
        i = closed
        continue
      }
    }

    // Normalize standalone images with `{width=...}` or `width=NNN` in title.
    const imgMatch = STANDALONE_IMG_WITH_ATTRS_RE.exec(trimmed)
    if (imgMatch) {
      const prefix = imgMatch[1]
      const src = imgMatch[2].trim()
      const rawTitlePart = imgMatch[3] || ""
      let cleanedTitlePart = ""
      if (rawTitlePart) {
        const innerTitle = rawTitlePart
          .trim()
          .slice(1, -1)
          .replace(/(?:^|\s)(?:width|height)=\d{2,4}(?=$|\s)/gi, " ")
          .replace(/\s+/g, " ")
          .trim()
        if (innerTitle) cleanedTitlePart = ` "${innerTitle}"`
      }
      out.push(`${prefix}${src}${cleanedTitlePart})`)
      continue
    }

    const hadComment = line.includes("<!--")
    const processed = processFeedLineOutsideCodeSpans(line, false)
    inComment = processed.inComment
    if (!hadComment || processed.text.trim() || (!inComment && trimmed === "")) {
      out.push(processed.text)
    }
  }

  return out.join("\n")
}

/** @param {any} node */
const extractHastText = (node) => {
  if (!node) return ""
  if (node.type === "text" && typeof node.value === "string") return node.value
  if (!Array.isArray(node.children)) return ""
  return node.children.map(extractHastText).join("")
}

/** @param {any} node */
const isBlankTextNode = (node) =>
  node?.type === "text" && typeof node.value === "string" && node.value.trim().length === 0

/**
 * Splits text nodes containing `{{color:...|...}}`, `==highlight==`, and `[[wikilink]]`.
 * @param {string} text
 * @param {string} normalizedSite
 */
const transformFeedInlineText = (text, normalizedSite) => {
  const normalized = text.replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
  const tokenRe = /==([^=\n]+)==|\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g
  if (!normalized.includes("==") && !normalized.includes("[[")) {
    return [{ type: "text", value: normalized }]
  }

  const out = []
  let cursor = 0
  let match
  while ((match = tokenRe.exec(normalized)) !== null) {
    if (match.index > cursor) {
      out.push({ type: "text", value: normalized.slice(cursor, match.index) })
    }
    if (match[1] !== undefined) {
      out.push({
        type: "element",
        tagName: "mark",
        properties: {},
        children: [{ type: "text", value: match[1] }],
      })
    } else {
      const rawTarget = (match[2] || "").trim()
      const label = (match[3] || rawTarget).trim()
      if (!rawTarget || rawTarget.includes("/") || rawTarget.includes("..") || /^https?:\/\//i.test(rawTarget)) {
        out.push({ type: "text", value: label })
      } else {
        const [slugPart, anchorPart] = rawTarget.split("#")
        const cleanSlug = (slugPart || "").trim().normalize("NFC")
        if (!cleanSlug) {
          out.push({ type: "text", value: label })
        } else {
          const href = `${normalizedSite}/posts/${encodeURIComponent(cleanSlug)}${
            anchorPart ? `#${encodeURIComponent(anchorPart.trim())}` : ""
          }`
          out.push({
            type: "element",
            tagName: "a",
            properties: { href },
            children: [{ type: "text", value: label }],
          })
        }
      }
    }
    cursor = match.index + match[0].length
  }
  if (cursor < normalized.length) {
    out.push({ type: "text", value: normalized.slice(cursor) })
  }
  return out
}

/**
 * Converts a rehype `<blockquote>` HAST node into `<aside data-callout="...">` when its first line
 * starts with a registered callout marker (`[!TIP]`, `[!WARNING]`, etc.).
 *
 * @param {any} bqNode
 * @param {string} rawMarkdown
 */
const tryConvertFeedBlockquoteToCallout = (bqNode, rawMarkdown) => {
  const children = Array.isArray(bqNode.children) ? bqNode.children : []
  const firstIdx = children.findIndex((c) => !isBlankTextNode(c))
  if (firstIdx < 0) return null
  const firstEl = children[firstIdx]
  if (firstEl.type !== "element" || firstEl.tagName !== "p") return null

  const startOffset = firstEl.position?.start?.offset
  const endOffset = firstEl.position?.end?.offset
  const bqStartOffset = bqNode.position?.start?.offset
  if (typeof bqStartOffset === "number") {
    const linePrefixStart = Math.max(0, bqStartOffset - 64)
    const beforeAndLead = rawMarkdown.slice(
      linePrefixStart,
      typeof startOffset === "number" ? startOffset : bqStartOffset
    )
    if (/<!--\s*aq-quote\s*-->\s*(?:>\s*)?$/i.test(beforeAndLead)) {
      return null
    }
  }

  let firstLineCandidate = ""
  if (typeof startOffset === "number" && startOffset >= 0 && startOffset < rawMarkdown.length) {
    const boundedEnd = typeof endOffset === "number" && endOffset >= startOffset ? Math.min(endOffset, rawMarkdown.length) : rawMarkdown.length
    firstLineCandidate = (rawMarkdown.slice(startOffset, boundedEnd).split(/(?:\r?\n|<br\s*\/?>)/i, 1)[0] ?? "").trim()
  } else {
    firstLineCandidate = extractHastText(firstEl).split(/\r?\n/, 1)[0].trim()
  }
  if (!firstLineCandidate) return null

  const header = parseCalloutHeaderLine(firstLineCandidate, { allowLegacyEmoji: false })
  if (!header) return null

  const pChildren = Array.isArray(firstEl.children) ? firstEl.children : []
  const bodyChildren = []
  let foundLineBreak = false
  const trailingInline = []
  for (const child of pChildren) {
    if (foundLineBreak) {
      trailingInline.push(child)
      continue
    }
    if (child.type === "element" && child.tagName === "br") {
      foundLineBreak = true
      continue
    }
    if (child.type === "text" && typeof child.value === "string" && child.value.includes("\n")) {
      const nlIdx = child.value.indexOf("\n")
      const after = child.value.slice(nlIdx + 1)
      foundLineBreak = true
      if (after) trailingInline.push({ type: "text", value: after })
      continue
    }
  }
  while (trailingInline.length > 0 && isBlankTextNode(trailingInline[0])) {
    trailingInline.shift()
  }
  if (trailingInline.length > 0) {
    bodyChildren.push({ type: "element", tagName: "p", properties: {}, children: trailingInline })
  }
  for (let i = firstIdx + 1; i < children.length; i += 1) {
    const sibling = children[i]
    if (bodyChildren.length === 0 && isBlankTextNode(sibling)) continue
    bodyChildren.push(sibling)
  }

  let resolvedTitle = header.title
  if (!resolvedTitle && bodyChildren.length > 0) {
    const lead = bodyChildren[0]
    if (lead?.type === "element" && /^h[1-6]$/.test(lead.tagName || "")) {
      const text = extractHastText(lead).trim()
      if (text) {
        resolvedTitle = text
        bodyChildren.shift()
      }
    } else if (lead?.type === "element" && lead.tagName === "p") {
      const meaningful = (lead.children || []).filter((n) => !isBlankTextNode(n))
      if (meaningful.length === 1 && meaningful[0]?.type === "element" && meaningful[0].tagName === "strong") {
        const text = extractHastText(meaningful[0]).trim()
        if (text) {
          resolvedTitle = text
          bodyChildren.shift()
        }
      }
    }
  }
  const finalTitle = resolvedTitle || CALLOUT_KIND_TO_LABEL_KO[header.kind] || CALLOUT_KIND_TO_LABEL_KO.info

  return {
    type: "element",
    tagName: "aside",
    properties: { "data-callout": header.kind },
    children: [
      {
        type: "element",
        tagName: "p",
        properties: {},
        children: [
          {
            type: "element",
            tagName: "strong",
            properties: {},
            children: [{ type: "text", value: finalTitle }],
          },
        ],
      },
      ...bodyChildren,
    ],
  }
}

/** @param {any[]} children */
const transformFeedSafeInlineHtml = (children) => {
  const out = []
  let i = 0
  while (i < children.length) {
    const child = children[i]
    if (child?.type === "html" && typeof child.value === "string") {
      const trimmed = child.value.trim()
      if (SAFE_FEED_BR_RE.test(trimmed)) {
        out.push({ type: "break" })
        i += 1
        continue
      }
      const openMatch = SAFE_FEED_INLINE_OPEN_RE.exec(trimmed)
      if (openMatch) {
        const tag = openMatch[1].toLowerCase()
        let depth = 1
        let closeIdx = -1
        for (let j = i + 1; j < children.length; j += 1) {
          const cand = children[j]
          if (cand?.type === "html" && typeof cand.value === "string") {
            const ct = cand.value.trim()
            const no = SAFE_FEED_INLINE_OPEN_RE.exec(ct)
            const nc = SAFE_FEED_INLINE_CLOSE_RE.exec(ct)
            if (no && no[1].toLowerCase() === tag) depth += 1
            else if (nc && nc[1].toLowerCase() === tag) {
              depth -= 1
              if (depth === 0) {
                closeIdx = j
                break
              }
            }
          }
        }
        if (closeIdx > i) {
          out.push({
            type: "aqSafeInlineHtml",
            data: { hName: tag },
            children: transformFeedSafeInlineHtml(children.slice(i + 1, closeIdx)),
          })
          i = closeIdx + 1
          continue
        }
      }
    }
    if (Array.isArray(child?.children)) {
      child.children = transformFeedSafeInlineHtml(child.children)
    }
    out.push(child)
    i += 1
  }
  return out
}

const remarkFeedSafeInlineHtml = () => (tree) => {
  if (Array.isArray(tree.children)) {
    tree.children = transformFeedSafeInlineHtml(tree.children)
  }
}

const rehypeFeedEnhance = () => (tree, file) => {
  const normalizedSite = String(file?.data?.normalizedSite || "")
  const prepared = String(file?.data?.prepared || "")

  const walk = (node, inCodeOrPre, parentTag) => {
    if (!Array.isArray(node.children)) return
    const next = []
    for (const child of node.children) {
      if (COMPACT_LIST_TAGS.has(parentTag) && isBlankTextNode(child)) {
        continue
      }

      if (child.type === "text" && typeof child.value === "string") {
        if (inCodeOrPre) {
          next.push(child)
          continue
        }
        let val = child.value
        if (SOFT_BREAK_PARENTS.has(parentTag) && val.includes("\n")) {
          val = val.replace(/\s*\n\s*/g, " ")
        }
        next.push(...transformFeedInlineText(val, normalizedSite))
        continue
      }

      if (child.type === "element") {
        const tag = (child.tagName || "").toLowerCase()

        if (tag === "blockquote") {
          const converted = tryConvertFeedBlockquoteToCallout(child, prepared)
          if (converted) {
            walk(converted, false, "aside")
            next.push(converted)
            continue
          }
          walk(child, false, "blockquote")
          next.push(child)
          continue
        }

        if (tag === "pre") {
          const codeChild = (child.children || []).find(
            (sub) => sub.type === "element" && sub.tagName === "code"
          )
          if (codeChild && Array.isArray(codeChild.children)) {
            const last = codeChild.children[codeChild.children.length - 1]
            if (last?.type === "text" && typeof last.value === "string" && last.value.endsWith("\n")) {
              last.value = last.value.slice(0, -1)
            }
          }
          next.push(child)
          continue
        }

        if (tag === "a") {
          walk(child, false, "a")
          const rawHref = typeof child.properties?.href === "string" ? child.properties.href : ""
          const absUrl = toSafeFeedUrl(rawHref, normalizedSite, true)
          if (!absUrl) {
            next.push(...(child.children || []))
          } else {
            child.properties = { href: absUrl }
            next.push(child)
          }
          continue
        }

        if (tag === "img") {
          const rawSrc = typeof child.properties?.src === "string" ? child.properties.src : ""
          const cleanSrc = rawSrc.split("#", 1)[0]
          const absUrl = toSafeFeedUrl(cleanSrc, normalizedSite, false)
          const alt = typeof child.properties?.alt === "string" ? child.properties.alt : ""
          const title = typeof child.properties?.title === "string" ? child.properties.title : ""
          if (!absUrl) {
            if (alt) next.push({ type: "text", value: alt })
          } else {
            child.properties = {
              src: absUrl,
              alt,
              ...(title ? { title } : {}),
            }
            next.push(child)
          }
          continue
        }

        walk(child, inCodeOrPre || tag === "code" || tag === "pre", tag)
      }

      next.push(child)
    }
    node.children = next
  }

  walk(tree, false, "root")
}

const feedMarkdownProcessor = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkFeedSafeInlineHtml)
  .use(remarkRehype, { allowDangerousHtml: false })
  .use(rehypeFeedEnhance)
  .use(rehypeStringify, { allowDangerousHtml: false })
  .freeze()

/**
 * Renders a plain markdown chunk (without top-level custom `:::` directives) via a frozen unified processor.
 * @param {string} chunk
 * @param {string} normalizedSite
 */
export const renderPlainMarkdownChunkToFeedHtml = (chunk, normalizedSite) => {
  const prepared = preprocessMarkdownChunk(chunk)
  if (!prepared.trim()) return ""

  const file = feedMarkdownProcessor.processSync({
    value: prepared,
    data: { normalizedSite, prepared },
  })

  return String(file).trim()
}
