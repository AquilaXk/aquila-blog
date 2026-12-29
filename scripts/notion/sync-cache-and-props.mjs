/**
 * Notion page property extractors, slug/ID identity mapping, and incremental sync cache helpers.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { parseJsonFrontmatter, serializeJsonFrontmatter } from "./frontmatter.mjs"
import { richTextToPlainText } from "./notion-blocks-to-markdown.mjs"
import { extractNotionId } from "./notion-rest-client.mjs"
import {
  collectReferencedAssetFilenames,
  pruneOrphanAssetsInDir,
} from "./sync-assets.mjs"

// 근거·제약 고정 값: 변환기 포맷 변경 시 구버전 Notion 증분 캐시를 자동 무효화하기 위한 스키마 버전.
export const NOTION_SYNC_CONVERTER_VERSION = 2

export const sha256Text = (text) =>
  crypto.createHash("sha256").update(String(text || ""), "utf8").digest("hex")

export const writeFileAtomicUtf8 = (filePath, content) => {
  const dir = path.dirname(filePath)
  fs.mkdirSync(dir, { recursive: true })
  const tmpPath = path.join(
    dir,
    `.${path.basename(filePath)}.${process.pid}.${crypto.randomBytes(6).toString("hex")}.tmp`
  )
  try {
    fs.writeFileSync(tmpPath, content, { encoding: "utf8", flag: "wx" })
    fs.renameSync(tmpPath, filePath)
  } catch (error) {
    try {
      fs.unlinkSync(tmpPath)
    } catch {
      // Ignore cleanup error if temp file was never created.
    }
    throw error
  }
}

const parseEnvLine = (rawLine) => {
  const trimmed = rawLine.trim()
  if (!trimmed || trimmed.startsWith("#")) return null
  const withoutExport = trimmed.startsWith("export ") ? trimmed.slice(7).trim() : trimmed
  const eqIndex = withoutExport.indexOf("=")
  if (eqIndex <= 0) return null
  const key = withoutExport.slice(0, eqIndex).trim()
  if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) return null

  let value = withoutExport.slice(eqIndex + 1).trim()
  if (
    (value.startsWith('"') && value.endsWith('"') && value.length >= 2) ||
    (value.startsWith("'") && value.endsWith("'") && value.length >= 2)
  ) {
    const quote = value[0]
    value = value.slice(1, -1)
    if (quote === '"') {
      value = value.replace(/\\n/g, "\n").replace(/\\r/g, "\r").replace(/\\"/g, '"')
    }
  } else {
    const commentIdx = value.search(/\s+#/)
    if (commentIdx >= 0) value = value.slice(0, commentIdx).trimEnd()
  }
  return { key, value }
}

/**
 * Loads `.env.local` then `.env` from `rootDir` into `targetEnv` without overwriting
 * variables already present in the environment (precedence: process.env > .env.local > .env).
 */
export const loadLocalEnvFiles = (rootDir, targetEnv = process.env) => {
  if (!rootDir || !targetEnv) return []
  const loadedFiles = []
  for (const filename of [".env.local", ".env"]) {
    const filePath = path.join(rootDir, filename)
    let raw
    try {
      raw = fs.readFileSync(filePath, "utf8")
    } catch (error) {
      if (error?.code === "ENOENT") continue
      throw error
    }
    for (const line of raw.split(/\r?\n/)) {
      const parsed = parseEnvLine(line)
      if (!parsed) continue
      if (Object.hasOwn(targetEnv, parsed.key) && targetEnv[parsed.key] !== undefined) continue
      targetEnv[parsed.key] = parsed.value
    }
    loadedFiles.push(filePath)
  }
  return loadedFiles
}

export const computePageLinkCatalogHash = (pageLinkCatalog) => {
  if (!(pageLinkCatalog instanceof Map) || pageLinkCatalog.size === 0) return ""
  const canonical = Array.from(pageLinkCatalog.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([id, target]) => [id, String(target?.slug || ""), String(target?.title || "")])
  return sha256Text(JSON.stringify(canonical))
}

