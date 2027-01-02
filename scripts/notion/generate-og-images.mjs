/**
 * Build-time static 1200x630 Open Graph PNG generator using `sharp`.
 * Generates `public/og/site-default.png` and `public/og/<slug>.png` for every listed post.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import sharp from "sharp"
import { escapeSvgText } from "../../packages/shared-utils/src/index.mjs"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const DEFAULT_PUBLIC_DIR = path.join(REPO_ROOT, "public")
// Arbitrary/tunable worker concurrency bound for sharp OG PNG generation.
const OG_RENDER_CONCURRENCY = 4
const OG_CACHE_SCHEMA_VERSION = 2

// 근거·제약 고정 값: Open Graph 표준 1.91:1 공유 카드 해상도(재검증 없이 변경 금지).
export const OG_WIDTH = 1200
export const OG_HEIGHT = 630

/**
 * Wraps a mixed Korean/English title into at most `maxLines` lines based on visual char weight.
 *
 * @param {string} title
 * @param {number} [maxWeight]
 * @param {number} [maxLines]
 * @returns {string[]}
 */
const wrapTitleLines = (title, maxWeight = 28, maxLines = 3) => {
  const clean = String(title || "").replace(/\s+/g, " ").trim()
  if (!clean) return ["AquilaLog"]
  const words = clean.split(" ")
  const lines = []
  let current = ""
  let currentWeight = 0

  /** @param {string} ch */
  const charWeight = (ch) => (ch.charCodeAt(0) > 0x7f ? 1.75 : 1.0)
  /** @param {string} str */
  const strWeight = (str) => {
    let w = 0
    for (const ch of str) w += charWeight(ch)
    return w
  }

  for (let i = 0; i < words.length; i += 1) {
    const word = words[i]
    const wordW = strWeight(word)
    if (!current) {
      current = word
      currentWeight = wordW
      continue
    }
    if (currentWeight + 0.6 + wordW <= maxWeight) {
      current += ` ${word}`
      currentWeight += 0.6 + wordW
    } else {
      lines.push(current)
      if (lines.length >= maxLines - 1) {
        const rest = words.slice(i).join(" ")
        lines.push(rest.length > 34 ? `${rest.slice(0, 33).trim()}…` : rest)
        return lines
      }
      current = word
      currentWeight = wordW
    }
  }
  if (current) lines.push(current)
  return lines.slice(0, maxLines)
}

/**
 * Builds a Light-only editorial SVG card (1200x630).
 */
export const buildOgCardSvg = ({
  title,
  subtitle = "",
  kicker = "AquilaLog",
  tags = [],
  siteHost = "www.aquilaxk.site",
}) => {
  const titleLines = wrapTitleLines(title, 26, 3)
  const titleFontSize = titleLines.length >= 3 ? 46 : 54
  const titleLineHeight = titleLines.length >= 3 ? 64 : 74
  const titleStartY = titleLines.length >= 3 ? 218 : 244

  const subtitleTrimmed = String(subtitle || "").replace(/\s+/g, " ").trim()
  const subtitleShort =
    subtitleTrimmed.length > 96 ? `${subtitleTrimmed.slice(0, 95).trim()}…` : subtitleTrimmed
  const subtitleY = titleStartY + titleLines.length * titleLineHeight + 24

  const visibleTags = (Array.isArray(tags) ? tags : [])
    .map((t) => String(t || "").trim())
    .filter((t) => t && t.toLowerCase() !== "pinned")
    .slice(0, 3)

  const tagPillsSvg = visibleTags
    .map((tag, idx) => {
      const x = 84 + idx * 176
      const safeTag = escapeSvgText(tag.length > 14 ? `${tag.slice(0, 13)}…` : tag)
      return [
        `<rect x="${x}" y="520" width="164" height="36" rx="4" fill="#f3efff" stroke="#d6c9fc" stroke-width="1"/>`,
        `<text x="${x + 82}" y="544" text-anchor="middle" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="16" font-weight="600" fill="#5937c7">#${safeTag}</text>`,
      ].join("")
    })
    .join("")

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="84" y="${titleStartY + idx * titleLineHeight}" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="${titleFontSize}" font-weight="800" fill="#18132a" letter-spacing="-0.025em">${escapeSvgText(line)}</text>`
    )
    .join("\n  ")

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#faf9fe"/>
      <stop offset="100%" stop-color="#f4f2fb"/>
    </linearGradient>
    <linearGradient id="accentBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#5e44c6"/>
      <stop offset="60%" stop-color="#6644d6"/>
      <stop offset="100%" stop-color="#c998f2"/>
    </linearGradient>
  </defs>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bgGrad)"/>
  <rect x="0" y="0" width="${OG_WIDTH}" height="10" fill="url(#accentBar)"/>
  <rect x="44" y="42" width="${OG_WIDTH - 88}" height="${OG_HEIGHT - 84}" rx="16" fill="#ffffff" stroke="#e7e3f4" stroke-width="2"/>
  <text x="84" y="114" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="24" font-weight="700" fill="#5937c7">${escapeSvgText(kicker)}</text>
  ${titleSvg}
  ${subtitleShort ? `<text x="84" y="${Math.min(486, subtitleY)}" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="22" font-weight="400" fill="#3d3756">${escapeSvgText(subtitleShort)}</text>` : ""}
  ${tagPillsSvg}
  <text x="1116" y="544" text-anchor="end" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="20" font-weight="600" fill="#625c7c">${escapeSvgText(siteHost)}</text>
</svg>`
}

