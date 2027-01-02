// Canonical Mermaid diagram theme palette & forbidden HTML tags shared between
// runtime Mermaid rendering (`src/libs/markdown/mermaidRuntimeConfig.ts`, `staticMarkdownShiki.server.ts`)
// and build-time SVG prerendering (`scripts/notion/prerender-mermaid.mjs`).
export const MERMAID_PRERENDER_THEME_KEY = "filefairy-light-v1"

export const GITHUB_MERMAID_FONT_STACK =
  '"Pretendard Variable", Pretendard, -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", system-ui, sans-serif, "Apple Color Emoji", "Segoe UI Emoji"'

export const MERMAID_SOURCE_PATTERN =
  /^(%%\{|\s*(?:info|flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|quadrantChart|requirementDiagram|c4Context|C4Context|xychart-beta)\b)/

export const GITHUB_MERMAID_DARK_THEME_VARIABLES = /*#__PURE__*/ Object.freeze({
  darkMode: true,
  background: "transparent",
  primaryColor: "#1f1d2a",
  primaryTextColor: "#edebf6",
  primaryBorderColor: "#4e398e",
  secondaryColor: "#191722",
  secondaryTextColor: "#edebf6",
  secondaryBorderColor: "#363248",
  tertiaryColor: "#271e42",
  tertiaryTextColor: "#edebf6",
  tertiaryBorderColor: "#4e398e",
  lineColor: "#bda4fc",
  textColor: "#edebf6",
  nodeBkg: "#1f1d2a",
  nodeBorder: "#4e398e",
  mainBkg: "transparent",
  clusterBkg: "#191722",
  clusterBorder: "#363248",
  edgeLabelBackground: "#13121a",
  defaultLinkColor: "#bda4fc",
  actorBkg: "#1f1d2a",
  actorBorder: "#4e398e",
  actorTextColor: "#edebf6",
  fontFamily: GITHUB_MERMAID_FONT_STACK,
  fontSize: "14px",
})

export const GITHUB_MERMAID_LIGHT_THEME_VARIABLES = /*#__PURE__*/ Object.freeze({
  darkMode: false,
  background: "transparent",
  primaryColor: "#f3efff",
  primaryTextColor: "#18132a",
  primaryBorderColor: "#6644d6",
  secondaryColor: "#ffffff",
  secondaryTextColor: "#18132a",
  secondaryBorderColor: "#d6c9fc",
  tertiaryColor: "#f4f2fb",
  tertiaryTextColor: "#18132a",
  tertiaryBorderColor: "#e7e3f4",
  lineColor: "#5937c7",
  textColor: "#18132a",
  nodeBkg: "#f3efff",
  nodeBorder: "#d6c9fc",
  mainBkg: "transparent",
  clusterBkg: "#f4f2fb",
  clusterBorder: "#d6c9fc",
  edgeLabelBackground: "#faf9fe",
  defaultLinkColor: "#5937c7",
  actorBkg: "#f3efff",
  actorBorder: "#6644d6",
  actorTextColor: "#18132a",
  fontFamily: GITHUB_MERMAID_FONT_STACK,
  fontSize: "14px",
})

export const MERMAID_FORBIDDEN_TAGS = /*#__PURE__*/ Object.freeze([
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
])

export const MERMAID_HOISTED_STYLE_ATTR = "data-aq-mermaid-style"
export const MERMAID_SVG_STYLE_ID_ATTR = "data-mermaid-style-id"
export const MERMAID_STYLE_CLASS_PREFIX = "aq-mmd-s-"

const SVG_OPEN_TAG_RE = /<svg\b([^>]*)>/i
const SVG_ID_ATTR_RE = /\bid\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const SVG_CLASS_ATTR_RE = /\bclass\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const SVG_STYLE_ID_ATTR_RE = /\bdata-mermaid-style-id\s*=\s*(?:"([^"]*)"|'([^']*)')/i
const SVG_STYLE_CLASS_RE = /\b(aq-mmd-s-[a-z0-9]+)\b/i
const SVG_STYLE_BLOCK_RE = /<style\b[^>]*>([\s\S]*?)<\/style>/gi
const STYLE_PLACEHOLDER_ID = "#__AQ_MMD_STYLE__"
const STYLE_GRADIENT_PLACEHOLDER = "__AQ_MMD_GRAD__"

const escapeRegExp = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")

/**
 * Extracts a hoisted Mermaid style identifier (`aq-mmd-s-...`) from an `<svg>` opening tag.
 */
export const extractMermaidStyleId = (rawSvg) => {
  if (typeof rawSvg !== "string") return null
  const openMatch = SVG_OPEN_TAG_RE.exec(rawSvg)
  if (!openMatch) return null
  const attrs = openMatch[1] || ""
  const explicit = SVG_STYLE_ID_ATTR_RE.exec(attrs)
  const explicitId = (explicit?.[1] ?? explicit?.[2] ?? "").trim()
  if (explicitId && /^aq-mmd-s-[a-z0-9]+$/i.test(explicitId)) return explicitId
  const classMatch = SVG_STYLE_CLASS_RE.exec(attrs)
  return classMatch ? classMatch[1] : null
}