export const hasExternalSyncedBlock = (blocks) => {
  if (!Array.isArray(blocks)) return false
  for (const block of blocks) {
    if (!block || typeof block !== "object") continue
    if (block.type === "synced_block" && normalizeNotionId(block.synced_block?.synced_from?.block_id)) {
      return true
    }
    if (Array.isArray(block.children) && hasExternalSyncedBlock(block.children)) {
      return true
    }
  }
  return false
}

export const normalizeNotionId = (rawValue) => {
  const trimmed = String(rawValue || "").trim()
  if (!trimmed) return ""
  return extractNotionId(trimmed) || trimmed
}

export const normalizeSlug = (raw) => {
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

export const getTextProp = (props, name) => {
  const prop = extractProperty(props, name)
  if (!prop) return ""
  if (prop.type === "title") return richTextToPlainText(prop.title).trim()
  if (prop.type === "rich_text") return richTextToPlainText(prop.rich_text).trim()
  if (prop.type === "url") return String(prop.url || "").trim()
  if (prop.type === "select") return String(prop.select?.name || "").trim()
  if (prop.type === "status") return String(prop.status?.name || "").trim()
  return ""
}

export const getNumberProp = (props, name) => {
  const prop = extractProperty(props, name)
  if (!prop) return null
  if (prop.type === "number" && typeof prop.number === "number" && Number.isFinite(prop.number)) {
    return prop.number
  }
  return null
}

export const getBooleanProp = (props, name, fallback) => {
  const prop = extractProperty(props, name)
  if (!prop) return fallback
  if (prop.type === "checkbox" && typeof prop.checkbox === "boolean") {
    return prop.checkbox
  }
  return fallback
}

export const getMultiSelectProp = (props, name) => {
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

export const getDateProp = (props, name) => {
  const prop = extractProperty(props, name)
  if (!prop) return ""
  if (prop.type === "date" && prop.date?.start) {
    return String(prop.date.start).trim()
  }
  return ""
}

export const getThumbnailPropUrl = (props, page) => {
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

export const applyThumbnailFocus = (url, focusText) => {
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

export const getTitleProp = (props) => {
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

export const loadDefaultAuthor = (profilePath) => {
  if (!profilePath) {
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

export const loadSyncCache = (cachePath) => {
  if (!cachePath) return { version: 1, entries: {} }
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"))
    if (parsed && typeof parsed === "object" && parsed.entries && typeof parsed.entries === "object") {
      return { version: 1, entries: { ...parsed.entries } }
    }
  } catch {
    // Ignore missing or malformed cache and rebuild cleanly.
  }
  return { version: 1, entries: {} }
}

export const saveSyncCache = (cachePath, cacheData) => {
  if (!cachePath) return
  writeFileAtomicUtf8(cachePath, `${JSON.stringify(cacheData, null, 2)}\n`)
}

export const resolveCachePostsDir = (cachePath) =>
  cachePath ? path.join(path.dirname(cachePath), "posts") : ""

/**
 * Builds deterministic unique slug/filename identities and internal page-link lookup table.
 * @param {Array<Record<string, any>>} pages
 */
export const buildPageIdentityCatalog = (pages) => {
  const pageIdentityByNormId = new Map()
  const usedFilenames = new Set()
  const usedSlugs = new Set()
  for (const page of pages) {
    const props = page.properties || {}
    const title = getTitleProp(props)
    const legacyIdNum = getNumberProp(props, "LegacyId")
    const legacyId = legacyIdNum !== null ? Math.trunc(legacyIdNum) : null
    const rawSlug = getTextProp(props, "Slug")
    const normId = normalizeNotionId(page.id)
    let slug = normalizeSlug(rawSlug || title) || page.id.replace(/-/g, "").slice(0, 12)
    let fileBase = legacyId !== null ? `${legacyId}-${slug}` : slug
    let filename = `${fileBase}.md`
    if (usedFilenames.has(filename.toLowerCase()) || usedSlugs.has(slug.toLowerCase())) {
      const suffix = normId.slice(0, 8) || "dup"
      console.warn(
        `[notion-sync] slug/filename collision detected for "${filename}" (page=${page.id}); disambiguating with -${suffix}`
      )
      slug = `${slug}-${suffix}`
      fileBase = legacyId !== null ? `${legacyId}-${slug}` : slug
      filename = `${fileBase}.md`
    }
    usedFilenames.add(filename.toLowerCase())
    usedSlugs.add(slug.toLowerCase())
    pageIdentityByNormId.set(normId, { legacyId, slug, filename })
  }

  const pageLinkCatalog = new Map()
  for (const page of pages) {
    const props = page.properties || {}
    const title = getTitleProp(props)
    const normId = normalizeNotionId(page.id)
    const identity = pageIdentityByNormId.get(normId)
    const slug = identity?.slug || page.id.replace(/-/g, "").slice(0, 12)
    if (normId) {
      pageLinkCatalog.set(normId, {
        slug,
        title,
        href: `/posts/${encodeURIComponent(slug)}`,
      })
    }
  }

  return { pageIdentityByNormId, pageLinkCatalog }
}

export const readExistingCachedPostIfUnchanged = ({
  pageId,
  lastEditedTime,
  expectedFilename,
  postsDir,
  cachePostsDir,
  publicImagesDir,
  publicMediaDir,
  cacheEntry,
  defaultAuthor = null,
  pageLinkCatalogHash = "",
}) => {
  if (
    !lastEditedTime ||
    !cacheEntry ||
    cacheEntry.lastEditedTime !== lastEditedTime ||
    cacheEntry.converterVersion !== NOTION_SYNC_CONVERTER_VERSION ||
    cacheEntry.hasExternalSyncedBlock === true
  ) {
    return null
  }
  if (
    pageLinkCatalogHash &&
    String(cacheEntry.pageLinkCatalogHash || "") !== pageLinkCatalogHash
  ) {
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
    let fileContent
    try {
      fileContent = fs.readFileSync(candidate.filePath, "utf8")
    } catch (error) {
      if (error?.code === "ENOENT") continue
      throw error
    }
    if (cacheEntry.contentHash && sha256Text(fileContent) !== cacheEntry.contentHash) {
      continue
    }
    let fm = {}
    let bodyText = ""
    try {
      const parsed = parseJsonFrontmatter(fileContent)
      if (!parsed.hasFrontmatter) continue
      fm = parsed.data
      bodyText = parsed.body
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
    chosen = { fileContent, fromCacheDir: candidate.fromCacheDir, fm, bodyText }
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
      finalFileContent = serializeJsonFrontmatter(updatedFm, chosen.bodyText)
    }
  }

  const finalContentHash = sha256Text(finalFileContent)
  const destPath = path.join(postsDir, candidateFilename)
  let destMatches = false
  if (!chosen.fromCacheDir && finalFileContent === chosen.fileContent) {
    try {
      destMatches = sha256Text(fs.readFileSync(destPath, "utf8")) === finalContentHash
    } catch (error) {
      if (error?.code !== "ENOENT") throw error
    }
  }
  const needsPostsDirWrite = !destMatches
  return {
    filename: candidateFilename,
    fileContent: finalFileContent,
    contentHash: finalContentHash,
    needsPostsDirWrite,
    refs: collectReferencedAssetFilenames(finalFileContent),
  }
}

export const writeSyncedPostsAndPruneAssets = ({
  processedResults,
  postsDir,
  cachePostsDir,
  publicImagesDir,
  publicMediaDir,
  profilePath,
  defaultAuthor,
  pruneOrphanImages,
}) => {
  const writtenFiles = new Set()
  const referencedImages = new Set()
  const referencedMedia = new Set()

  fs.mkdirSync(postsDir, { recursive: true })
  if (cachePostsDir) fs.mkdirSync(cachePostsDir, { recursive: true })
  for (const item of processedResults) {
    writtenFiles.add(item.filename)
    if (!item.reused) {
      writeFileAtomicUtf8(path.join(postsDir, item.filename), item.fileContent)
    }
    if (cachePostsDir) {
      writeFileAtomicUtf8(path.join(cachePostsDir, item.filename), item.fileContent)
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
}
