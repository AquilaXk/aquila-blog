#!/usr/bin/env node
/**
 * Build-time Mermaid SVG prerenderer.
 * Scans `content/posts/*.md` for fenced ```mermaid blocks and renders uncached diagrams
 * into `content/mermaid-svg-cache.json` keyed by SHA-256 of normalized source + theme key.
 *
 * Uses headless Playwright Chromium + local `mermaid` + `dompurify` when uncached blocks exist.
 * When all diagrams are already cached, exits in <10ms without launching a browser.
 *
 * Reference: remcohaszing/rehype-mermaid (MIT)
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const DEFAULT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const DEFAULT_CACHE_PATH = path.join(REPO_ROOT, "content", "mermaid-svg-cache.json")

export const MERMAID_PRERENDER_THEME_KEY = "github-light-v1"

const LIGHT_MERMAID_CONFIG = {
  startOnLoad: false,
  theme: "base",
  darkMode: false,
  themeVariables: {
    darkMode: false,
    background: "transparent",
    primaryColor: "#f8fafc",
    primaryTextColor: "#0f1724",
    primaryBorderColor: "#94a3b8",
    secondaryColor: "#ffffff",
    secondaryTextColor: "#0f1724",
    secondaryBorderColor: "#cbd5e1",
    tertiaryColor: "#f1f5f9",
    tertiaryTextColor: "#0f1724",
    tertiaryBorderColor: "#cbd5e1",
    lineColor: "#475569",
    textColor: "#0f1724",
    nodeBkg: "#f8fafc",
    nodeBorder: "#94a3b8",
    mainBkg: "transparent",
    clusterBkg: "#f8fafc",
    clusterBorder: "#cbd5e1",
    edgeLabelBackground: "#ffffff",
    defaultLinkColor: "#475569",
    actorBkg: "#f8fafc",
    actorBorder: "#94a3b8",
    actorTextColor: "#0f1724",
    fontFamily:
      '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji"',
    fontSize: "14px",
  },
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

const FORBIDDEN_MERMAID_TAGS = [
  "script",
  "iframe",
  "object",
  "embed",
  "applet",
  "base",
  "meta",
  "link",
  "form",
  "input",
  "button",
  "textarea",
  "select",
]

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
  let buf = []

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i]
    if (!inFence) {
      const openMatch = line.match(/^\s{0,3}(`{3,}|~{3,})([^\n]*)$/)
      if (openMatch) {
        const marker = openMatch[1]
        const info = openMatch[2].trim()
        // CommonMark: backtick fence info strings cannot contain backticks.
        if (marker[0] === "`" && info.includes("`")) continue
        inFence = true
        fenceChar = marker[0]
        fenceLen = marker.length
        inMermaid = /^mermaid(?:\s|$)/i.test(info)
        buf = []
      }
      continue
    }

    const closeMatch = line.match(/^\s{0,3}(`{3,}|~{3,})\s*$/)
    if (closeMatch && closeMatch[1][0] === fenceChar && closeMatch[1].length >= fenceLen) {
      if (inMermaid) {
        const normalized = normalizeMermaidDiagramSource(buf.join("\n"))
        if (normalized) blocks.push(normalized)
      }
      inFence = false
      inMermaid = false
      buf = []
      continue
    }
    if (inMermaid) buf.push(line)
  }

  if (inFence && inMermaid) {
    const normalized = normalizeMermaidDiagramSource(buf.join("\n"))
    if (normalized) blocks.push(normalized)
  }

  return blocks
}

const loadCacheFile = (cachePath) => {
  if (!fs.existsSync(cachePath)) {
    return { version: 1, themeKey: MERMAID_PRERENDER_THEME_KEY, svgs: {} }
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8"))
    if (
      parsed &&
      parsed.themeKey === MERMAID_PRERENDER_THEME_KEY &&
      parsed.svgs &&
      typeof parsed.svgs === "object"
    ) {
      return {
        version: 1,
        themeKey: MERMAID_PRERENDER_THEME_KEY,
        svgs: { ...parsed.svgs },
      }
    }
  } catch {
    // Rebuild cleanly if malformed.
  }
  return { version: 1, themeKey: MERMAID_PRERENDER_THEME_KEY, svgs: {} }
}

/**
 * Pre-renders any uncached Mermaid diagrams found in `postsDir` and writes `cachePath`.
 */
export const prerenderMermaidDiagrams = async ({
  postsDir = DEFAULT_POSTS_DIR,
  cachePath = DEFAULT_CACHE_PATH,
  pruneUnused = true,
} = {}) => {
  const uniqueSources = new Map()
  if (fs.existsSync(postsDir)) {
    const files = fs.readdirSync(postsDir).filter((name) => name.endsWith(".md")).sort()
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
    if (typeof cache.svgs[hash] !== "string" || !cache.svgs[hash].includes("<svg")) {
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
      browser = await chromium.launch({ headless: true })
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
            cache.svgs[hash] = sanitizedSvg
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
  }

  if (renderedCount > 0 || prunedCount > 0 || !fs.existsSync(cachePath)) {
    fs.mkdirSync(path.dirname(cachePath), { recursive: true })
    // Sort keys deterministically for stable git diffs.
    /** @type {Record<string, string>} */
    const sortedSvgs = {}
    for (const key of Object.keys(cache.svgs).sort()) {
      sortedSvgs[key] = cache.svgs[key]
    }
    fs.writeFileSync(
      cachePath,
      `${JSON.stringify(
        {
          version: 1,
          themeKey: MERMAID_PRERENDER_THEME_KEY,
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
