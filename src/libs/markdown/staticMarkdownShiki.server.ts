/**
 * Build-time Shiki syntax highlighter and pre-rendered Mermaid SVG lookup.
 * Runs exclusively in Node during `getStaticProps` / static export builds.
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import {
  bundledLanguages,
  createHighlighter,
  type BundledLanguage,
  type Highlighter,
} from "shiki"
import {
  MERMAID_PRERENDER_THEME_KEY,
  escapeHtmlAttr,
  escapeHtmlText,
  hoistMermaidSvgStyle,
  injectMermaidStyleIntoSvg,
} from "@shared/utils"
import { translations } from "src/libs/language/translations"
import { CodeLineBitset, parseCodeLineBitset } from "./codeBlockMetaScanner"
import {
  CODE_COPY_STACK_ICONS_HTML,
  CODE_WORD_WRAP_ICON_SVG,
  COLLAPSIBLE_CODE_LINE_THRESHOLD,
  getCodeBlockExtraLabels,
  resolveCodeGutterWidth,
} from "./codeBlockChromeHelpers"
import {
  MERMAID_ICON_COPY,
  MERMAID_ICON_DOWNLOAD,
  MERMAID_ICON_EXPAND,
  detectMermaidDiagramType,
} from "./mermaidDiagramMeta"
import { buildInlineMermaidHudHtml } from "./mermaidInlinePanZoom"
import { toLanguageLabel } from "./renderingCodeModel"
import {
  validateSafeMermaidStyleCss,
  validateSafePrerenderedMermaidSvg,
} from "./sanitizeMermaidSvg.server"
import type { PostStaticAssetCollector } from "./staticSvgSprite.server"

export { escapeHtmlAttr, escapeHtmlText }

const SHIKI_THEME = "github-dark"

const SHIKI_LANG_ALIASES: Record<string, BundledLanguage> = {
  js: "javascript",
  javascript: "javascript",
  ts: "typescript",
  typescript: "typescript",
  tsx: "tsx",
  jsx: "jsx",
  kt: "kotlin",
  kotlin: "kotlin",
  java: "java",
  py: "python",
  python: "python",
  sh: "bash",
  shell: "bash",
  bash: "bash",
  zsh: "bash",
  yml: "yaml",
  yaml: "yaml",
  json: "json",
  sql: "sql",
  html: "html",
  xml: "xml",
  css: "css",
  scss: "scss",
  md: "markdown",
  markdown: "markdown",
  go: "go",
  rs: "rust",
  rust: "rust",
  dockerfile: "dockerfile",
  docker: "dockerfile",
  diff: "diff",
  http: "http",
  graphql: "graphql",
  groovy: "groovy",
  gradle: "groovy",
  properties: "properties",
  ini: "ini",
  toml: "toml",
  nginx: "nginx",
  c: "c",
  cpp: "cpp",
  csharp: "csharp",
  cs: "csharp",
}

const PRELOADED_LANGS: BundledLanguage[] = [
  "javascript",
  "typescript",
  "tsx",
  "kotlin",
  "java",
  "bash",
  "yaml",
  "json",
  "sql",
  "html",
  "css",
  "markdown",
  "diff",
]

let sharedHighlighterPromise: Promise<Highlighter> | null = null
const loadedLangs = new Set<string>(PRELOADED_LANGS)
const inflightLangLoads = new Map<BundledLanguage, Promise<BundledLanguage | "text">>()

const getSharedShikiHighlighter = async (): Promise<Highlighter> => {
  if (!sharedHighlighterPromise) {
    sharedHighlighterPromise = createHighlighter({
      themes: [SHIKI_THEME],
      langs: PRELOADED_LANGS,
    })
  }
  return sharedHighlighterPromise
}

const DIFF_NONE = 0
const DIFF_ADD = 1
const DIFF_DEL = 2

const DIFF_ADD_MARKER_RE = /\s*(?:\/\/|#|\/\*|<!--)\s*\[!code\s+\+\+\]\s*(?:\*\/|-->)?\s*$/
const DIFF_DEL_MARKER_RE = /\s*(?:\/\/|#|\/\*|<!--)\s*\[!code\s+--\]\s*(?:\*\/|-->)?\s*$/
const HIGHLIGHT_MARKER_RE = /\s*(?:\/\/|#|\/\*|<!--)\s*\[!code\s+highlight\]\s*(?:\*\/|-->)?\s*$/

const SHIKI_ITALIC_DECL = "font-style:italic"
const SHIKI_BOLD_DECL = "font-weight:700"
const SHIKI_UNDERLINE_DECL = "text-decoration:underline"

const FONT_STYLE_DECLS = [
  "",
  SHIKI_ITALIC_DECL,
  SHIKI_BOLD_DECL,
  `${SHIKI_ITALIC_DECL};${SHIKI_BOLD_DECL}`,
  SHIKI_UNDERLINE_DECL,
  `${SHIKI_ITALIC_DECL};${SHIKI_UNDERLINE_DECL}`,
  `${SHIKI_BOLD_DECL};${SHIKI_UNDERLINE_DECL}`,
  `${SHIKI_ITALIC_DECL};${SHIKI_BOLD_DECL};${SHIKI_UNDERLINE_DECL}`,
] as const

type ParsedCodeLines = {
  cleanSource: string
  cleanLines: string[]
  lineCount: number
  diffKinds: Uint8Array | null
  inlineHighlighted: CodeLineBitset | null
  hasDiff: boolean
}

const parseCodeAnnotations = (rawSource: string): ParsedCodeLines => {
  let normalized = rawSource.includes("\r") ? rawSource.replaceAll("\r\n", "\n") : rawSource
  if (normalized.endsWith("\n")) normalized = normalized.slice(0, -1)
  const rawLines = normalized ? normalized.split("\n") : [""]
  const lineCount = rawLines.length

  if (!normalized.includes("[!code")) {
    return {
      cleanSource: normalized,
      cleanLines: rawLines,
      lineCount,
      diffKinds: null,
      inlineHighlighted: null,
      hasDiff: false,
    }
  }

  let diffKinds: Uint8Array | null = null
  let inlineHighlighted: CodeLineBitset | null = null
  let hasDiff = false
  let mutated = false

  for (let i = 0; i < lineCount; i += 1) {
    const line = rawLines[i]!
    if (!line.includes("[!code")) continue
    if (DIFF_ADD_MARKER_RE.test(line)) {
      rawLines[i] = line.replace(DIFF_ADD_MARKER_RE, "")
      diffKinds ??= new Uint8Array(lineCount)
      diffKinds[i] = DIFF_ADD
      hasDiff = true
      mutated = true
    } else if (DIFF_DEL_MARKER_RE.test(line)) {
      rawLines[i] = line.replace(DIFF_DEL_MARKER_RE, "")
      diffKinds ??= new Uint8Array(lineCount)
      diffKinds[i] = DIFF_DEL
      hasDiff = true
      mutated = true
    } else if (HIGHLIGHT_MARKER_RE.test(line)) {
      rawLines[i] = line.replace(HIGHLIGHT_MARKER_RE, "")
      inlineHighlighted ??= new CodeLineBitset()
      inlineHighlighted.add(i + 1)
      mutated = true
    }
  }

  return {
    cleanSource: mutated ? rawLines.join("\n") : normalized,
    cleanLines: rawLines,
    lineCount,
    diffKinds,
    inlineHighlighted,
    hasDiff,
  }
}

const resolveShikiLanguage = async (
  highlighter: Highlighter,
  rawLanguage: string
): Promise<BundledLanguage | "text"> => {
  const normalized = rawLanguage.trim().toLowerCase()
  if (!normalized || normalized === "text" || normalized === "txt" || normalized === "plaintext") {
    return "text"
  }
  const mapped: BundledLanguage | undefined =
    SHIKI_LANG_ALIASES[normalized] ??
    (Object.hasOwn(bundledLanguages, normalized) ? (normalized as BundledLanguage) : undefined)
  if (!mapped) return "text"
  if (loadedLangs.has(mapped)) return mapped

  let inflight = inflightLangLoads.get(mapped)
  if (!inflight) {
    inflight = highlighter
      .loadLanguage(mapped)
      .then(() => {
        loadedLangs.add(mapped)
        return mapped as BundledLanguage | "text"
      })
      .catch(() => "text" as const)
      .finally(() => {
        inflightLangLoads.delete(mapped)
      })
    inflightLangLoads.set(mapped, inflight)
  }
  return inflight
}

const formatCodeLineSpan = (
  lineNumber: number,
  isHighlighted: boolean,
  diffKind: number,
  innerHtml: string
): string => {
  let openTag = `<span class="aq-code-line" data-line="${lineNumber}"`
  if (isHighlighted) openTag += ` data-highlighted-line="true"`
  if (diffKind === DIFF_ADD) openTag += ` data-diff="add"`
  else if (diffKind === DIFF_DEL) openTag += ` data-diff="del"`
  return `${openTag}>${innerHtml}</span>`
}

export const renderCodeBlockWithShiki = async ({
  rawSource,
  rawLanguage,
  title = "",
  highlightSpec = "",
  assetCollector,
}: {
  rawSource: string
  rawLanguage: string
  title?: string
  highlightSpec?: string
  assetCollector?: PostStaticAssetCollector
}): Promise<string> => {
  const parsed = parseCodeAnnotations(rawSource)
  const bitset = highlightSpec ? parseCodeLineBitset(highlightSpec) : null
  const highlighter = await getSharedShikiHighlighter()
  const resolvedLang = await resolveShikiLanguage(highlighter, rawLanguage)
  const displayLang = rawLanguage.trim().toLowerCase() || "text"

  const linesHtml: string[] = []
  const diffKinds = parsed.diffKinds
  const inlineHighlighted = parsed.inlineHighlighted

  if (resolvedLang === "text") {
    const plainLines = parsed.cleanLines
    for (let i = 0; i < plainLines.length; i += 1) {
      const lineNumber = i + 1
      const isHighlighted =
        Boolean(inlineHighlighted?.has(lineNumber)) || Boolean(bitset?.has(lineNumber))
      const diffKind = diffKinds ? diffKinds[i]! : DIFF_NONE
      const content = plainLines[i] ? escapeHtmlText(plainLines[i]!) : ""
      linesHtml.push(formatCodeLineSpan(lineNumber, isHighlighted, diffKind, content))
    }
  } else {
    const tokenResult = highlighter.codeToTokens(parsed.cleanSource, {
      lang: resolvedLang,
      theme: SHIKI_THEME,
    })
    for (let i = 0; i < tokenResult.tokens.length; i += 1) {
      const lineTokens = tokenResult.tokens[i]!
      const lineNumber = i + 1
      const isHighlighted =
        Boolean(inlineHighlighted?.has(lineNumber)) || Boolean(bitset?.has(lineNumber))
      const diffKind = diffKinds ? diffKinds[i]! : DIFF_NONE

      let inner = ""
      for (let t = 0; t < lineTokens.length; t += 1) {
        const token = lineTokens[t]!
        const escaped = escapeHtmlText(token.content)
        const rawFontStyle = token.fontStyle ?? 0
        const fontDecl = rawFontStyle > 0 ? FONT_STYLE_DECLS[rawFontStyle & 7]! : ""
        if (token.color) {
          const style = fontDecl ? `color:${token.color};${fontDecl}` : `color:${token.color}`
          inner += `<span style="${style}">${escaped}</span>`
        } else if (fontDecl) {
          inner += `<span style="${fontDecl}">${escaped}</span>`
        } else {
          inner += escaped
        }
      }
      linesHtml.push(formatCodeLineSpan(lineNumber, isHighlighted, diffKind, inner))
    }
  }

  const lineCount = parsed.lineCount
  const isCollapsible = lineCount > COLLAPSIBLE_CODE_LINE_THRESHOLD
  const languageLabel = toLanguageLabel(displayLang)
  const trimmedTitle = title.trim()
  const hasExplicitTitle =
    trimmedTitle.length > 0 && trimmedTitle.toLowerCase() !== languageLabel.toLowerCase()
  const primaryTitle = hasExplicitTitle ? trimmedTitle : languageLabel
  const gutterWidth = resolveCodeGutterWidth(lineCount)
  const extraLabels = getCodeBlockExtraLabels("ko")

  const blockAttrs = [
    `class="aq-code-block"`,
    `data-aq-enhanced="true"`,
    `data-line-count="${lineCount}"`,
    `data-wrap="false"`,
    `data-scrollable="false"`,
    `data-highlight-state="ready"`,
    ...(isCollapsible ? [`data-collapsed="true"`] : []),
    ...(highlightSpec ? [`data-highlight-lines="${escapeHtmlAttr(highlightSpec)}"`] : []),
    `style="--aq-code-gutter-width:${escapeHtmlAttr(gutterWidth)}"`,
  ].join(" ")

  const preAttrs = [
    `class="aq-code aq-pretty-pre"`,
    `data-language="${escapeHtmlAttr(displayLang)}"`,
    ...(trimmedTitle ? [`data-title="${escapeHtmlAttr(trimmedTitle)}"`] : []),
    ...(highlightSpec ? [`data-highlight-lines="${escapeHtmlAttr(highlightSpec)}"`] : []),
  ].join(" ")

  const codeAttrs = [
    `class="language-${escapeHtmlAttr(displayLang)}"`,
    `data-language="${escapeHtmlAttr(displayLang)}"`,
    `data-shiki-highlighted="true"`,
    ...(parsed.hasDiff ? [`data-has-diff="true"`] : []),
  ].join(" ")

  const langBadgeHtml =
    hasExplicitTitle && languageLabel
      ? `<span class="aq-code-lang">${escapeHtmlText(languageLabel)}</span>`
      : ""

  const collapseBtnHtml = isCollapsible
    ? `<button type="button" class="aq-code-collapse-toggle" aria-expanded="false">${escapeHtmlText(`${translations.ko.codeExpandPrefix} (${lineCount}${translations.ko.codeLinesUnit})`)}</button>`
    : ""

  const wrapIconHtml = assetCollector
    ? assetCollector.useIcon("aq-icon-code-wrap", { className: "aq-code-icon" })
    : CODE_WORD_WRAP_ICON_SVG
  const copyStackHtml = assetCollector
    ? `<span class="aq-code-copy-icons" aria-hidden="true">${assetCollector.useIcon("aq-icon-copy", { className: "aq-code-copy-icon" })}${assetCollector.useIcon("aq-icon-check", { className: "aq-code-copy-success-icon" })}</span>`
    : CODE_COPY_STACK_ICONS_HTML

  return [
    `<div ${blockAttrs}>`,
    `<div class="aq-code-toolbar">`,
    `<span class="aq-code-title">${escapeHtmlText(primaryTitle)}</span>`,
    `<div class="aq-code-actions">${langBadgeHtml}`,
    `<button type="button" class="aq-code-wrap" aria-pressed="false" aria-label="${escapeHtmlAttr(extraLabels.wrapAria)}" title="${escapeHtmlAttr(extraLabels.wrapLabel)}">${wrapIconHtml}</button>`,
    `<button type="button" class="aq-code-copy" aria-label="${escapeHtmlAttr(translations.ko.codeCopyAria)}" title="${escapeHtmlAttr(translations.ko.codeCopy)}">${copyStackHtml}</button>`,
    `</div>`,
    `<span class="aq-code-live aq-sr-only" aria-live="polite"></span>`,
    `</div>`,
    `<div class="aq-code-body"><div class="aq-code-shell" tabindex="0" role="region" aria-label="${escapeHtmlAttr(primaryTitle || "코드 영역")}">`,
    `<pre ${preAttrs}><code ${codeAttrs}>${linesHtml.join("\n")}</code></pre>`,
    `</div></div>`,
    collapseBtnHtml,
    `</div>`,
  ].join("")
}

type PrerenderedMermaidCacheEntry = {
  svg: string
  styleId: string | null
  styleCss: string | null
}

let cachedMermaidMap: Record<string, PrerenderedMermaidCacheEntry> | null = null

const hashMermaidStyleCss = (css: string): string =>
  crypto.createHash("sha256").update(css).digest("hex").slice(0, 12)

const loadMermaidSvgCache = (): Record<string, PrerenderedMermaidCacheEntry> => {
  if (cachedMermaidMap) return cachedMermaidMap
  const cachePath = path.join(process.cwd(), "content", "mermaid-svg-cache.json")
  if (!fs.existsSync(cachePath)) {
    cachedMermaidMap = {}
    return cachedMermaidMap
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8")) as {
      themeKey?: string
      styles?: Record<string, string>
      svgs?: Record<string, string | { svg?: string; styleId?: string | null }>
    }
    if (!parsed || parsed.themeKey !== MERMAID_PRERENDER_THEME_KEY || !parsed.svgs) {
      cachedMermaidMap = {}
      return cachedMermaidMap
    }
    const stylesMap = parsed.styles && typeof parsed.styles === "object" ? parsed.styles : {}
    const resolved: Record<string, PrerenderedMermaidCacheEntry> = {}
    for (const [hash, rawEntry] of Object.entries(parsed.svgs)) {
      if (typeof rawEntry === "string") {
        const hoisted = hoistMermaidSvgStyle(rawEntry, hashMermaidStyleCss)
        resolved[hash] = {
          svg: hoisted.svg,
          styleId: hoisted.styleId,
          styleCss: hoisted.styleCss,
        }
      } else if (rawEntry && typeof rawEntry === "object" && typeof rawEntry.svg === "string") {
        const styleId = typeof rawEntry.styleId === "string" ? rawEntry.styleId : null
        const styleCss = styleId && typeof stylesMap[styleId] === "string" ? stylesMap[styleId]! : null
        resolved[hash] = { svg: rawEntry.svg, styleId, styleCss }
      }
    }
    cachedMermaidMap = resolved
  } catch {
    cachedMermaidMap = {}
  }
  return cachedMermaidMap
}

const lookupPrerenderedMermaidAsset = (
  rawSource: string
): PrerenderedMermaidCacheEntry | null => {
  const normalized = String(rawSource || "").replace(/\r\n/g, "\n").trim()
  if (!normalized) return null
  const hash = crypto
    .createHash("sha256")
    .update(`${MERMAID_PRERENDER_THEME_KEY}\n${normalized}`)
    .digest("hex")
    .slice(0, 24)
  const map = loadMermaidSvgCache()
  const entry = map[hash]
  if (!entry) return null
  const safeSvg = validateSafePrerenderedMermaidSvg(entry.svg)
  if (!safeSvg) return null
  if (entry.styleCss !== null && !validateSafeMermaidStyleCss(entry.styleCss)) {
    return null
  }
  return {
    svg: safeSvg,
    styleId: entry.styleId,
    styleCss: entry.styleCss,
  }
}

export const lookupPrerenderedMermaidSvg = (rawSource: string): string | null => {
  const asset = lookupPrerenderedMermaidAsset(rawSource)
  if (!asset) return null
  return asset.styleCss ? injectMermaidStyleIntoSvg(asset.svg, asset.styleCss) : asset.svg
}

export const renderMermaidBlockHtml = (
  rawSource: string,
  assetCollector?: PostStaticAssetCollector
): string => {
  const normalized = String(rawSource || "").replace(/\r\n/g, "\n").trim()
  const asset = lookupPrerenderedMermaidAsset(normalized)
  if (asset) {
    let stageSvg = asset.svg
    if (asset.styleId && asset.styleCss) {
      if (assetCollector) {
        assetCollector.registerMermaidStyle(asset.styleId, asset.styleCss)
      } else {
        stageSvg = injectMermaidStyleIntoSvg(asset.svg, asset.styleCss)
      }
    }
    const meta = detectMermaidDiagramType(normalized)
    const stageAria = `${meta.label} 다이어그램 크게 보기`
    const downloadIcon = assetCollector
      ? assetCollector.useIcon("aq-icon-mmd-download")
      : MERMAID_ICON_DOWNLOAD
    const copyIcon = assetCollector ? assetCollector.useIcon("aq-icon-copy") : MERMAID_ICON_COPY
    const expandIcon = assetCollector
      ? assetCollector.useIcon("aq-icon-mmd-expand")
      : MERMAID_ICON_EXPAND
    const hudHtml = assetCollector
      ? buildInlineMermaidHudHtml({
          zoomOut: assetCollector.useIcon("aq-icon-mmd-zoom-out"),
          zoomIn: assetCollector.useIcon("aq-icon-mmd-zoom-in"),
          reset: assetCollector.useIcon("aq-icon-mmd-reset", { size: 15 }),
          panUp: assetCollector.useIcon("aq-icon-mmd-pan-up", { size: 15 }),
          panLeft: assetCollector.useIcon("aq-icon-mmd-pan-left", { size: 15 }),
          panCenter: assetCollector.useIcon("aq-icon-mmd-pan-center", { size: 14 }),
          panRight: assetCollector.useIcon("aq-icon-mmd-pan-right", { size: 15 }),
          panDown: assetCollector.useIcon("aq-icon-mmd-pan-down", { size: 15 }),
        })
      : buildInlineMermaidHudHtml()
    return [
      `<div class="aq-mermaid aq-mermaid-prerendered" data-aq-mermaid="true" data-mermaid-prerendered="true" data-mermaid-rendered="true" data-mermaid-expandable="true" data-mermaid-type="${escapeHtmlAttr(meta.key)}" data-mermaid-source="${escapeHtmlAttr(normalized)}">`,
      `<span class="aq-mermaid-badge" aria-hidden="true">${escapeHtmlText(meta.label)}</span>`,
      `<div class="aq-mermaid-controls" role="toolbar" data-i18n-key="mermaidToolbarAria" aria-label="다이어그램 보기 제어" focusgroup="toolbar wrap">`,
      `<button type="button" class="aq-mermaid-ctrl-btn aq-mermaid-download-btn" data-i18n-key="mermaidDownloadSvgAria" aria-label="SVG 파일 다운로드" title="SVG 파일 다운로드">${downloadIcon}</button>`,
      `<span class="aq-mermaid-ctrl-sep" role="separator" aria-orientation="vertical" aria-hidden="true"></span>`,
      `<button type="button" class="aq-mermaid-ctrl-btn aq-mermaid-copy-btn" data-i18n-key="mermaidCopyCodeAria" aria-label="Mermaid 원본 코드 복사" title="코드 복사">${copyIcon}</button>`,
      `<span class="aq-mermaid-ctrl-sep" role="separator" aria-orientation="vertical" aria-hidden="true"></span>`,
      `<button type="button" class="aq-mermaid-ctrl-btn aq-mermaid-expand-btn" data-i18n-key="mermaidExpandAria" aria-label="다이어그램 크게 보기" title="다이어그램 크게 보기">${expandIcon}</button>`,
      `</div>`,
      `<span class="aq-mermaid-live aq-sr-only" aria-live="polite"></span>`,
      `<div class="aq-mermaid-stage mermaid" tabindex="0" role="button" data-i18n-key="mermaidStageHint" data-i18n-arg="${escapeHtmlAttr(meta.label)}" aria-label="${escapeHtmlAttr(stageAria)}" title="클릭하여 다이어그램 크게 보기">${stageSvg}</div>`,
      hudHtml,
      `</div>`,
    ].join("")
  }
  return `<pre class="aq-mermaid" data-aq-mermaid="true" data-mermaid-rendered="pending" data-mermaid-source="${escapeHtmlAttr(normalized)}"><code class="language-mermaid">${escapeHtmlText(normalized)}</code></pre>`
}
