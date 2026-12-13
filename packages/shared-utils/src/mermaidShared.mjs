// Canonical Mermaid diagram theme palette & forbidden HTML tags shared between
// runtime Mermaid rendering (`src/libs/markdown/mermaidRuntimeConfig.ts`, `staticMarkdownShiki.server.ts`)
// and build-time SVG prerendering (`scripts/notion/prerender-mermaid.mjs`).
export const MERMAID_PRERENDER_THEME_KEY = "github-light-v1"

export const GITHUB_MERMAID_FONT_STACK =
  '-apple-system, BlinkMacSystemFont, "Segoe UI", Helvetica, Arial, sans-serif, "Apple Color Emoji", "Segoe UI Emoji"'

export const MERMAID_SOURCE_PATTERN =
  /^(%%\{|\s*(?:info|flowchart|graph|sequenceDiagram|classDiagram|stateDiagram(?:-v2)?|erDiagram|journey|gantt|pie|mindmap|timeline|gitGraph|quadrantChart|requirementDiagram|c4Context|C4Context|xychart-beta)\b)/

export const GITHUB_MERMAID_DARK_THEME_VARIABLES = /*#__PURE__*/ Object.freeze({
  darkMode: true,
  background: "transparent",
  primaryColor: "#161b22",
  primaryTextColor: "#f0f6fc",
  primaryBorderColor: "#30363d",
  secondaryColor: "#161b22",
  secondaryTextColor: "#f0f6fc",
  secondaryBorderColor: "#30363d",
  tertiaryColor: "#1f2937",
  tertiaryTextColor: "#f0f6fc",
  tertiaryBorderColor: "#30363d",
  lineColor: "#8b949e",
  textColor: "#f0f6fc",
  nodeBkg: "#161b22",
  nodeBorder: "#30363d",
  mainBkg: "transparent",
  clusterBkg: "#161b22",
  clusterBorder: "#30363d",
  edgeLabelBackground: "#0d1117",
  defaultLinkColor: "#8b949e",
  actorBkg: "#161b22",
  actorBorder: "#30363d",
  actorTextColor: "#f0f6fc",
  fontFamily: GITHUB_MERMAID_FONT_STACK,
  fontSize: "14px",
})

export const GITHUB_MERMAID_LIGHT_THEME_VARIABLES = /*#__PURE__*/ Object.freeze({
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
