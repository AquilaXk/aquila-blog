/**
 * Build-time Shiki syntax highlighter and pre-rendered Mermaid SVG lookup.
 * Runs exclusively in Node during `getStaticProps` / static export builds.
 *
 * References:
 * - shikijs/shiki (MIT)
 * - rehype-pretty/rehype-pretty-code (MIT)
 * - shuding/nextra (MIT, packages/nextra/src/server/rehype-plugins/rehype.ts)
 * - remcohaszing/rehype-mermaid (MIT)
 */
import crypto from "node:crypto"
import fs from "node:fs"
import path from "node:path"
import { createHighlighter, type BundledLanguage, type Highlighter } from "shiki"
import { translations } from "src/libs/language/translations"
import { parseCodeLineBitset } from "./codeBlockMetaScanner"
import {
  CODE_COPY_STACK_ICONS_HTML,
  CODE_WORD_WRAP_ICON_SVG,
  COLLAPSIBLE_CODE_LINE_THRESHOLD,
  countRawCodeLines,
  getCodeBlockExtraLabels,
  resolveCodeGutterWidth,
} from "./components/PrettyCodeBlock"
import { toLanguageLabel } from "./renderingCodeModel"

const SHIKI_THEME = "github-dark"
const MERMAID_PRERENDER_THEME_KEY = "github-light-v1"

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

const getSharedShikiHighlighter = async (): Promise<Highlighter> => {
  if (!sharedHighlighterPromise) {
    sharedHighlighterPromise = createHighlighter({
      themes: [SHIKI_THEME],
      langs: PRELOADED_LANGS,
    })
  }
  return sharedHighlighterPromise
}

export const escapeHtmlText = (raw: string): string =>
  raw
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#39;")

export const escapeHtmlAttr = (raw: string): string => escapeHtmlText(raw).replaceAll("\n", "&#10;")

