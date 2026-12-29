/**
 * Tag-specific remark/rehype HAST transformers for build-time static post rendering.
 */
import type { Plugin } from "unified"
import { translations } from "src/libs/language/translations"
import { extractCodeBlockTitle } from "./codeBlockMetaScanner"
import {
  restoreProtectedInlineText,
  type ProtectedInlineSentinels,
} from "./inlineMathGuardModel"
import type { createMarkdownHeadingSlugAllocator } from "./markdownDocumentInsights"
import { isSafeBlurDataUrl, normalizePublicPostImageUrl } from "./postImageUrlPolicy"
import { extractCodeHighlightSpec } from "./renderingCodeModel"
import { normalizeSafeMarkdownLinkHref } from "./safeMarkdownUrl"
import {
  INLINE_SOFT_BREAK_PARENT_TAGS,
  restoreProtectedSentinelsInTree,
  transformStaticInlineChildren,
  type StaticHastNode,
} from "./staticMarkdownInline.server"
import {
  extractHastNodeText,
  resolveStaticRenderedImageMeta,
  tryTransformBlockquoteHastToCallout,
} from "./staticMarkdownSegments.server"
import {
  renderCodeBlockWithShiki,
  renderMermaidBlockHtml,
} from "./staticMarkdownShiki.server"
import type { PostStaticAssetCollector } from "./staticSvgSprite.server"
import type { MarkdownTableLayout } from "./tableMetadata"
import type { PostRenderedImageMetadata } from "src/types"

const SAFE_BR_HTML_RE = /^<br\s*\/?>$/i
const SAFE_PAIRED_INLINE_OPEN_RE = /^<(u|kbd|sub|sup)>$/i
const SAFE_PAIRED_INLINE_CLOSE_RE = /^<\/(u|kbd|sub|sup)>$/i

const HEADING_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"])

const readClassList = (properties?: Record<string, unknown>): string[] => {
  const raw = properties?.className
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === "string") return raw.split(/\s+/).filter(Boolean)
  return []
}

const transformSafeInlineHtmlList = (children: StaticHastNode[]): StaticHastNode[] => {
  const out: StaticHastNode[] = []
  let i = 0
  while (i < children.length) {
    const child = children[i]!
    if (child.type === "html" && typeof child.value === "string") {
      const trimmed = child.value.trim()
      if (SAFE_BR_HTML_RE.test(trimmed)) {
        out.push({ type: "break" })
        i += 1
        continue
      }
      const openMatch = SAFE_PAIRED_INLINE_OPEN_RE.exec(trimmed)
      if (openMatch) {
        const tag = openMatch[1]!.toLowerCase()
        let depth = 1
        let closeIdx = -1
        for (let j = i + 1; j < children.length; j += 1) {
          const cand = children[j]!
          if (cand.type === "html" && typeof cand.value === "string") {
            const ct = cand.value.trim()
            const nestedOpen = SAFE_PAIRED_INLINE_OPEN_RE.exec(ct)
            const nestedClose = SAFE_PAIRED_INLINE_CLOSE_RE.exec(ct)
            if (nestedOpen && nestedOpen[1]!.toLowerCase() === tag) {
              depth += 1
            } else if (nestedClose && nestedClose[1]!.toLowerCase() === tag) {
              depth -= 1
              if (depth === 0) {
                closeIdx = j
                break
              }
            }
          }
        }
        if (closeIdx > i) {
          out.push({
            type: "aqSafeInlineHtml",
            data: { hName: tag },
            children: transformSafeInlineHtmlList(children.slice(i + 1, closeIdx)),
          })
          i = closeIdx + 1
          continue
        }
      }
    }
    if (Array.isArray(child.children)) {
      child.children = transformSafeInlineHtmlList(child.children)
    }
    out.push(child)
    i += 1
  }
  return out
}

export const remarkConvertSafeBrHtmlToBreak: Plugin<[]> = () => (tree) => {
  const root = tree as unknown as StaticHastNode
  if (Array.isArray(root.children)) {
    root.children = transformSafeInlineHtmlList(root.children)
  }
}

