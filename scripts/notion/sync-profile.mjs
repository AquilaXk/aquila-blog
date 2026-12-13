#!/usr/bin/env node
/**
 * Syncs a dedicated Notion `프로필` page into `content/profile.json` and
 * optimizes any Notion-hosted or external profile avatar into `public/post-images/`.
 *
 * When NOTION_TOKEN or profilePageId is unset, exits without modifying
 * `content/profile.json` so offline, PR, and fork builds always succeed.
 */
import crypto from "node:crypto"
import dns from "node:dns/promises"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { extractNotionId } from "./notion-rest-client.mjs"
import {
  normalizeSafeProfileLinkHref,
  parseNotionProfilePage,
} from "./profile-blocks-parser.mjs"
import {
  isSafeStaticImageFilename,
  normalizeFallbackProfileImageUrl,
} from "./profile-link-policy.mjs"
import {
  computeStaticImageMetadataFromBuffer,
  MAX_IMAGE_FILE_BYTES,
  readBoundedRegularFileBuffer,
} from "./image-lqip.mjs"

export { normalizeSafeProfileLinkHref, parseNotionProfilePage }

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const CONTENT_PROFILE_PATH = path.join(REPO_ROOT, "content", "profile.json")
const PUBLIC_IMAGES_DIR = path.join(REPO_ROOT, "public", "post-images")
const DEFAULT_SYNC_CACHE_PATH = path.join(REPO_ROOT, ".cache", "notion-sync", "cache.json")

export const DEFAULT_NOTION_PROFILE_PAGE_ID = CONFIG.notion.profilePageId || ""
// 임의·조정 가능 값: 프로필 아바타 WebP 리사이즈 최대 가로 폭(px). 192px@4x 및 JSON-LD Person 대응.
export const PROFILE_IMAGE_MAX_WIDTH = 800

const normalizeNotionPageId = (raw) => {
  const trimmed = String(raw || "").trim()
  if (!trimmed) return ""
  return extractNotionId(trimmed) || trimmed
}

const sha256Text = (text) => crypto.createHash("sha256").update(String(text || ""), "utf8").digest("hex")

const writeFileAtomicUtf8 = (filePath, content) => {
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

const loadExistingProfile = (profilePath) => {
  if (!profilePath) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(profilePath, "utf8"))
    return parsed && typeof parsed === "object" ? parsed : null
  } catch {
    return null
  }
}

const isExistingRegularFile = (filePath) => {
  try {
    return fs.lstatSync(filePath).isFile()
  } catch {
    return false
  }
}

const resolveProfileCachePath = (cachePath) =>
  cachePath ? path.join(path.dirname(cachePath), "profile-cache.json") : ""

const readProfileCache = (profileCachePath) => {
  if (!profileCachePath) return null
  try {
    const parsed = JSON.parse(fs.readFileSync(profileCachePath, "utf8"))
    if (
      parsed &&
      typeof parsed === "object" &&
      typeof parsed.pageId === "string" &&
      typeof parsed.lastEditedTime === "string" &&
      typeof parsed.profileJson === "string"
    ) {
      return parsed
    }
  } catch {
    // Ignore missing or malformed cache and fetch fresh.
  }
  return null
}

const saveProfileCache = (profileCachePath, entry) => {
  if (!profileCachePath) return
  writeFileAtomicUtf8(profileCachePath, `${JSON.stringify(entry, null, 2)}\n`)
}

/**
 * Syncs a Notion profile page into `content/profile.json`.
 */
