#!/usr/bin/env node
/**
 * Syncs Published blog posts, images, and Notion-hosted media from a Notion database
 * into `content/posts/*.md`, `public/post-images/*`, and `public/post-media/*`.
 *
 * When NOTION_TOKEN is unset, exits 0 without modifying the local snapshot
 * so offline, PR, and fork builds always succeed.
 */
import dns from "node:dns/promises"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  formatBookmarkMetadataComment,
  unfurlBookmarkMetadata,
} from "./bookmark-unfurl.mjs"
import { serializeJsonFrontmatter } from "./frontmatter.mjs"
import {
  assertSafeExternalUrl,
  createConcurrencyLimiter,
  DEFAULT_FETCH_TIMEOUT_MS,
  DEFAULT_RETRY_BASE_DELAY_MS,
  isPublicExternalHostname,
} from "./network-safety.mjs"
import { notionBlocksToMarkdown } from "./notion-blocks-to-markdown.mjs"
import { createNotionRestClient } from "./notion-rest-client.mjs"
import { estimateReadingStats } from "./reading-stats.mjs"
import { fetchBlockTree, queryPublishedPages } from "./sync-notion-query.mjs"
import {
  collectReferencedAssetFilenames,
  downloadImageToStaticDir,
  downloadMediaToStaticDir,
  isSafeStaticPostImagePath,
  isSafeStaticPostMediaPath,
  MAX_OPTIMIZED_IMAGE_WIDTH,
  optimizeDownloadedImageBuffer,
  pruneOrphanAssetsInDir,
  PUBLIC_IMAGES_DIR,
  PUBLIC_MEDIA_DIR,
} from "./sync-assets.mjs"
import {
  applyThumbnailFocus,
  buildPageIdentityCatalog,
  getBooleanProp,
  getDateProp,
  getMultiSelectProp,
  getNumberProp,
  getTextProp,
  getThumbnailPropUrl,
  getTitleProp,
  isFutureScheduledPublish,
  loadDefaultAuthor,
  loadSyncCache,
  normalizeNotionId,
  NOTION_SYNC_CONVERTER_VERSION,
  readExistingCachedPostIfUnchanged,
  resolveCachePostsDir,
  saveSyncCache,
  sha256Text,
  writeSyncedPostsAndPruneAssets,
} from "./sync-cache-and-props.mjs"
import { PROFILE_IMAGE_MAX_WIDTH, syncNotionProfile } from "./sync-profile.mjs"

export {
  assertSafeExternalUrl,
  collectReferencedAssetFilenames,
  downloadImageToStaticDir,
  downloadMediaToStaticDir,
  estimateReadingStats,
  fetchBlockTree,
  isFutureScheduledPublish,
  isPublicExternalHostname,
  isSafeStaticPostImagePath,
  isSafeStaticPostMediaPath,
  MAX_OPTIMIZED_IMAGE_WIDTH,
  normalizeNotionId,
  NOTION_SYNC_CONVERTER_VERSION,
  optimizeDownloadedImageBuffer,
  pruneOrphanAssetsInDir,
}

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const CONTENT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const CONTENT_PROFILE_PATH = path.join(REPO_ROOT, "content", "profile.json")
const DEFAULT_SYNC_CACHE_PATH = path.join(REPO_ROOT, ".cache", "notion-sync", "cache.json")

export const DEFAULT_NOTION_DATABASE_ID = CONFIG.notion.databaseId
export const DEFAULT_NOTION_DATA_SOURCE_ID = CONFIG.notion.dataSourceId
export const DEFAULT_NOTION_PROFILE_PAGE_ID = CONFIG.notion.profilePageId || ""

// 근거·제약 고정 값: Notion API 공식 평균 3 req/s 레이트 리밋 기준.
const DEFAULT_NOTION_CONCURRENCY = 3
const DEFAULT_NOTION_MIN_INTERVAL_MS = 340
export const DEFAULT_NOTION_RETRY_OPTIONS = Object.freeze({
  maxRetries: 4,
  initialRetryDelayMs: 1_000,
  maxRetryDelayMs: 30_000,
})

export const createNotionClient = (
  token,
  {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    retry = DEFAULT_NOTION_RETRY_OPTIONS,
  } = {}
) =>
  createNotionRestClient(token, {
    fetchImpl,
    timeoutMs,
    retry,
  })