const applyTableLayoutToHast = (
  tableNode: StaticHastNode,
  layout: MarkdownTableLayout | null
): void => {
  const existingClasses = readClassList(tableNode.properties)
  const nextClasses = new Set(["aq-table", ...existingClasses])
  if (layout?.overflowMode === "wide") nextClasses.add("aq-table-wide")
  tableNode.properties = {
    ...(tableNode.properties ?? {}),
    className: [...nextClasses],
    ...(layout?.headerRow === false ? { "data-header-row": "false" } : {}),
    ...(layout?.headerColumn === true ? { "data-header-column": "true" } : {}),
    ...(layout?.fitWidth === true ? { "data-fit-width": "true" } : {}),
    ...(layout?.overflowMode ? { "data-overflow-mode": layout.overflowMode } : {}),
  }

  const keptChildren: StaticHastNode[] = []
  for (const section of tableNode.children ?? []) {
    if (section.type !== "element") {
      keptChildren.push(section)
      continue
    }
    if (section.tagName === "thead") {
      if (layout?.headerRow === false && extractHastNodeText(section).trim() === "") {
        continue
      }
      for (const row of section.children ?? []) {
        if (row.type !== "element" || row.tagName !== "tr") continue
        let colIndex = 0
        for (const cell of row.children ?? []) {
          if (cell.type !== "element" || (cell.tagName !== "th" && cell.tagName !== "td")) continue
          const colAlign = layout?.columnAlignments?.[colIndex]
          const colWidth = layout?.columnWidths?.[colIndex]
          const styleParts: string[] = []
          if (typeof cell.properties?.style === "string" && cell.properties.style.trim()) {
            styleParts.push(cell.properties.style.trim())
          }
          if (colAlign) styleParts.push(`text-align:${colAlign}`)
          if (colWidth) styleParts.push(`width:${colWidth}px`)
          cell.properties = {
            ...(cell.properties ?? {}),
            ...(cell.tagName === "th" && layout?.headerRow !== false ? { scope: "col" } : {}),
            ...(styleParts.length > 0 ? { style: styleParts.join(";") } : {}),
          }
          colIndex += 1
        }
      }
    } else if (section.tagName === "tbody") {
      for (const row of section.children ?? []) {
        if (row.type !== "element" || row.tagName !== "tr") continue
        let colIndex = 0
        for (const cell of row.children ?? []) {
          if (cell.type !== "element" || (cell.tagName !== "td" && cell.tagName !== "th")) continue
          const colAlign = layout?.columnAlignments?.[colIndex]
          const styleParts: string[] = []
          if (typeof cell.properties?.style === "string" && cell.properties.style.trim()) {
            styleParts.push(cell.properties.style.trim())
          }
          if (colAlign) styleParts.push(`text-align:${colAlign}`)
          cell.properties = {
            ...(cell.properties ?? {}),
            ...(layout?.headerColumn === true && colIndex === 0 ? { "data-header-col-cell": "true" } : {}),
            ...(styleParts.length > 0 ? { style: styleParts.join(";") } : {}),
          }
          colIndex += 1
        }
      }
    }
    keptChildren.push(section)
  }
  tableNode.children = keptChildren
}

const enhanceHeadingNode = (
  child: StaticHastNode,
  headingAllocator: ReturnType<typeof createMarkdownHeadingSlugAllocator>,
  sentinels: ProtectedInlineSentinels
): StaticHastNode => {
  const headingText = restoreProtectedInlineText(extractHastNodeText(child), sentinels).trim()
  const existingId = typeof child.properties?.id === "string" ? child.properties.id : undefined
  const allocatedId = headingAllocator.allocate(headingText || "section", existingId)
  child.properties = {
    ...(child.properties ?? {}),
    id: allocatedId,
    ...(headingText ? { "aria-label": headingText } : {}),
  }
  child.children = [
    ...(child.children ?? []),
    {
      type: "element",
      tagName: "button",
      properties: {
        type: "button",
        className: ["aq-heading-anchor"],
        "data-heading-anchor": "true",
        "data-heading-id": allocatedId,
        "data-i18n-key": "headingCopyAnchorAria",
        "aria-label": translations.ko.headingCopyAnchorAria,
        title: translations.ko.headingCopyAnchorAria,
      },
      children: [
        {
          type: "element",
          tagName: "span",
          properties: { ariaHidden: "true" },
          children: [{ type: "text", value: "#" }],
        },
      ],
    },
  ]
  return child
}

