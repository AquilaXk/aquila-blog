#!/usr/bin/env node
/**
 * Static export (`out/`) integrity gate.
 * Verifies:
 * 1. Every internal link (`<a href="/...">`) resolves to an exported HTML route or file.
 * 2. Every internal anchor (`#fragment`) resolves to a matching `id` in the target HTML.
 * 3. Every local `<img>`, `<script>`, `<link>`, and site-origin `og:image` resolves to an existing file in `out/`.
 * 4. No orphan assets remain in `out/post-images/` or `out/og/`.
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

const HTML_ATTR_ENTITIES = Object.freeze({
  "&amp;": "&",
  "&quot;": '"',
  "&#39;": "'",
  "&lt;": "<",
  "&gt;": ">",
})

/** @param {string} raw */
const decodeHtmlAttr = (raw) =>
  String(raw || "").replace(/&(?:amp|quot|#39|lt|gt);/g, (entity) => HTML_ATTR_ENTITIES[entity])

const isAsciiTagDelimiter = (code) =>
  code === 0x09 ||
  code === 0x0a ||
  code === 0x0c ||
  code === 0x0d ||
  code === 0x20 ||
  code === 0x2f ||
  code === 0x3e

/**
 * Checks whether `html` starts with ASCII `lowerTag` at `index` followed by an HTML tag delimiter.
 * Compares character codes directly so Unicode case folding cannot shift string offsets.
 *
 * @param {string} html
 * @param {number} index
 * @param {string} lowerTag
 */
const matchesAsciiTagAt = (html, index, lowerTag) => {
  if (index + lowerTag.length >= html.length) return false
  for (let i = 0; i < lowerTag.length; i += 1) {
    let code = html.charCodeAt(index + i)
    if (code >= 0x41 && code <= 0x5a) code |= 0x20
    if (code !== lowerTag.charCodeAt(i)) return false
  }
  return isAsciiTagDelimiter(html.charCodeAt(index + lowerTag.length))
}

/**
 * Finds the closing `>` of an HTML tag while respecting quoted attribute values (`"..."`, `'...'`).
 *
 * @param {string} html
 * @param {number} startIndex
 */
const findHtmlTagEnd = (html, startIndex) => {
  let quote = 0
  for (let i = startIndex; i < html.length; i += 1) {
    const code = html.charCodeAt(i)
    if (quote !== 0) {
      if (code === quote) quote = 0
      continue
    }
    if (code === 0x22 || code === 0x27) {
      quote = code
      continue
    }
    if (code === 0x3e) {
      return i
    }
  }
  return -1
}

/**
 * Finds the end of a `<script>` or `<style>` raw-text element starting at `bodyStart`.
 *
 * @param {string} html
 * @param {number} bodyStart
 * @param {"script" | "style"} tagName
 */
const findRawTextElementCloseEnd = (html, bodyStart, tagName) => {
  let closeScan = bodyStart
  while (closeScan < html.length) {
    const closeStart = html.indexOf("</", closeScan)
    if (closeStart < 0) return html.length
    if (!matchesAsciiTagAt(html, closeStart + 2, tagName)) {
      closeScan = closeStart + 2
      continue
    }
    const afterName = closeStart + 2 + tagName.length
    let closeEnd = findHtmlTagEnd(html, afterName)
    if (closeEnd < 0) {
      closeEnd = html.indexOf(">", afterName)
    }
    return closeEnd < 0 ? html.length : closeEnd + 1
  }
  return html.length
}

/**
 * Single-pass HTML start-tag visitor that skips HTML comments (`<!-- ... -->`) and
 * `<script>`/`<style>` raw-text bodies while still visiting `<script ...>` start tags.
 *
 * @param {string} html
 * @param {(tagName: string, attrSlice: string) => void} visitor
 */
const visitHtmlStartTagsSinglePass = (html, visitor) => {
  const len = html.length
  let scanPos = 0

  while (scanPos < len) {
    const tagStart = html.indexOf("<", scanPos)
    if (tagStart < 0) break

    if (html.startsWith("<!--", tagStart)) {
      const commentEnd = html.indexOf("-->", tagStart + 4)
      if (commentEnd < 0) break
      scanPos = commentEnd + 3
      continue
    }

    const nextCode = tagStart + 1 < len ? html.charCodeAt(tagStart + 1) : 0
    const isAsciiAlpha =
      (nextCode >= 0x41 && nextCode <= 0x5a) || (nextCode >= 0x61 && nextCode <= 0x7a)
    if (!isAsciiAlpha) {
      scanPos = tagStart + 1
      continue
    }

    let nameEnd = tagStart + 1
    while (nameEnd < len && !isAsciiTagDelimiter(html.charCodeAt(nameEnd))) {
      nameEnd += 1
    }
    const tagName = html.slice(tagStart + 1, nameEnd).toLowerCase()
    const tagEnd = findHtmlTagEnd(html, nameEnd)
    if (tagEnd < 0) break

    if (tagName === "style") {
      scanPos = findRawTextElementCloseEnd(html, tagEnd + 1, "style")
      continue
    }

    visitor(tagName, html.slice(nameEnd, tagEnd))

    if (tagName === "script") {
      scanPos = findRawTextElementCloseEnd(html, tagEnd + 1, "script")
    } else {
      scanPos = tagEnd + 1
    }
  }
}

/**
 * Resolves a site-relative pathname (`/posts/slug`, `/about`, `/post-images/a.png`) to a real file inside `outDir`
 * using an O(1) pre-collected file lookup map (NFC-normalized so macOS NFD filenames resolve identically).
 *
 * @param {string} resolvedRoot
 * @param {ReadonlyMap<string, string>} filePathMap
 * @param {string} rawPathname
 * @returns {string | null}
 */
const resolveOutTargetFile = (resolvedRoot, filePathMap, rawPathname) => {
  const decoded = safeDecode(rawPathname).normalize("NFC")
  if (!decoded.startsWith("/") || decoded.includes("..") || decoded.includes("\\")) {
    return null
  }
  const rel = decoded.replace(/^\/+/, "")

  const candidates =
    rel === ""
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
    const matched = filePathMap.get(fullPath) ?? filePathMap.get(fullPath.normalize("NFC"))
    if (matched) {
      return matched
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

  const resolvedRoot = path.resolve(outDir)
  const normalizedOrigin = siteOrigin.replace(/\/+$/, "")
  const allFiles = walkFiles(resolvedRoot)
  /** @type {Map<string, string>} */
  const allFileMap = new Map()
  for (const file of allFiles) {
    allFileMap.set(file, file)
    const nfc = file.normalize("NFC")
    if (nfc !== file && !allFileMap.has(nfc)) {
      allFileMap.set(nfc, file)
    }
  }
  const htmlFiles = allFiles.filter((file) => file.endsWith(".html"))

  /** @type {Map<string, Set<string>>} */
  const idsByFile = new Map()
  /** @type {Array<{ relHtml: string, href: string, targetFile: string, frag: string, sameFile: boolean }>} */
  const pendingAnchors = []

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

  const assetPathRe = /\/(?:post-images|post-media|og)\/[^\s"'<>\\)#?]+/g
  const scanContentForAssetRefs = (content) => {
    assetPathRe.lastIndex = 0
    let match
    while ((match = assetPathRe.exec(content)) !== null) {
      recordAssetReference(decodeHtmlAttr(match[0]))
    }
  }

  // Scan non-HTML text artifacts once for `/post-images/`, `/post-media/`, and `/og/` references.
  const nonHtmlRefScanExts = new Set([".xml", ".json", ".txt", ".md", ".js"])
  for (const file of allFiles) {
    if (!nonHtmlRefScanExts.has(path.extname(file).toLowerCase())) continue
    scanContentForAssetRefs(fs.readFileSync(file, "utf8"))
  }

  // Read each HTML file ONCE, scanning asset refs, DOM IDs, links, assets, and OG meta tags in a single pass.
  for (const htmlFile of htmlFiles) {
    const relHtml = path.relative(resolvedRoot, htmlFile)
    const rawHtml = fs.readFileSync(htmlFile, "utf8")
    scanContentForAssetRefs(rawHtml)

    /** @type {Set<string>} */
    const ids = new Set()
    const addId = (raw) => {
      const id = String(raw || "").trim()
      if (!id) return
      ids.add(id)
      ids.add(id.normalize("NFC"))
      ids.add(safeDecode(id).normalize("NFC"))
    }

    visitHtmlStartTagsSinglePass(rawHtml, (tagName, attrSlice) => {
      if (!attrSlice) return
      const attrs = parseTagAttributes(attrSlice)
      if (attrs.id) addId(attrs.id)

      if (tagName === "a") {
        if (attrs.name) addId(attrs.name)
        const href = attrs.href || ""
        if (!href || href.startsWith("//") || (!href.startsWith("#") && !href.startsWith("/"))) {
          return
        }
        if (href.startsWith("#")) {
          const frag = safeDecode(href.slice(1)).normalize("NFC")
          if (frag) {
            pendingAnchors.push({ relHtml, href, targetFile: htmlFile, frag, sameFile: true })
          }
          return
        }
        const [pathWithQuery, rawFrag = ""] = href.split("#")
        const pathname = pathWithQuery.split("?", 1)[0] || "/"
        const targetFile = resolveOutTargetFile(resolvedRoot, allFileMap, pathname)
        if (!targetFile) {
          brokenLinks.push(`${relHtml} -> ${href}`)
          return
        }
        if (rawFrag && targetFile.endsWith(".html")) {
          const frag = safeDecode(rawFrag).normalize("NFC")
          if (frag) {
            pendingAnchors.push({ relHtml, href, targetFile, frag, sameFile: false })
          }
        }
        return
      }

      if (tagName === "img" || tagName === "script" || tagName === "link") {
        const rawRef = tagName === "link" ? attrs.href || "" : attrs.src || ""
        if (!rawRef || !rawRef.startsWith("/") || rawRef.startsWith("//")) return
        const pathname = rawRef.split("#", 1)[0].split("?", 1)[0]
        if (!pathname) return
        recordAssetReference(pathname)
        if (!resolveOutTargetFile(resolvedRoot, allFileMap, pathname)) {
          brokenAssets.push(`${relHtml} -> <${tagName}> ${rawRef}`)
        }
        return
      }

      if (tagName === "meta") {
        const key = (attrs.property || attrs.name || "").toLowerCase()
        if (key !== "og:image" && key !== "twitter:image") return
        const contentUrl = attrs.content || ""
        if (!contentUrl) return
        let pathname = ""
        if (contentUrl.startsWith("/")) {
          pathname = contentUrl.split("#", 1)[0].split("?", 1)[0]
        } else if (contentUrl.startsWith(`${normalizedOrigin}/`)) {
          pathname = contentUrl.slice(normalizedOrigin.length).split("#", 1)[0].split("?", 1)[0]
        } else {
          return
        }
        recordAssetReference(pathname)
        if (!resolveOutTargetFile(resolvedRoot, allFileMap, pathname)) {
          brokenAssets.push(`${relHtml} -> og:image ${contentUrl}`)
        }
      }
    })

    idsByFile.set(htmlFile, ids)
  }

  for (const check of pendingAnchors) {
    const targetIds = idsByFile.get(check.targetFile)
    if (!targetIds || !targetIds.has(check.frag)) {
      brokenAnchors.push(
        check.sameFile
          ? `${check.relHtml} -> ${check.href} (missing id="#${check.frag}")`
          : `${check.relHtml} -> ${check.href} (missing id="#${check.frag}" in ${path.relative(resolvedRoot, check.targetFile)})`
      )
    }
  }

  // Check orphan assets in out/post-images/ and out/og/
  /** @type {string[]} */
  const orphanAssets = []
  for (const dirRel of checkOrphanDirs) {
    const absDir = path.join(resolvedRoot, dirRel)
    let entries
    try {
      entries = fs.readdirSync(absDir, { withFileTypes: true })
    } catch (error) {
      if (error?.code === "ENOENT") continue
      throw error
    }
    for (const entry of entries) {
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
