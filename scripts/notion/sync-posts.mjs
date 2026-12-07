#!/usr/bin/env node
/**
 * Syncs Published blog posts, images, and Notion-hosted media from a Notion database
 * into `content/posts/*.md`, `public/post-images/*`, and `public/post-media/*`.
 *
 * When NOTION_TOKEN is unset, exits 0 without modifying the local snapshot
 * so offline, PR, and fork builds always succeed.
 *
 * References:
 * - souvikinator/notion-to-md (MIT, src/notion-to-md.ts)
 * - otoyo/astro-notion-blog (MIT, src/lib/notion/client.ts)
 * - NotionX/react-notion-x (MIT, packages/notion-client/src/retry.ts)
 * - sindresorhus/p-limit (MIT)
 * - lovell/sharp (Apache-2.0)
 */
import crypto from "node:crypto"
import dns from "node:dns/promises"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  APIErrorCode,
  APIResponseError,
  Client,
  LogLevel,
  extractNotionId,
  iteratePaginatedAPI,
} from "@notionhq/client"
import sharp from "sharp"
import { parse as parseYaml, stringify as stringifyYaml } from "yaml"
import {
  formatBookmarkMetadataComment,
  unfurlBookmarkMetadata,
} from "./bookmark-unfurl.mjs"
import {
  assertSafeExternalUrl,
  createConcurrencyLimiter,
  DEFAULT_FETCH_TIMEOUT_MS,
  DEFAULT_RETRY_BASE_DELAY_MS,
  DEFAULT_RETRY_MAX_ATTEMPTS,
  fetchExternalWithSafetyAndRetry,
  isPublicExternalHostname,
  readResponseWithByteCap,
} from "./network-safety.mjs"
import { notionBlocksToMarkdown, richTextToPlainText } from "./notion-blocks-to-markdown.mjs"
import { estimateReadingStats } from "./reading-stats.mjs"
import { PROFILE_IMAGE_MAX_WIDTH, syncNotionProfile } from "./sync-profile.mjs"
import {
  computeStaticImageMetadata,
  computeStaticImageMetadataFromBuffer,
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_PIXELS,
} from "./thumbhash-encode.mjs"

export { assertSafeExternalUrl, estimateReadingStats, isPublicExternalHostname }

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const CONTENT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const CONTENT_PROFILE_PATH = path.join(REPO_ROOT, "content", "profile.json")
const PUBLIC_IMAGES_DIR = path.join(REPO_ROOT, "public", "post-images")
const PUBLIC_MEDIA_DIR = path.join(REPO_ROOT, "public", "post-media")
const DEFAULT_SYNC_CACHE_PATH = path.join(REPO_ROOT, ".cache", "notion-sync", "cache.json")

export const DEFAULT_NOTION_DATABASE_ID = CONFIG.notion.databaseId
export const DEFAULT_NOTION_DATA_SOURCE_ID = CONFIG.notion.dataSourceId
export const DEFAULT_NOTION_PROFILE_PAGE_ID = CONFIG.notion.profilePageId || ""

// 근거·제약 고정 값: 비신뢰/비정상 Notion 응답 및 미디어 다운로드 상한이다.
const MAX_NOTION_PAGES = 500
const MAX_BLOCKS_PER_PAGE = 2_000
const MAX_BLOCK_DEPTH = 8
const MAX_MEDIA_FILE_BYTES = 25 * 1024 * 1024
// 임의·조정 가능 값: 정적 WebP 리사이즈 최대 가로 폭(px) 및 품질.
export const MAX_OPTIMIZED_IMAGE_WIDTH = 1600
const OPTIMIZED_WEBP_QUALITY = 82
// 근거·제약 고정 값: Notion API 공식 평균 3 req/s 레이트 리밋 기준.
const DEFAULT_NOTION_CONCURRENCY = 3
const DEFAULT_NOTION_MIN_INTERVAL_MS = 340
export const DEFAULT_NOTION_RETRY_OPTIONS = Object.freeze({
  maxRetries: 4,
  initialRetryDelayMs: 1_000,
  maxRetryDelayMs: 30_000,
})

const MIME_TO_EXT = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
}

const VALID_IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"])

