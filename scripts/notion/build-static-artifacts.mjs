#!/usr/bin/env node
/**
 * Generates build-time static public artifacts from `content/posts/*.md` and `content/profile.json`:
 * - public/search-index.json (compact metadata + chunk manifest)
 * - public/search-chunks/inverted-index.json & public/search-chunks/snippets-*.json
 * - public/sitemap.xml (including /tags & /tags/<tag>)
 * - public/robots.txt
 * - public/rss.xsl
 * - public/rss.xml, public/feed.xml, public/tags/<tag>/rss.xml (with content:encoded + enclosure + XSLT)
 * - public/feed.json (with content_html + content_text)
 * - public/llms.txt & public/llms-full.txt
 * - public/posts/<slug>.md (raw markdown copies exported to out/posts/<slug>.md)
 * - public/og/site-default.png & public/og/<slug>.png (1200x630 static OG cards via async CLI run)
 * - content/mermaid-svg-cache.json (pre-rendered Mermaid SVGs via async CLI run)
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parseJsonFrontmatter } from "./frontmatter.mjs"
import { generateStaticOgImages } from "./generate-og-images.mjs"
import { prerenderMermaidDiagrams } from "./prerender-mermaid.mjs"

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const DEFAULT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const DEFAULT_PROFILE_PATH = path.join(REPO_ROOT, "content", "profile.json")
const DEFAULT_PUBLIC_DIR = path.join(REPO_ROOT, "public")
const DEFAULT_SITE_URL = String(CONFIG.link || "https://www.aquilaxk.site").replace(/\/+$/, "")

// 임의·조정 가능 값: 메타 인덱스 미리보기 길이(초기 전송 크기 축소)와 청크 본문 최대 길이.
const SEARCH_INDEX_PREVIEW_CHARS = 180
const MAX_SEARCH_BODY_CHARS = 32_000
const SNIPPET_CHUNK_SIZE = 4

const HANGUL_SYLLABLE_START = 0xac00
const HANGUL_SYLLABLE_END = 0xd7a3
const CHOSEONG_INTERVAL = 588
const CHOSEONG_TABLE = [
  "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ",
  "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
]

/** @param {string} input */
const extractHangulChoseong = (input) => {
  const normalized = String(input || "").normalize("NFC")
  let out = ""
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i)
    if (code >= HANGUL_SYLLABLE_START && code <= HANGUL_SYLLABLE_END) {
      out += CHOSEONG_TABLE[Math.floor((code - HANGUL_SYLLABLE_START) / CHOSEONG_INTERVAL)]
    } else {
      out += normalized[i]
    }
  }
  return out
}

/** @param {string} raw */
const splitFrontmatter = (raw) => {
  const { data, body } = parseJsonFrontmatter(raw)
  return { data, body }
}

/** @param {string} markdown */
export const markdownToPlainText = (markdown) => {
  /** @type {string[]} */
  const codeSlots = []
  /** @param {string} raw */
  const stashCode = (raw) => {
    const idx = codeSlots.length
    codeSlots.push(raw)
    return `\uE030CODE${idx}\uE031`
  }

  let text = String(markdown || "")
    .replace(/\r\n/g, "\n")
    .replace(/```mermaid[\s\S]*?```/gi, " ")
    .replace(/```[\s\S]*?```/g, (block) =>
      stashCode(
        block
          .replace(/^```[^\n]*\n?/, "")
          .replace(/\n?```$/, "")
      )
    )
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/`([^`\n]+)`/g, (_, inner) => stashCode(inner))
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/gi, "$1")
    .replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
    .replace(/:::[a-zA-Z0-9_-]+[^\n]*/g, " ")
    .replace(/:::/g, " ")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/gm, " ")
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, " ")
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\s*\/?>/g, " ")
    .replace(/[#>*_`~|]/g, " ")

  if (codeSlots.length > 0) {
    text = text.replace(/\uE030CODE(\d+)\uE031/g, (_, idx) => codeSlots[Number(idx)] ?? "")
  }

  return text.replace(/\s+/g, " ").trim()
}

/** @param {unknown} value */
const escapeXml = (value) =>
  String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")

/** @param {string} value */
const escapeCdata = (value) =>
  String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replaceAll("]]>", "]]]]><![CDATA[>")