const resolveSiteHost = (siteUrl) => {
  try {
    return new URL(siteUrl).hostname || "www.aquilaxk.site"
  } catch {
    return "www.aquilaxk.site"
  }
}

const resolveOgCachePath = (publicDir, explicitCachePath) => {
  if (explicitCachePath === null) return null
  if (typeof explicitCachePath === "string" && explicitCachePath.trim()) {
    return explicitCachePath
  }
  const resolvedPublic = path.resolve(publicDir)
  if (resolvedPublic === DEFAULT_PUBLIC_DIR) {
    return path.join(REPO_ROOT, ".cache", "og-images-cache.json")
  }
  return path.join(resolvedPublic, ".og-images-cache.json")
}

const readOgHashCache = (cachePath) => {
  if (!cachePath || !fs.existsSync(cachePath)) return {}
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"))
    if (parsed && parsed.v === OG_CACHE_SCHEMA_VERSION && parsed.hashes && typeof parsed.hashes === "object") {
      return parsed.hashes
    }
  } catch {
    // Ignore corrupted cache manifest and regenerate cleanly.
  }
  return {}
}

const writeOgHashCache = (cachePath, hashes) => {
  if (!cachePath) return
  try {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    fs.writeFileSync(
      cachePath,
      `${JSON.stringify({ v: OG_CACHE_SCHEMA_VERSION, hashes }, null, 2)}\n`,
      "utf8"
    )
  } catch {
    // Cache persistence is best-effort.
  }
}

/**
 * Generates static 1200x630 PNG OG images into `public/og/` with SHA-256 content caching
 * and bounded concurrency, and removes stale orphan cards.
 */
