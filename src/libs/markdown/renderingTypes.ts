import type { MarkdownTableLayout } from "src/libs/markdown/tableMetadata"
import type { CalloutKind } from "src/libs/markdown/calloutRegistry"

export type { CalloutKind } from "src/libs/markdown/calloutRegistry"

export type MarkdownFootnote = Readonly<{
  identifier: string
  number: number
  content: string
  targetId: string
  referenceIds: readonly string[]
}>

export type MarkdownSegment =
  | { type: "markdown"; content: string }
  | { type: "toggle"; title: string; content: string }
  | {
      type: "callout"
      kind: CalloutKind
      title: string
      emoji: string
      content: string
      foldable?: boolean
      defaultCollapsed?: boolean
    }
  | {
      type: "bookmark"
      url: string
      title: string
      description?: string
      siteName?: string
      provider?: string
      thumbnailUrl?: string
    }
  | {
      type: "embed"
      url: string
      title: string
      caption?: string
      siteName?: string
      provider?: string
      thumbnailUrl?: string
      embedUrl?: string
    }
  | {
      type: "file"
      url: string
      name: string
      description?: string
      mimeType?: string
      sizeBytes?: number | null
    }
  | { type: "formula"; formula: string }
  | {
      type: "image"
      alt: string
      src: string
      title: string
      widthPx?: number
      heightPx?: number
      aspectRatio?: string
      align?: "left" | "center" | "right" | "wide" | "full"
    }

export type MarkdownRenderModel = {
  normalizedContent: string
  resolvedContentHtml: string
  renderKey: string
  segments: MarkdownSegment[]
  tableLayouts: Array<MarkdownTableLayout | null>
  footnotes: readonly MarkdownFootnote[]
  footnoteMarker: string
}
