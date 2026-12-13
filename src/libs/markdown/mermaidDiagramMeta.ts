/**
 * Mermaid diagram metadata parser and shared inline Lucide SVG icons.
 * Shared between build-time SSG prerendering (`staticMarkdownShiki.server.ts`)
 * and client runtime enhancers (`mermaidRuntimeGeometry.ts`, `mermaidRuntimeOverlay.ts`).
 *
 * Asset license:
 * - lucide-icons/lucide (icons/{maximize-2,copy,check,download}.svg, ISC License, Copyright (c) Lucide Contributors)
 */

import {
  MERMAID_ICON_CHECK,
  MERMAID_ICON_COPY,
  MERMAID_ICON_DOWNLOAD,
  MERMAID_ICON_EXPAND,
} from "src/libs/markdown/mermaidIcons"

export {
  MERMAID_ICON_CHECK,
  MERMAID_ICON_COPY,
  MERMAID_ICON_DOWNLOAD,
  MERMAID_ICON_EXPAND,
}

export type MermaidDiagramMeta = {
  key: string
  label: string
}

const DIAGRAM_TYPE_TABLE: ReadonlyArray<readonly [RegExp, MermaidDiagramMeta]> = [
  [/^(?:flowchart|graph)\b/i, { key: "flowchart", label: "Flowchart" }],
  [/^sequenceDiagram\b/i, { key: "sequence", label: "Sequence" }],
  [/^classDiagram(?:-v2)?\b/i, { key: "class", label: "Class" }],
  [/^stateDiagram(?:-v2)?\b/i, { key: "state", label: "State" }],
  [/^erDiagram\b/i, { key: "er", label: "ER Diagram" }],
  [/^gantt\b/i, { key: "gantt", label: "Gantt" }],
  [/^pie\b/i, { key: "pie", label: "Pie" }],
  [/^mindmap\b/i, { key: "mindmap", label: "Mindmap" }],
  [/^timeline\b/i, { key: "timeline", label: "Timeline" }],
  [/^gitGraph\b/i, { key: "gitgraph", label: "Git Graph" }],
  [/^journey\b/i, { key: "journey", label: "Journey" }],
  [/^quadrantChart\b/i, { key: "quadrant", label: "Quadrant" }],
  [/^requirementDiagram\b/i, { key: "requirement", label: "Requirement" }],
  [/^C4(?:Context|Container|Component|Dynamic|Deployment)\b/i, { key: "c4", label: "C4" }],
  [/^xychart-beta\b/i, { key: "xychart", label: "XY Chart" }],
  [/^sankey-beta\b/i, { key: "sankey", label: "Sankey" }],
  [/^block-beta\b/i, { key: "block", label: "Block" }],
  [/^packet-beta\b/i, { key: "packet", label: "Packet" }],
  [/^architecture-beta\b/i, { key: "architecture", label: "Architecture" }],
  [/^kanban\b/i, { key: "kanban", label: "Kanban" }],
]

const DEFAULT_MERMAID_META: MermaidDiagramMeta = { key: "mermaid", label: "Mermaid" }

/**
 * Extracts the canonical diagram type label from Mermaid source in a single line scan.
 * Skips leading blank lines, YAML frontmatter (`--- ... ---`), `%%` comments, and `%%{init:...}%%` directives.
 */
export const detectMermaidDiagramType = (rawSource: string): MermaidDiagramMeta => {
  if (!rawSource) return DEFAULT_MERMAID_META
  const len = rawSource.length
  let pos = 0
  let inFrontmatter = false
  let seenNonBlank = false
  let inInitBlock = false

  while (pos < len) {
    let lineEnd = rawSource.indexOf("\n", pos)
    if (lineEnd === -1) lineEnd = len
    const line = rawSource.slice(pos, lineEnd).trim()
    pos = lineEnd + 1

    if (!line) continue

    if (!seenNonBlank && line === "---") {
      seenNonBlank = true
      inFrontmatter = true
      continue
    }
    seenNonBlank = true

    if (inFrontmatter) {
      if (line === "---") {
        inFrontmatter = false
      }
      continue
    }

    if (inInitBlock) {
      if (line.includes("}%%")) {
        inInitBlock = false
      }
      continue
    }

    if (line.startsWith("%%{")) {
      if (!line.includes("}%%")) {
        inInitBlock = true
      }
      continue
    }

    if (line.startsWith("%%")) continue

    for (let i = 0; i < DIAGRAM_TYPE_TABLE.length; i += 1) {
      const [pattern, meta] = DIAGRAM_TYPE_TABLE[i]!
      if (pattern.test(line)) return meta
    }
    return DEFAULT_MERMAID_META
  }

  return DEFAULT_MERMAID_META
}

export const buildMermaidDownloadFilename = (source: string, ext: "svg" | "png"): string => {
  const { key } = detectMermaidDiagramType(source)
  return `mermaid-${key}.${ext}`
}
