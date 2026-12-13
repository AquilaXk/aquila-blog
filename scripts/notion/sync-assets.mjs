/**
 * Asset download, WebP optimization, path safety, and orphan pruning helpers for Notion sync.
 */
import crypto from "node:crypto"
import dns from "node:dns/promises"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import {
  computeStaticImageMetadata,
  computeStaticImageMetadataFromBuffer,
  MAX_IMAGE_FILE_BYTES,
  MAX_IMAGE_PIXELS,
} from "./image-lqip.mjs"
import {
  DEFAULT_RETRY_BASE_DELAY_MS,
  DEFAULT_RETRY_MAX_ATTEMPTS,
  fetchExternalWithSafetyAndRetry,
  readResponseWithByteCap,
} from "./network-safety.mjs"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
export const PUBLIC_IMAGES_DIR = path.join(REPO_ROOT, "public", "post-images")
export const PUBLIC_MEDIA_DIR = path.join(REPO_ROOT, "public", "post-media")

// 근거·제약 고정 값: 비신뢰 미디어 파일 다운로드 상한이다.
const MAX_MEDIA_FILE_BYTES = 25 * 1024 * 1024
// 임의·조정 가능 값: 정적 WebP 리사이즈 최대 가로 폭(px) 및 품질.
export const MAX_OPTIMIZED_IMAGE_WIDTH = 1600
const OPTIMIZED_WEBP_QUALITY = 82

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

const writeContentAddressedFileAtomic = (dirPath, filename, data) => {
  fs.mkdirSync(dirPath, { recursive: true })
  const resolvedDir = path.resolve(dirPath)
  const destPath = path.resolve(resolvedDir, filename)
  if (!destPath.startsWith(`${resolvedDir}${path.sep}`)) {
    throw new Error(`Refused unsafe static asset destination path: ${filename}`)
  }
  const tmpPath = path.join(
    resolvedDir,
    `.${filename}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`
  )
  try {
    fs.writeFileSync(tmpPath, data, { flag: "wx" })
    fs.renameSync(tmpPath, destPath)
  } catch (error) {
    try {
      fs.unlinkSync(tmpPath)
    } catch {
      // Ignore cleanup error if temp file was never created.
    }
    throw error
  }
  return destPath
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
  writeContentAddressedFileAtomic(publicImagesDir, filename, finalBuffer)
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
    let sizeBytes = 0
    try {
      sizeBytes = fs.statSync(localPath).size
    } catch (error) {
      if (error?.code !== "ENOENT") throw error
    }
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
  writeContentAddressedFileAtomic(publicMediaDir, filename, buffer)

  return {
    url: `/post-media/${filename}`,
    mimeType: contentType || "",
    sizeBytes: buffer.byteLength,
    name: fallbackName || path.basename(finalUrl.pathname) || filename,
  }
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