/**
 * Hoists inline `<style>` tags out of a pre-rendered Mermaid SVG, rewriting `#<svgId>` rules
 * (and per-diagram `url(#<svgId>-gradient)` references) to a deterministic shared class selector
 * `.aq-mmd-s-<hash>` so multiple diagrams in a post share one `<style>` block.
 */
export const hoistMermaidSvgStyle = (rawSvg, hashCss) => {
  if (typeof rawSvg !== "string" || !rawSvg.includes("<style")) {
    return { svg: rawSvg, styleId: extractMermaidStyleId(rawSvg), styleCss: null }
  }
  const openMatch = SVG_OPEN_TAG_RE.exec(rawSvg)
  if (!openMatch) {
    return { svg: rawSvg, styleId: null, styleCss: null }
  }

  const styleChunks = []
  SVG_STYLE_BLOCK_RE.lastIndex = 0
  const strippedBody = rawSvg.replace(SVG_STYLE_BLOCK_RE, (_full, cssBody) => {
    const trimmed = String(cssBody || "").trim()
    if (trimmed) styleChunks.push(trimmed)
    return ""
  })
  if (styleChunks.length === 0) {
    return { svg: rawSvg, styleId: extractMermaidStyleId(rawSvg), styleCss: null }
  }

  const openAttrs = openMatch[1] || ""
  const idMatch = SVG_ID_ATTR_RE.exec(openAttrs)
  const svgId = (idMatch?.[1] ?? idMatch?.[2] ?? "").trim()
  const combinedRawCss = styleChunks.join("\n")
  let normalizedCss = combinedRawCss
  if (svgId) {
    const escapedId = escapeRegExp(svgId)
    normalizedCss = normalizedCss
      .replace(new RegExp(`url\\(#${escapedId}-gradient\\)`, "g"), `url(#${STYLE_GRADIENT_PLACEHOLDER})`)
      .replace(new RegExp(`#${escapedId}(?![A-Za-z0-9_-])`, "g"), STYLE_PLACEHOLDER_ID)
  }

  const styleHash = String(hashCss(normalizedCss)).replace(/[^a-z0-9]/gi, "").slice(0, 12)
  if (!styleHash) {
    return { svg: rawSvg, styleId: null, styleCss: null }
  }

  const styleId = `${MERMAID_STYLE_CLASS_PREFIX}${styleHash}`
  const styleCss = normalizedCss
    .replaceAll(STYLE_PLACEHOLDER_ID, `.${styleId}`)
    .replaceAll(STYLE_GRADIENT_PLACEHOLDER, `${styleId}-gradient`)

  const rewrittenBody = svgId
    ? strippedBody
        .replaceAll(`id="${svgId}-gradient"`, `id="${styleId}-gradient"`)
        .replaceAll(`url(#${svgId}-gradient)`, `url(#${styleId}-gradient)`)
    : strippedBody

  const nextOpenMatch = SVG_OPEN_TAG_RE.exec(rewrittenBody)
  if (!nextOpenMatch) {
    return { svg: rawSvg, styleId: null, styleCss: null }
  }

  let nextAttrs = nextOpenMatch[1] || ""
  if (SVG_CLASS_ATTR_RE.test(nextAttrs)) {
    nextAttrs = nextAttrs.replace(SVG_CLASS_ATTR_RE, (_m, dq, sq) => {
      const existing = (dq ?? sq ?? "").trim()
      const classes = existing ? existing.split(/\s+/) : []
      if (!classes.includes(styleId)) classes.push(styleId)
      return `class="${classes.join(" ")}"`
    })
  } else {
    nextAttrs += ` class="${styleId}"`
  }

  if (SVG_STYLE_ID_ATTR_RE.test(nextAttrs)) {
    nextAttrs = nextAttrs.replace(SVG_STYLE_ID_ATTR_RE, `${MERMAID_SVG_STYLE_ID_ATTR}="${styleId}"`)
  } else {
    nextAttrs += ` ${MERMAID_SVG_STYLE_ID_ATTR}="${styleId}"`
  }

  const hoistedSvg = `${rewrittenBody.slice(0, nextOpenMatch.index)}<svg${nextAttrs}>${rewrittenBody.slice(nextOpenMatch.index + nextOpenMatch[0].length)}`
  return { svg: hoistedSvg, styleId, styleCss }
}

/**
 * Re-injects a hoisted `<style>` block directly inside an `<svg>` element so standalone exports
 * (`.svg` download, PNG rasterization, clipboard copy) remain visually self-contained.
 */
export const injectMermaidStyleIntoSvg = (rawSvg, styleCss) => {
  if (typeof rawSvg !== "string" || typeof styleCss !== "string") return rawSvg
  const trimmedCss = styleCss.trim()
  if (!trimmedCss || trimmedCss.includes("<")) return rawSvg
  const openMatch = SVG_OPEN_TAG_RE.exec(rawSvg)
  if (!openMatch) return rawSvg
  const insertAt = openMatch.index + openMatch[0].length
  return `${rawSvg.slice(0, insertAt)}<style>${trimmedCss}</style>${rawSvg.slice(insertAt)}`
}
