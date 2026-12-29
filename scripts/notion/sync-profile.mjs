#!/usr/bin/env node
/**
 * Syncs a dedicated Notion `프로필` page into `content/profile.json` and
 * optimizes any Notion-hosted or external profile avatar into `public/post-images/`.
 *
 * When NOTION_TOKEN or profilePageId is unset, exits without modifying
 * `content/profile.json` so offline, PR, and fork builds always succeed.
 */
import dns from "node:dns/promises"
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  computeStaticImageMetadataFromBuffer,
  MAX_IMAGE_FILE_BYTES,
  readBoundedRegularFileBuffer,
} from "./image-lqip.mjs"
import { DEFAULT_FETCH_TIMEOUT_MS } from "./network-safety.mjs"
import {
  createNotionRestClient,
  DEFAULT_NOTION_RETRY_OPTIONS,
} from "./notion-rest-client.mjs"
import {
  normalizeSafeProfileLinkHref,
  parseNotionProfilePage,
} from "./profile-blocks-parser.mjs"
import {
  isSafeStaticImageFilename,
  normalizeFallbackProfileImageUrl,
} from "./profile-link-policy.mjs"
import { downloadImageToStaticDir, PUBLIC_IMAGES_DIR } from "./sync-assets.mjs"
import {
  loadLocalEnvFiles,
  normalizeNotionId,
  NOTION_SYNC_CONVERTER_VERSION,
  sha256Text,
  writeFileAtomicUtf8,
} from "./sync-cache-and-props.mjs"
import { fetchBlockTree } from "./sync-notion-query.mjs"

export { normalizeSafeProfileLinkHref, parseNotionProfilePage }

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const SCRIPT_DIR = path.dirname(SCRIPT_PATH)
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const CONTENT_PROFILE_PATH = path.join(REPO_ROOT, "content", "profile.json")
const DEFAULT_SYNC_CACHE_PATH = path.join(REPO_ROOT, ".cache", "notion-sync", "cache.json")

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  loadLocalEnvFiles(REPO_ROOT)
}

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

export const DEFAULT_NOTION_PROFILE_PAGE_ID = CONFIG.notion.profilePageId || ""
// 임의·조정 가능 값: 프로필 아바타 WebP 리사이즈 최대 가로 폭(px). 192px@4x 및 JSON-LD Person 대응.
export const PROFILE_IMAGE_MAX_WIDTH = 800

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
      parsed.converterVersion === NOTION_SYNC_CONVERTER_VERSION &&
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
 * When `commit` is `false`, returns a `commit()` thunk so callers (such as `syncNotionPosts`)
 * can execute a 2-phase atomic commit after all posts succeed.
 */
export const syncNotionProfile = async ({
  token = process.env.NOTION_TOKEN?.trim() || "",
  profilePageId = process.env.NOTION_PROFILE_PAGE_ID?.trim() || DEFAULT_NOTION_PROFILE_PAGE_ID,
  profilePath = CONTENT_PROFILE_PATH,
  publicImagesDir = PUBLIC_IMAGES_DIR,
  cachePath = undefined,
  fetchImpl = fetch,
  dnsLookup = dns.lookup,
  notionClient = null,
  downloadImage = null,
  fetchBlocks = null,
  apiLimiter = null,
  now = new Date(),
  retryBaseDelayMs = 500,
  commit = true,
} = {}) => {
  const resolvedCachePath =
    cachePath !== undefined
      ? cachePath
      : path.resolve(profilePath) === path.resolve(CONTENT_PROFILE_PATH)
        ? DEFAULT_SYNC_CACHE_PATH
        : ""
  const normalizedPageId = normalizeNotionId(profilePageId)
  if (!normalizedPageId) {
    return { synced: false, skipped: true, reason: "no_profile_page_id" }
  }
  if (!token && !notionClient) {
    console.log("[notion-profile] NOTION_TOKEN is not set; preserving existing content/profile.json")
    return { synced: false, skipped: true, reason: "no_token" }
  }

  const notion =
    notionClient ||
    createNotionRestClient(token, {
      fetchImpl,
      timeoutMs: DEFAULT_FETCH_TIMEOUT_MS,
      retry: DEFAULT_NOTION_RETRY_OPTIONS,
      limiter: apiLimiter,
    })
  const externalLimiter = notionClient ? apiLimiter : null

  const retrievePage = () => notion.pages.retrieve({ page_id: normalizedPageId })
  const page = externalLimiter ? await externalLimiter.run(retrievePage) : await retrievePage()

  if (!page || page.archived || page.in_trash) {
    console.warn("[notion-profile] Notion profile page is archived or trashed; preserving content/profile.json")
    return { synced: false, skipped: true, reason: "archived" }
  }

  const lastEditedTime = String(page.last_edited_time || "").trim()
  const profileCachePath = resolveProfileCachePath(resolvedCachePath)
  const cached = readProfileCache(profileCachePath)

  if (
    cached &&
    lastEditedTime &&
    normalizeNotionId(cached.pageId) === normalizedPageId &&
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
        const commitCachedProfile = () => {
          let currentHash = ""
          try {
            currentHash = sha256Text(fs.readFileSync(profilePath, "utf8"))
          } catch (error) {
            if (error?.code !== "ENOENT") throw error
          }
          if (currentHash !== cached.contentHash) {
            writeFileAtomicUtf8(profilePath, cached.profileJson)
          }
        }
        if (commit) {
          commitCachedProfile()
          return { synced: true, skipped: false, cacheHit: true, profile: cachedProfile }
        }
        return {
          synced: true,
          skipped: false,
          cacheHit: true,
          profile: cachedProfile,
          commit: commitCachedProfile,
        }
      }
    } catch {
      // Cache unreadable; fall through to fresh fetch.
    }
  }

  const blocks = fetchBlocks
    ? await fetchBlocks(normalizedPageId)
    : await fetchBlockTree(
        notion,
        normalizedPageId,
        { count: 0 },
        0,
        new Set([normalizedPageId]),
        externalLimiter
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
        ((rawUrl) =>
          downloadImageToStaticDir(rawUrl, {
            publicImagesDir,
            fetchImpl,
            dnsLookup,
            retryBaseDelayMs,
            maxWidth: PROFILE_IMAGE_MAX_WIDTH,
          }))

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
  const commitFreshProfile = () => {
    writeFileAtomicUtf8(profilePath, profileJson)

    if (profileCachePath && lastEditedTime) {
      saveProfileCache(profileCachePath, {
        version: 1,
        converterVersion: NOTION_SYNC_CONVERTER_VERSION,
        pageId: normalizedPageId,
        lastEditedTime,
        contentHash: sha256Text(profileJson),
        profileJson,
      })
    }
    console.log(`[notion-profile] synced profile from Notion page ${normalizedPageId} into content/profile.json`)
  }

  if (commit) {
    commitFreshProfile()
    return { synced: true, skipped: false, cacheHit: false, profile }
  }

  return { synced: true, skipped: false, cacheHit: false, profile, commit: commitFreshProfile }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  syncNotionProfile().catch((error) => {
    console.error("[notion-profile] failed:", error)
    process.exit(1)
  })
}