export const resolveNotionDataSourceId = async (
  notion,
  {
    databaseId = DEFAULT_NOTION_DATABASE_ID,
    dataSourceId = "",
  } = {}
) => {
  const explicitDataSourceId = normalizeNotionId(dataSourceId)
  if (explicitDataSourceId) return explicitDataSourceId

  const normalizedDatabaseId = normalizeNotionId(databaseId)
  const normalizedDefaultDatabaseId = normalizeNotionId(DEFAULT_NOTION_DATABASE_ID)
  const normalizedDefaultDataSourceId = normalizeNotionId(DEFAULT_NOTION_DATA_SOURCE_ID)

  if (
    normalizedDefaultDataSourceId &&
    (!normalizedDatabaseId || normalizedDatabaseId === normalizedDefaultDatabaseId)
  ) {
    return normalizedDefaultDataSourceId
  }

  if (!normalizedDatabaseId) {
    return normalizedDefaultDataSourceId
  }

  try {
    const db = await notion.databases.retrieve({ database_id: normalizedDatabaseId })
    const discovered = Array.isArray(db?.data_sources) ? db.data_sources[0]?.id : ""
    if (typeof discovered === "string" && discovered.trim()) {
      return normalizeNotionId(discovered)
    }
  } catch {
    // Fall back to treating the supplied identifier directly as a data source ID.
  }

  return normalizedDatabaseId
}

export const resolveNotionProfilePageId = ({
  profilePageId = undefined,
  databaseId = DEFAULT_NOTION_DATABASE_ID,
  dataSourceId = "",
} = {}) => {
  if (profilePageId !== undefined) {
    return normalizeNotionId(profilePageId)
  }
  const envProfilePageId = normalizeNotionId(process.env.NOTION_PROFILE_PAGE_ID || "")
  if (envProfilePageId) return envProfilePageId

  const normalizedDefaultProfilePageId = normalizeNotionId(DEFAULT_NOTION_PROFILE_PAGE_ID)
  if (!normalizedDefaultProfilePageId) return ""

  const normalizedDatabaseId = normalizeNotionId(databaseId)
  const normalizedDataSourceId = normalizeNotionId(dataSourceId)
  const normalizedDefaultDatabaseId = normalizeNotionId(DEFAULT_NOTION_DATABASE_ID)
  const normalizedDefaultDataSourceId = normalizeNotionId(DEFAULT_NOTION_DATA_SOURCE_ID)
  const isCanonicalDatabase =
    !normalizedDatabaseId || normalizedDatabaseId === normalizedDefaultDatabaseId
  const isCanonicalDataSource =
    !normalizedDataSourceId ||
    (Boolean(normalizedDefaultDataSourceId) && normalizedDataSourceId === normalizedDefaultDataSourceId)

  return isCanonicalDatabase && isCanonicalDataSource ? normalizedDefaultProfilePageId : ""
}