const MEDIA_MIME_TO_EXT = {
  "application/pdf": ".pdf",
  "audio/mpeg": ".mp3",
  "audio/mp4": ".m4a",
  "audio/ogg": ".ogg",
  "audio/wav": ".wav",
  "audio/webm": ".weba",
  "video/mp4": ".mp4",
  "video/webm": ".webm",
  "video/quicktime": ".mov",
  "text/plain": ".txt",
  "text/csv": ".csv",
  "application/json": ".json",
  "application/zip": ".zip",
}

const VALID_MEDIA_EXTS = new Set(Object.values(MEDIA_MIME_TO_EXT))

export const isSafeStaticPostImagePath = (basePath, publicImagesDir = PUBLIC_IMAGES_DIR) => {
  if (typeof basePath !== "string" || !basePath.startsWith("/post-images/")) return false
  if (/[\x00-\x1f\x7f\\]/.test(basePath)) return false
  const relative = basePath.slice("/post-images/".length)
  if (!relative || relative.includes("/") || relative === "." || relative === ".." || relative.includes("..")) {
    return false
  }
  const resolvedRoot = path.resolve(publicImagesDir)
  const resolvedTarget = path.resolve(resolvedRoot, relative)
  return resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
}

export const isSafeStaticPostMediaPath = (basePath, publicMediaDir = PUBLIC_MEDIA_DIR) => {
  if (typeof basePath !== "string" || !basePath.startsWith("/post-media/")) return false
  if (/[\x00-\x1f\x7f\\]/.test(basePath)) return false
  const relative = basePath.slice("/post-media/".length)
  if (!relative || relative.includes("/") || relative === "." || relative === ".." || relative.includes("..")) {
    return false
  }
  const resolvedRoot = path.resolve(publicMediaDir)
  const resolvedTarget = path.resolve(resolvedRoot, relative)
  return resolvedTarget.startsWith(`${resolvedRoot}${path.sep}`)
}

const normalizeSlug = (raw) => {
  const nfc = String(raw || "").normalize("NFC")
  let out = ""
  let pendingHyphen = false
  for (let i = 0; i < nfc.length; i += 1) {
    const code = nfc.charCodeAt(i)
    const isUpper = code >= 65 && code <= 90
    const isLower = code >= 97 && code <= 122
    const isDigit = code >= 48 && code <= 57
    const isHangul = code >= 0xac00 && code <= 0xd7a3
    if (isUpper || isLower || isDigit || isHangul) {
      if (pendingHyphen && out.length < 159) {
        out += "-"
        pendingHyphen = false
      }
      if (out.length >= 160) break
      out += isUpper ? String.fromCharCode(code + 32) : nfc[i]
    } else if (out.length > 0) {
      pendingHyphen = true
    }
  }
  return out
}

const extractProperty = (props, name) => {
  if (!props || typeof props !== "object") return null
  if (Object.hasOwn(props, name)) return props[name]
  const lower = name.toLowerCase()
  for (const [k, v] of Object.entries(props)) {
    if (k.toLowerCase() === lower) return v
  }
  return null
}

const getTextProp = (props, name) => {
  const prop = extractProperty(props, name)
  if (!prop) return ""
  if (prop.type === "title") return richTextToPlainText(prop.title).trim()
  if (prop.type === "rich_text") return richTextToPlainText(prop.rich_text).trim()
  if (prop.type === "url") return String(prop.url || "").trim()
  if (prop.type === "select") return String(prop.select?.name || "").trim()
  if (prop.type === "status") return String(prop.status?.name || "").trim()
  return ""
}

const getNumberProp = (props, name) => {
  const prop = extractProperty(props, name)
  if (!prop) return null
  if (prop.type === "number" && typeof prop.number === "number" && Number.isFinite(prop.number)) {
    return prop.number
  }
  return null
}

const getBooleanProp = (props, name, fallback) => {
  const prop = extractProperty(props, name)
  if (!prop) return fallback
  if (prop.type === "checkbox" && typeof prop.checkbox === "boolean") {
    return prop.checkbox
  }
  return fallback
}

const getMultiSelectProp = (props, name) => {
  const prop = extractProperty(props, name)
  if (!prop) return []
  if (prop.type === "multi_select" && Array.isArray(prop.multi_select)) {
    return prop.multi_select.map((item) => String(item?.name || "").trim()).filter(Boolean)
  }
  if (prop.type === "select" && prop.select?.name) {
    return [String(prop.select.name).trim()].filter(Boolean)
  }
  return []
}

