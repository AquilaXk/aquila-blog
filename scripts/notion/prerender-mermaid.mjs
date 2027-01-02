#!/usr/bin/env node
/**
 * Build-time Mermaid SVG prerenderer.
 * Scans `content/posts/*.md` for fenced ```mermaid blocks and renders uncached diagrams
 * into `content/mermaid-svg-cache.json` keyed by SHA-256 of normalized source + theme key.
 *
 * Uses headless Playwright Chromium + local `mermaid` + `dompurify` when uncached blocks exist.
 * When all diagrams are already cached, exits in <10ms without launching a browser.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import {
  GITHUB_MERMAID_LIGHT_THEME_VARIABLES,
  MERMAID_FORBIDDEN_TAGS as FORBIDDEN_MERMAID_TAGS,
  MERMAID_PRERENDER_THEME_KEY,
  compareCodeUnits,
  hoistMermaidSvgStyle,
  isCodeFenceClosing,
  parseCodeFenceOpening,
} from "../../packages/shared-utils/src/index.mjs"

export { MERMAID_PRERENDER_THEME_KEY }

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const DEFAULT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const DEFAULT_CACHE_PATH = path.join(REPO_ROOT, "content", "mermaid-svg-cache.json")

const LIGHT_MERMAID_CONFIG = {
  startOnLoad: false,
  theme: "base",
  darkMode: false,
  themeVariables: GITHUB_MERMAID_LIGHT_THEME_VARIABLES,
  securityLevel: "strict",
  suppressErrorRendering: true,
  htmlLabels: true,
  flowchart: {
    curve: "linear",
    useMaxWidth: true,
    padding: 14,
    diagramPadding: 8,
  },
}

/** @param {string} source */
export const normalizeMermaidDiagramSource = (source) =>
  String(source || "")
    .replace(/\r\n/g, "\n")
    .trim()

/** @param {string} source */
export const computeMermaidSourceHash = (source) =>
  crypto
    .createHash("sha256")
    .update(`${MERMAID_PRERENDER_THEME_KEY}\n${normalizeMermaidDiagramSource(source)}`)
    .digest("hex")
    .slice(0, 24)

/**
 * Extracts all fenced ```mermaid blocks from markdown text.
 *
 * @param {string} markdown
 * @returns {string[]}
 */
export const extractMermaidBlocksFromMarkdown = (markdown) => {
  const blocks = []
  const lines = String(markdown || "").replace(/\r\n/g, "\n").split("\n")
  let inFence = false
  let inMermaid = false
  let fenceChar = ""
  let fenceLen = 0
  let quoteDepth = 0
  let baseIndent = 0
  let buf = []

  const stripLeadingQuotes = (rawLine, maxDepth = Infinity) => {
    let rest = rawLine
    let count = 0
    while (count < maxDepth) {
      const m = /^[ \t]*>[ \t]?/.exec(rest)
      if (!m) break
      rest = rest.slice(m[0].length)
      count += 1
    }
    return { rest, count }
  }

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!inFence) {
      const { rest, count } = stripLeadingQuotes(line)
      const trimmedStart = rest.trimStart()
      const indentLen = rest.length - trimmedStart.length
      const opened = parseCodeFenceOpening(trimmedStart)
      if (opened) {
        inFence = true
        fenceChar = opened.marker
        fenceLen = opened.length
        quoteDepth = count
        baseIndent = indentLen
        inMermaid = /^mermaid(?:\s|$)/i.test(opened.infoTrimmed)
        buf = []
      }
      continue
    }

    const { rest } = stripLeadingQuotes(line, quoteDepth)
    if (isCodeFenceClosing(rest.trimStart(), { marker: fenceChar, length: fenceLen })) {
      if (inMermaid) {
        const normalized = normalizeMermaidDiagramSource(buf.join("\n"))
        if (normalized) blocks.push(normalized)
      }
      inFence = false
      inMermaid = false
      quoteDepth = 0
      baseIndent = 0
      buf = []
      continue
    }
    if (inMermaid) {
      const dedented =
        baseIndent > 0 && rest.startsWith(" ".repeat(baseIndent))
          ? rest.slice(baseIndent)
          : rest
      buf.push(dedented)
    }
  }

  if (inFence && inMermaid) {
    const normalized = normalizeMermaidDiagramSource(buf.join("\n"))
    if (normalized) blocks.push(normalized)
  }

  return blocks
}