const syncSingleNotionPage = async (page, context) => {
  const {
    notion,
    apiLimiter,
    pageIdentityByNormId,
    pageLinkCatalog,
    postsDir,
    cachePostsDir,
    publicImagesDir,
    publicMediaDir,
    syncCache,
    nextCacheEntries,
    defaultAuthor,
    downloadOpts,
    mediaOpts,
    resolveBookmarkComment,
    now,
  } = context

  const props = page.properties || {}
  const title = getTitleProp(props)
  const normPageId = normalizeNotionId(page.id)
  const identity = pageIdentityByNormId.get(normPageId)
  const legacyId = identity ? identity.legacyId : null
  const slug = identity?.slug || page.id.replace(/-/g, "").slice(0, 12)
  const id = legacyId !== null ? String(legacyId) : slug
  const filename = identity?.filename || `${slug}.md`
  const lastEditedTime = String(page.last_edited_time || "").trim()

  const cached = readExistingCachedPostIfUnchanged({
    pageId: normPageId,
    lastEditedTime,
    expectedFilename: filename,
    postsDir,
    cachePostsDir,
    publicImagesDir,
    publicMediaDir,
    cacheEntry: syncCache.entries[normPageId],
    defaultAuthor,
  })
  if (cached) {
    nextCacheEntries[normPageId] = {
      lastEditedTime,
      filename: cached.filename,
      contentHash: cached.contentHash,
      converterVersion: NOTION_SYNC_CONVERTER_VERSION,
    }
    return {
      filename: cached.filename,
      fileContent: cached.fileContent,
      reused: !cached.needsPostsDirWrite,
      cacheHit: true,
    }
  }

  const listed = getBooleanProp(props, "Listed", true)
  const category = getMultiSelectProp(props, "Category")
  const tags = getMultiSelectProp(props, "Tags")
  const summary = getTextProp(props, "Summary")
  const seriesName = getTextProp(props, "Series") || null
  const seriesOrderNum = getNumberProp(props, "SeriesOrder")
  const seriesOrder = seriesOrderNum !== null ? Math.trunc(seriesOrderNum) : null
  const publishedAt = getDateProp(props, "PublishedAt") || page.created_time || now.toISOString()
  const createdAt = publishedAt
  const modifiedAt = lastEditedTime || publishedAt
  const canonicalUrl = getTextProp(props, "CanonicalUrl") || null
  const thumbnailFocus = getTextProp(props, "ThumbnailFocus")

  const imageMetadata = {}
  const recordMeta = (staticUrl, meta) => {
    const basePath = staticUrl.split("#", 1)[0]
    if (basePath.startsWith("/post-images/") && meta) {
      imageMetadata[basePath] = meta
    }
  }

  const rawThumbnail = getThumbnailPropUrl(props, page)
  let thumbnail = ""
  if (rawThumbnail) {
    const { url: downloadedThumb, meta } = await downloadImageToStaticDir(rawThumbnail, downloadOpts)
    thumbnail = applyThumbnailFocus(downloadedThumb, thumbnailFocus)
    if (thumbnail) recordMeta(thumbnail, meta)
  }

  const blocks = await fetchBlockTree(
    notion,
    page.id,
    { count: 0 },
    0,
    new Set([normPageId]),
    apiLimiter
  )
  const body = await notionBlocksToMarkdown(blocks, {
    resolveImage: async (url) => {
      const { url: staticUrl, meta } = await downloadImageToStaticDir(url, downloadOpts)
      if (staticUrl) recordMeta(staticUrl, meta)
      return staticUrl || url
    },
    resolveMedia: async (url, mediaContext) => {
      if (!mediaContext.isNotionHosted) {
        return { url, name: mediaContext.name }
      }
      return downloadMediaToStaticDir(url, {
        ...mediaOpts,
        fallbackName: mediaContext.name,
      })
    },
    resolveBookmark: async (url) => resolveBookmarkComment(url),
    resolvePageLink: (targetId) => pageLinkCatalog.get(normalizeNotionId(targetId)) || null,
  })

  const stats = estimateReadingStats(body)
  const frontmatter = {
    id,
    ...(legacyId !== null ? { legacyId } : {}),
    ...(normPageId ? { notionPageId: normPageId } : {}),
    slug,
    title,
    status: "Published",
    listed,
    category,
    tags,
    summary,
    summarySource: summary ? "MANUAL" : "NONE",
    seriesName,
    seriesOrder,
    publishedAt,
    createdAt,
    modifiedAt,
    ...(thumbnail ? { thumbnail } : {}),
    ...(canonicalUrl ? { canonicalUrl } : {}),
    authorName: defaultAuthor.name,
    authorProfileImgUrl: defaultAuthor.profileImageUrl,
    wordCount: stats.wordCount,
    readingMinutes: stats.readingMinutes,
    ...(Object.keys(imageMetadata).length > 0 ? { imageMetadata } : {}),
  }

  const fileContent = serializeJsonFrontmatter(frontmatter, body)
  nextCacheEntries[normPageId] = {
    lastEditedTime,
    filename,
    contentHash: sha256Text(fileContent),
    converterVersion: NOTION_SYNC_CONVERTER_VERSION,
  }
  return { filename, fileContent, reused: false, cacheHit: false }
}

