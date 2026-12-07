/**
 * Build-time static 1200x630 Open Graph PNG generator using `sharp` (Apache-2.0).
 * Generates `public/og/site-default.png` and `public/og/<slug>.png` for every listed post.
 *
 * References:
 * - lovell/sharp (Apache-2.0)
 * - satnaing/astro-paper (MIT, src/pages/posts/[...slug]/index.png.ts structure)
 */
import fs from "node:fs"
import path from "node:path"
import sharp from "sharp"

// 근거·제약 고정 값: Open Graph 표준 1.91:1 공유 카드 해상도(재검증 없이 변경 금지).
export const OG_WIDTH = 1200
export const OG_HEIGHT = 630

/** @param {unknown} value */
const escapeSvgText = (value) =>
  String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;")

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
        `<rect x="${x}" y="520" width="164" height="36" rx="18" fill="#f1f5f9" stroke="#cbd5e1" stroke-width="1"/>`,
        `<text x="${x + 82}" y="544" text-anchor="middle" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="16" font-weight="600" fill="#334155">#${safeTag}</text>`,
      ].join("")
    })
    .join("")

  const titleSvg = titleLines
    .map(
      (line, idx) =>
        `<text x="84" y="${titleStartY + idx * titleLineHeight}" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="${titleFontSize}" font-weight="800" fill="#0f172a" letter-spacing="-0.02em">${escapeSvgText(line)}</text>`
    )
    .join("\n  ")

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${OG_WIDTH}" height="${OG_HEIGHT}" viewBox="0 0 ${OG_WIDTH} ${OG_HEIGHT}">
  <defs>
    <linearGradient id="bgGrad" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#ffffff"/>
      <stop offset="100%" stop-color="#f1f5f9"/>
    </linearGradient>
    <linearGradient id="accentBar" x1="0" y1="0" x2="1" y2="0">
      <stop offset="0%" stop-color="#0f172a"/>
      <stop offset="100%" stop-color="#3b82f6"/>
    </linearGradient>
  </defs>
  <rect width="${OG_WIDTH}" height="${OG_HEIGHT}" fill="url(#bgGrad)"/>
  <rect x="0" y="0" width="${OG_WIDTH}" height="10" fill="url(#accentBar)"/>
  <rect x="44" y="42" width="${OG_WIDTH - 88}" height="${OG_HEIGHT - 84}" rx="20" fill="#ffffff" stroke="#e2e8f0" stroke-width="2"/>
  <text x="84" y="114" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="24" font-weight="700" fill="#2563eb">${escapeSvgText(kicker)}</text>
  ${titleSvg}
  ${subtitleShort ? `<text x="84" y="${Math.min(486, subtitleY)}" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="22" font-weight="400" fill="#475569">${escapeSvgText(subtitleShort)}</text>` : ""}
  ${tagPillsSvg}
  <text x="1116" y="544" text-anchor="end" font-family="Apple SD Gothic Neo, Noto Sans CJK KR, Noto Sans KR, sans-serif" font-size="20" font-weight="600" fill="#64748b">${escapeSvgText(siteHost)}</text>
</svg>`
}

/**
 * Generates static 1200x630 PNG OG images into `public/og/` and removes stale orphan cards.
 */
export const generateStaticOgImages = async ({
  posts,
  profile,
  publicDir,
  siteUrl = "https://www.aquilaxk.site",
  includePostsWithThumbnail = false,
}) => {
  const ogDir = path.join(publicDir, "og")
  fs.mkdirSync(ogDir, { recursive: true })

  let siteHost = "www.aquilaxk.site"
  try {
    siteHost = new URL(siteUrl).hostname
  } catch {
    siteHost = "www.aquilaxk.site"
  }

  const blogTitle = profile?.blogTitle || "AquilaLog"
  const blogDescription =
    profile?.homeIntroDescription || "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다"

  const mascotPath = path.join(publicDir, "brand-mascot.d43c0dc3.png")
  let mascotBuffer = null
  if (fs.existsSync(mascotPath)) {
    mascotBuffer = await sharp(mascotPath).resize(72, 72).png().toBuffer()
  }

  const renderCardToPng = async (svgText, outPath) => {
    let pipeline = sharp(Buffer.from(svgText))
    if (mascotBuffer) {
      pipeline = pipeline.composite([{ input: mascotBuffer, top: 72, left: 1044 }])
    }
    const pngBuffer = await pipeline.png({ compressionLevel: 9, palette: true }).toBuffer()
    fs.writeFileSync(outPath, pngBuffer)
    return pngBuffer.byteLength
  }

  const expectedFiles = new Set(["site-default.png"])
  let totalBytes = 0

  const defaultSvg = buildOgCardSvg({
    title: blogTitle,
    subtitle: blogDescription,
    kicker: "Technical Blog · Engineering Notes",
    tags: ["Backend", "Architecture", "Performance"],
    siteHost,
  })
  totalBytes += await renderCardToPng(defaultSvg, path.join(ogDir, "site-default.png"))

  const hasResolvableThumbnail = (rawThumbnail) => {
    const base = typeof rawThumbnail === "string" ? rawThumbnail.split("#", 1)[0].trim() : ""
    if (!base) return false
    if (/^https?:\/\//i.test(base)) return true
    if (base.startsWith("/") && !base.startsWith("//") && !base.includes("..") && !base.includes("\\")) {
      return true
    }
    return false
  }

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
    totalBytes += await renderCardToPng(postSvg, path.join(ogDir, filename))
  }

  for (const entry of fs.readdirSync(ogDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".png") && !expectedFiles.has(entry.name)) {
      fs.unlinkSync(path.join(ogDir, entry.name))
    }
  }

  return {
    count: expectedFiles.size,
    totalBytes,
  }
}