const toSafeFeedUrl = (rawUrl, normalizedSite, allowFragment = true) => {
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
 * Lightweight, deterministic Markdown -> safe RSS/JSON-Feed HTML converter.
 * Strips raw HTML and converts headings, code fences, lists, blockquotes, links, images, and paragraphs.
 *
 * @param {string} markdown
 * @param {string} siteUrl
 * @returns {string}
 */
export const markdownToFeedHtml = (markdown, siteUrl) => {
  const normalizedSite = siteUrl.replace(/\/+$/, "")
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n")
  const html = []
  let inCode = false
  let codeFenceChar = "`"
  let codeFenceLen = 3
  let codeLang = ""
  let codeLines = []
  let paragraphLines = []
  let listItems = []

  const flushCode = () => {
    if (!inCode) return
    html.push(
      `<pre><code${codeLang ? ` class="language-${escapeXml(codeLang)}"` : ""}>${escapeXml(codeLines.join("\n"))}</code></pre>`
    )
    inCode = false
    codeFenceChar = "`"
    codeFenceLen = 3
    codeLang = ""
    codeLines = []
  }

  const formatInline = (raw) => {
    let text = escapeXml(raw)
    /** @type {string[]} */
    const codeSlots = []
    text = text.replace(/`([^`]+)`/g, (_, codeInner) => {
      const idx = codeSlots.length
      codeSlots.push(`<code>${codeInner}</code>`)
      return `\uE040CODE${idx}\uE041`
    })
    text = text.replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
    text = text.replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, rawTarget, rawLabel) => {
      const label = (rawLabel || rawTarget).trim()
      const target = rawTarget.trim()
      if (!target || target.includes("/") || target.includes("..") || /^https?:\/\//i.test(target)) {
        return label
      }
      const [slugPart, anchorPart] = target.split("#")
      const cleanSlug = (slugPart || "").trim().normalize("NFC")
      if (!cleanSlug) return label
      const href = `${normalizedSite}/posts/${encodeURIComponent(cleanSlug)}${anchorPart ? `#${encodeURIComponent(anchorPart.trim())}` : ""}`
      return `<a href="${href}">${label}</a>`
    })
    text = text.replace(/\*\*([^*]+)\*\*/g, "<strong>$1</strong>")
    text = text.replace(/\*([^*]+)\*/g, "<em>$1</em>")
    text = text.replace(/!\[([^\]]*)\]\(([^)\s]+)\)/g, (_, alt, rawUrl) => {
      const cleanUrl = rawUrl.split("#", 1)[0]
      const absUrl = toSafeFeedUrl(cleanUrl, normalizedSite, false)
      return absUrl ? `<img src="${absUrl}" alt="${alt}" />` : alt
    })
    text = text.replace(/\[([^\]]+)\]\(([^)\s]+)\)/g, (_, label, rawUrl) => {
      const absUrl = toSafeFeedUrl(rawUrl, normalizedSite, true)
      return absUrl ? `<a href="${absUrl}">${label}</a>` : label
    })
    if (codeSlots.length > 0) {
      text = text.replace(/\uE040CODE(\d+)\uE041/g, (_, idx) => codeSlots[Number(idx)] ?? "")
    }
    return text
  }

  const flushParagraph = () => {
    if (paragraphLines.length === 0) return
    html.push(`<p>${formatInline(paragraphLines.join(" "))}</p>`)
    paragraphLines = []
  }

  const flushList = () => {
    if (listItems.length === 0) return
    html.push(`<ul>${listItems.map((item) => `<li>${formatInline(item)}</li>`).join("")}</ul>`)
    listItems = []
  }

  for (const line of lines) {
    const trimmed = line.trim()
    if (inCode) {
      const closeMatch = trimmed.match(/^(`{3,}|~{3,})\s*$/)
      if (closeMatch && closeMatch[1][0] === codeFenceChar && closeMatch[1].length >= codeFenceLen) {
        flushCode()
      } else {
        codeLines.push(line)
      }
      continue
    }

    const fenceMatch = trimmed.match(/^(`{3,}|~{3,})([^\n]*)$/)
    if (fenceMatch && !(fenceMatch[1][0] === "`" && fenceMatch[2].includes("`"))) {
      flushParagraph()
      flushList()
      inCode = true
      codeFenceChar = fenceMatch[1][0]
      codeFenceLen = fenceMatch[1].length
      const langMatch = fenceMatch[2].trim().match(/^([a-zA-Z0-9_-]+)/)
      codeLang = langMatch ? langMatch[1] : ""
      codeLines = []
      continue
    }

    if (/^:{3,}/.test(trimmed) || /^<!--[\s\S]*-->$/.test(trimmed)) {
      flushParagraph()
      flushList()
      continue
    }

    if (!trimmed) {
      flushParagraph()
      flushList()
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      flushParagraph()
      flushList()
      const level = headingMatch[1].length
      html.push(`<h${level}>${formatInline(headingMatch[2])}</h${level}>`)
      continue
    }

    const listMatch = trimmed.match(/^(?:[-*+]|\d+\.)\s+(.+)$/)
    if (listMatch) {
      flushParagraph()
      listItems.push(listMatch[1])
      continue
    }

    if (trimmed.startsWith(">")) {
      flushParagraph()
      flushList()
      html.push(`<blockquote><p>${formatInline(trimmed.replace(/^>\s*/, ""))}</p></blockquote>`)
      continue
    }

    flushList()
    paragraphLines.push(trimmed)
  }

  flushCode()
  flushParagraph()
  flushList()
  return html.join("\n")
}

/** @param {string} ext */
const extToImageMime = (ext) => {
  switch (ext.toLowerCase()) {
    case ".webp":
      return "image/webp"
    case ".jpg":
    case ".jpeg":
      return "image/jpeg"
    case ".gif":
      return "image/gif"
    case ".avif":
      return "image/avif"
    default:
      return "image/png"
  }
}

/**
 * @param {string} id
 * @param {string} slug
 */
const toCanonicalPath = (id, slug) => {
  const seg = String(slug || id || "").trim()
  return seg ? `/posts/${encodeURIComponent(seg)}` : "/posts"
}

/** @param {unknown} value */
const toStableTimestamp = (value) => {
  if (typeof value !== "string" || !value.trim()) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

/**
 * @param {unknown} value
 * @param {string} [fallback]
 */
const toIsoOrFallback = (value, fallback = "1970-01-01T00:00:00.000Z") => {
  const ts = toStableTimestamp(value)
  return ts > 0 ? new Date(ts).toISOString() : fallback
}

const buildRssXslStylesheet = (blogTitle, siteUrl) => `<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" version="1.0" encoding="UTF-8" indent="yes"/>
  <xsl:template match="/">
    <html lang="ko">
      <head>
        <meta charset="utf-8"/>
        <meta name="viewport" content="width=device-width, initial-scale=1"/>
        <title><xsl:value-of select="/rss/channel/title"/> — RSS Feed</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; max-width: 780px; margin: 2rem auto; padding: 0 1.25rem; color: #0f172a; background: #ffffff; line-height: 1.6; }
          header { border-bottom: 1px solid #e2e8f0; padding-bottom: 1rem; margin-bottom: 1.5rem; }
          h1 { margin: 0 0 0.4rem; font-size: 1.5rem; }
          .desc { color: #475569; margin: 0 0 0.75rem; }
          .notice { font-size: 0.88rem; color: #334155; background: #f8fafc; border: 1px solid #e2e8f0; border-radius: 8px; padding: 0.75rem 1rem; }
          article { padding: 1rem 0; border-bottom: 1px solid #f1f5f9; }
          article h2 { margin: 0 0 0.35rem; font-size: 1.12rem; }
          article a { color: #0f172a; text-decoration: none; }
          article a:hover { color: #2563eb; text-decoration: underline; }
          .meta { font-size: 0.82rem; color: #64748b; margin-bottom: 0.4rem; }
          p { margin: 0; color: #334155; font-size: 0.94rem; }
        </style>
      </head>
      <body>
        <header>
          <h1><xsl:value-of select="/rss/channel/title"/></h1>
          <p class="desc"><xsl:value-of select="/rss/channel/description"/></p>
          <div class="notice">RSS 2.0 피드입니다. 피드 리더 앱에 현재 URL을 복사해 구독하거나 <a href="${escapeXml(siteUrl)}">${escapeXml(blogTitle)}</a>에서 바로 읽을 수 있습니다.</div>
        </header>
        <main>
          <xsl:for-each select="/rss/channel/item">
            <article>
              <h2><a href="{link}"><xsl:value-of select="title"/></a></h2>
              <div class="meta"><xsl:value-of select="pubDate"/></div>
              <p><xsl:value-of select="description"/></p>
            </article>
          </xsl:for-each>
        </main>
      </body>
    </html>
  </xsl:template>
</xsl:stylesheet>
`

export const readStaticContentSnapshot = ({
  postsDir = DEFAULT_POSTS_DIR,
  profilePath = DEFAULT_PROFILE_PATH,
} = {}) => {
  const profile = fs.existsSync(profilePath)
    ? JSON.parse(fs.readFileSync(profilePath, "utf8"))
    : {
        username: "aquila",
        name: "aquila",
        nickname: "aquila",
        profileImageUrl: "/avatar.png",
        blogTitle: "AquilaLog",
        homeIntroDescription: "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다",
      }

  const posts = []
  if (fs.existsSync(postsDir)) {
    const files = fs
      .readdirSync(postsDir)
      .filter((name) => name.endsWith(".md"))
      .sort()
    for (const file of files) {
      const raw = fs.readFileSync(path.join(postsDir, file), "utf8")
      const { data, body } = splitFrontmatter(raw)
      if (data.status && String(data.status).toLowerCase() !== "published") continue
      const id = String(data.id ?? data.legacyId ?? data.slug ?? file.replace(/\.md$/, "")).trim()
      const slug = String(data.slug ?? id).trim().normalize("NFC")
      const publishedAt = String(data.publishedAt || data.createdAt || "").trim()
      const createdAt = String(data.createdAt || publishedAt).trim()
      const modifiedAt = String(data.modifiedAt || publishedAt || createdAt).trim()
      posts.push({
        id,
        legacyId: typeof data.legacyId === "number" ? data.legacyId : null,
        slug,
        title: String(data.title || slug).trim(),
        listed: data.listed !== false,
        category: Array.isArray(data.category) ? data.category.map(String).filter(Boolean) : [],
        tags: Array.isArray(data.tags) ? data.tags.map(String).filter(Boolean) : [],
        summary: String(data.summary || "").trim(),
        summarySource: String(data.summarySource || (data.summary ? "MANUAL" : "NONE")),
        seriesName: typeof data.seriesName === "string" && data.seriesName.trim() ? data.seriesName.trim() : null,
        seriesOrder: typeof data.seriesOrder === "number" ? data.seriesOrder : null,
        publishedAt,
        createdAt,
        modifiedAt,
        thumbnail: typeof data.thumbnail === "string" ? data.thumbnail.trim() : "",
        canonicalUrl: typeof data.canonicalUrl === "string" && data.canonicalUrl.trim() ? data.canonicalUrl.trim() : null,
        authorName: String(data.authorName || profile.nickname || profile.name || "aquila").trim(),
        authorProfileImgUrl: String(data.authorProfileImgUrl || profile.profileImageUrl || "/avatar.png").trim(),
        wordCount: typeof data.wordCount === "number" ? data.wordCount : null,
        readingMinutes: typeof data.readingMinutes === "number" ? data.readingMinutes : null,
        body,
      })
    }
  }

  posts.sort((a, b) => {
    const timeDiff = toStableTimestamp(b.publishedAt || b.createdAt) - toStableTimestamp(a.publishedAt || a.createdAt)
    if (timeDiff !== 0) return timeDiff
    return Number(b.id) - Number(a.id) || b.id.localeCompare(a.id)
  })

  return { profile, posts }
}

const resolveEnclosureForPost = (post, publicDir, normalizedSiteUrl) => {
  const thumbBase = post.thumbnail ? post.thumbnail.split("#", 1)[0].trim() : ""
  let candidateRel = ""
  if (
    thumbBase.startsWith("/") &&
    !thumbBase.startsWith("//") &&
    !thumbBase.includes("..") &&
    !thumbBase.includes("\\") &&
    !/[\x00-\x1f\x7f]/.test(thumbBase)
  ) {
    candidateRel = thumbBase
  } else if (!thumbBase && post.slug && !post.slug.includes("/") && !post.slug.includes("..")) {
    candidateRel = `/og/${encodeURIComponent(post.slug)}.png`
  }

  if (candidateRel) {
    const localRelPath = candidateRel.startsWith("/og/")
      ? path.join("og", `${post.slug}.png`)
      : candidateRel.replace(/^\/+/, "")
    const resolvedRoot = path.resolve(publicDir)
    const absFile = path.resolve(resolvedRoot, localRelPath)
    if (!absFile.startsWith(`${resolvedRoot}${path.sep}`)) return null
    let length = 0
    try {
      const stat = fs.lstatSync(absFile)
      if (stat.isFile()) length = stat.size
    } catch {
      length = 0
    }
    const mime = extToImageMime(path.extname(localRelPath))
    return {
      url: `${normalizedSiteUrl}${candidateRel}`,
      length,
      type: mime,
    }
  }

  if (/^https?:\/\//i.test(thumbBase)) {
    try {
      const parsed = new URL(thumbBase)
      return {
        url: parsed.toString(),
        length: 0,
        type: extToImageMime(path.extname(parsed.pathname)),
      }
    } catch {
      return null
    }
  }
  return null
}

export const buildStaticArtifacts = ({
  postsDir = DEFAULT_POSTS_DIR,
  profilePath = DEFAULT_PROFILE_PATH,
  publicDir = DEFAULT_PUBLIC_DIR,
  siteUrl = DEFAULT_SITE_URL,
} = {}) => {
  const normalizedSiteUrl = siteUrl.replace(/\/+$/, "")
  const { profile, posts } = readStaticContentSnapshot({ postsDir, profilePath })
  const listedPosts = posts.filter((post) => post.listed)
  const blogTitle = profile.blogTitle || "AquilaLog"
  const blogDescription =
    profile.homeIntroDescription || "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다"
  const authorName = profile.nickname || profile.name || "aquila"

  // 1. Compact search-index.json + chunked inverted BM25 index & body snippet chunks
  /** @type {Record<string, number>} */
  const tagCounts = {}
  /** @type {Record<string, number>} */
  const categoryCounts = {}
  /** @type {Map<string, typeof listedPosts>} */
  const postsByTag = new Map()
  /** @type {Array<{ id: string, bodyText: string }>} */
  const fullBodyRecords = []

  const INVERTED_FIELDS = [
    "title",
    "tagsText",
    "categoryText",
    "seriesName",
    "summary",
    "titleChoseong",
    "tagsChoseong",
    "bodyText",
  ]
  /** @type {string[]} */
  const invertedDocIds = []
  /** @type {number[][]} */
  const invertedFieldLengths = INVERTED_FIELDS.map(() => [])
  /** @type {Map<string, number[]>} */
  const invertedPostingsMap = new Map()
  const TOKEN_SPLIT_RE = /[\s\p{P}\p{S}]+/u

  const addDocumentToInvertedIndex = (doc) => {
    const docIdx = invertedDocIds.length
    invertedDocIds.push(String(doc.id))
    for (let fieldIdx = 0; fieldIdx < INVERTED_FIELDS.length; fieldIdx += 1) {
      const fieldName = INVERTED_FIELDS[fieldIdx]
      const rawText = String(doc[fieldName] || "").normalize("NFC").trim().toLowerCase()
      const tokens = rawText
        ? rawText
            .split(TOKEN_SPLIT_RE)
            .filter(Boolean)
            .map((tok) => (tok.length > 64 ? tok.slice(0, 64) : tok))
        : []
      invertedFieldLengths[fieldIdx].push(tokens.length)
      /** @type {Map<string, number>} */
      const termFreq = new Map()
      for (const tok of tokens) {
        termFreq.set(tok, (termFreq.get(tok) || 0) + 1)
      }
      for (const [term, tf] of termFreq.entries()) {
        let posting = invertedPostingsMap.get(term)
        if (!posting) {
          posting = []
          invertedPostingsMap.set(term, posting)
        }
        posting.push(docIdx, fieldIdx, tf)
      }
    }
  }

  const searchItems = listedPosts.map((post) => {
    for (const tag of post.tags) {
      const trimmed = tag.trim()
      if (!trimmed || trimmed.toLowerCase() === "pinned") continue
      tagCounts[trimmed] = (tagCounts[trimmed] || 0) + 1
      const list = postsByTag.get(trimmed) || []
      list.push(post)
      postsByTag.set(trimmed, list)
    }
    for (const cat of post.category) {
      const trimmed = cat.trim()
      if (!trimmed) continue
      categoryCounts[trimmed] = (categoryCounts[trimmed] || 0) + 1
    }

    const plainBody = markdownToPlainText(post.body).slice(0, MAX_SEARCH_BODY_CHARS)
    fullBodyRecords.push({ id: post.id, bodyText: plainBody })

    addDocumentToInvertedIndex({
      id: post.id,
      title: post.title,
      tagsText: post.tags.join(" "),
      categoryText: post.category.join(" "),
      seriesName: post.seriesName || "",
      summary: post.summary,
      titleChoseong: extractHangulChoseong(post.title),
      tagsChoseong: extractHangulChoseong(post.tags.join(" ")),
      bodyText: plainBody,
    })

    return {
      id: post.id,
      slug: post.slug,
      title: post.title,
      summary: post.summary,
      summarySource: post.summarySource,
      tags: post.tags,
      category: post.category,
      seriesName: post.seriesName,
      seriesOrder: post.seriesOrder,
      publishedAt: post.publishedAt,
      createdAt: post.createdAt,
      modifiedAt: post.modifiedAt,
      thumbnail: post.thumbnail || undefined,
      authorName: post.authorName,
      authorProfileImgUrl: post.authorProfileImgUrl,
      wordCount: post.wordCount,
      readingMinutes: post.readingMinutes,
      bodyText: plainBody.slice(0, SEARCH_INDEX_PREVIEW_CHARS),
    }
  })

  const searchChunksDir = path.join(publicDir, "search-chunks")
  fs.mkdirSync(searchChunksDir, { recursive: true })
  const sortedTerms = Array.from(invertedPostingsMap.keys()).sort((a, b) => (a < b ? -1 : a > b ? 1 : 0))
  const avgFieldLengths = invertedFieldLengths.map((lengths) => {
    if (lengths.length === 0) return 0
    const sum = lengths.reduce((acc, n) => acc + n, 0)
    return Math.round((sum / lengths.length) * 100) / 100
  })
  const invertedIndexPayload = {
    v: 1,
    fields: INVERTED_FIELDS,
    docIds: invertedDocIds,
    fieldLengths: invertedFieldLengths,
    avgFieldLengths,
    terms: sortedTerms,
    postings: sortedTerms.map((term) => invertedPostingsMap.get(term) || []),
  }
  const invertedIndexJson = JSON.stringify(invertedIndexPayload)
  fs.writeFileSync(
    path.join(searchChunksDir, "inverted-index.json"),
    invertedIndexJson,
    "utf8"
  )

  const snippetChunkDescriptors = []
  const expectedSnippetFiles = new Set(["inverted-index.json"])
  for (let i = 0; i < fullBodyRecords.length; i += SNIPPET_CHUNK_SIZE) {
    const chunkIndex = Math.floor(i / SNIPPET_CHUNK_SIZE)
    const chunkId = String(chunkIndex)
    const fileName = `snippets-${chunkId}.json`
    expectedSnippetFiles.add(fileName)
    const slice = fullBodyRecords.slice(i, i + SNIPPET_CHUNK_SIZE)
    /** @type {Record<string, string>} */
    const payload = {}
    for (const entry of slice) {
      payload[entry.id] = entry.bodyText
    }
    fs.writeFileSync(path.join(searchChunksDir, fileName), JSON.stringify(payload), "utf8")
    snippetChunkDescriptors.push({
      id: chunkId,
      url: `/search-chunks/${fileName}`,
      postIds: slice.map((entry) => entry.id),
    })
  }
  for (const existing of fs.readdirSync(searchChunksDir)) {
    if (existing.endsWith(".json") && !expectedSnippetFiles.has(existing)) {
      fs.unlinkSync(path.join(searchChunksDir, existing))
    }
  }

  const searchIndex = {
    version: 2,
    totalCount: searchItems.length,
    tagCounts,
    categoryCounts,
    posts: searchItems,
    chunks: {
      invertedIndexUrl: "/search-chunks/inverted-index.json",
      snippetChunks: snippetChunkDescriptors,
    },
  }

  // 2. sitemap.xml (includes /tags and /tags/<tag>)
  const latestLastmod = listedPosts.reduce((latest, post) => {
    const candidate = toIsoOrFallback(post.modifiedAt || post.publishedAt || post.createdAt)
    return Date.parse(candidate) > Date.parse(latest) ? candidate : latest
  }, "1970-01-01T00:00:00.000Z")
  const profileModifiedMs =
    typeof profile?.modifiedAt === "string" ? Date.parse(profile.modifiedAt) : Number.NaN
  const aboutLastmod =
    Number.isFinite(profileModifiedMs) && profileModifiedMs > Date.parse(latestLastmod)
      ? new Date(profileModifiedMs).toISOString()
      : latestLastmod

  const sortedTags = Array.from(postsByTag.keys()).sort((a, b) => a.localeCompare(b, "ko"))

  const sitemapEntries = [
    { loc: normalizedSiteUrl, lastmod: latestLastmod, changefreq: "daily", priority: "1" },
    { loc: `${normalizedSiteUrl}/projects`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.7" },
    { loc: `${normalizedSiteUrl}/easysubway`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/download`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/about`, lastmod: aboutLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/series`, lastmod: latestLastmod, changefreq: "weekly", priority: "0.8" },
    { loc: `${normalizedSiteUrl}/tags`, lastmod: latestLastmod, changefreq: "weekly", priority: "0.7" },
    ...sortedTags.map((tag) => ({
      loc: `${normalizedSiteUrl}/tags/${encodeURIComponent(tag)}`,
      lastmod: latestLastmod,
      changefreq: "weekly",
      priority: "0.6",
    })),
    ...listedPosts.map((post) => ({
      loc: `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`,
      lastmod: toIsoOrFallback(post.modifiedAt || post.publishedAt || post.createdAt),
      changefreq: "daily",
      priority: "0.7",
    })),
  ]

  const sitemapXml =
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    sitemapEntries
      .map(
        (entry) =>
          `<url><loc>${escapeXml(entry.loc)}</loc><lastmod>${escapeXml(entry.lastmod)}</lastmod><changefreq>${entry.changefreq}</changefreq><priority>${entry.priority}</priority></url>`
      )
      .join("\n") +
    "\n</urlset>\n"

  // 3. robots.txt
  const robotsTxt = [
    "User-agent: *",
    "Allow: /",
    "",
    `Sitemap: ${normalizedSiteUrl}/sitemap.xml`,
    "",
  ].join("\n")

  // 4. rss.xsl + rss.xml + feed.xml + per-tag /tags/<tag>/rss.xml
  const feedHtmlByPostId = new Map()
  for (const post of listedPosts) {
    feedHtmlByPostId.set(post.id, markdownToFeedHtml(post.body, normalizedSiteUrl))
  }

  /**
   * @param {string} selfPath
   * @param {typeof listedPosts} targetPosts
   * @param {{ title?: string, description?: string, link?: string }} [channelMeta]
   */
  const buildRss = (selfPath, targetPosts, channelMeta = {}) => {
    const channelTitle = channelMeta.title || blogTitle
    const channelDescription = channelMeta.description || blogDescription
    const channelLink = channelMeta.link || normalizedSiteUrl

    const itemsXml = targetPosts
      .slice(0, 50)
      .map((post) => {
        const link = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
        const pubDate = new Date(toStableTimestamp(post.publishedAt || post.createdAt)).toUTCString()
        const cats = post.tags
          .slice(0, 10)
          .map((tag) => `      <category>${escapeXml(tag)}</category>`)
        const contentHtml = feedHtmlByPostId.get(post.id) || ""
        const enclosure = resolveEnclosureForPost(post, publicDir, normalizedSiteUrl)
        return [
          "    <item>",
          `      <title>${escapeXml(post.title)}</title>`,
          `      <link>${escapeXml(link)}</link>`,
          `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
          ...(post.summary ? [`      <description>${escapeXml(post.summary)}</description>`] : []),
          ...(contentHtml
            ? [`      <content:encoded><![CDATA[${escapeCdata(contentHtml)}]]></content:encoded>`]
            : []),
          ...(enclosure
            ? [
                `      <enclosure url="${escapeXml(enclosure.url)}" length="${enclosure.length}" type="${escapeXml(enclosure.type)}" />`,
              ]
            : []),
          ...(post.authorName ? [`      <dc:creator>${escapeXml(post.authorName)}</dc:creator>`] : []),
          ...cats,
          `      <pubDate>${pubDate}</pubDate>`,
          "    </item>",
        ].join("\n")
      })
      .join("\n")

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<?xml-stylesheet type="text/xsl" href="/rss.xsl"?>',
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">',
      "  <channel>",
      `    <title>${escapeXml(channelTitle)}</title>`,
      `    <link>${escapeXml(channelLink)}</link>`,
      `    <atom:link href="${escapeXml(`${normalizedSiteUrl}${selfPath}`)}" rel="self" type="application/rss+xml; charset=utf-8" />`,
      `    <description>${escapeXml(channelDescription)}</description>`,
      "    <language>ko-KR</language>",
      `    <lastBuildDate>${new Date(Date.parse(latestLastmod)).toUTCString()}</lastBuildDate>`,
      itemsXml,
      "  </channel>",
      "</rss>",
      "",
    ]
      .filter((line) => line.length > 0)
      .join("\n")
  }

  const rssXsl = buildRssXslStylesheet(blogTitle, normalizedSiteUrl)
  const rssXml = buildRss("/rss.xml", listedPosts)
  const feedXml = buildRss("/feed.xml", listedPosts)

  // 5. feed.json (JSON Feed 1.1 with content_html)
  const feedJson = `${JSON.stringify(
    {
      version: "https://jsonfeed.org/version/1.1",
      title: blogTitle,
      home_page_url: normalizedSiteUrl,
      feed_url: `${normalizedSiteUrl}/feed.json`,
      description: blogDescription,
      language: "ko-KR",
      authors: [{ name: authorName, url: `${normalizedSiteUrl}/about` }],
      items: listedPosts.slice(0, 50).map((post) => {
        const canonicalUrl = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
        const imageBase = post.thumbnail ? post.thumbnail.split("#", 1)[0].trim() : ""
        const safeThumbImage = imageBase ? toSafeFeedUrl(imageBase, normalizedSiteUrl, false) : ""
        const image =
          safeThumbImage ||
          (!imageBase && post.slug && !post.slug.includes("/") && !post.slug.includes("..")
            ? `${normalizedSiteUrl}/og/${encodeURIComponent(post.slug)}.png`
            : undefined)
        const contentHtml = feedHtmlByPostId.get(post.id) || ""
        return {
          id: canonicalUrl,
          url: canonicalUrl,
          title: post.title,
          content_text: post.summary || post.title,
          ...(contentHtml ? { content_html: contentHtml } : {}),
          ...(post.summary ? { summary: post.summary } : {}),
          ...(image ? { image } : {}),
          date_published: toIsoOrFallback(post.publishedAt || post.createdAt),
          date_modified: toIsoOrFallback(post.modifiedAt || post.publishedAt || post.createdAt),
          authors: [{ name: post.authorName }],
          ...(post.tags.length > 0 ? { tags: post.tags.slice(0, 10) } : {}),
        }
      }),
    },
    null,
    2
  )}\n`

  // 6. llms.txt & llms-full.txt & raw markdown copies public/posts/<slug>.md
  const llmsLines = [
    `# ${blogTitle}`,
    "",
    `> ${blogDescription}`,
    "",
    "## Full Content Export",
    `- [Full Markdown Corpus](${normalizedSiteUrl}/llms-full.txt)`,
    "",
    "## Primary Pages",
    `- [Home](${normalizedSiteUrl})`,
    `- [Projects](${normalizedSiteUrl}/projects)`,
    `- [EasySubway](${normalizedSiteUrl}/easysubway)`,
    `- [About](${normalizedSiteUrl}/about)`,
    `- [Series](${normalizedSiteUrl}/series)`,
    `- [Tags](${normalizedSiteUrl}/tags)`,
    `- [RSS Feed](${normalizedSiteUrl}/rss.xml)`,
    `- [JSON Feed](${normalizedSiteUrl}/feed.json)`,
    "",
    "## Recent Posts",
    ...listedPosts.slice(0, 50).map((post) => {
      const url = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
      const mdUrl = `${normalizedSiteUrl}/posts/${encodeURIComponent(post.slug)}.md`
      const desc = post.summary ? `: ${post.summary}` : ""
      return `- [${post.title}](${url}) ([Markdown](${mdUrl}))${desc}`
    }),
    "",
  ]
  const llmsTxt = llmsLines.join("\n")

  const llmsFullSections = [
    `# ${blogTitle} — Full Content Export`,
    "",
    `> ${blogDescription}`,
    `> Source: ${normalizedSiteUrl}`,
    "",
    ...listedPosts.map((post) => {
      const url = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
      const mdUrl = `${normalizedSiteUrl}/posts/${encodeURIComponent(post.slug)}.md`
      const tagsLine = post.tags.length > 0 ? `Tags: ${post.tags.join(", ")}` : ""
      return [
        "---",
        `## ${post.title}`,
        `URL: ${url}`,
        `Markdown: ${mdUrl}`,
        `Published: ${toIsoOrFallback(post.publishedAt || post.createdAt)}`,
        ...(tagsLine ? [tagsLine] : []),
        ...(post.summary ? [`Summary: ${post.summary}`] : []),
        "",
        post.body,
        "",
      ].join("\n")
    }),
  ]
  const llmsFullTxt = llmsFullSections.join("\n")

  fs.mkdirSync(publicDir, { recursive: true })
  const searchIndexText = JSON.stringify(searchIndex)
  fs.writeFileSync(path.join(publicDir, "search-index.json"), searchIndexText, "utf8")
  fs.writeFileSync(path.join(publicDir, "sitemap.xml"), sitemapXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "robots.txt"), robotsTxt, "utf8")
  fs.writeFileSync(path.join(publicDir, "rss.xsl"), rssXsl, "utf8")
  fs.writeFileSync(path.join(publicDir, "rss.xml"), rssXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "feed.xml"), feedXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "feed.json"), feedJson, "utf8")
  fs.writeFileSync(path.join(publicDir, "llms.txt"), llmsTxt, "utf8")
  fs.writeFileSync(path.join(publicDir, "llms-full.txt"), llmsFullTxt, "utf8")

  // Per-tag RSS feeds: public/tags/<tag>/rss.xml
  const tagsRootDir = path.join(publicDir, "tags")
  fs.mkdirSync(tagsRootDir, { recursive: true })
  const expectedTagDirs = new Set()
  for (const tag of sortedTags) {
    const safeDirName = tag.normalize("NFC")
    if (!safeDirName || safeDirName.includes("/") || safeDirName.includes("..")) continue
    expectedTagDirs.add(safeDirName)
    const tagDir = path.join(tagsRootDir, safeDirName)
    fs.mkdirSync(tagDir, { recursive: true })
    const tagPosts = postsByTag.get(tag) || []
    const tagRss = buildRss(`/tags/${encodeURIComponent(safeDirName)}/rss.xml`, tagPosts, {
      title: `${blogTitle} — #${tag}`,
      description: `${blogTitle}에서 #${tag} 태그로 분류된 글 모음`,
      link: `${normalizedSiteUrl}/tags/${encodeURIComponent(safeDirName)}`,
    })
    fs.writeFileSync(path.join(tagDir, "rss.xml"), tagRss, "utf8")
  }
  for (const entry of fs.readdirSync(tagsRootDir, { withFileTypes: true })) {
    if (entry.isDirectory() && !expectedTagDirs.has(entry.name)) {
      fs.rmSync(path.join(tagsRootDir, entry.name), { recursive: true, force: true })
    }
  }

  // Raw per-post Markdown exports: public/posts/<slug>.md (exported to out/posts/<slug>.md)
  const publicPostsDir = path.join(publicDir, "posts")
  fs.mkdirSync(publicPostsDir, { recursive: true })
  const expectedMdFiles = new Set()
  for (const post of listedPosts) {
    const slug = post.slug.normalize("NFC")
    if (!slug || slug.includes("/") || slug.includes("..")) continue
    const fileName = `${slug}.md`
    expectedMdFiles.add(fileName)
    const rawDoc = [
      `# ${post.title}`,
      "",
      `- URL: ${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`,
      `- Published: ${toIsoOrFallback(post.publishedAt || post.createdAt)}`,
      ...(post.tags.length > 0 ? [`- Tags: ${post.tags.join(", ")}`] : []),
      ...(post.summary ? [`- Summary: ${post.summary}`] : []),
      "",
      post.body,
      "",
    ].join("\n")
    fs.writeFileSync(path.join(publicPostsDir, fileName), rawDoc, "utf8")
  }
  for (const entry of fs.readdirSync(publicPostsDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md") && !expectedMdFiles.has(entry.name)) {
      fs.unlinkSync(path.join(publicPostsDir, entry.name))
    }
  }

  return {
    postCount: listedPosts.length,
    tagCount: Object.keys(tagCounts).length,
    searchIndexBytes: Buffer.byteLength(searchIndexText, "utf8"),
    invertedIndexBytes: Buffer.byteLength(invertedIndexJson, "utf8"),
    snippetChunkCount: snippetChunkDescriptors.length,
  }
}

export const buildAllStaticArtifactsAsync = async ({
  postsDir = DEFAULT_POSTS_DIR,
  profilePath = DEFAULT_PROFILE_PATH,
  publicDir = DEFAULT_PUBLIC_DIR,
  siteUrl = DEFAULT_SITE_URL,
} = {}) => {
  const { profile, posts } = readStaticContentSnapshot({ postsDir, profilePath })

  const mermaidResult = await prerenderMermaidDiagrams({ postsDir })
  const ogResult = await generateStaticOgImages({
    posts,
    profile,
    publicDir,
    siteUrl,
  })
  // Build RSS/JSON/sitemap/search AFTER OG images exist so RSS enclosures record exact OG file bytes.
  const artifactResult = buildStaticArtifacts({ postsDir, profilePath, publicDir, siteUrl })
  return {
    ...artifactResult,
    ogImageCount: ogResult.count,
    ogTotalBytes: ogResult.totalBytes,
    mermaidDiagrams: mermaidResult.totalDiagrams,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  buildAllStaticArtifactsAsync()
    .then((result) => {
      console.log(
        `[static-artifacts] ok | posts=${result.postCount} tags=${result.tagCount} searchIndex=${(result.searchIndexBytes / 1024).toFixed(1)}KB invertedIndex=${(result.invertedIndexBytes / 1024).toFixed(1)}KB chunks=${result.snippetChunkCount} og=${result.ogImageCount} (${(result.ogTotalBytes / 1024).toFixed(1)}KB) mermaid=${result.mermaidDiagrams}`
      )
    })
    .catch((error) => {
      console.error("[static-artifacts] failed:", error)
      process.exit(1)
    })
}