export const syncNotionPosts = async ({
  token = process.env.NOTION_TOKEN?.trim() || "",
  databaseId = process.env.NOTION_DATABASE_ID?.trim() || DEFAULT_NOTION_DATABASE_ID,
  dataSourceId = process.env.NOTION_DATA_SOURCE_ID?.trim() || "",
  profilePageId = undefined,
  postsDir = CONTENT_POSTS_DIR,
  profilePath = CONTENT_PROFILE_PATH,
  publicImagesDir = PUBLIC_IMAGES_DIR,
  publicMediaDir = PUBLIC_MEDIA_DIR,
  cachePath = DEFAULT_SYNC_CACHE_PATH,
  fetchImpl = fetch,
  dnsLookup = dns.lookup,
  notionClient = null,
  now = new Date(),
  concurrency = DEFAULT_NOTION_CONCURRENCY,
  minIntervalMs = DEFAULT_NOTION_MIN_INTERVAL_MS,
  retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
  pruneOrphanImages = true,
  unfurlBookmarks = true,
} = {}) => {
  if (!token && !notionClient) {
    console.log("[notion-sync] NOTION_TOKEN is not set; using committed snapshot in content/posts/")
    return { synced: 0, skipped: true }
  }

  const notion = notionClient || createNotionClient(token, { fetchImpl })
  const pageLimiter = createConcurrencyLimiter({ concurrency, minIntervalMs: 0 })
  const apiLimiter = createConcurrencyLimiter({ concurrency, minIntervalMs })
  const downloadOpts = { publicImagesDir, fetchImpl, dnsLookup, retryBaseDelayMs }
  const mediaOpts = { publicMediaDir, fetchImpl, dnsLookup, retryBaseDelayMs }

  const resolvedProfilePageId = resolveNotionProfilePageId({
    profilePageId,
    databaseId,
    dataSourceId,
  })
  let profileSynced = false
  if (resolvedProfilePageId) {
    const profileResult = await syncNotionProfile({
      token,
      profilePageId: resolvedProfilePageId,
      profilePath,
      publicImagesDir,
      cachePath,
      fetchImpl,
      dnsLookup,
      notionClient: notion,
      apiLimiter,
      now,
      retryBaseDelayMs,
      downloadImage: (rawUrl) =>
        downloadImageToStaticDir(rawUrl, {
          ...downloadOpts,
          maxWidth: PROFILE_IMAGE_MAX_WIDTH,
        }),
      fetchBlocks: (pid) =>
        fetchBlockTree(notion, pid, { count: 0 }, 0, new Set([normalizeNotionId(pid)]), apiLimiter),
    })
    profileSynced = Boolean(profileResult?.synced)
  }

  const resolvedDataSourceId = await resolveNotionDataSourceId(notion, {
    databaseId,
    dataSourceId,
  })

  console.log(
    `[notion-sync] querying Published posts from Notion data source ${resolvedDataSourceId} (db=${databaseId})`
  )
  const rawPages = await queryPublishedPages(notion, resolvedDataSourceId)
  if (rawPages.length === 0) {
    console.warn("[notion-sync] Notion returned 0 Published posts; preserving existing content/posts/ snapshot")
    return { synced: 0, skipped: true, ...(profileSynced ? { profileSynced: true } : {}) }
  }

  const pages = []
  let scheduledSkipped = 0
  for (const page of rawPages) {
    const props = page.properties || {}
    const explicitPublishedAt = getDateProp(props, "PublishedAt")
    if (isFutureScheduledPublish(explicitPublishedAt, now)) {
      scheduledSkipped += 1
      continue
    }
    pages.push(page)
  }

  if (pages.length === 0) {
    console.warn("[notion-sync] All Published posts are scheduled for the future; preserving snapshot")
    return { synced: 0, skipped: true, ...(profileSynced ? { profileSynced: true } : {}) }
  }

  const { pageIdentityByNormId, pageLinkCatalog } = buildPageIdentityCatalog(pages)
  const defaultAuthor = loadDefaultAuthor(profilePath)
  const syncCache = loadSyncCache(cachePath)
  const cachePostsDir = resolveCachePostsDir(cachePath)
  const nextCacheEntries = {}
  const bookmarkUnfurlCache = new Map()

  const resolveBookmarkComment = async (url) => {
    if (!unfurlBookmarks) return null
    if (bookmarkUnfurlCache.has(url)) return bookmarkUnfurlCache.get(url)
    try {
      const metadata = await unfurlBookmarkMetadata(url, {
        fetchImpl,
        dnsLookup,
        retryBaseDelayMs,
      })
      const comment = metadata ? formatBookmarkMetadataComment(metadata) : null
      bookmarkUnfurlCache.set(url, comment || null)
      return comment || null
    } catch {
      bookmarkUnfurlCache.set(url, null)
      return null
    }
  }

  const pageContext = {
    notion,
    apiLimiter,
    pageIdentityByNormId,
    pageLinkCatalog,
    postsDir,
    cachePostsDir,
    publicImagesDir,
    publicMediaDir,
    syncCache,
    nextCacheEntries,
    defaultAuthor,
    downloadOpts,
    mediaOpts,
    resolveBookmarkComment,
    now,
  }

  const processedResults = await Promise.all(
    pages.map((page) => pageLimiter.run(() => syncSingleNotionPage(page, pageContext)))
  )
  const cacheHits = processedResults.filter((item) => item.cacheHit).length

  writeSyncedPostsAndPruneAssets({
    processedResults,
    postsDir,
    cachePostsDir,
    publicImagesDir,
    publicMediaDir,
    profilePath,
    defaultAuthor,
    pruneOrphanImages,
  })

  saveSyncCache(cachePath, { version: 1, entries: nextCacheEntries })

  console.log(
    `[notion-sync] synced ${processedResults.length} posts (cacheHits=${cacheHits}, scheduledSkipped=${scheduledSkipped}) into content/posts/`
  )
  return {
    synced: processedResults.length,
    skipped: false,
    ...(cacheHits > 0 ? { cacheHits } : {}),
    ...(scheduledSkipped > 0 ? { scheduledSkipped } : {}),
    ...(profileSynced ? { profileSynced: true } : {}),
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncNotionPosts().catch((error) => {
    console.error("[notion-sync] failed:", error)
    process.exit(1)
  })
}