const getDateProp = (props, name) => {
  const prop = extractProperty(props, name)
  if (!prop) return ""
  if (prop.type === "date" && prop.date?.start) {
    return String(prop.date.start).trim()
  }
  return ""
}

const getThumbnailPropUrl = (props, page) => {
  const prop = extractProperty(props, "Thumbnail")
  if (prop) {
    if (prop.type === "url" && prop.url) return String(prop.url).trim()
    if (prop.type === "rich_text") {
      const text = richTextToPlainText(prop.rich_text).trim()
      if (text) return text
    }
    if (prop.type === "files" && Array.isArray(prop.files) && prop.files.length > 0) {
      const first = prop.files[0]
      if (first?.type === "file" && first.file?.url) return String(first.file.url).trim()
      if (first?.type === "external" && first.external?.url) return String(first.external.url).trim()
    }
  }
  if (page?.cover?.type === "file" && page.cover.file?.url) return String(page.cover.file.url).trim()
  if (page?.cover?.type === "external" && page.cover.external?.url) return String(page.cover.external.url).trim()
  return ""
}

const applyThumbnailFocus = (url, focusText) => {
  if (!url) return ""
  if (url.includes("#::aqfx=") || !focusText) return url
  const trimmed = focusText.trim()
  if (trimmed.startsWith("#::aqfx=")) return `${url}${trimmed}`
  const parts = trimmed.split(/[\s,]+/).map(Number)
  if (parts.length >= 2 && parts.every((n) => Number.isFinite(n))) {
    const x = Math.min(100, Math.max(0, parts[0]))
    const y = Math.min(100, Math.max(0, parts[1]))
    const z = parts.length >= 3 && parts[2] >= 1 ? parts[2] : 1
    return `${url}#::aqfx=${x}::aqfy=${y}::aqfz=${z}`
  }
  return url
}

const getTitleProp = (props) => {
  const named = getTextProp(props, "Title")
  if (named) return named
  if (props && typeof props === "object") {
    for (const prop of Object.values(props)) {
      if (prop?.type === "title") {
        const text = richTextToPlainText(prop.title).trim()
        if (text) return text
      }
    }
  }
  return "Untitled"
}

export const normalizeNotionId = (rawValue) => {
  const trimmed = String(rawValue || "").trim()
  if (!trimmed) return ""
  return extractNotionId(trimmed) || trimmed
}