/** @param {string} css */
const hashMermaidStyleCss = (css) =>
  crypto.createHash("sha256").update(css).digest("hex").slice(0, 12)

const loadCacheFile = (cachePath) => {
  if (!fs.existsSync(cachePath)) {
    return { version: 2, themeKey: MERMAID_PRERENDER_THEME_KEY, styles: {}, svgs: {}, migrated: false }
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"))
    if (
      parsed &&
      parsed.themeKey === MERMAID_PRERENDER_THEME_KEY &&
      parsed.svgs &&
      typeof parsed.svgs === "object"
    ) {
      /** @type {Record<string, string>} */
      const styles =
        parsed.styles && typeof parsed.styles === "object" ? { ...parsed.styles } : {}
      /** @type {Record<string, { styleId: string | null, svg: string }>} */
      const svgs = {}
      let migrated = parsed.version !== 2

      for (const [hash, entry] of Object.entries(parsed.svgs)) {
        if (typeof entry === "string" && entry.includes("<svg")) {
          const hoisted = hoistMermaidSvgStyle(entry, hashMermaidStyleCss)
          if (hoisted.styleId && hoisted.styleCss && !styles[hoisted.styleId]) {
            styles[hoisted.styleId] = hoisted.styleCss
          }
          svgs[hash] = { styleId: hoisted.styleId, svg: hoisted.svg }
          migrated = true
        } else if (
          entry &&
          typeof entry === "object" &&
          typeof entry.svg === "string" &&
          entry.svg.includes("<svg")
        ) {
          const styleId = typeof entry.styleId === "string" ? entry.styleId : null
          if (entry.svg.includes("<style")) {
            const hoisted = hoistMermaidSvgStyle(entry.svg, hashMermaidStyleCss)
            if (hoisted.styleId && hoisted.styleCss && !styles[hoisted.styleId]) {
              styles[hoisted.styleId] = hoisted.styleCss
            }
            svgs[hash] = { styleId: hoisted.styleId, svg: hoisted.svg }
            migrated = true
          } else if (!styleId || typeof styles[styleId] === "string") {
            svgs[hash] = { styleId, svg: entry.svg }
          }
        }
      }

      return {
        version: 2,
        themeKey: MERMAID_PRERENDER_THEME_KEY,
        styles,
        svgs,
        migrated,
      }
    }
  } catch {
    // Rebuild cleanly if malformed.
  }
  return { version: 2, themeKey: MERMAID_PRERENDER_THEME_KEY, styles: {}, svgs: {}, migrated: false }
}

/**
 * Pre-renders any uncached Mermaid diagrams found in `postsDir` and writes `cachePath`.
 */