const enhancePreNode = async (
  child: StaticHastNode,
  preBlockPlaceholders: Array<{ token: string; html: string }>,
  assetCollector?: PostStaticAssetCollector
): Promise<StaticHastNode | null> => {
  const codeChild = child.children?.find((sub) => sub.type === "element" && sub.tagName === "code")
  if (!codeChild) return null

  const classes = readClassList(codeChild.properties)
  const langClass = classes.find((c) => c.startsWith("language-")) || ""
  const rawLanguage = langClass ? langClass.slice("language-".length) : ""
  const rawSource = extractHastNodeText(codeChild)
  const meta =
    typeof codeChild.data?.meta === "string"
      ? codeChild.data.meta
      : typeof codeChild.properties?.metastring === "string"
        ? codeChild.properties.metastring
        : ""
  const token = `\uE020AQBLOCK${preBlockPlaceholders.length}\uE021`
  if (rawLanguage.toLowerCase() === "mermaid") {
    preBlockPlaceholders.push({
      token,
      html: renderMermaidBlockHtml(rawSource, assetCollector),
    })
  } else {
    const title = extractCodeBlockTitle(meta) || ""
    const highlightSpec = extractCodeHighlightSpec(meta) || ""
    const shikiHtml = await renderCodeBlockWithShiki({
      rawSource,
      rawLanguage,
      title,
      highlightSpec,
      assetCollector,
    })
    preBlockPlaceholders.push({ token, html: shikiHtml })
  }
  return { type: "text", value: token }
}

const enhanceLinkNode = (
  child: StaticHastNode,
  footnoteMarkerPrefix: string
): StaticHastNode => {
  const rawHref = typeof child.properties?.href === "string" ? child.properties.href : ""
  const rawTitle = typeof child.properties?.title === "string" ? child.properties.title : ""
  if (footnoteMarkerPrefix && rawTitle.startsWith(footnoteMarkerPrefix) && rawHref.startsWith("#")) {
    const refId = rawTitle.slice(footnoteMarkerPrefix.length).trim()
    const numLabel = extractHastNodeText(child).trim()
    if (refId) {
      return {
        type: "element",
        tagName: "sup",
        properties: { className: ["aq-footnote-ref"], id: refId },
        children: [
          {
            type: "element",
            tagName: "a",
            properties: {
              href: rawHref,
              "data-footnote-ref": "true",
              "data-i18n-key": "markdownFootnoteRefPrefix",
              "data-i18n-arg": numLabel,
              "aria-label": `각주 ${numLabel}`,
            },
            children: [{ type: "text", value: `[${numLabel}]` }],
          },
        ],
      }
    }
  }
  const safeHref = normalizeSafeMarkdownLinkHref(rawHref)
  if (!safeHref) {
    return {
      type: "element",
      tagName: "span",
      properties: { className: ["aq-invalid-link"] },
      children: child.children ?? [],
    }
  }
  const isExternal = /^https?:\/\//i.test(safeHref)
  const isInternalPost = safeHref.startsWith("/posts/")
  child.properties = {
    ...(child.properties ?? {}),
    href: safeHref,
    ...(isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {}),
    ...(isInternalPost ? { "data-internal-link": "true" } : {}),
  }
  return child
}

const enhanceImageNode = (
  child: StaticHastNode,
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
): StaticHastNode => {
  const rawSrc = typeof child.properties?.src === "string" ? child.properties.src : ""
  const safeSrc = normalizePublicPostImageUrl(rawSrc)
  const alt = typeof child.properties?.alt === "string" ? child.properties.alt : ""
  if (!safeSrc) {
    return {
      type: "element",
      tagName: "span",
      properties: {
        className: ["aq-image-blocked"],
        role: "img",
        ...(alt ? {} : { "data-i18n-key": "markdownBlockedImage" }),
        "aria-label": alt || translations.ko.markdownBlockedImage,
      },
      children: [{ type: "text", value: alt || translations.ko.markdownBlockedImage }],
    }
  }
  const meta = resolveStaticRenderedImageMeta(safeSrc, imageMetadata)
  child.properties = {
    ...(child.properties ?? {}),
    src: safeSrc,
    alt,
    loading: "lazy",
    decoding: "async",
    ...(meta?.width && meta?.height ? { width: meta.width, height: meta.height } : {}),
    ...(isSafeBlurDataUrl(meta?.blurDataUrl)
      ? {
          style: `background-image:url("${meta.blurDataUrl}");background-size:cover;background-position:center`,
        }
      : {}),
  }
  return child
}

