#!/usr/bin/env node
/**
 * Static export (`out/`) integrity gate.
 * Verifies:
 * 1. Every internal link (`<a href="/...">`) resolves to an exported HTML route or file.
 * 2. Every internal anchor (`#fragment`) resolves to a matching `id` in the target HTML.
 * 3. Every local `<img>`, `<script>`, `<link>`, and site-origin `og:image` resolves to an existing file in `out/`.
 * 4. No orphan assets remain in `out/post-images/` or `out/og/`.
 *
 * References:
 * - lycheeverse/lychee (Apache-2.0) / JustinBeckwith/linkinator (MIT) static link checking concepts.
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "..")

/** @param {string} rootDir */
const walkFiles = (rootDir) => {
  /** @type {string[]} */
  const files = []
  const stack = [rootDir]
  while (stack.length > 0) {
    const dir = /** @type {string} */ (stack.pop())
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const fullPath = path.join(dir, entry.name)
      if (entry.isDirectory()) {
        stack.push(fullPath)
      } else if (entry.isFile()) {
        files.push(fullPath)
      }
    }
  }
  return files
}

/** @param {string} raw */
const safeDecode = (raw) => {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

/** @param {string} raw */
const decodeHtmlAttr = (raw) =>
  String(raw || "")
    .replaceAll("&amp;", "&")
    .replaceAll("&quot;", '"')
    .replaceAll("&#39;", "'")
    .replaceAll("&lt;", "<")
    .replaceAll("&gt;", ">")

/**
 * Strips `<script>` and `<style>` blocks so inline JSON/JS strings are not mistaken for HTML tags.
 *
 * @param {string} html
 */
const stripScriptAndStyleBodies = (html) =>
  html
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, (full) => {
      const openEnd = full.indexOf(">")
      return openEnd >= 0 ? `${full.slice(0, openEnd + 1)}</script>` : ""
    })
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, "")

/** @param {string} html */
const extractIdsFromHtml = (html) => {
  const ids = new Set()
  const cleaned = stripScriptAndStyleBodies(html)
  const re = /\b(?:id|name)\s*=\s*(?:"([^"]+)"|'([^']+)')/gi
  let m
  while ((m = re.exec(cleaned)) !== null) {
    const id = decodeHtmlAttr(m[1] ?? m[2] ?? "").trim()
    if (id) {
      ids.add(id)
      ids.add(id.normalize("NFC"))
      ids.add(safeDecode(id).normalize("NFC"))
    }
  }
  return ids
}

/**
 * Resolves a site-relative pathname (`/posts/slug`, `/about`, `/post-images/a.png`) to a real file inside `outDir`.
 *
 * @param {string} outDir
 * @param {string} rawPathname
 * @returns {string | null}
 */
const resolveOutTargetFile = (outDir, rawPathname) => {
  const decoded = safeDecode(rawPathname).normalize("NFC")
  if (!decoded.startsWith("/") || decoded.includes("..") || decoded.includes("\\")) {
    return null
  }
  const rel = decoded.replace(/^\/+/, "")
  const resolvedRoot = path.resolve(outDir)

  const candidates = rel === ""
    ? ["index.html"]
    : [
        rel,
        rel.endsWith("/") ? `${rel}index.html` : `${rel}.html`,
        rel.endsWith("/") ? `${rel.slice(0, -1)}.html` : `${rel}/index.html`,
      ]

  for (const candidate of candidates) {
    const fullPath = path.resolve(resolvedRoot, candidate)
    if (!fullPath.startsWith(`${resolvedRoot}${path.sep}`) && fullPath !== resolvedRoot) {
      continue
    }
    if (fs.existsSync(fullPath) && fs.statSync(fullPath).isFile()) {
      return fullPath
    }
  }
  return null
}

const TAG_ATTR_RE = /([a-zA-Z_:][-a-zA-Z0-9_:.]*)\s*=\s*(?:"([^"]*)"|'([^']*)'|([^\s"'=<>`]+))/g

/** @param {string} tagText */
const parseTagAttributes = (tagText) => {
  /** @type {Record<string, string>} */
  const attrs = {}
  TAG_ATTR_RE.lastIndex = 0
  let match
  while ((match = TAG_ATTR_RE.exec(tagText)) !== null) {
    const key = match[1].toLowerCase()
    if (!Object.hasOwn(attrs, key)) {
      attrs[key] = decodeHtmlAttr(match[2] ?? match[3] ?? match[4] ?? "").trim()
    }
  }
  return attrs
}