export const syncNotionProfile = async ({
  token = process.env.NOTION_TOKEN?.trim() || "",
  profilePageId = process.env.NOTION_PROFILE_PAGE_ID?.trim() || DEFAULT_NOTION_PROFILE_PAGE_ID,
  profilePath = CONTENT_PROFILE_PATH,
  publicImagesDir = PUBLIC_IMAGES_DIR,
  cachePath = DEFAULT_SYNC_CACHE_PATH,
  fetchImpl = fetch,
  dnsLookup = dns.lookup,
  notionClient = null,
  downloadImage = null,
  fetchBlocks = null,
  apiLimiter = null,
  now = new Date(),
  retryBaseDelayMs = 500,
} = {}) => {
  const normalizedPageId = normalizeNotionPageId(profilePageId)
  if (!normalizedPageId) {
    return { synced: false, skipped: true, reason: "no_profile_page_id" }
  }
  if (!token && !notionClient) {
    console.log("[notion-profile] NOTION_TOKEN is not set; preserving existing content/profile.json")
    return { synced: false, skipped: true, reason: "no_token" }
  }

  let syncPostsMod = null
  const getSyncPostsMod = async () => {
    if (!syncPostsMod) syncPostsMod = await import("./sync-posts.mjs")
    return syncPostsMod
  }

  const notion =
    notionClient || (await getSyncPostsMod()).createNotionClient(token, { fetchImpl })

  const retrievePage = () => notion.pages.retrieve({ page_id: normalizedPageId })
  const page = apiLimiter ? await apiLimiter.run(retrievePage) : await retrievePage()

  if (!page || page.archived || page.in_trash) {
    console.warn("[notion-profile] Notion profile page is archived or trashed; preserving content/profile.json")
    return { synced: false, skipped: true, reason: "archived" }
  }

  const lastEditedTime = String(page.last_edited_time || "").trim()
  const profileCachePath = resolveProfileCachePath(cachePath)
  const cached = readProfileCache(profileCachePath)

  if (
    cached &&
    lastEditedTime &&
    normalizeNotionPageId(cached.pageId) === normalizedPageId &&
    cached.lastEditedTime === lastEditedTime &&
    cached.contentHash === sha256Text(cached.profileJson)
  ) {
    try {
      const cachedProfile = JSON.parse(cached.profileJson)
      const imgUrl = String(cachedProfile.profileImageUrl || "").split("#", 1)[0]
      let imageReady = true
      if (imgUrl.startsWith("/post-images/")) {
        const relName = imgUrl.slice("/post-images/".length)
        imageReady =
          isSafeStaticImageFilename(relName) &&
          isExistingRegularFile(path.join(publicImagesDir, relName))
      }
      if (imageReady) {
        let currentHash = ""
        try {
          currentHash = sha256Text(fs.readFileSync(profilePath, "utf8"))
        } catch (error) {
          if (error?.code !== "ENOENT") throw error
        }
        if (currentHash !== cached.contentHash) {
          writeFileAtomicUtf8(profilePath, cached.profileJson)
        }
        return { synced: true, skipped: false, cacheHit: true, profile: cachedProfile }
      }
    } catch {
      // Cache unreadable; fall through to fresh fetch.
    }
  }

  const blocks = fetchBlocks
    ? await fetchBlocks(normalizedPageId)
    : await (await getSyncPostsMod()).fetchBlockTree(
        notion,
        normalizedPageId,
        { count: 0 },
        0,
        new Set([normalizedPageId]),
        apiLimiter
      )

  const existingProfile = loadExistingProfile(profilePath)
  const { profile, explicitImageUrl, recognizedSectionCount } = parseNotionProfilePage({
    page,
    blocks,
    existingProfile,
    now,
  })

  if (recognizedSectionCount === 0 && !explicitImageUrl) {
    console.warn("[notion-profile] Notion profile page has no recognized sections; preserving content/profile.json")
    return { synced: false, skipped: true, reason: "empty" }
  }

  if (explicitImageUrl) {
    if (explicitImageUrl === "/avatar.png") {
      profile.profileImageUrl = "/avatar.png"
    } else if (explicitImageUrl.startsWith("/")) {
      const basePath = explicitImageUrl.split("#", 1)[0]
      if (!basePath.startsWith("/post-images/")) {
        throw new Error(`Refused unsafe local static profile image path: ${explicitImageUrl}`)
      }
      const relName = basePath.slice("/post-images/".length)
      if (!isSafeStaticImageFilename(relName)) {
        throw new Error(`Refused unsafe local static profile image path: ${explicitImageUrl}`)
      }
      const resolvedRoot = path.resolve(publicImagesDir)
      const localPath = path.resolve(resolvedRoot, relName)
      if (!localPath.startsWith(`${resolvedRoot}${path.sep}`)) {
        throw new Error(`Refused unsafe local static profile image path: ${explicitImageUrl}`)
      }
      const localRead = readBoundedRegularFileBuffer(localPath, MAX_IMAGE_FILE_BYTES)
      if (localRead.status === "missing") {
        throw new Error(`Refused missing local profile image: ${explicitImageUrl}`)
      }
      if (localRead.status === "not_regular") {
        throw new Error(`Refused non-regular local profile image: ${explicitImageUrl}`)
      }
      const localMeta =
        localRead.status === "ok"
          ? await computeStaticImageMetadataFromBuffer(localRead.buffer)
          : null
      if (!localMeta) {
        throw new Error(`Refused invalid or oversized local profile image: ${explicitImageUrl}`)
      }
      profile.profileImageUrl = explicitImageUrl
    } else {
      const resolveDownloadedImage =
        downloadImage ||
        (async (rawUrl) => {
          const mod = await getSyncPostsMod()
          return mod.downloadImageToStaticDir(rawUrl, {
            publicImagesDir,
            fetchImpl,
            dnsLookup,
            retryBaseDelayMs,
            maxWidth: PROFILE_IMAGE_MAX_WIDTH,
          })
        })

      const { url: resolvedUrl } = await resolveDownloadedImage(explicitImageUrl)
      if (!resolvedUrl) {
        throw new Error("Refused empty resolved profile image URL")
      }
      profile.profileImageUrl = resolvedUrl
    }
  } else {
    profile.profileImageUrl = normalizeFallbackProfileImageUrl(profile.profileImageUrl)
  }

  const profileJson = `${JSON.stringify(profile, null, 2)}\n`
  writeFileAtomicUtf8(profilePath, profileJson)

  if (profileCachePath && lastEditedTime) {
    saveProfileCache(profileCachePath, {
      version: 1,
      pageId: normalizedPageId,
      lastEditedTime,
      contentHash: sha256Text(profileJson),
      profileJson,
    })
  }

  console.log(`[notion-profile] synced profile from Notion page ${normalizedPageId} into content/profile.json`)
  return { synced: true, skipped: false, cacheHit: false, profile }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  syncNotionProfile().catch((error) => {
    console.error("[notion-profile] failed:", error)
    process.exit(1)
  })
}