export const generateStaticOgImages = async ({
  posts,
  profile,
  publicDir,
  siteUrl = "https://www.aquilaxk.site",
  includePostsWithThumbnail = false,
  cachePath,
  concurrency = OG_RENDER_CONCURRENCY,
}) => {
  const ogDir = path.join(publicDir, "og")
  fs.mkdirSync(ogDir, { recursive: true })

  const siteHost = resolveSiteHost(siteUrl)

  const blogTitle = profile?.blogTitle || "AquilaLog"
  const blogDescription =
    profile?.homeIntroDescription || "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다"

  const mascotPath = path.join(publicDir, "brand-mascot.d43c0dc3.png")
  let mascotRawHash = "none"
  let mascotRawBuffer = null
  if (fs.existsSync(mascotPath)) {
    mascotRawBuffer = fs.readFileSync(mascotPath)
    mascotRawHash = crypto.createHash("sha256").update(mascotRawBuffer).digest("hex").slice(0, 16)
  }

  let mascotBufferPromise = null
  const getMascotBuffer = () => {
    if (!mascotRawBuffer) return Promise.resolve(null)
    if (!mascotBufferPromise) {
      mascotBufferPromise = sharp(mascotRawBuffer).resize(72, 72).png().toBuffer()
    }
    return mascotBufferPromise
  }

  const resolvedCachePath = resolveOgCachePath(publicDir, cachePath)
  const prevHashes = readOgHashCache(resolvedCachePath)
  /** @type {Record<string, string>} */
  const nextHashes = {}

  const computeCardHash = (svgText) =>
    crypto
      .createHash("sha256")
      .update(`${OG_CACHE_SCHEMA_VERSION}\0${mascotRawHash}\0${svgText}`)
      .digest("hex")
      .slice(0, 24)

  const hasResolvableThumbnail = (rawThumbnail) => {
    const base = typeof rawThumbnail === "string" ? rawThumbnail.split("#", 1)[0].trim() : ""
    if (!base) return false
    if (/^https?:\/\//i.test(base)) return true
    if (base.startsWith("/") && !base.startsWith("//") && !base.includes("..") && !base.includes("\\")) {
      return true
    }
    return false
  }

  /** @type {Array<{ filename: string, svgText: string, outPath: string, hash: string }>} */
  const tasks = []
  const expectedFiles = new Set(["site-default.png"])

  const defaultSvg = buildOgCardSvg({
    title: blogTitle,
    subtitle: blogDescription,
    kicker: "Technical Blog · Engineering Notes",
    tags: ["Backend", "Architecture", "Performance"],
    siteHost,
  })
  tasks.push({
    filename: "site-default.png",
    svgText: defaultSvg,
    outPath: path.join(ogDir, "site-default.png"),
    hash: computeCardHash(defaultSvg),
  })

  for (const post of posts) {
    const slug = String(post.slug || post.id || "").trim().normalize("NFC")
    if (!slug || slug.includes("/") || slug.includes("..") || slug.includes("\\")) continue
    if (hasResolvableThumbnail(post.thumbnail) && !includePostsWithThumbnail) continue
    const filename = `${slug}.png`
    expectedFiles.add(filename)
    const postSvg = buildOgCardSvg({
      title: post.title || slug,
      subtitle: post.summary || "",
      kicker: post.seriesName ? `${blogTitle} · ${post.seriesName}` : blogTitle,
      tags: post.tags || [],
      siteHost,
    })
    tasks.push({
      filename,
      svgText: postSvg,
      outPath: path.join(ogDir, filename),
      hash: computeCardHash(postSvg),
    })
  }

  let totalBytes = 0
  let cacheHits = 0
  let rendered = 0
  /** @type {typeof tasks} */
  const renderQueue = []

  for (const task of tasks) {
    nextHashes[task.filename] = task.hash
    if (prevHashes[task.filename] === task.hash) {
      try {
        const stat = fs.statSync(task.outPath)
        if (stat.isFile() && stat.size > 0) {
          totalBytes += stat.size
          cacheHits += 1
          continue
        }
      } catch {
        // File missing; fall through to render.
      }
    }
    renderQueue.push(task)
  }

  if (renderQueue.length > 0) {
    const mascotBuffer = await getMascotBuffer()
    const workerCount = Math.max(1, Math.min(concurrency, renderQueue.length))
    let nextIndex = 0
    const runWorker = async () => {
      while (nextIndex < renderQueue.length) {
        const idx = nextIndex
        nextIndex += 1
        const task = renderQueue[idx]
        let pipeline = sharp(Buffer.from(task.svgText))
        if (mascotBuffer) {
          pipeline = pipeline.composite([{ input: mascotBuffer, top: 72, left: 1044 }])
        }
        const pngBuffer = await pipeline.png({ compressionLevel: 9, palette: true }).toBuffer()
        fs.writeFileSync(task.outPath, pngBuffer)
        totalBytes += pngBuffer.byteLength
        rendered += 1
      }
    }
    await Promise.all(Array.from({ length: workerCount }, runWorker))
  }

  for (const entry of fs.readdirSync(ogDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".png") && !expectedFiles.has(entry.name)) {
      fs.unlinkSync(path.join(ogDir, entry.name))
    }
  }

  writeOgHashCache(resolvedCachePath, nextHashes)

  return {
    count: expectedFiles.size,
    totalBytes,
    cacheHits,
    rendered,
  }
}