/**
 * Evaluates static export integrity for `outDir`.
 *
 * @param {{
 *   outDir: string,
 *   siteOrigin?: string,
 *   checkOrphanDirs?: string[],
 * }} options
 */
export const evaluateStaticExportIntegrity = ({
  outDir,
  siteOrigin = "https://www.aquilaxk.site",
  checkOrphanDirs = ["post-images", "post-media", "og"],
}) => {
  if (!fs.existsSync(outDir)) {
    throw new Error(`Static export directory not found: ${outDir}`)
  }

  const normalizedOrigin = siteOrigin.replace(/\/+$/, "")
  const allFiles = walkFiles(outDir)
  const htmlFiles = allFiles.filter((file) => file.endsWith(".html"))

  /** @type {Map<string, Set<string>>} */
  const idsByFile = new Map()
  const getIdsForFile = (filePath) => {
    let ids = idsByFile.get(filePath)
    if (!ids) {
      ids = extractIdsFromHtml(fs.readFileSync(filePath, "utf8"))
      idsByFile.set(filePath, ids)
    }
    return ids
  }

  /** @type {string[]} */
  const brokenLinks = []
  /** @type {string[]} */
  const brokenAnchors = []
  /** @type {string[]} */
  const brokenAssets = []
  /** @type {Set<string>} */
  const referencedAssetPaths = new Set()

  const recordAssetReference = (rawPath) => {
    const clean = rawPath.split("#", 1)[0].split("?", 1)[0]
    if (!clean.startsWith("/")) return
    const decoded = safeDecode(clean).normalize("NFC")
    referencedAssetPaths.add(decoded)
    referencedAssetPaths.add(clean)
  }

  // Pre-scan all text artifacts for `/post-images/`, `/post-media/`, and `/og/` references (including JSON/XML/MD/HTML).
  const refScanExts = new Set([".html", ".xml", ".json", ".txt", ".md", ".js"])
  const assetPathRe = /\/(?:post-images|post-media|og)\/[^\s"'<>\\)#?]+/g
  for (const file of allFiles) {
    if (!refScanExts.has(path.extname(file).toLowerCase())) continue
    const content = fs.readFileSync(file, "utf8")
    assetPathRe.lastIndex = 0
    let match
    while ((match = assetPathRe.exec(content)) !== null) {
      recordAssetReference(decodeHtmlAttr(match[0]))
    }
  }

  for (const htmlFile of htmlFiles) {
    const relHtml = path.relative(outDir, htmlFile)
    const rawHtml = fs.readFileSync(htmlFile, "utf8")
    const cleanedHtml = stripScriptAndStyleBodies(rawHtml)

    // 1. Check <a href="..."> (exact attribute match, ignoring data-href)
    const anchorTagRe = /<a\b[^>]*>/gi
    let match
    while ((match = anchorTagRe.exec(cleanedHtml)) !== null) {
      const attrs = parseTagAttributes(match[0])
      const href = attrs.href || ""
      if (!href || href.startsWith("mailto:") || href.startsWith("tel:") || href.startsWith("javascript:")) {
        continue
      }
      if (/^https?:\/\//i.test(href) || href.startsWith("//")) continue

      if (href.startsWith("#")) {
        const frag = safeDecode(href.slice(1)).normalize("NFC")
        if (!frag) continue
        const ids = getIdsForFile(htmlFile)
        if (!ids.has(frag)) {
          brokenAnchors.push(`${relHtml} -> ${href} (missing id="#${frag}")`)
        }
        continue
      }

      if (!href.startsWith("/")) continue
      const [pathWithQuery, rawFrag = ""] = href.split("#")
      const pathname = pathWithQuery.split("?", 1)[0] || "/"
      const targetFile = resolveOutTargetFile(outDir, pathname)
      if (!targetFile) {
        brokenLinks.push(`${relHtml} -> ${href}`)
        continue
      }
      if (rawFrag && targetFile.endsWith(".html")) {
        const frag = safeDecode(rawFrag).normalize("NFC")
        if (frag && !getIdsForFile(targetFile).has(frag)) {
          brokenAnchors.push(`${relHtml} -> ${href} (missing id="#${frag}" in ${path.relative(outDir, targetFile)})`)
        }
      }
    }

    // 2. Check <img src="/...">, <script src="/...">, <link href="/...">
    const assetTagRe = /<(img|script|link)\b[^>]*>/gi
    while ((match = assetTagRe.exec(cleanedHtml)) !== null) {
      const tag = match[1].toLowerCase()
      const attrs = parseTagAttributes(match[0])
      const rawRef = tag === "link" ? attrs.href || "" : attrs.src || ""
      if (!rawRef || rawRef.startsWith("data:") || /^https?:\/\//i.test(rawRef) || rawRef.startsWith("//")) {
        continue
      }
      if (!rawRef.startsWith("/")) continue
      const pathname = rawRef.split("#", 1)[0].split("?", 1)[0]
      if (!pathname) continue
      recordAssetReference(pathname)
      const target = resolveOutTargetFile(outDir, pathname)
      if (!target) {
        brokenAssets.push(`${relHtml} -> <${tag}> ${rawRef}`)
      }
    }

    // 3. Check site-origin og:image / twitter:image meta tags (independent of attribute order)
    const metaTagRe = /<meta\b[^>]*>/gi
    while ((match = metaTagRe.exec(cleanedHtml)) !== null) {
      const attrs = parseTagAttributes(match[0])
      const key = (attrs.property || attrs.name || "").toLowerCase()
      if (key !== "og:image" && key !== "twitter:image") continue
      const contentUrl = attrs.content || ""
      if (!contentUrl) continue
      let pathname = ""
      if (contentUrl.startsWith("/")) {
        pathname = contentUrl.split("#", 1)[0].split("?", 1)[0]
      } else if (contentUrl.startsWith(`${normalizedOrigin}/`)) {
        pathname = contentUrl.slice(normalizedOrigin.length).split("#", 1)[0].split("?", 1)[0]
      } else {
        continue
      }
      recordAssetReference(pathname)
      if (!resolveOutTargetFile(outDir, pathname)) {
        brokenAssets.push(`${relHtml} -> og:image ${contentUrl}`)
      }
    }
  }

  // 4. Check orphan assets in out/post-images/ and out/og/
  /** @type {string[]} */
  const orphanAssets = []
  for (const dirRel of checkOrphanDirs) {
    const absDir = path.join(outDir, dirRel)
    if (!fs.existsSync(absDir)) continue
    for (const entry of fs.readdirSync(absDir, { withFileTypes: true })) {
      if (!entry.isFile()) continue
      const publicPath = `/${dirRel}/${entry.name}`.normalize("NFC")
      const encodedPath = `/${dirRel}/${encodeURIComponent(entry.name)}`
      if (!referencedAssetPaths.has(publicPath) && !referencedAssetPaths.has(encodedPath)) {
        orphanAssets.push(publicPath)
      }
    }
  }

  return {
    htmlCount: htmlFiles.length,
    brokenLinks,
    brokenAnchors,
    brokenAssets,
    orphanAssets,
    ok:
      brokenLinks.length === 0 &&
      brokenAnchors.length === 0 &&
      brokenAssets.length === 0 &&
      orphanAssets.length === 0,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const outDir = path.join(REPO_ROOT, "out")
  const siteOrigin = (process.env.NEXT_PUBLIC_SITE_URL || "https://www.aquilaxk.site").replace(/\/+$/, "")
  const result = evaluateStaticExportIntegrity({ outDir, siteOrigin })
  if (!result.ok) {
    console.error("[export-integrity] failed")
    for (const item of result.brokenLinks) console.error(`  [broken-link] ${item}`)
    for (const item of result.brokenAnchors) console.error(`  [broken-anchor] ${item}`)
    for (const item of result.brokenAssets) console.error(`  [broken-asset] ${item}`)
    for (const item of result.orphanAssets) console.error(`  [orphan-asset] ${item}`)
    process.exit(1)
  }
  console.log(
    `[export-integrity] ok | html=${result.htmlCount} brokenLinks=0 brokenAnchors=0 brokenAssets=0 orphanAssets=0`
  )
}
