#!/usr/bin/env node
/**
 * Generates build-time static public artifacts from `content/posts/*.md` and `content/profile.json`:
 * - public/search-index.json
 * - public/sitemap.xml
 * - public/robots.txt
 * - public/rss.xml & public/feed.xml
 * - public/feed.json
 * - public/llms.txt
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { parse as parseYaml } from "yaml"

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const DEFAULT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const DEFAULT_PROFILE_PATH = path.join(REPO_ROOT, "content", "profile.json")
const DEFAULT_PUBLIC_DIR = path.join(REPO_ROOT, "public")
const DEFAULT_SITE_URL = String(CONFIG.link || "https://www.aquilaxk.site").replace(/\/+$/, "")

// 임의·조정 가능 값: 검색 인덱스 항목당 본문 평문 최대 길이(장문 기술 글 2만 자 이상도 끝부분까지 누락 없이 검색되도록 설정).
const MAX_SEARCH_BODY_CHARS = 32_000

/** @param {string} raw */
const splitFrontmatter = (raw) => {
  const match = String(raw || "").match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
  if (!match) return { data: /** @type {Record<string, any>} */ ({}), body: String(raw || "") }
  return { data: /** @type {Record<string, any>} */ (parseYaml(match[1]) || {}), body: match[2].trim() }
}

/** @param {string} markdown */
export const markdownToPlainText = (markdown) =>
  String(markdown || "")
    .replace(/```mermaid[\s\S]*?```/gi, " ")
    .replace(/```[\s\S]*?```/g, (block) =>
      block
        .replace(/^```[^\n]*\n?/, "")
        .replace(/\n?```$/, "")
    )
    .replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
    .replace(/:::[a-zA-Z0-9_-]+[^\n]*/g, " ")
    .replace(/:::/g, " ")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_`~|]/g, " ")
    .replace(/<\/?[a-zA-Z][^>]*>/g, " ")
    .replace(/\s+/g, " ")
    .trim()

/** @param {unknown} value */
const escapeXml = (value) =>
  String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&apos;")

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

  // 1. search-index.json
  /** @type {Record<string, number>} */
  const tagCounts = {}
  /** @type {Record<string, number>} */
  const categoryCounts = {}
  const searchItems = listedPosts.map((post) => {
    for (const tag of post.tags) {
      const trimmed = tag.trim()
      if (!trimmed || trimmed.toLowerCase() === "pinned") continue
      tagCounts[trimmed] = (tagCounts[trimmed] || 0) + 1
    }
    for (const cat of post.category) {
      const trimmed = cat.trim()
      if (!trimmed) continue
      categoryCounts[trimmed] = (categoryCounts[trimmed] || 0) + 1
    }
    const plainBody = markdownToPlainText(post.body)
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
      bodyText: plainBody.slice(0, MAX_SEARCH_BODY_CHARS),
    }
  })

  const searchIndex = {
    version: 1,
    totalCount: searchItems.length,
    tagCounts,
    categoryCounts,
    posts: searchItems,
  }

  // 2. sitemap.xml
  const latestLastmod = listedPosts.reduce((latest, post) => {
    const candidate = toIsoOrFallback(post.modifiedAt || post.publishedAt || post.createdAt)
    return Date.parse(candidate) > Date.parse(latest) ? candidate : latest
  }, "1970-01-01T00:00:00.000Z")

  const sitemapEntries = [
    { loc: normalizedSiteUrl, lastmod: latestLastmod, changefreq: "daily", priority: "1" },
    { loc: `${normalizedSiteUrl}/projects`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.7" },
    { loc: `${normalizedSiteUrl}/easysubway`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/download`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/about`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/series`, lastmod: latestLastmod, changefreq: "weekly", priority: "0.8" },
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

  // 4. rss.xml & feed.xml
  /** @param {string} selfPath */
  const buildRss = (selfPath) => {
    const itemsXml = listedPosts
      .slice(0, 50)
      .map((post) => {
        const link = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
        const pubDate = new Date(toStableTimestamp(post.publishedAt || post.createdAt)).toUTCString()
        const cats = post.tags
          .slice(0, 10)
          .map((tag) => `      <category>${escapeXml(tag)}</category>`)
        return [
          "    <item>",
          `      <title>${escapeXml(post.title)}</title>`,
          `      <link>${escapeXml(link)}</link>`,
          `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
          ...(post.summary ? [`      <description>${escapeXml(post.summary)}</description>`] : []),
          ...(post.authorName ? [`      <dc:creator>${escapeXml(post.authorName)}</dc:creator>`] : []),
          ...cats,
          `      <pubDate>${pubDate}</pubDate>`,
          "    </item>",
        ].join("\n")
      })
      .join("\n")

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/">',
      "  <channel>",
      `    <title>${escapeXml(blogTitle)}</title>`,
      `    <link>${escapeXml(normalizedSiteUrl)}</link>`,
      `    <atom:link href="${escapeXml(`${normalizedSiteUrl}${selfPath}`)}" rel="self" type="application/rss+xml; charset=utf-8" />`,
      `    <description>${escapeXml(blogDescription)}</description>`,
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

  const rssXml = buildRss("/rss.xml")
  const feedXml = buildRss("/feed.xml")

  // 5. feed.json (JSON Feed 1.1)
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
        const imageBase = post.thumbnail ? post.thumbnail.split("#", 1)[0] : ""
        const image = imageBase
          ? imageBase.startsWith("http")
            ? imageBase
            : `${normalizedSiteUrl}${imageBase}`
          : undefined
        return {
          id: canonicalUrl,
          url: canonicalUrl,
          title: post.title,
          content_text: post.summary || post.title,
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

  // 6. llms.txt
  const llmsLines = [
    `# ${blogTitle}`,
    "",
    `> ${blogDescription}`,
    "",
    "## Primary Pages",
    `- [Home](${normalizedSiteUrl})`,
    `- [Projects](${normalizedSiteUrl}/projects)`,
    `- [EasySubway](${normalizedSiteUrl}/easysubway)`,
    `- [About](${normalizedSiteUrl}/about)`,
    `- [Series](${normalizedSiteUrl}/series)`,
    `- [RSS Feed](${normalizedSiteUrl}/rss.xml)`,
    `- [JSON Feed](${normalizedSiteUrl}/feed.json)`,
    "",
    "## Recent Posts",
    ...listedPosts.slice(0, 50).map((post) => {
      const url = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
      return post.summary ? `- [${post.title}](${url}): ${post.summary}` : `- [${post.title}](${url})`
    }),
    "",
  ]
  const llmsTxt = llmsLines.join("\n")

  fs.mkdirSync(publicDir, { recursive: true })
  fs.writeFileSync(path.join(publicDir, "search-index.json"), JSON.stringify(searchIndex), "utf8")
  fs.writeFileSync(path.join(publicDir, "sitemap.xml"), sitemapXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "robots.txt"), robotsTxt, "utf8")
  fs.writeFileSync(path.join(publicDir, "rss.xml"), rssXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "feed.xml"), feedXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "feed.json"), feedJson, "utf8")
  fs.writeFileSync(path.join(publicDir, "llms.txt"), llmsTxt, "utf8")

  return {
    postCount: listedPosts.length,
    tagCount: Object.keys(tagCounts).length,
    searchIndexBytes: Buffer.byteLength(JSON.stringify(searchIndex), "utf8"),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const result = buildStaticArtifacts()
  console.log(
    `[static-artifacts] ok | posts=${result.postCount} tags=${result.tagCount} searchIndex=${(result.searchIndexBytes / 1024).toFixed(1)}KB`
  )
}