const wrapTableNode = (
  child: StaticHastNode,
  tableLayouts?: ReadonlyArray<MarkdownTableLayout | null>,
  tableIndexRef?: { current: number }
): StaticHastNode => {
  const tableIdx = tableIndexRef ? tableIndexRef.current++ : -1
  const layout = tableIdx >= 0 && tableLayouts ? (tableLayouts[tableIdx] ?? null) : null
  applyTableLayoutToHast(child, layout)
  return {
    type: "element",
    tagName: "div",
    properties: { className: ["aq-table-shell"] },
    children: [
      {
        type: "element",
        tagName: "div",
        properties: {
          className: ["aq-table-scroll"],
          tabIndex: 0,
          role: "region",
          "data-i18n-key": "markdownTableScrollAria",
          "aria-label": translations.ko.markdownTableScrollAria,
        },
        children: [child],
      },
    ],
  }
}

export type StaticPostRehypeOptions = {
  headingAllocator: ReturnType<typeof createMarkdownHeadingSlugAllocator>
  internalLinkTargets?: Readonly<Record<string, string>>
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
  footnoteMarkerPrefix: string
  sentinels: ProtectedInlineSentinels
  protectedMarkdown: string
  tableLayouts?: ReadonlyArray<MarkdownTableLayout | null>
  tableIndexRef?: { current: number }
  preBlockPlaceholders: Array<{ token: string; html: string }>
  assetCollector?: PostStaticAssetCollector
}

const runStaticPostRehypeEnhancement = async (
  tree: unknown,
  options: StaticPostRehypeOptions
): Promise<void> => {
  const {
    headingAllocator,
    internalLinkTargets,
    imageMetadata,
    footnoteMarkerPrefix,
    sentinels,
    protectedMarkdown,
    tableLayouts,
    tableIndexRef,
    preBlockPlaceholders,
    assetCollector,
  } = options

  const root = tree as unknown as StaticHastNode
  const walk = async (node: StaticHastNode, inCodeOrPre: boolean): Promise<void> => {
    if (!Array.isArray(node.children)) return
    const parentTag = node.type === "element" ? (node.tagName || "").toLowerCase() : ""
    const allowSoftBreaks = !inCodeOrPre && INLINE_SOFT_BREAK_PARENT_TAGS.has(parentTag)

    const nextChildren: StaticHastNode[] = []
    for (const child of node.children) {
      if (child.type === "text" && typeof child.value === "string" && !inCodeOrPre) {
        nextChildren.push(child)
        continue
      }

      if (child.type === "element") {
        const tag = child.tagName || ""

        if (HEADING_TAGS.has(tag)) {
          await walk(child, false)
          nextChildren.push(enhanceHeadingNode(child, headingAllocator, sentinels))
          continue
        }

        if (tag === "pre") {
          const placeholder = await enhancePreNode(child, preBlockPlaceholders, assetCollector)
          if (placeholder) {
            nextChildren.push(placeholder)
            continue
          }
        }

        if (tag === "a") {
          await walk(child, false)
          nextChildren.push(enhanceLinkNode(child, footnoteMarkerPrefix))
          continue
        }

        if (tag === "img") {
          nextChildren.push(enhanceImageNode(child, imageMetadata))
          continue
        }

        if (tag === "table") {
          await walk(child, false)
          nextChildren.push(wrapTableNode(child, tableLayouts, tableIndexRef))
          continue
        }

        if (tag === "blockquote") {
          await walk(child, false)
          const calloutNode = tryTransformBlockquoteHastToCallout(
            child,
            sentinels,
            protectedMarkdown,
            assetCollector
          )
          nextChildren.push(calloutNode ?? child)
          continue
        }

        await walk(child, inCodeOrPre || tag === "code" || tag === "pre")
      }

      nextChildren.push(child)
    }

    node.children = inCodeOrPre
      ? nextChildren
      : transformStaticInlineChildren(
          nextChildren,
          internalLinkTargets,
          allowSoftBreaks,
          sentinels
        )
  }

  await walk(root, false)
  restoreProtectedSentinelsInTree(root, sentinels)
}

export const createRehypeEnhanceStaticPostPlugin = (
  options: StaticPostRehypeOptions
): Plugin<[]> => () => async (tree) => {
  await runStaticPostRehypeEnhancement(tree, options)
}

export const rehypeEnhanceStaticPostFromVFile: Plugin<[]> =
  () =>
  async (tree: unknown, file: { data?: Record<string, unknown> }): Promise<void> => {
    const options = file.data?.rehypeOptions as StaticPostRehypeOptions | undefined
    if (!options) return
    await runStaticPostRehypeEnhancement(tree, options)
  }
