/**
 * Build-time Open Graph / meta tag unfurler for `:::bookmark` and `link_preview` blocks.
 * Enforces SSRF validation on every hop, raw byte cap, and decompression `maxOutputLength`.
 */
import dns from "node:dns/promises"
import zlib from "node:zlib"
import {
  fetchExternalWithSafetyAndRetry,
  readResponseWithByteCap,
} from "./network-safety.mjs"

// 근거·제약 고정 값: 비신뢰 외부 HTML 페이지 언펄에 대한 원시 바이트·압축 해제·타임아웃 상한이다.
export const MAX_BOOKMARK_RAW_BYTES = 512 * 1024
export const MAX_BOOKMARK_DECOMPRESSED_BYTES = 2 * 1024 * 1024
export const BOOKMARK_FETCH_TIMEOUT_MS = 10_000
const MAX_META_FIELD_CHARS = 320
const MAX_COMMENT_CHARS = 3800

const HTML_ENTITY_MAP = {
  amp: "&",
  lt: "<",
  gt: ">",
  quot: '"',
  apos: "'",
  nbsp: " ",
}

/** @param {string} raw */
const decodeHtmlEntities = (raw) =>
  String(raw || "").replace(
    /&(?:#(\d+)|#x([0-9a-fA-F]+)|([a-zA-Z]+));/g,
    (full, dec, hex, name) => {
      if (dec !== undefined) {
        const cp = Number.parseInt(dec, 10)
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
      }
      if (hex !== undefined) {
        const cp = Number.parseInt(hex, 16)
        return Number.isFinite(cp) && cp > 0 && cp <= 0x10ffff ? String.fromCodePoint(cp) : ""
      }
      return Object.hasOwn(HTML_ENTITY_MAP, name) ? HTML_ENTITY_MAP[name] : full
    }
  )

/**
 * Neutralizes HTML5 comment closing sequences (`-->` and `--!>`) until fixed point.
 *
 * @param {string} value
 */
export const stripHtmlCommentEnders = (value) => {
  let result = String(value ?? "")
  let next = result.replace(/--!?>/g, " ")
  while (next !== result) {
    result = next
    next = result.replace(/--!?>/g, " ")
  }
  return result
}

/** @param {string} value */
const sanitizeMetaText = (value) =>
  stripHtmlCommentEnders(
    decodeHtmlEntities(value).replace(/[\x00-\x1f\x7f]/g, " ")
  )
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, MAX_META_FIELD_CHARS)

/**
 * Decompresses response payload with strict `maxOutputLength` Fail-Closed cap.
 *
 * @param {Buffer} rawBuffer
 * @param {string} contentEncoding
 * @param {number} maxOutputLength
 * @returns {Buffer}
 */
export const decompressBookmarkPayload = (
  rawBuffer,
  contentEncoding,
  maxOutputLength = MAX_BOOKMARK_DECOMPRESSED_BYTES
) => {
  const encoding = String(contentEncoding || "").trim().toLowerCase()
  if (!encoding || encoding === "identity") {
    if (rawBuffer.byteLength > maxOutputLength) {
      throw new Error(`Bookmark payload exceeds output budget (${rawBuffer.byteLength} > ${maxOutputLength})`)
    }
    return rawBuffer
  }
  if (encoding === "gzip" || encoding === "x-gzip") {
    return zlib.gunzipSync(rawBuffer, { maxOutputLength })
  }
  if (encoding === "deflate") {
    return zlib.inflateSync(rawBuffer, { maxOutputLength })
  }
  if (encoding === "br") {
    return zlib.brotliDecompressSync(rawBuffer, { maxOutputLength })
  }
  throw new Error(`Unsupported bookmark content-encoding: ${encoding}`)
}

/**
 * Extracts Open Graph / standard meta tags from an HTML head snippet.
 *
 * @param {string} html
 * @param {string} baseUrl
 */
export const parseHtmlBookmarkMetadata = (html, baseUrl) => {
  const headSlice = String(html || "").slice(0, 262_144)
  /** @type {Record<string, string>} */
  const metaMap = {}

  const metaTagRe = /<meta\b[^>]*>/gi
  const attrRe = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g

  let tagMatch
  while ((tagMatch = metaTagRe.exec(headSlice)) !== null) {
    const tag = tagMatch[0]
    /** @type {Record<string, string>} */
    const attrs = {}
    attrRe.lastIndex = 0
    let attrMatch
    while ((attrMatch = attrRe.exec(tag)) !== null) {
      const key = attrMatch[1].toLowerCase()
      const val = attrMatch[2] ?? attrMatch[3] ?? attrMatch[4] ?? ""
      attrs[key] = val
    }
    const nameKey = (attrs.property || attrs.name || "").trim().toLowerCase()
    const content = attrs.content ? sanitizeMetaText(attrs.content) : ""
    if (nameKey && content && !Object.hasOwn(metaMap, nameKey)) {
      metaMap[nameKey] = content
    }
  }

  const titleMatch = /<title\b[^>]*>([\s\S]*?)<\/title>/i.exec(headSlice)
  const docTitle = titleMatch ? sanitizeMetaText(titleMatch[1]) : ""

  const title = metaMap["og:title"] || metaMap["twitter:title"] || docTitle || ""
  const description =
    metaMap["og:description"] ||
    metaMap["twitter:description"] ||
    metaMap.description ||
    ""

  let siteName = metaMap["og:site_name"] || ""
  if (!siteName) {
    try {
      siteName = new URL(baseUrl).hostname.replace(/^www\./i, "")
    } catch {
      siteName = ""
    }
  }

  let thumbnailUrl = ""
  const rawImage = metaMap["og:image"] || metaMap["twitter:image"] || ""
  if (rawImage) {
    try {
      const resolved = new URL(rawImage, baseUrl)
      if (resolved.protocol === "https:" || resolved.protocol === "http:") {
        thumbnailUrl = resolved.toString().slice(0, MAX_META_FIELD_CHARS)
      }
    } catch {
      thumbnailUrl = ""
    }
  }

  return {
    url: baseUrl,
    ...(title ? { title } : {}),
    ...(description ? { description } : {}),
    ...(siteName ? { siteName } : {}),
    ...(thumbnailUrl ? { thumbnailUrl } : {}),
  }
}