export const createNotionClient = (
  token,
  {
    fetchImpl = fetch,
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    retry = DEFAULT_NOTION_RETRY_OPTIONS,
  } = {}
) =>
  new Client({
    auth: token,
    timeoutMs,
    ...(fetchImpl && fetchImpl !== fetch ? { fetch: fetchImpl } : {}),
    logLevel: LogLevel.ERROR,
    ...(retry !== undefined ? { retry } : {}),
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

const isNotionValidationError = (error) => {
  if (APIResponseError.isAPIResponseError(error) && error.code === APIErrorCode.ValidationError) {
    return true
  }
  return error?.code === "validation_error" || String(error?.message || "").includes("validation_error")
}

const queryPublishedPages = async (notion, dataSourceId) => {
  const pages = []
  let startCursor = undefined
  let statusFilterKey = "select"

  while (pages.length < MAX_NOTION_PAGES) {
    const buildQueryArgs = (filterKey) => ({
      data_source_id: dataSourceId,
      result_type: "page",
      filter: {
        property: "Status",
        [filterKey]: { equals: "Published" },
      },
      page_size: 100,
      ...(startCursor ? { start_cursor: startCursor } : {}),
    })

    let response
    try {
      response = await notion.dataSources.query(buildQueryArgs(statusFilterKey))
    } catch (error) {
      if (statusFilterKey === "select" && isNotionValidationError(error)) {
        statusFilterKey = "status"
        response = await notion.dataSources.query(buildQueryArgs(statusFilterKey))
      } else {
        throw error
      }
    }

    for (const page of response.results || []) {
      if (page?.object && page.object !== "page") continue
      pages.push(page)
      if (pages.length >= MAX_NOTION_PAGES) break
    }

    if (!response.has_more || !response.next_cursor) break
    startCursor = response.next_cursor
  }

  return pages
}

/**
 * Checks whether a page's explicit `PublishedAt` date is in the future relative to `now`.
 *
 * @param {string} rawPublishedAt
 * @param {Date} now
 * @returns {boolean}
 */
export const isFutureScheduledPublish = (rawPublishedAt, now = new Date()) => {
  if (typeof rawPublishedAt !== "string" || !rawPublishedAt.trim()) return false
  const parsed = Date.parse(rawPublishedAt.trim())
  if (!Number.isFinite(parsed)) return false
  return parsed > now.getTime()
}

/**
 * Fetches Notion block children recursively, resolving `synced_block` references
 * (`synced_from.block_id`) against the source block ID while blocking circular references.
 */
export const fetchBlockTree = async (
  notion,
  blockId,
  budget = { count: 0 },
  depth = 0,
  visited = new Set([normalizeNotionId(blockId)]),
  limiter = null
) => {
  if (depth > MAX_BLOCK_DEPTH || budget.count >= MAX_BLOCKS_PER_PAGE) return []
  const blocks = []

  const listChildren = async (args) =>
    limiter ? limiter.run(() => notion.blocks.children.list(args)) : notion.blocks.children.list(args)

  for await (const block of iteratePaginatedAPI(listChildren, {
    block_id: blockId,
    page_size: 100,
  })) {
    if (budget.count >= MAX_BLOCKS_PER_PAGE) break
    budget.count += 1

    let childTargetId = null
    if (block.type === "synced_block") {
      const syncedFromId = normalizeNotionId(block.synced_block?.synced_from?.block_id)
      if (syncedFromId) {
        childTargetId = syncedFromId
      } else if (block.has_children) {
        childTargetId = normalizeNotionId(block.id)
      }
    } else if (
      Boolean(block.has_children) &&
      block.type !== "child_page" &&
      block.type !== "child_database"
    ) {
      childTargetId = normalizeNotionId(block.id)
    }

    let children = []
    if (childTargetId) {
      const currentBlockId = normalizeNotionId(block.id)
      const isCycle = visited.has(childTargetId)
      if (!isCycle) {
        const nextVisited = new Set(visited)
        if (currentBlockId) nextVisited.add(currentBlockId)
        nextVisited.add(childTargetId)
        children = await fetchBlockTree(
          notion,
          childTargetId,
          budget,
          depth + 1,
          nextVisited,
          limiter
        )
      }
    }

    blocks.push({ ...block, children })
  }

  return blocks
}

/**
 * Strips EXIF metadata and converts static images to WebP (resizing > 1600px wide).
 * Preserves animated images (GIF/animated WebP with pages > 1) as-is.
 */
export const optimizeDownloadedImageBuffer = async (
  buffer,
  { contentType = "", urlExt = "", maxWidth = MAX_OPTIMIZED_IMAGE_WIDTH } = {}
) => {
  const probe = sharp(buffer, {
    limitInputPixels: MAX_IMAGE_PIXELS,
    failOn: "error",
  })
  const inputMeta = await probe.metadata()
  const isAnimated = typeof inputMeta.pages === "number" && inputMeta.pages > 1

  if (isAnimated) {
    const ext = MIME_TO_EXT[contentType] || (VALID_IMAGE_EXTS.has(urlExt) ? urlExt : ".gif")
    return { buffer, ext }
  }

  // `.rotate()` applies EXIF orientation and strips EXIF/IPTC/XMP metadata by default.
  const optimized = await sharp(buffer, {
    limitInputPixels: MAX_IMAGE_PIXELS,
    failOn: "error",
  })
    .rotate()
    .resize({
      width: maxWidth,
      fit: "inside",
      withoutEnlargement: true,
    })
    .webp({ quality: OPTIMIZED_WEBP_QUALITY, effort: 4 })
    .toBuffer()

  return { buffer: optimized, ext: ".webp" }
}

export const downloadImageToStaticDir = async (
  rawUrl,
  {
    publicImagesDir = PUBLIC_IMAGES_DIR,
    fetchImpl = fetch,
    dnsLookup = dns.lookup,
    maxBytes = MAX_IMAGE_FILE_BYTES,
    maxRetries = DEFAULT_RETRY_MAX_ATTEMPTS,
    retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
    optimize = true,
    maxWidth = MAX_OPTIMIZED_IMAGE_WIDTH,
  } = {}
) => {
  const [baseUrl, hashPart] = String(rawUrl || "").split("#")
  const fragment = hashPart ? `#${hashPart}` : ""
  if (!baseUrl) return { url: "", meta: null }

  if (baseUrl.startsWith("/")) {
    if (!isSafeStaticPostImagePath(baseUrl, publicImagesDir)) {
      throw new Error(`Refused unsafe local static image path: ${baseUrl}`)
    }
    const localPath = path.join(publicImagesDir, baseUrl.slice("/post-images/".length))
    const meta = await computeStaticImageMetadata(localPath)
    return { url: `${baseUrl}${fragment}`, meta }
  }

  const { response, finalUrl } = await fetchExternalWithSafetyAndRetry(baseUrl, {
    fetchImpl,
    dnsLookup,
    maxRetries,
    retryBaseDelayMs,
    label: "image",
  })

  if (!response || !response.ok) {
    throw new Error(
      `Image fetch failed (${response?.status ?? "unknown"}) for ${finalUrl.hostname}${finalUrl.pathname}`
    )
  }

  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
  const rawBuffer = await readResponseWithByteCap(response, maxBytes, "Image")

  // Validate image decoding, pixel count, and dimension limits BEFORE touching disk.
  const initialMeta = await computeStaticImageMetadataFromBuffer(rawBuffer)
  if (!initialMeta) {
    throw new Error(`Refused invalid or oversized image payload from ${finalUrl.hostname}`)
  }

  const urlExt = path.extname(finalUrl.pathname).toLowerCase()
  let finalBuffer = rawBuffer
  let ext = MIME_TO_EXT[contentType] || (VALID_IMAGE_EXTS.has(urlExt) ? urlExt : ".png")
  let finalMeta = initialMeta

  if (optimize) {
    const optimized = await optimizeDownloadedImageBuffer(rawBuffer, { contentType, urlExt, maxWidth })
    finalBuffer = optimized.buffer
    ext = optimized.ext
    finalMeta = (await computeStaticImageMetadataFromBuffer(finalBuffer)) || initialMeta
  }

  const hash = crypto.createHash("sha256").update(finalBuffer).digest("hex").slice(0, 16)
  const filename = `notion-${hash}${ext}`
  fs.mkdirSync(publicImagesDir, { recursive: true })
  const destPath = path.join(publicImagesDir, filename)
  if (!fs.existsSync(destPath)) {
    fs.writeFileSync(destPath, finalBuffer)
  }
  return { url: `/post-images/${filename}${fragment}`, meta: finalMeta }
}

/**
 * Mirrors Notion-hosted (1-hour expiring signed URL) file/video/pdf/audio assets into
 * `public/post-media/` with SSRF protection, byte budget, and content-addressed filenames.
 */
export const downloadMediaToStaticDir = async (
  rawUrl,
  {
    publicMediaDir = PUBLIC_MEDIA_DIR,
    fetchImpl = fetch,
    dnsLookup = dns.lookup,
    maxBytes = MAX_MEDIA_FILE_BYTES,
    maxRetries = DEFAULT_RETRY_MAX_ATTEMPTS,
    retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
    fallbackName = "",
  } = {}
) => {
  const trimmed = String(rawUrl || "").trim()
  if (!trimmed) return { url: "", mimeType: "", sizeBytes: 0, name: fallbackName }

  if (trimmed.startsWith("/")) {
    if (!isSafeStaticPostMediaPath(trimmed, publicMediaDir)) {
      throw new Error(`Refused unsafe local static media path: ${trimmed}`)
    }
    const localPath = path.join(publicMediaDir, trimmed.slice("/post-media/".length))
    const sizeBytes = fs.existsSync(localPath) ? fs.statSync(localPath).size : 0
    return { url: trimmed, mimeType: "", sizeBytes, name: fallbackName || path.basename(localPath) }
  }

  const { response, finalUrl } = await fetchExternalWithSafetyAndRetry(trimmed, {
    fetchImpl,
    dnsLookup,
    maxRetries,
    retryBaseDelayMs,
    label: "media",
  })

  if (!response || !response.ok) {
    throw new Error(
      `Media fetch failed (${response?.status ?? "unknown"}) for ${finalUrl.hostname}${finalUrl.pathname}`
    )
  }

  const contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
  const buffer = await readResponseWithByteCap(response, maxBytes, "Media")
  const urlExt = path.extname(finalUrl.pathname).toLowerCase()
  const ext =
    MEDIA_MIME_TO_EXT[contentType] ||
    (VALID_MEDIA_EXTS.has(urlExt) ? urlExt : ".bin")
  const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16)
  const filename = `notion-${hash}${ext}`

  fs.mkdirSync(publicMediaDir, { recursive: true })
  const destPath = path.join(publicMediaDir, filename)
  if (!fs.existsSync(destPath)) {
    fs.writeFileSync(destPath, buffer)
  }

  return {
    url: `/post-media/${filename}`,
    mimeType: contentType || "",
    sizeBytes: buffer.byteLength,
    name: fallbackName || path.basename(finalUrl.pathname) || filename,
  }
}

const loadDefaultAuthor = (profilePath = CONTENT_PROFILE_PATH) => {
  if (!fs.existsSync(profilePath)) {
    return { name: "aquila", profileImageUrl: "/avatar.png" }
  }
  try {
    const profile = JSON.parse(fs.readFileSync(profilePath, "utf8"))
    return {
      name: profile.nickname || profile.name || "aquila",
      profileImageUrl: profile.profileImageUrl || "/avatar.png",
    }
  } catch {
    return { name: "aquila", profileImageUrl: "/avatar.png" }
  }
}

const loadSyncCache = (cachePath) => {
  if (!cachePath || !fs.existsSync(cachePath)) return { version: 1, entries: {} }
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"))
    if (parsed && typeof parsed === "object" && parsed.entries && typeof parsed.entries === "object") {
      return { version: 1, entries: { ...parsed.entries } }
    }
  } catch {
    // Ignore malformed cache and rebuild cleanly.
  }
  return { version: 1, entries: {} }
}