const DIFF_ADD_MARKER_RE = /\s*(?:\/\/|#|\/\*|<!--)\s*\[!code\s+\+\+\]\s*(?:\*\/|-->)?\s*$/
const DIFF_DEL_MARKER_RE = /\s*(?:\/\/|#|\/\*|<!--)\s*\[!code\s+--\]\s*(?:\*\/|-->)?\s*$/
const HIGHLIGHT_MARKER_RE = /\s*(?:\/\/|#|\/\*|<!--)\s*\[!code\s+highlight\]\s*(?:\*\/|-->)?\s*$/

type ParsedCodeLines = {
  cleanSource: string
  diffKinds: Array<"add" | "del" | null>
  inlineHighlighted: Set<number>
  hasDiff: boolean
}

const parseCodeAnnotations = (rawSource: string): ParsedCodeLines => {
  const normalized = rawSource.replace(/\r\n/g, "\n").replace(/\n$/, "")
  const rawLines = normalized ? normalized.split("\n") : [""]
  const cleanLines: string[] = []
  const diffKinds: Array<"add" | "del" | null> = []
  const inlineHighlighted = new Set<number>()
  let hasDiff = false

  for (let i = 0; i < rawLines.length; i += 1) {
    let line = rawLines[i] ?? ""
    let kind: "add" | "del" | null = null
    if (DIFF_ADD_MARKER_RE.test(line)) {
      line = line.replace(DIFF_ADD_MARKER_RE, "")
      kind = "add"
      hasDiff = true
    } else if (DIFF_DEL_MARKER_RE.test(line)) {
      line = line.replace(DIFF_DEL_MARKER_RE, "")
      kind = "del"
      hasDiff = true
    } else if (HIGHLIGHT_MARKER_RE.test(line)) {
      line = line.replace(HIGHLIGHT_MARKER_RE, "")
      inlineHighlighted.add(i + 1)
    }
    cleanLines.push(line)
    diffKinds.push(kind)
  }

  return {
    cleanSource: cleanLines.join("\n"),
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
  const mapped = SHIKI_LANG_ALIASES[normalized]
  if (!mapped) return "text"
  if (!loadedLangs.has(mapped)) {
    try {
      await highlighter.loadLanguage(mapped)
      loadedLangs.add(mapped)
    } catch {
      return "text"
    }
  }
  return mapped
}

export const renderCodeBlockWithShiki = async ({
  rawSource,
  rawLanguage,
  title = "",
  highlightSpec = "",
}: {
  rawSource: string
  rawLanguage: string
  title?: string
  highlightSpec?: string
}): Promise<string> => {
  const parsed = parseCodeAnnotations(rawSource)
  const bitset = highlightSpec ? parseCodeLineBitset(highlightSpec) : null
  const highlighter = await getSharedShikiHighlighter()
  const resolvedLang = await resolveShikiLanguage(highlighter, rawLanguage)
  const displayLang = rawLanguage.trim().toLowerCase() || "text"

  const linesHtml: string[] = []

  if (resolvedLang === "text") {
    const plainLines = parsed.cleanSource.split("\n")
    for (let i = 0; i < plainLines.length; i += 1) {
      const lineNumber = i + 1
      const isHighlighted = parsed.inlineHighlighted.has(lineNumber) || Boolean(bitset?.has(lineNumber))
      const diffKind = parsed.diffKinds[i]
      const attrs = [
        `class="aq-code-line"`,
        `data-line="${lineNumber}"`,
        ...(isHighlighted ? [`data-highlighted-line="true"`] : []),
        ...(diffKind ? [`data-diff="${diffKind}"`] : []),
      ].join(" ")
      const content = plainLines[i] ? escapeHtmlText(plainLines[i]!) : " "
      linesHtml.push(`<span ${attrs}>${content}</span>`)
    }
  } else {
    const tokenResult = highlighter.codeToTokens(parsed.cleanSource, {
      lang: resolvedLang,
      theme: SHIKI_THEME,
    })
    for (let i = 0; i < tokenResult.tokens.length; i += 1) {
      const lineTokens = tokenResult.tokens[i] ?? []
      const lineNumber = i + 1
      const isHighlighted = parsed.inlineHighlighted.has(lineNumber) || Boolean(bitset?.has(lineNumber))
      const diffKind = parsed.diffKinds[i]
      const attrs = [
        `class="aq-code-line"`,
        `data-line="${lineNumber}"`,
        ...(isHighlighted ? [`data-highlighted-line="true"`] : []),
        ...(diffKind ? [`data-diff="${diffKind}"`] : []),
      ].join(" ")

      const inner =
        lineTokens.length === 0
          ? " "
          : lineTokens
              .map((token) => {
                const escaped = escapeHtmlText(token.content)
                if (!token.color) return escaped
                return `<span style="color:${token.color}">${escaped}</span>`
              })
              .join("")
      linesHtml.push(`<span ${attrs}>${inner}</span>`)
    }
  }

  const lineCount = countRawCodeLines(parsed.cleanSource)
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
    `data-prism-language="${escapeHtmlAttr(displayLang)}"`,
    `data-shiki-highlighted="true"`,
    `data-prism-highlighted="true"`,
    `data-raw-code="${escapeHtmlAttr(parsed.cleanSource)}"`,
    ...(parsed.hasDiff ? [`data-has-diff="true"`] : []),
  ].join(" ")

  const langBadgeHtml =
    hasExplicitTitle && languageLabel
      ? `<span class="aq-code-lang">${escapeHtmlText(languageLabel)}</span>`
      : ""

  const collapseBtnHtml = isCollapsible
    ? `<button type="button" class="aq-code-collapse-toggle" aria-expanded="false">${escapeHtmlText(`${translations.ko.codeExpandPrefix} (${lineCount}${translations.ko.codeLinesUnit})`)}</button>`
    : ""

  return [
    `<div ${blockAttrs}>`,
    `<div class="aq-code-toolbar">`,
    `<span class="aq-code-title">${escapeHtmlText(primaryTitle)}</span>`,
    `<div class="aq-code-actions">${langBadgeHtml}`,
    `<button type="button" class="aq-code-wrap" aria-pressed="false" aria-label="${escapeHtmlAttr(extraLabels.wrapAria)}" title="${escapeHtmlAttr(extraLabels.wrapLabel)}">${CODE_WORD_WRAP_ICON_SVG}</button>`,
    `<button type="button" class="aq-code-copy" aria-label="${escapeHtmlAttr(translations.ko.codeCopyAria)}" title="${escapeHtmlAttr(translations.ko.codeCopy)}">${CODE_COPY_STACK_ICONS_HTML}</button>`,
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

let cachedMermaidMap: Record<string, string> | null = null

const loadMermaidSvgCache = (): Record<string, string> => {
  if (cachedMermaidMap) return cachedMermaidMap
  const cachePath = path.join(process.cwd(), "content", "mermaid-svg-cache.json")
  if (!fs.existsSync(cachePath)) {
    cachedMermaidMap = {}
    return cachedMermaidMap
  }
  try {
    const parsed = JSON.parse(fs.readFileSync(cachePath, "utf8")) as {
      themeKey?: string
      svgs?: Record<string, string>
    }
    cachedMermaidMap =
      parsed && parsed.themeKey === MERMAID_PRERENDER_THEME_KEY && parsed.svgs
        ? parsed.svgs
        : {}
  } catch {
    cachedMermaidMap = {}
  }
  return cachedMermaidMap
}

export const lookupPrerenderedMermaidSvg = (rawSource: string): string | null => {
  const normalized = String(rawSource || "").replace(/\r\n/g, "\n").trim()
  if (!normalized) return null
  const hash = crypto
    .createHash("sha256")
    .update(`${MERMAID_PRERENDER_THEME_KEY}\n${normalized}`)
    .digest("hex")
    .slice(0, 24)
  const map = loadMermaidSvgCache()
  const svg = map[hash]
  return typeof svg === "string" && svg.includes("<svg") ? svg : null
}

export const renderMermaidBlockHtml = (rawSource: string): string => {
  const normalized = String(rawSource || "").replace(/\r\n/g, "\n").trim()
  const prerenderedSvg = lookupPrerenderedMermaidSvg(normalized)
  if (prerenderedSvg) {
    return [
      `<div class="aq-mermaid aq-mermaid-prerendered" data-aq-mermaid="true" data-mermaid-prerendered="true" data-mermaid-rendered="true" data-mermaid-source="${escapeHtmlAttr(normalized)}" tabindex="0" role="button" aria-label="다이어그램 크게 보기">`,
      `<div class="aq-mermaid-stage mermaid">${prerenderedSvg}</div>`,
      `</div>`,
    ].join("")
  }
  return `<pre class="aq-mermaid" data-aq-mermaid="true" data-mermaid-rendered="pending" data-mermaid-source="${escapeHtmlAttr(normalized)}"><code class="language-mermaid">${escapeHtmlText(normalized)}</code></pre>`
}
