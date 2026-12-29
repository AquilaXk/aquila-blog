/**
 * Per-post SVG icon `<symbol>` sprite and hoisted Mermaid `<style>` collector for static SSG HTML.
 * Emits each shared icon geometry and shared Mermaid stylesheet once per post to eliminate
 * duplicated inline SVG paths and per-diagram `<style>` payloads.
 */
import { MERMAID_HOISTED_STYLE_ATTR, escapeHtmlAttr } from "@shared/utils"
import { CALLOUT_ICON_SHAPES, type SvgShapeSpec } from "./calloutInlineTitle"
import type { CalloutKind } from "./renderingTypes"
import type { StaticHastNode } from "./staticMarkdownInline.server"

const serializeShapes = (shapes: readonly SvgShapeSpec[]): string =>
  shapes
    .map((shape) =>
      shape.tag === "circle"
        ? `<circle cx="${shape.cx}" cy="${shape.cy}" r="${shape.r}"/>`
        : `<path d="${shape.d}"/>`
    )
    .join("")

const SYMBOL_INNER_SHAPES = {
  "aq-icon-code-wrap":
    '<line x1="3" x2="21" y1="6" y2="6"/><path d="M3 12h15a3 3 0 1 1 0 6h-4"/><polyline points="16 16 14 18 16 20"/><line x1="3" x2="10" y1="18" y2="18"/>',
  "aq-icon-copy":
    '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/><path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>',
  "aq-icon-check": '<path d="M20 6 9 17l-5-5"/>',
  "aq-icon-chevron": '<path d="m6 9 6 6 6-6"/>',
  "aq-icon-globe":
    '<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>',
  "aq-icon-arrow-up-right": '<path d="M7 7h10v10"/><path d="M7 17 17 7"/>',
  "aq-icon-file-down":
    '<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/>',
  "aq-icon-mmd-download":
    '<path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"/><polyline points="7 10 12 15 17 10"/><line x1="12" x2="12" y1="15" y2="3"/>',
  "aq-icon-mmd-expand":
    '<polyline points="15 3 21 3 21 9"/><polyline points="9 21 3 21 3 15"/><line x1="21" x2="14" y1="3" y2="10"/><line x1="3" x2="10" y1="21" y2="14"/>',
  "aq-icon-mmd-zoom-out": '<path d="M5 12h14"/>',
  "aq-icon-mmd-zoom-in": '<path d="M5 12h14"/><path d="M12 5v14"/>',
  "aq-icon-mmd-reset":
    '<path d="M3 12a9 9 0 1 0 9-9 9.75 9.75 0 0 0-6.74 2.74L3 8"/><path d="M3 3v5h5"/>',
  "aq-icon-mmd-pan-up": '<path d="m18 15-6-6-6 6"/>',
  "aq-icon-mmd-pan-down": '<path d="m6 9 6 6 6-6"/>',
  "aq-icon-mmd-pan-left": '<path d="m15 18-6-6 6-6"/>',
  "aq-icon-mmd-pan-right": '<path d="m9 18 6-6-6-6"/>',
  "aq-icon-mmd-pan-center":
    '<line x1="2" x2="5" y1="12" y2="12"/><line x1="19" x2="22" y1="12" y2="12"/><line x1="12" x2="12" y1="2" y2="5"/><line x1="12" x2="12" y1="19" y2="22"/><circle cx="12" cy="12" r="7"/><circle cx="12" cy="12" r="2"/>',
  "aq-icon-callout-tip": serializeShapes(CALLOUT_ICON_SHAPES.tip),
  "aq-icon-callout-danger": serializeShapes(CALLOUT_ICON_SHAPES.danger),
  "aq-icon-callout-warning": serializeShapes(CALLOUT_ICON_SHAPES.warning),
  "aq-icon-callout-example": serializeShapes(CALLOUT_ICON_SHAPES.example),
  "aq-icon-callout-summary": serializeShapes(CALLOUT_ICON_SHAPES.summary),
  "aq-icon-callout-outline": serializeShapes(CALLOUT_ICON_SHAPES.outline),
  "aq-icon-callout-info": serializeShapes(CALLOUT_ICON_SHAPES.info),
  "aq-icon-callout-important": serializeShapes(CALLOUT_ICON_SHAPES.important),
  "aq-icon-callout-success": serializeShapes(CALLOUT_ICON_SHAPES.success),
  "aq-icon-callout-question": serializeShapes(CALLOUT_ICON_SHAPES.question),
  "aq-icon-callout-quote": serializeShapes(CALLOUT_ICON_SHAPES.quote),
} as const

export type StaticSpriteIconId = keyof typeof SYMBOL_INNER_SHAPES

export const toCalloutSpriteIconId = (kind: CalloutKind): StaticSpriteIconId =>
  `aq-icon-callout-${kind}`

export type PostStaticAssetCollector = {
  useIcon: (
    id: StaticSpriteIconId,
    options?: { size?: number; className?: string }
  ) => string
  useIconHast: (id: StaticSpriteIconId, size?: number) => StaticHastNode
  registerMermaidStyle: (styleId: string, styleCss: string) => void
  buildPrefixHtml: () => string
}

export const createPostStaticAssetCollector = (): PostStaticAssetCollector => {
  const usedIcons = new Set<StaticSpriteIconId>()
  const mermaidStyles = new Map<string, string>()

  const useIcon: PostStaticAssetCollector["useIcon"] = (id, options) => {
    usedIcons.add(id)
    const sizeAttrs =
      typeof options?.size === "number" ? ` width="${options.size}" height="${options.size}"` : ""
    const classAttr = options?.className ? ` class="${escapeHtmlAttr(options.className)}"` : ""
    return `<svg aria-hidden="true" focusable="false" viewBox="0 0 24 24"${sizeAttrs}${classAttr} fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><use href="#${id}"/></svg>`
  }

  const useIconHast: PostStaticAssetCollector["useIconHast"] = (id, size = 18) => {
    usedIcons.add(id)
    return {
      type: "element",
      tagName: "svg",
      properties: {
        viewBox: "0 0 24 24",
        width: size,
        height: size,
        fill: "none",
        stroke: "currentColor",
        strokeWidth: "2",
        strokeLinecap: "round",
        strokeLinejoin: "round",
        ariaHidden: "true",
        focusable: "false",
      },
      children: [
        {
          type: "element",
          tagName: "use",
          properties: { href: `#${id}` },
          children: [],
        },
      ],
    }
  }

  const registerMermaidStyle: PostStaticAssetCollector["registerMermaidStyle"] = (
    styleId,
    styleCss
  ) => {
    if (!styleId || !styleCss || mermaidStyles.has(styleId)) return
    mermaidStyles.set(styleId, styleCss)
  }

  const buildPrefixHtml = (): string => {
    const parts: string[] = []
    for (const [styleId, styleCss] of mermaidStyles.entries()) {
      parts.push(`<style ${MERMAID_HOISTED_STYLE_ATTR}="${escapeHtmlAttr(styleId)}">${styleCss}</style>`)
    }
    if (usedIcons.size > 0) {
      const symbols: string[] = []
      for (const id of usedIcons) {
        symbols.push(`<symbol id="${id}" viewBox="0 0 24 24">${SYMBOL_INNER_SHAPES[id]}</symbol>`)
      }
      parts.push(`<svg aria-hidden="true" hidden><defs>${symbols.join("")}</defs></svg>`)
    }
    return parts.join("\n")
  }

  return {
    useIcon,
    useIconHast,
    registerMermaidStyle,
    buildPrefixHtml,
  }
}