export const prerenderMermaidDiagrams = async ({
  postsDir = DEFAULT_POSTS_DIR,
  cachePath = DEFAULT_CACHE_PATH,
  pruneUnused = true,
  executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE_PATH?.trim() || undefined,
} = {}) => {
  const uniqueSources = new Map()
  if (fs.existsSync(postsDir)) {
    const files = fs.readdirSync(postsDir).filter((name) => name.endsWith(".md")).sort(compareCodeUnits)
    for (const file of files) {
      const raw = fs.readFileSync(path.join(postsDir, file), "utf8")
      for (const source of extractMermaidBlocksFromMarkdown(raw)) {
        const hash = computeMermaidSourceHash(source)
        if (!uniqueSources.has(hash)) {
          uniqueSources.set(hash, source)
        }
      }
    }
  }

  const cache = loadCacheFile(cachePath)
  const missingEntries = []
  for (const [hash, source] of uniqueSources.entries()) {
    const cachedEntry = cache.svgs[hash]
    if (!cachedEntry || typeof cachedEntry.svg !== "string" || !cachedEntry.svg.includes("<svg")) {
      missingEntries.push({ hash, source })
    }
  }

  let renderedCount = 0
  let failedCount = 0
  let browserSkipped = false

  if (missingEntries.length > 0) {
    const mermaidBundlePath = path.join(REPO_ROOT, "node_modules", "mermaid", "dist", "mermaid.min.js")
    const domPurifyBundlePath = path.join(REPO_ROOT, "node_modules", "dompurify", "dist", "purify.min.js")

    let browser = null
    try {
      const { chromium } = await import("@playwright/test")
      browser = await chromium.launch({
        headless: true,
        ...(executablePath ? { executablePath } : {}),
      })
      const context = await browser.newContext({ viewport: { width: 1280, height: 900 } })
      const page = await context.newPage()
      await page.setContent("<!doctype html><html><body><div id='stage'></div></body></html>")
      await page.addScriptTag({ path: mermaidBundlePath })
      await page.addScriptTag({ path: domPurifyBundlePath })

      await page.evaluate((cfg) => {
        window.mermaid.initialize(cfg)
      }, LIGHT_MERMAID_CONFIG)

      for (let i = 0; i < missingEntries.length; i += 1) {
        const { hash, source } = missingEntries[i]
        try {
          const sanitizedSvg = await page.evaluate(
            async ({ id, code, forbidTags }) => {
              const { svg } = await window.mermaid.render(id, code)
              const clean = window.DOMPurify.sanitize(svg, {
                USE_PROFILES: { svg: true, svgFilters: true, html: true },
                ADD_TAGS: ["foreignObject"],
                HTML_INTEGRATION_POINTS: { foreignobject: true },
                FORBID_TAGS: forbidTags,
              })
              return clean
            },
            { id: `aq-mmd-${hash}`, code: source, forbidTags: FORBIDDEN_MERMAID_TAGS }
          )
          if (typeof sanitizedSvg === "string" && sanitizedSvg.includes("<svg")) {
            const hoisted = hoistMermaidSvgStyle(sanitizedSvg, hashMermaidStyleCss)
            if (hoisted.styleId && hoisted.styleCss && !cache.styles[hoisted.styleId]) {
              cache.styles[hoisted.styleId] = hoisted.styleCss
            }
            cache.svgs[hash] = { styleId: hoisted.styleId, svg: hoisted.svg }
            renderedCount += 1
          } else {
            failedCount += 1
          }
        } catch (error) {
          failedCount += 1
          console.warn(`[mermaid-prerender] failed for hash=${hash}:`, error?.message || error)
        }
      }

      await context.close()
    } catch (error) {
      browserSkipped = true
      console.warn(
        `[mermaid-prerender] headless Chromium unavailable; keeping ${missingEntries.length} uncached diagrams on client fallback:`,
        error?.message || error
      )
    } finally {
      if (browser) {
        await browser.close().catch(() => {})
      }
    }
  }

  let prunedCount = 0
  if (pruneUnused) {
    for (const existingHash of Object.keys(cache.svgs)) {
      if (!uniqueSources.has(existingHash)) {
        delete cache.svgs[existingHash]
        prunedCount += 1
      }
    }
    const usedStyleIds = new Set(
      Object.values(cache.svgs)
        .map((entry) => entry?.styleId)
        .filter((id) => typeof id === "string" && id.length > 0)
    )
    for (const styleId of Object.keys(cache.styles)) {
      if (!usedStyleIds.has(styleId)) {
        delete cache.styles[styleId]
      }
    }
  }

  if (renderedCount > 0 || prunedCount > 0 || cache.migrated || !fs.existsSync(cachePath)) {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    // Sort keys deterministically for stable git diffs.
    /** @type {Record<string, string>} */
    const sortedStyles = {}
    for (const key of Object.keys(cache.styles).sort(compareCodeUnits)) {
      sortedStyles[key] = cache.styles[key]
    }
    /** @type {Record<string, { styleId: string | null, svg: string }>} */
    const sortedSvgs = {}
    for (const key of Object.keys(cache.svgs).sort(compareCodeUnits)) {
      sortedSvgs[key] = cache.svgs[key]
    }
    fs.writeFileSync(
      cachePath,
      `${JSON.stringify(
        {
          version: 2,
          themeKey: MERMAID_PRERENDER_THEME_KEY,
          styles: sortedStyles,
          svgs: sortedSvgs,
        },
        null,
        2
      )}\n`,
      "utf8"
    )
  }

  return {
    totalDiagrams: uniqueSources.size,
    cachedHits: uniqueSources.size - missingEntries.length,
    renderedCount,
    failedCount,
    prunedCount,
    browserSkipped,
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  prerenderMermaidDiagrams()
    .then((result) => {
      console.log(
        `[mermaid-prerender] ok | total=${result.totalDiagrams} cached=${result.cachedHits} rendered=${result.renderedCount} failed=${result.failedCount}`
      )
    })
    .catch((error) => {
      console.error("[mermaid-prerender] failed:", error)
      process.exit(1)
    })
}
