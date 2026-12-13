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
import {
  markdownToPlainText,
  splitFrontmatter,
  toStableTimestamp,
} from "../../packages/shared-utils/src/index.mjs"
import { writeFeedAndDiscoveryArtifacts } from "./artifact-feeds-writer.mjs"
import { buildAndWriteSearchArtifacts } from "./artifact-search-index.mjs"
import { markdownToFeedHtml } from "./feed-html.mjs"
import { generateStaticOgImages } from "./generate-og-images.mjs"
import { prerenderMermaidDiagrams } from "./prerender-mermaid.mjs"

export { markdownToFeedHtml, markdownToPlainText }

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const DEFAULT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const DEFAULT_PROFILE_PATH = path.join(REPO_ROOT, "content", "profile.json")
const DEFAULT_PUBLIC_DIR = path.join(REPO_ROOT, "public")
const DEFAULT_SITE_URL = String(CONFIG.link || "https://www.aquilaxk.site").replace(/\/+$/, "")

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
  snapshot,
} = {}) => {
  const normalizedSiteUrl = siteUrl.replace(/\/+$/, "")
  const { profile, posts } = snapshot ?? readStaticContentSnapshot({ postsDir, profilePath })
  const listedPosts = posts.filter((post) => post.listed)
  const blogTitle = profile.blogTitle || "AquilaLog"
  const blogDescription =
    profile.homeIntroDescription || "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다"
  const authorName = profile.nickname || profile.name || "aquila"

  const {
    tagCounts,
    postsByTag,
    fullPlainTextByPostId,
    searchIndexText,
    invertedIndexJson,
    snippetChunkCount,
  } = buildAndWriteSearchArtifacts(listedPosts, publicDir)

  writeFeedAndDiscoveryArtifacts({
    profile,
    listedPosts,
    postsByTag,
    fullPlainTextByPostId,
    publicDir,
    normalizedSiteUrl,
    blogTitle,
    blogDescription,
    authorName,
  })

  return {
    postCount: listedPosts.length,
    tagCount: Object.keys(tagCounts).length,
    searchIndexBytes: Buffer.byteLength(searchIndexText, "utf8"),
    invertedIndexBytes: Buffer.byteLength(invertedIndexJson, "utf8"),
    snippetChunkCount,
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
  const snapshot = { profile, posts }
  const artifactResult = buildStaticArtifacts({
    postsDir,
    profilePath,
    publicDir,
    siteUrl,
    snapshot,
  })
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
