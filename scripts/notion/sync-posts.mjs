#!/usr/bin/env node
/**
 * Syncs Published blog posts and images from a Notion database into
 * `content/posts/*.md` and `public/post-images/*`.
 *
 * When NOTION_TOKEN is unset, exits 0 without modifying the local snapshot
 * so offline, PR, and fork builds always succeed.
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
import { stringify as stringifyYaml } from "yaml"
import { notionBlocksToMarkdown, richTextToPlainText } from "./notion-blocks-to-markdown.mjs"
import {
  computeStaticImageMetadata,
  computeStaticImageMetadataFromBuffer,
  MAX_IMAGE_FILE_BYTES,
} from "./thumbhash-encode.mjs"

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const CONTENT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const CONTENT_PROFILE_PATH = path.join(REPO_ROOT, "content", "profile.json")
const PUBLIC_IMAGES_DIR = path.join(REPO_ROOT, "public", "post-images")

export const DEFAULT_NOTION_DATABASE_ID = CONFIG.notion.databaseId
export const DEFAULT_NOTION_DATA_SOURCE_ID = CONFIG.notion.dataSourceId

// 근거·제약 고정 값: 비신뢰/비정상 Notion 응답 및 이미지 다운로드에 대한 페이지·블록·깊이·리다이렉트·타임아웃 상한이다.
const MAX_NOTION_PAGES = 500
const MAX_BLOCKS_PER_PAGE = 2_000
const MAX_BLOCK_DEPTH = 8
const MAX_IMAGE_REDIRECTS = 5
const FETCH_TIMEOUT_MS = 25_000

const MIME_TO_EXT = {
  "image/jpeg": ".jpg",
  "image/jpg": ".jpg",
  "image/png": ".png",
  "image/webp": ".webp",
  "image/gif": ".gif",
  "image/avif": ".avif",
}

const VALID_IMAGE_EXTS = new Set([".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"])

// 근거·제약 고정 값: RFC 1918/6598/3927/5737/1112 비공개·예약 IPv4 대역(32비트 무부호 정수 범위).
const IPV4_PRIVATE_RANGES = [
  [0x00000000, 0x00ffffff], // 0.0.0.0/8
  [0x0a000000, 0x0affffff], // 10.0.0.0/8
  [0x64400000, 0x647fffff], // 100.64.0.0/10 (CGNAT)
  [0x7f000000, 0x7fffffff], // 127.0.0.0/8 (Loopback)
  [0xa9fe0000, 0xa9feffff], // 169.254.0.0/16 (Link-local / metadata)
  [0xac100000, 0xac1fffff], // 172.16.0.0/12
  [0xc0000000, 0xc00000ff], // 192.0.0.0/24
  [0xc0000200, 0xc00002ff], // 192.0.2.0/24
  [0xc0a80000, 0xc0a8ffff], // 192.168.0.0/16
  [0xc6120000, 0xc613ffff], // 198.18.0.0/15
  [0xc6336400, 0xc63364ff], // 198.51.100.0/24
  [0xcb007100, 0xcb0071ff], // 203.0.113.0/24
  [0xe0000000, 0xffffffff], // 224.0.0.0/4 Multicast & 240.0.0.0/4 Reserved
]

const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/

const ipv4ToNumber = (ip) => {
  const parts = String(ip || "").trim().split(".")
  if (parts.length !== 4) return null
  let result = 0
  for (let i = 0; i < 4; i += 1) {
    const part = parts[i]
    if (!/^\d{1,3}$/.test(part)) return null
    if (part.length > 1 && part.charCodeAt(0) === 48) return null
    const octet = Number.parseInt(part, 10)
    if (octet < 0 || octet > 255) return null
    result = ((result << 8) | octet) >>> 0
  }
  return result
}

const isPrivateIpv4Number = (numericIp) => {
  const unsigned = numericIp >>> 0
  for (let i = 0; i < IPV4_PRIVATE_RANGES.length; i += 1) {
    const [start, end] = IPV4_PRIVATE_RANGES[i]
    if (unsigned >= start && unsigned <= end) return true
  }
  return false
}

const parseIpv6Words = (rawIp) => {
  let normalized = String(rawIp || "").trim().toLowerCase()
  if (normalized.startsWith("[") && normalized.endsWith("]")) {
    normalized = normalized.slice(1, -1)
  }
  const zoneIndex = normalized.indexOf("%")
  if (zoneIndex >= 0) normalized = normalized.slice(0, zoneIndex)
  if (!normalized || normalized.length > 64) return null

  const words = new Uint16Array(8)
  const doubleColonIndex = normalized.indexOf("::")
  if (doubleColonIndex >= 0 && normalized.indexOf("::", doubleColonIndex + 2) >= 0) {
    return null
  }

  const hasCompression = doubleColonIndex >= 0
  const leftRaw = hasCompression ? normalized.slice(0, doubleColonIndex) : normalized
  const rightRaw = hasCompression ? normalized.slice(doubleColonIndex + 2) : ""

  const parseSegmentList = (segmentText) => {
    if (!segmentText) return []
    const tokens = segmentText.split(":")
    const parsed = []
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]
      if (!token) return null
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null
        const v4 = ipv4ToNumber(token)
        if (v4 === null) return null
        parsed.push((v4 >>> 16) & 0xffff, v4 & 0xffff)
      } else {
        if (!HEX_GROUP_RE.test(token)) return null
        parsed.push(Number.parseInt(token, 16) & 0xffff)
      }
    }
    return parsed
  }

  const leftWords = parseSegmentList(leftRaw)
  if (leftWords === null) return null
  if (!hasCompression) {
    if (leftWords.length !== 8) return null
    for (let i = 0; i < 8; i += 1) words[i] = leftWords[i]
    return words
  }

  const rightWords = parseSegmentList(rightRaw)
  if (rightWords === null) return null
  if (leftWords.length + rightWords.length > 7) return null

  for (let i = 0; i < leftWords.length; i += 1) words[i] = leftWords[i]
  const rightStart = 8 - rightWords.length
  for (let i = 0; i < rightWords.length; i += 1) words[rightStart + i] = rightWords[i]
  return words
}

const isPrivateIpv6 = (ip) => {
  const w = parseIpv6Words(ip)
  if (!w) return true

  const topSixZero = w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0
  if (topSixZero) {
    if (w[6] === 0 && (w[7] === 0 || w[7] === 1)) return true
    return isPrivateIpv4Number(((w[6] << 16) | w[7]) >>> 0)
  }
  if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0xffff) {
    return isPrivateIpv4Number(((w[6] << 16) | w[7]) >>> 0)
  }
  if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0xffff && w[5] === 0) {
    return isPrivateIpv4Number(((w[6] << 16) | w[7]) >>> 0)
  }
  if (w[0] === 0x0064 && w[1] === 0xff9b) {
    if (w[2] === 0x0001) return true
    if (w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) return true
  }
  if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true
  if (w[0] === 0x2001 && (w[1] === 0x0000 || w[1] === 0x0db8)) return true
  if (w[0] === 0x2002) return true
  if ((w[0] & 0xfe00) === 0xfc00) return true
  if ((w[0] & 0xffc0) === 0xfe80) return true
  if ((w[0] & 0xffc0) === 0xfec0) return true
  if ((w[0] & 0xff00) === 0xff00) return true
  return false
}

export const isPublicExternalHostname = (rawHostname) => {
  const trimmed = String(rawHostname || "").trim().toLowerCase()
  if (!trimmed || trimmed.includes("..") || trimmed.endsWith("..")) return false
  const host = trimmed.replace(/\.$/, "")
  if (!host || host.includes("%")) return false

  if (
    host === "localhost" ||
    host === "invalid" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".arpa") ||
    host.endsWith(".invalid")
  ) {
    return false
  }

  if (host.startsWith("[") || host.includes(":")) {
    return !isPrivateIpv6(host)
  }

  const ipv4Number = ipv4ToNumber(host)
  if (ipv4Number !== null) {
    return !isPrivateIpv4Number(ipv4Number)
  }

  if (!host.includes(".")) return false
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return false
  const lastLabel = host.slice(host.lastIndexOf(".") + 1)
  if (/^\d+$/.test(lastLabel) || /^0x[0-9a-f]+$/i.test(lastLabel)) return false

  return true
}

const isPrivateIpLiteral = (address) => {
  const trimmed = String(address || "").trim()
  if (trimmed.includes(":")) return isPrivateIpv6(trimmed)
  const v4 = ipv4ToNumber(trimmed)
  return v4 === null ? true : isPrivateIpv4Number(v4)
}

const assertSafeExternalUrl = async (rawUrl, dnsLookup = dns.lookup) => {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`Invalid image URL: ${String(rawUrl).slice(0, 120)}`)
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Refused unsupported image protocol: ${parsed.protocol}`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Refused credentialed image URL for host: ${parsed.hostname}`)
  }
  if (!isPublicExternalHostname(parsed.hostname)) {
    throw new Error(`Refused to download image from forbidden host: ${parsed.hostname}`)
  }

  const isIpLiteral =
    parsed.hostname.startsWith("[") ||
    parsed.hostname.includes(":") ||
    ipv4ToNumber(parsed.hostname) !== null

  if (!isIpLiteral && typeof dnsLookup === "function") {
    const records = await dnsLookup(parsed.hostname, { all: true })
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error(`Failed to resolve host: ${parsed.hostname}`)
    }
    for (const record of records) {
      if (isPrivateIpLiteral(record?.address)) {
        throw new Error(`Refused to download image from private resolved IP for host: ${parsed.hostname}`)
      }
    }
  }
  return parsed
}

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

const readResponseWithByteCap = async (response, maxBytes) => {
  const contentLength = Number(response.headers.get("content-length") || 0)
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`Image exceeds byte budget (${contentLength} > ${maxBytes})`)
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader()
    const chunks = []
    let totalBytes = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        totalBytes += value.byteLength
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new Error(`Image stream exceeds byte budget (${totalBytes} > ${maxBytes})`)
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
      }
    } finally {
      reader.releaseLock?.()
    }
    if (totalBytes <= 0) {
      throw new Error("Image payload size invalid (0)")
    }
    return Buffer.concat(chunks, totalBytes)
  }

  const arrayBuffer = await response.arrayBuffer()
  if (arrayBuffer.byteLength <= 0 || arrayBuffer.byteLength > maxBytes) {
    throw new Error(`Image payload size invalid (${arrayBuffer.byteLength})`)
  }
  return Buffer.from(arrayBuffer)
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

const estimateReadingStats = (markdown) => {
  const plain = String(markdown || "")
    .replace(/```[\s\S]*?```/g, " ")
    .replace(/`[^`]+`/g, " ")
    .replace(/[#>*_\-\[\]()]/g, " ")
    .trim()
  const words = plain ? plain.split(/\s+/).filter(Boolean).length : 0
  const readingMinutes = Math.max(1, Math.ceil(words / 220))
  return { wordCount: words, readingMinutes }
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
  { fetchImpl = fetch, timeoutMs = FETCH_TIMEOUT_MS, retry } = {}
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
      // Fallback if Status column is a Notion `status` property type instead of `select`, and remember it for subsequent pages.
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

const fetchBlockTree = async (notion, blockId, budget, depth = 0) => {
  if (depth > MAX_BLOCK_DEPTH || budget.count >= MAX_BLOCKS_PER_PAGE) return []
  const blocks = []

  for await (const block of iteratePaginatedAPI(notion.blocks.children.list, {
    block_id: blockId,
    page_size: 100,
  })) {
    if (budget.count >= MAX_BLOCKS_PER_PAGE) break
    budget.count += 1
    const canDescend =
      Boolean(block.has_children) &&
      block.type !== "child_page" &&
      block.type !== "child_database"
    const hydrated = {
      ...block,
      children: canDescend
        ? await fetchBlockTree(notion, block.id, budget, depth + 1)
        : [],
    }
    blocks.push(hydrated)
  }

  return blocks
}

export const downloadImageToStaticDir = async (
  rawUrl,
  {
    publicImagesDir = PUBLIC_IMAGES_DIR,
    fetchImpl = fetch,
    dnsLookup = dns.lookup,
    maxBytes = MAX_IMAGE_FILE_BYTES,
  } = {}
) => {
  const [baseUrl, hashPart] = String(rawUrl || "").split("#")
  const fragment = hashPart ? `#${hashPart}` : ""
  if (!baseUrl) return { url: "", meta: null }

  // Local static asset must stay strictly inside public/post-images/ (no traversal).
  if (baseUrl.startsWith("/")) {
    if (!isSafeStaticPostImagePath(baseUrl, publicImagesDir)) {
      throw new Error(`Refused unsafe local static image path: ${baseUrl}`)
    }
    const localPath = path.join(publicImagesDir, baseUrl.slice("/post-images/".length))
    const meta = await computeStaticImageMetadata(localPath)
    return { url: `${baseUrl}${fragment}`, meta }
  }

  let currentUrl = await assertSafeExternalUrl(baseUrl, dnsLookup)
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS)
  let buffer
  let contentType = ""
  try {
    let response = null
    for (let hop = 0; hop <= MAX_IMAGE_REDIRECTS; hop += 1) {
      response = await fetchImpl(currentUrl.toString(), {
        signal: controller.signal,
        redirect: "manual",
      })
      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get("location")
        if (!location) {
          throw new Error(`Image redirect (${response.status}) missing Location header`)
        }
        if (hop === MAX_IMAGE_REDIRECTS) {
          throw new Error(`Image exceeded max redirects (${MAX_IMAGE_REDIRECTS})`)
        }
        const nextUrl = new URL(location, currentUrl)
        currentUrl = await assertSafeExternalUrl(nextUrl.toString(), dnsLookup)
        continue
      }
      break
    }

    if (!response || !response.ok) {
      throw new Error(
        `Image fetch failed (${response?.status ?? "unknown"}) for ${currentUrl.hostname}${currentUrl.pathname}`
      )
    }

    contentType = (response.headers.get("content-type") || "").split(";")[0].trim().toLowerCase()
    buffer = await readResponseWithByteCap(response, maxBytes)
  } finally {
    clearTimeout(timer)
  }

  // Validate image decoding, pixel count, and dimension limits BEFORE touching disk.
  const meta = await computeStaticImageMetadataFromBuffer(buffer)
  if (!meta) {
    throw new Error(`Refused invalid or oversized image payload from ${currentUrl.hostname}`)
  }

  const hash = crypto.createHash("sha256").update(buffer).digest("hex").slice(0, 16)
  const urlExt = path.extname(currentUrl.pathname).toLowerCase()
  const ext = MIME_TO_EXT[contentType] || (VALID_IMAGE_EXTS.has(urlExt) ? urlExt : ".png")
  const filename = `notion-${hash}${ext}`
  fs.mkdirSync(publicImagesDir, { recursive: true })
  const destPath = path.join(publicImagesDir, filename)
  if (!fs.existsSync(destPath)) {
    fs.writeFileSync(destPath, buffer)
  }
  return { url: `/post-images/${filename}${fragment}`, meta }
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

export const syncNotionPosts = async ({
  token = process.env.NOTION_TOKEN?.trim() || "",
  databaseId = process.env.NOTION_DATABASE_ID?.trim() || DEFAULT_NOTION_DATABASE_ID,
  dataSourceId = process.env.NOTION_DATA_SOURCE_ID?.trim() || "",
  postsDir = CONTENT_POSTS_DIR,
  profilePath = CONTENT_PROFILE_PATH,
  publicImagesDir = PUBLIC_IMAGES_DIR,
  fetchImpl = fetch,
  dnsLookup = dns.lookup,
  notionClient = null,
} = {}) => {
  if (!token && !notionClient) {
    console.log("[notion-sync] NOTION_TOKEN is not set; using committed snapshot in content/posts/")
    return { synced: 0, skipped: true }
  }

  const notion = notionClient || createNotionClient(token, { fetchImpl })
  const resolvedDataSourceId = await resolveNotionDataSourceId(notion, {
    databaseId,
    dataSourceId,
  })

  console.log(
    `[notion-sync] querying Published posts from Notion data source ${resolvedDataSourceId} (db=${databaseId})`
  )
  const pages = await queryPublishedPages(notion, resolvedDataSourceId)
  if (pages.length === 0) {
    console.warn("[notion-sync] Notion returned 0 Published posts; preserving existing content/posts/ snapshot")
    return { synced: 0, skipped: true }
  }

  const defaultAuthor = loadDefaultAuthor(profilePath)
  const writtenFiles = new Set()
  const stagedWrites = []
  const downloadOpts = { publicImagesDir, fetchImpl, dnsLookup }

  for (const page of pages) {
    const props = page.properties || {}
    const title = getTitleProp(props)
    const legacyIdNum = getNumberProp(props, "LegacyId")
    const legacyId = legacyIdNum !== null ? Math.trunc(legacyIdNum) : null
    const rawSlug = getTextProp(props, "Slug")
    const slug = normalizeSlug(rawSlug || title) || page.id.replace(/-/g, "").slice(0, 12)
    const id = legacyId !== null ? String(legacyId) : slug
    const listed = getBooleanProp(props, "Listed", true)
    const category = getMultiSelectProp(props, "Category")
    const tags = getMultiSelectProp(props, "Tags")
    const summary = getTextProp(props, "Summary")
    const seriesName = getTextProp(props, "Series") || null
    const seriesOrderNum = getNumberProp(props, "SeriesOrder")
    const seriesOrder = seriesOrderNum !== null ? Math.trunc(seriesOrderNum) : null
    const publishedAt = getDateProp(props, "PublishedAt") || page.created_time || new Date().toISOString()
    const createdAt = publishedAt
    const modifiedAt = page.last_edited_time || publishedAt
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

    const blocks = await fetchBlockTree(notion, page.id, { count: 0 }, 0)
    const body = await notionBlocksToMarkdown(blocks, {
      resolveImage: async (url) => {
        const { url: staticUrl, meta } = await downloadImageToStaticDir(url, downloadOpts)
        if (staticUrl) recordMeta(staticUrl, meta)
        return staticUrl || url
      },
    })

    const stats = estimateReadingStats(body)
    const frontmatter = {
      id,
      ...(legacyId !== null ? { legacyId } : {}),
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

    const fileBase = legacyId !== null ? `${legacyId}-${slug}` : slug
    const filename = `${fileBase}.md`
    const fileContent = `---\n${stringifyYaml(frontmatter).trimEnd()}\n---\n\n${body}\n`
    writtenFiles.add(filename)
    stagedWrites.push({ filename, fileContent })
  }

  fs.mkdirSync(postsDir, { recursive: true })
  for (const { filename, fileContent } of stagedWrites) {
    fs.writeFileSync(path.join(postsDir, filename), fileContent, "utf8")
  }

  for (const existing of fs.readdirSync(postsDir)) {
    if (existing.endsWith(".md") && !writtenFiles.has(existing)) {
      fs.unlinkSync(path.join(postsDir, existing))
    }
  }

  console.log(`[notion-sync] synced ${stagedWrites.length} posts into content/posts/`)
  return { synced: stagedWrites.length, skipped: false }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncNotionPosts().catch((error) => {
    console.error("[notion-sync] failed:", error)
    process.exit(1)
  })
}