const saveSyncCache = (cachePath, cacheData) => {
  if (!cachePath) return
  fs.mkdirSync(path.dirname(cachePath), { recursive: true })
  fs.writeFileSync(cachePath, `${JSON.stringify(cacheData, null, 2)}\n`, "utf8")
}

/**
 * Extracts all `/post-images/<file>` and `/post-media/<file>` filenames referenced inside a markdown file.
 */
export const collectReferencedAssetFilenames = (markdownText) => {
  const images = new Set()
  const media = new Set()
  const text = String(markdownText || "")
  const imageRe = /\/post-images\/([A-Za-z0-9._-]+)/g
  const mediaRe = /\/post-media\/([A-Za-z0-9._-]+)/g
  let m
  while ((m = imageRe.exec(text)) !== null) {
    if (m[1]) images.add(m[1])
  }
  while ((m = mediaRe.exec(text)) !== null) {
    if (m[1]) media.add(m[1])
  }
  return { images, media }
}

/**
 * Removes unreferenced orphan regular files from an asset directory.
 *
 * @param {string} dirPath
 * @param {Set<string>} referencedNames
 * @returns {string[]}
 */
export const pruneOrphanAssetsInDir = (dirPath, referencedNames) => {
  if (!dirPath || !fs.existsSync(dirPath)) return []
  const removed = []
  for (const entry of fs.readdirSync(dirPath, { withFileTypes: true })) {
    if (!entry.isFile()) continue
    if (!referencedNames.has(entry.name)) {
      fs.unlinkSync(path.join(dirPath, entry.name))
      removed.push(entry.name)
    }
  }
  return removed
}