/**
 * Formats bookmark metadata into a `<!-- aq-bookmark {...} -->` comment line
 * compatible with `src/libs/markdown/renderingCardMetadataModel.ts`.
 *
 * @param {Record<string, string>} metadata
 * @returns {string}
 */
export const formatBookmarkMetadataComment = (metadata) => {
  if (!metadata || typeof metadata !== "object") return ""
  const filtered = {}
  for (const key of ["url", "title", "description", "siteName", "thumbnailUrl"]) {
    const value = typeof metadata[key] === "string" ? metadata[key].trim() : ""
    if (value) filtered[key] = stripHtmlCommentEnders(value)
  }
  if (!filtered.title && !filtered.description && !filtered.thumbnailUrl) return ""
  const json = JSON.stringify(filtered)
  const line = `<!-- aq-bookmark ${json} -->`
  return line.length <= MAX_COMMENT_CHARS ? line : ""
}

/** @type {WeakMap<Function, Map<string, Promise<Record<string, string> | null>>>} */
const inFlightBookmarkRequests = new WeakMap()

const getInFlightMapForFetch = (fetchImpl) => {
  let map = inFlightBookmarkRequests.get(fetchImpl)
  if (!map) {
    map = new Map()
    inFlightBookmarkRequests.set(fetchImpl, map)
  }
  return map
}

/**
 * Fetches and unfurls bookmark OG metadata safely at build time.
 * Deduplicates concurrent in-flight requests for the same URL and fails closed to `null`
 * when disallowed, non-HTML, or over budget.
 */
export const unfurlBookmarkMetadata = async (
  rawUrl,
  {
    fetchImpl = fetch,
    dnsLookup = dns.lookup,
    maxBytes = MAX_BOOKMARK_RAW_BYTES,
    maxDecompressedBytes = MAX_BOOKMARK_DECOMPRESSED_BYTES,
    timeoutMs = BOOKMARK_FETCH_TIMEOUT_MS,
    maxRetries = 1,
    retryBaseDelayMs = 200,
  } = {}
) => {
  const dedupeKey = `${String(rawUrl || "").trim()}|${maxBytes}|${maxDecompressedBytes}|${timeoutMs}|${maxRetries}`
  const inFlightMap = typeof fetchImpl === "function" ? getInFlightMapForFetch(fetchImpl) : null
  if (inFlightMap?.has(dedupeKey)) {
    return inFlightMap.get(dedupeKey)
  }

  const task = (async () => {
    const { response, finalUrl } = await fetchExternalWithSafetyAndRetry(rawUrl, {
      fetchImpl,
      dnsLookup,
      timeoutMs,
      maxRetries,
      retryBaseDelayMs,
      label: "bookmark",
      headers: {
        Accept: "text/html,application/xhtml+xml;q=0.9,*/*;q=0.1",
        "User-Agent": "AquilaLogBookmarkBot/1.0 (+https://www.aquilaxk.site)",
      },
    })

    if (!response || !response.ok) {
      throw new Error(`Bookmark fetch failed (${response?.status ?? "unknown"})`)
    }

    const contentType = (response.headers.get("content-type") || "").toLowerCase()
    if (contentType && !contentType.includes("text/html") && !contentType.includes("application/xhtml+xml")) {
      return null
    }

    const rawBuffer = await readResponseWithByteCap(response, maxBytes, "Bookmark")
    // Node fetch auto-decompresses when Content-Encoding is set on real HTTP responses,
    // while custom/mock fetchImpl responses may return raw compressed bytes with Content-Encoding header.
    const contentEncoding = (response.headers.get("content-encoding") || "").trim().toLowerCase()
    let htmlBuffer = rawBuffer
    if (contentEncoding && contentEncoding !== "identity") {
      const looksGzip = rawBuffer.length >= 2 && rawBuffer[0] === 0x1f && rawBuffer[1] === 0x8b
      const looksZlib = rawBuffer.length >= 2 && rawBuffer[0] === 0x78
      const headPreview = rawBuffer.subarray(0, 128).toString("utf8")
      const looksAlreadyPlainHtml = /^\s*(?:<!doctype\b|<html\b|<head\b|<meta\b|<title\b|<body\b|<!--)/i.test(
        headPreview
      )
      const shouldDecompress =
        (contentEncoding.includes("gzip") && looksGzip) ||
        (contentEncoding === "deflate" && looksZlib) ||
        (contentEncoding === "br" && !looksAlreadyPlainHtml)
      if (shouldDecompress) {
        htmlBuffer = decompressBookmarkPayload(rawBuffer, contentEncoding, maxDecompressedBytes)
      } else if (rawBuffer.byteLength > maxDecompressedBytes) {
        throw new Error(`Bookmark payload exceeds output budget (${rawBuffer.byteLength} > ${maxDecompressedBytes})`)
      }
    }

    const html = htmlBuffer.toString("utf8")
    return parseHtmlBookmarkMetadata(html, finalUrl.toString())
  })()

  if (inFlightMap) {
    inFlightMap.set(dedupeKey, task)
    task.finally(() => {
      if (inFlightMap.get(dedupeKey) === task) {
        inFlightMap.delete(dedupeKey)
      }
    }).catch(() => {})
  }

  return task
}