const sha256Text = (text) => crypto.createHash("sha256").update(String(text || ""), "utf8").digest("hex")

const resolveCachePostsDir = (cachePath) =>
  cachePath ? path.join(path.dirname(cachePath), "posts") : ""

const readExistingCachedPostIfUnchanged = ({
  pageId,
  lastEditedTime,
  expectedFilename,
  postsDir,
  cachePostsDir,
  publicImagesDir,
  publicMediaDir,
  cacheEntry,
  defaultAuthor = null,
}) => {
  if (!lastEditedTime || !cacheEntry || cacheEntry.lastEditedTime !== lastEditedTime) {
    return null
  }
  const candidateFilename = expectedFilename || cacheEntry.filename
  if (!candidateFilename) return null

  const candidatePaths = [
    ...(cachePostsDir ? [{ filePath: path.join(cachePostsDir, candidateFilename), fromCacheDir: true }] : []),
    { filePath: path.join(postsDir, candidateFilename), fromCacheDir: false },
  ]

  let chosen = null
  for (const candidate of candidatePaths) {
    if (!fs.existsSync(candidate.filePath)) continue
    const fileContent = fs.readFileSync(candidate.filePath, "utf8")
    if (cacheEntry.contentHash && sha256Text(fileContent) !== cacheEntry.contentHash) {
      continue
    }
    const match = fileContent.match(/^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/)
    if (!match) continue
    let fm = {}
    try {
      fm = parseYaml(match[1]) || {}
      if (fm.notionPageId && normalizeNotionId(fm.notionPageId) !== normalizeNotionId(pageId)) {
        continue
      }
      // Fail-Closed: frontmatter modifiedAt must match Notion's last_edited_time
      // so a stale git checkout can never be falsely served as an incremental cache hit.
      if (String(fm.modifiedAt || "").trim() !== lastEditedTime) {
        continue
      }
    } catch {
      continue
    }
    chosen = { fileContent, fromCacheDir: candidate.fromCacheDir, fm, bodyText: match[2] || "" }
    break
  }

  if (!chosen) return null

  // Verify post-owned images/media (thumbnail, imageMetadata keys, and body) exist on disk,
  // excluding authorProfileImgUrl which comes from content/profile.json.
  const bodyRefs = collectReferencedAssetFilenames(chosen.bodyText)
  const postOwnedImages = new Set(bodyRefs.images)
  if (typeof chosen.fm.thumbnail === "string") {
    for (const img of collectReferencedAssetFilenames(chosen.fm.thumbnail).images) {
      postOwnedImages.add(img)
    }
  }
  if (chosen.fm.imageMetadata && typeof chosen.fm.imageMetadata === "object") {
    for (const key of Object.keys(chosen.fm.imageMetadata)) {
      for (const img of collectReferencedAssetFilenames(key).images) {
        postOwnedImages.add(img)
      }
    }
  }

  for (const imgFile of postOwnedImages) {
    if (!fs.existsSync(path.join(publicImagesDir, imgFile))) return null
  }
  for (const mediaFile of bodyRefs.media) {
    if (!fs.existsSync(path.join(publicMediaDir, mediaFile))) return null
  }
  let finalFileContent = chosen.fileContent
  if (defaultAuthor && typeof defaultAuthor === "object") {
    const expectedAuthorName = String(defaultAuthor.name || "").trim()
    const expectedAuthorImage = String(defaultAuthor.profileImageUrl || "").trim()
    const currentAuthorName = String(chosen.fm.authorName || "").trim()
    const currentAuthorImage = String(chosen.fm.authorProfileImgUrl || "").trim()
    if (
      (expectedAuthorName && currentAuthorName !== expectedAuthorName) ||
      (expectedAuthorImage && currentAuthorImage !== expectedAuthorImage)
    ) {
      const updatedFm = {
        ...chosen.fm,
        ...(expectedAuthorName ? { authorName: expectedAuthorName } : {}),
        ...(expectedAuthorImage ? { authorProfileImgUrl: expectedAuthorImage } : {}),
      }
      const bodyClean = chosen.bodyText.replace(/^\r?\n/, "")
      finalFileContent = `---\n${stringifyYaml(updatedFm).trimEnd()}\n---\n\n${bodyClean}`
    }
  }

  const finalContentHash = sha256Text(finalFileContent)
  const destPath = path.join(postsDir, candidateFilename)
  const needsPostsDirWrite =
    chosen.fromCacheDir ||
    finalFileContent !== chosen.fileContent ||
    !fs.existsSync(destPath) ||
    sha256Text(fs.readFileSync(destPath, "utf8")) !== finalContentHash
  return {
    filename: candidateFilename,
    fileContent: finalFileContent,
    contentHash: finalContentHash,
    needsPostsDirWrite,
    refs: collectReferencedAssetFilenames(finalFileContent),
  }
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
  // Separate page-level concurrency from Notion API request pacing so nested fetchBlockTree
  // calls never deadlock while staying within Notion's 3 req/s rate limit.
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

  // Filter out scheduled posts whose PublishedAt is still in the future.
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

  // Build page-ID -> slug/title lookup table for internal `link_to_page` & page `mention` blocks.
  const pageLinkCatalog = new Map()
  for (const page of pages) {
    const props = page.properties || {}
    const title = getTitleProp(props)
    const rawSlug = getTextProp(props, "Slug")
    const slug = normalizeSlug(rawSlug || title) || page.id.replace(/-/g, "").slice(0, 12)
    const normId = normalizeNotionId(page.id)
    if (normId) {
      pageLinkCatalog.set(normId, {
        slug,
        title,
        href: `/posts/${encodeURIComponent(slug)}`,
      })
    }
  }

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

  let cacheHits = 0

  const processedResults = await Promise.all(
    pages.map((page) =>
      pageLimiter.run(async () => {
        const props = page.properties || {}
        const title = getTitleProp(props)
        const legacyIdNum = getNumberProp(props, "LegacyId")
        const legacyId = legacyIdNum !== null ? Math.trunc(legacyIdNum) : null
        const rawSlug = getTextProp(props, "Slug")
        const slug = normalizeSlug(rawSlug || title) || page.id.replace(/-/g, "").slice(0, 12)
        const id = legacyId !== null ? String(legacyId) : slug
        const fileBase = legacyId !== null ? `${legacyId}-${slug}` : slug
        const filename = `${fileBase}.md`
        const normPageId = normalizeNotionId(page.id)
        const lastEditedTime = String(page.last_edited_time || "").trim()

        // Incremental cache reuse when page.last_edited_time, contentHash, and local assets all match.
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
          cacheHits += 1
          nextCacheEntries[normPageId] = {
            lastEditedTime,
            filename: cached.filename,
            contentHash: cached.contentHash,
          }
          return {
            filename: cached.filename,
            fileContent: cached.fileContent,
            reused: !cached.needsPostsDirWrite,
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
          resolveMedia: async (url, context) => {
            if (!context.isNotionHosted) {
              return { url, name: context.name }
            }
            return downloadMediaToStaticDir(url, {
              ...mediaOpts,
              fallbackName: context.name,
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

        const fileContent = `---\n${stringifyYaml(frontmatter).trimEnd()}\n---\n\n${body}\n`
        nextCacheEntries[normPageId] = {
          lastEditedTime,
          filename,
          contentHash: sha256Text(fileContent),
        }
        return { filename, fileContent, reused: false }
      })
    )
  )

  const writtenFiles = new Set()
  const referencedImages = new Set()
  const referencedMedia = new Set()

  fs.mkdirSync(postsDir, { recursive: true })
  if (cachePostsDir) fs.mkdirSync(cachePostsDir, { recursive: true })
  for (const item of processedResults) {
    writtenFiles.add(item.filename)
    if (!item.reused) {
      fs.writeFileSync(path.join(postsDir, item.filename), item.fileContent, "utf8")
    }
    if (cachePostsDir) {
      fs.writeFileSync(path.join(cachePostsDir, item.filename), item.fileContent, "utf8")
    }
    const refs = collectReferencedAssetFilenames(item.fileContent)
    for (const img of refs.images) referencedImages.add(img)
    for (const med of refs.media) referencedMedia.add(med)
  }

  for (const existing of fs.readdirSync(postsDir)) {
    if (existing.endsWith(".md") && !writtenFiles.has(existing)) {
      fs.unlinkSync(path.join(postsDir, existing))
    }
  }
  if (cachePostsDir && fs.existsSync(cachePostsDir)) {
    for (const existing of fs.readdirSync(cachePostsDir)) {
      if (existing.endsWith(".md") && !writtenFiles.has(existing)) {
        fs.unlinkSync(path.join(cachePostsDir, existing))
      }
    }
  }

  // Protect profile avatar in `content/profile.json` from orphan image pruning even when no post references it.
  if (defaultAuthor.profileImageUrl) {
    for (const img of collectReferencedAssetFilenames(defaultAuthor.profileImageUrl).images) {
      referencedImages.add(img)
    }
  }
  if (profilePath && fs.existsSync(profilePath)) {
    try {
      const profileRaw = fs.readFileSync(profilePath, "utf8")
      for (const img of collectReferencedAssetFilenames(profileRaw).images) {
        referencedImages.add(img)
      }
    } catch {
      // Best-effort protection if profile.json is unreadable.
    }
  }

  if (pruneOrphanImages) {
    pruneOrphanAssetsInDir(publicImagesDir, referencedImages)
    pruneOrphanAssetsInDir(publicMediaDir, referencedMedia)
  }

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
