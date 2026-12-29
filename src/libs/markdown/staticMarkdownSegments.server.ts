/**
 * Segment HTML builders (callout, toggle, bookmark, embed, file, formula, standalone image)
 * for build-time static post pre-rendering.
 */
import katex from "katex"
import { translations } from "src/libs/language/translations"
import {
  CALLOUT_ICON_SHAPES,
  CALLOUT_TITLES_KO,
  renderInlineTitleToHast,
  renderInlineTitleToHtml,
  stripInlineTitleMarkdown,
  type SvgShapeSpec,
} from "./calloutInlineTitle"
import { resolveCalloutHeaderLine } from "./calloutRegistry"
import { normalizePublicExternalThumbnailUrl } from "./externalThumbnailUrlPolicy"
import {
  restoreProtectedInlineText,
  type ProtectedInlineSentinels,
} from "./inlineMathGuardModel"
import { isSafeBlurDataUrl, normalizePublicPostImageUrl } from "./postImageUrlPolicy"
import type { CalloutKind, MarkdownSegment } from "./rendering"
import { normalizeSafeMarkdownUrl } from "./safeMarkdownUrl"
import type { StaticHastNode } from "./staticMarkdownInline.server"
import { escapeHtmlAttr, escapeHtmlText } from "./staticMarkdownShiki.server"
import {
  toCalloutSpriteIconId,
  type PostStaticAssetCollector,
} from "./staticSvgSprite.server"
import {
  formatReadableFileSize,
  inferLinkProvider,
  resolveEmbedPreviewUrl,
} from "src/libs/unfurl/extractMeta"
import type { PostRenderedImageMetadata } from "src/types"

export { CALLOUT_TITLES_KO }

const CALLOUT_TITLE_I18N_KEYS: Record<CalloutKind, string> = {
  summary: "calloutTitleSummary",
  info: "calloutTitleInfo",
  tip: "calloutTitleTip",
  warning: "calloutTitleWarning",
  danger: "calloutTitleDanger",
  example: "calloutTitleExample",
  outline: "calloutTitleOutline",
  important: "calloutTitleImportant",
  success: "calloutTitleSuccess",
  question: "calloutTitleQuestion",
  quote: "calloutTitleQuote",
}

const CHEVRON_SHAPES: readonly SvgShapeSpec[] = [{ tag: "path", d: "m6 9 6 6 6-6" }]

const serializeShapes = (shapes: readonly SvgShapeSpec[]): string =>
  shapes
    .map((shape) =>
      shape.tag === "circle"
        ? `<circle cx="${shape.cx}" cy="${shape.cy}" r="${shape.r}"/>`
        : `<path d="${shape.d}"/>`
    )
    .join("")

const renderSvgIcon = (paths: string, size = 18) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`

const buildSvgIconHast = (shapes: readonly SvgShapeSpec[], size = 18): StaticHastNode => ({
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
  children: shapes.map((shape) =>
    shape.tag === "circle"
      ? {
          type: "element",
          tagName: "circle",
          properties: { cx: shape.cx, cy: shape.cy, r: shape.r },
          children: [],
        }
      : {
          type: "element",
          tagName: "path",
          properties: { d: shape.d },
          children: [],
        }
  ),
})

export const buildCalloutHastElement = ({
  kind,
  title,
  bodyChildren,
  foldable,
  defaultCollapsed,
  assetCollector,
}: {
  kind: CalloutKind
  title: string
  bodyChildren: StaticHastNode[]
  foldable?: boolean
  defaultCollapsed?: boolean
  assetCollector?: PostStaticAssetCollector
}): StaticHastNode => {
  const hasCustomTitle = Boolean(title)
  const resolvedTitle = title || CALLOUT_TITLES_KO[kind]
  const plainTitle = stripInlineTitleMarkdown(resolvedTitle) || CALLOUT_TITLES_KO[kind]
  const defaultTitleKey = hasCustomTitle ? undefined : CALLOUT_TITLE_I18N_KEYS[kind]
  const iconNode: StaticHastNode = {
    type: "element",
    tagName: "span",
    properties: { className: ["aq-callout-emoji"], ariaHidden: "true" },
    children: [
      assetCollector
        ? assetCollector.useIconHast(toCalloutSpriteIconId(kind), 18)
        : buildSvgIconHast(CALLOUT_ICON_SHAPES[kind], 18),
    ],
  }
  const titleNode: StaticHastNode = {
    type: "element",
    tagName: "strong",
    properties: {
      className: ["aq-callout-title"],
      ...(defaultTitleKey ? { "data-i18n-key": defaultTitleKey } : {}),
    },
    children: renderInlineTitleToHast(resolvedTitle),
  }
  const bodyNode: StaticHastNode | null =
    bodyChildren.length > 0
      ? {
          type: "element",
          tagName: "div",
          properties: {
            className: ["aq-callout-box-text", "aq-callout-body", "aq-callout-content"],
          },
          children: bodyChildren,
        }
      : null

  if (foldable) {
    const chevronNode: StaticHastNode = {
      type: "element",
      tagName: "span",
      properties: { className: ["aq-callout-fold-chevron"], ariaHidden: "true" },
      children: [
        assetCollector
          ? assetCollector.useIconHast("aq-icon-chevron", 16)
          : buildSvgIconHast(CHEVRON_SHAPES, 16),
      ],
    }
    return {
      type: "element",
      tagName: "details",
      properties: {
        className: ["aq-callout", "aq-callout-box", "aq-admonition", `aq-admonition-${kind}`],
        "data-callout": kind,
        "data-callout-foldable": "true",
        ...(defaultCollapsed ? {} : { open: true }),
      },
      children: [
        {
          type: "element",
          tagName: "summary",
          properties: { className: ["aq-callout-head", "aq-callout-header"] },
          children: [iconNode, titleNode, chevronNode],
        },
        ...(bodyNode ? [bodyNode] : []),
      ],
    }
  }

  return {
    type: "element",
    tagName: "aside",
    properties: {
      className: ["aq-callout", "aq-callout-box", "aq-admonition", `aq-admonition-${kind}`],
      "data-callout": kind,
      "data-has-title": "true",
      ...(defaultTitleKey ? { "data-i18n-key": defaultTitleKey } : {}),
      ariaLabel: plainTitle,
    },
    children: [
      {
        type: "element",
        tagName: "div",
        properties: { className: ["aq-callout-head"], "data-has-title": "true" },
        children: [iconNode, titleNode],
      },
      ...(bodyNode ? [bodyNode] : []),
    ],
  }
}

const HEADING_PROMOTE_TAGS = new Set(["h1", "h2", "h3", "h4", "h5", "h6"])

const isBlankHastTextNode = (node: StaticHastNode): boolean =>
  node.type === "text" && typeof node.value === "string" && node.value.trim().length === 0

const startsWithCodeHastNode = (nodes: readonly StaticHastNode[]): boolean => {
  for (const node of nodes) {
    if (isBlankHastTextNode(node)) continue
    if (node.type === "element" && (node.tagName === "code" || node.tagName === "pre")) return true
    if (node.type === "element" && Array.isArray(node.children)) {
      return startsWithCodeHastNode(node.children)
    }
    return false
  }
  return false
}

export const extractHastNodeText = (node: StaticHastNode, skipHeadingAnchors = false): string => {
  if (node.type === "text" && typeof node.value === "string") return node.value
  if (skipHeadingAnchors && node.type === "element" && node.tagName === "button") {
    const raw = node.properties?.className
    const classes = Array.isArray(raw) ? raw.map(String) : typeof raw === "string" ? raw.split(/\s+/) : []
    if (classes.includes("aq-heading-anchor")) return ""
  }
  if (!Array.isArray(node.children)) return ""
  return node.children.map((child) => extractHastNodeText(child, skipHeadingAnchors)).join("")
}

const extractPromotedTitleFromHastBody = (
  bodyChildren: StaticHastNode[],
  sentinels: ProtectedInlineSentinels
): { title: string; bodyChildren: StaticHastNode[] } => {
  const firstIdx = bodyChildren.findIndex((node) => !isBlankHastTextNode(node))
  if (firstIdx < 0) return { title: "", bodyChildren }

  const firstNode = bodyChildren[firstIdx]!
  if (firstNode.type !== "element") return { title: "", bodyChildren }

  if (firstNode.tagName && HEADING_PROMOTE_TAGS.has(firstNode.tagName)) {
    const candidate = restoreProtectedInlineText(extractHastNodeText(firstNode, true), sentinels).trim()
    if (!candidate) return { title: "", bodyChildren }
    const remaining = bodyChildren.slice(firstIdx + 1)
    while (remaining.length > 0 && isBlankHastTextNode(remaining[0]!)) {
      remaining.shift()
    }
    return { title: candidate, bodyChildren: remaining }
  }

  if (firstNode.tagName === "p") {
    const pNodes = firstNode.children ?? []
    const firstBr = pNodes.findIndex((n) => n.type === "element" && n.tagName === "br")
    const leadNodes = firstBr >= 0 ? pNodes.slice(0, firstBr) : pNodes
    const meaningful = leadNodes.filter((n) => !isBlankHastTextNode(n))
    if (meaningful.length === 1 && meaningful[0]!.type === "element" && meaningful[0]!.tagName === "strong") {
      const candidate = restoreProtectedInlineText(extractHastNodeText(meaningful[0]!), sentinels).trim()
      if (!candidate) return { title: "", bodyChildren }
      const remaining: StaticHastNode[] = []
      if (firstBr >= 0) {
        const afterBr = pNodes.slice(firstBr + 1)
        while (afterBr.length > 0 && isBlankHastTextNode(afterBr[0]!)) {
          afterBr.shift()
        }
        if (afterBr.length > 0) {
          remaining.push({ type: "element", tagName: "p", properties: {}, children: afterBr })
        }
      }
      for (let i = firstIdx + 1; i < bodyChildren.length; i += 1) {
        const sibling = bodyChildren[i]!
        if (remaining.length === 0 && isBlankHastTextNode(sibling)) continue
        remaining.push(sibling)
      }
      return { title: candidate, bodyChildren: remaining }
    }
  }

  return { title: "", bodyChildren }
}

const EXPLICIT_QUOTE_MARKER_RE = /<!--\s*aq-quote\s*-->/i
const FIRST_LINE_BREAK_SPLIT_RE = /(?:\r?\n|<br\s*\/?>)/i

/**
 * Converts a remark/rehype `<blockquote>` HAST node (such as one nested inside a list item
 * or another blockquote) into the canonical semantic callout `<aside>` / `<details>` node
 * when its first line begins with a registered callout header (`[!TIP]`, `[!WARNING]`, etc.).
 * Checks raw Markdown source via node position so backslash-escaped `\[!TIP]`, explicit
 * `<!-- aq-quote -->` markers, and unclosed multiline bold wrappers stay ordinary blockquotes.
 */
export const tryTransformBlockquoteHastToCallout = (
  blockquoteNode: StaticHastNode,
  sentinels: ProtectedInlineSentinels,
  rawMarkdown: string,
  assetCollector?: PostStaticAssetCollector
): StaticHastNode | null => {
  const children = blockquoteNode.children ?? []
  const firstElementIndex = children.findIndex((child) => !isBlankHastTextNode(child))
  if (firstElementIndex < 0) return null

  const firstChild = children[firstElementIndex]!
  if (firstChild.type !== "element" || firstChild.tagName !== "p") return null
  const pChildren = firstChild.children ?? []
  if (pChildren.length === 0) return null

  const brIndex = pChildren.findIndex((node) => node.type === "element" && node.tagName === "br")
  const blockquoteStartOffset = blockquoteNode.position?.start?.offset
  const startOffset = firstChild.position?.start?.offset
  const endOffset = firstChild.position?.end?.offset
  if (
    typeof blockquoteStartOffset === "number" &&
    typeof startOffset === "number" &&
    blockquoteStartOffset >= 0 &&
    startOffset >= blockquoteStartOffset &&
    startOffset <= rawMarkdown.length &&
    EXPLICIT_QUOTE_MARKER_RE.test(rawMarkdown.slice(blockquoteStartOffset, startOffset))
  ) {
    return null
  }
  let firstLineCandidate: string
  if (typeof startOffset === "number" && startOffset >= 0 && startOffset < rawMarkdown.length) {
    const boundedEnd =
      typeof endOffset === "number" && endOffset >= startOffset
        ? Math.min(endOffset, rawMarkdown.length)
        : rawMarkdown.length
    firstLineCandidate = (
      rawMarkdown.slice(startOffset, boundedEnd).split(FIRST_LINE_BREAK_SPLIT_RE, 1)[0] ?? ""
    ).trim()
  } else {
    const firstLineNodes = brIndex >= 0 ? pChildren.slice(0, brIndex) : pChildren
    if (startsWithCodeHastNode(firstLineNodes)) return null
    firstLineCandidate = restoreProtectedInlineText(
      firstLineNodes.map((n) => extractHastNodeText(n)).join(""),
      sentinels
    ).trim()
  }
  if (!firstLineCandidate) return null

  const header = resolveCalloutHeaderLine(firstLineCandidate, {
    allowLegacyEmoji: false,
  })
  if (!header) return null

  let bodyChildren: StaticHastNode[] = []
  if (brIndex >= 0) {
    const trailingNodes = pChildren.slice(brIndex + 1)
    while (trailingNodes.length > 0 && isBlankHastTextNode(trailingNodes[0]!)) {
      trailingNodes.shift()
    }
    if (trailingNodes.length > 0) {
      bodyChildren.push({ type: "element", tagName: "p", properties: {}, children: trailingNodes })
    }
  }

  for (let i = firstElementIndex + 1; i < children.length; i += 1) {
    const sibling = children[i]!
    if (bodyChildren.length === 0 && isBlankHastTextNode(sibling)) continue
    bodyChildren.push(sibling)
  }

  let resolvedTitle = restoreProtectedInlineText(header.title, sentinels)
  if (!resolvedTitle && bodyChildren.length > 0) {
    const promoted = extractPromotedTitleFromHastBody(bodyChildren, sentinels)
    if (promoted.title) {
      resolvedTitle = promoted.title
      bodyChildren = promoted.bodyChildren
    }
  }

  return buildCalloutHastElement({
    kind: header.kind,
    title: resolvedTitle,
    bodyChildren,
    foldable: header.foldable,
    defaultCollapsed: header.defaultCollapsed,
    assetCollector,
  })
}

const CHEVRON_SVG = renderSvgIcon(serializeShapes(CHEVRON_SHAPES), 16)
const GLOBE_SVG = renderSvgIcon('<circle cx="12" cy="12" r="10"/><path d="M12 2a14.5 14.5 0 0 0 0 20 14.5 14.5 0 0 0 0-20"/><path d="M2 12h20"/>', 14)
const ARROW_UP_RIGHT_SVG = renderSvgIcon('<path d="M7 7h10v10"/><path d="M7 17 17 7"/>', 14)
const FILE_DOWN_SVG = renderSvgIcon('<path d="M15 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V7Z"/><path d="M14 2v4a2 2 0 0 0 2 2h4"/><path d="M12 18v-6"/><path d="m9 15 3 3 3-3"/>', 18)

export const resolveStaticRenderedImageMeta = (
  src: string,
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
): PostRenderedImageMetadata | undefined => {
  if (!imageMetadata || !src) return undefined
  const basePath = src.split("#", 1)[0] ?? src
  return imageMetadata[src] ?? imageMetadata[basePath]
}

export const renderStaticSegmentToHtml = async ({
  segment,
  renderMarkdown,
  renderNestedMarkdown,
  imageMetadata,
  isFirstImage,
  assetCollector,
}: {
  segment: MarkdownSegment
  renderMarkdown: (markdown: string) => Promise<string>
  renderNestedMarkdown?: (markdown: string) => Promise<string>
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
  isFirstImage: boolean
  assetCollector?: PostStaticAssetCollector
}): Promise<string> => {
  const renderContainerBody = renderNestedMarkdown ?? renderMarkdown
  const chevronSvg = assetCollector
    ? assetCollector.useIcon("aq-icon-chevron", { size: 16 })
    : CHEVRON_SVG
  const globeSvg = assetCollector
    ? assetCollector.useIcon("aq-icon-globe", { size: 14 })
    : GLOBE_SVG
  const arrowUpRightSvg = assetCollector
    ? assetCollector.useIcon("aq-icon-arrow-up-right", { size: 14 })
    : ARROW_UP_RIGHT_SVG
  const fileDownSvg = assetCollector
    ? assetCollector.useIcon("aq-icon-file-down", { size: 18 })
    : FILE_DOWN_SVG
  switch (segment.type) {
    case "markdown":
      return renderMarkdown(segment.content)

    case "toggle": {
      const innerHtml = segment.content ? await renderContainerBody(segment.content) : ""
      const titleHtml = renderInlineTitleToHtml(segment.title || translations.ko.markdownToggleLabel)
      const i18nAttr = segment.title ? "" : ' data-i18n-key="markdownToggleLabel"'
      return `<details class="aq-toggle"><summary><span class="aq-toggle__caret" aria-hidden="true">${chevronSvg}</span><span class="aq-toggle__title"${i18nAttr}>${titleHtml}</span></summary>${innerHtml ? `<div class="aq-toggle__body">${innerHtml}</div>` : ""}</details>`
    }

    case "callout": {
      const innerHtml = segment.content ? await renderContainerBody(segment.content) : ""
      const iconSvg = assetCollector
        ? assetCollector.useIcon(toCalloutSpriteIconId(segment.kind), { size: 18 })
        : renderSvgIcon(serializeShapes(CALLOUT_ICON_SHAPES[segment.kind]), 18)
      const hasCustomTitle = Boolean(segment.title)
      const titleText = segment.title || CALLOUT_TITLES_KO[segment.kind]
      const plainTitle = stripInlineTitleMarkdown(titleText) || CALLOUT_TITLES_KO[segment.kind]
      const renderedTitle = renderInlineTitleToHtml(titleText)
      const titleI18nAttr = hasCustomTitle
        ? ""
        : ` data-i18n-key="${CALLOUT_TITLE_I18N_KEYS[segment.kind]}"`
      if (segment.foldable) {
        const openAttr = segment.defaultCollapsed ? "" : " open"
        return `<details class="aq-callout aq-callout-box aq-admonition aq-admonition-${segment.kind}" data-callout="${segment.kind}" data-callout-foldable="true"${openAttr}><summary class="aq-callout-head aq-callout-header"><span class="aq-callout-emoji" aria-hidden="true">${iconSvg}</span><strong class="aq-callout-title"${titleI18nAttr}>${renderedTitle}</strong><span class="aq-callout-fold-chevron" aria-hidden="true">${chevronSvg}</span></summary>${innerHtml ? `<div class="aq-callout-box-text aq-callout-body aq-callout-content">${innerHtml}</div>` : ""}</details>`
      }
      return `<aside class="aq-callout aq-callout-box aq-admonition aq-admonition-${segment.kind}" data-callout="${segment.kind}" data-has-title="true"${titleI18nAttr} aria-label="${escapeHtmlAttr(plainTitle)}"><div class="aq-callout-head" data-has-title="true"><span class="aq-callout-emoji" aria-hidden="true">${iconSvg}</span><strong class="aq-callout-title"${titleI18nAttr}>${renderedTitle}</strong></div>${innerHtml ? `<div class="aq-callout-box-text aq-callout-body aq-callout-content">${innerHtml}</div>` : ""}</aside>`
    }

    case "bookmark": {
      const safeUrl = normalizeSafeMarkdownUrl(segment.url || "")
      const providerLabel =
        segment.provider || segment.siteName || (safeUrl ? inferLinkProvider(safeUrl) : "")
      const rawThumb = segment.thumbnailUrl || ""
      const thumbSrc =
        normalizePublicPostImageUrl(rawThumb) || normalizePublicExternalThumbnailUrl(rawThumb)
      const bookmarkDefaultI18n =
        !segment.title && !safeUrl ? ' data-i18n-key="markdownBookmarkLabel"' : ""
      const inner = [
        `<div class="aq-link-card-copy">`,
        `<div class="aq-link-card-meta"><span class="aq-link-card-favicon" aria-hidden="true">${globeSvg}</span>`,
        providerLabel ? `<small>${escapeHtmlText(providerLabel)}</small>` : "",
        safeUrl ? `<span class="aq-card-external-icon" aria-hidden="true">${arrowUpRightSvg}</span>` : "",
        `</div>`,
        `<strong${bookmarkDefaultI18n}>${escapeHtmlText(segment.title || safeUrl || translations.ko.markdownBookmarkLabel)}</strong>`,
        segment.description ? `<p>${escapeHtmlText(segment.description)}</p>` : "",
        safeUrl ? `<span>${escapeHtmlText(safeUrl)}</span>` : "",
        `</div>`,
        thumbSrc
          ? `<div class="aq-link-card-thumb" aria-hidden="true"><img src="${escapeHtmlAttr(thumbSrc)}" alt="" loading="lazy" decoding="async" referrerpolicy="no-referrer" /></div>`
          : "",
      ].join("")
      if (!safeUrl) {
        return `<div class="aq-bookmark-card" data-disabled="true"><div class="aq-bookmark-card__body">${inner}</div></div>`
      }
      return `<div class="aq-bookmark-card"><a href="${escapeHtmlAttr(safeUrl)}" target="_blank" rel="noopener noreferrer">${inner}</a></div>`
    }

    case "embed": {
      const safeUrl = normalizeSafeMarkdownUrl(segment.url || "")
      const previewUrl =
        (segment.embedUrl ? resolveEmbedPreviewUrl(segment.embedUrl) : "") ||
        (safeUrl ? resolveEmbedPreviewUrl(safeUrl) : "")
      const providerLabel =
        segment.provider || segment.siteName || (safeUrl ? inferLinkProvider(safeUrl) : "")
      const title = segment.title || translations.ko.markdownEmbedLabel
      const titleI18n = segment.title ? "" : ' data-i18n-key="markdownEmbedLabel"'
      const frameOrFallback = previewUrl
        ? `<div class="aq-embed-frame"><iframe src="${escapeHtmlAttr(previewUrl)}" title="${escapeHtmlAttr(title)}" loading="lazy" referrerpolicy="strict-origin-when-cross-origin" allow="accelerometer; autoplay; clipboard-write; encrypted-media; gyroscope; picture-in-picture; web-share" allowfullscreen></iframe></div>`
        : `<div class="aq-embed-fallback"><p data-i18n-key="markdownEmbedFallback">${escapeHtmlText(translations.ko.markdownEmbedFallback)}</p></div>`
      return `<div class="aq-embed-card"${safeUrl ? "" : ' data-disabled="true"'}><div class="aq-embed-header"><div class="aq-embed-copy">${providerLabel ? `<small>${escapeHtmlText(providerLabel)}</small>` : ""}<strong${titleI18n}>${escapeHtmlText(title)}</strong></div>${safeUrl ? `<a href="${escapeHtmlAttr(safeUrl)}" target="_blank" rel="noopener noreferrer"><span data-i18n-key="markdownEmbedOpenSource">${escapeHtmlText(translations.ko.markdownEmbedOpenSource)}</span>${arrowUpRightSvg}</a>` : ""}</div>${frameOrFallback}${segment.caption ? `<p class="aq-embed-caption">${escapeHtmlText(segment.caption)}</p>` : ""}</div>`
    }

    case "file": {
      const safeUrl = normalizeSafeMarkdownUrl(segment.url || "")
      const meta = [segment.mimeType || "", formatReadableFileSize(segment.sizeBytes)]
        .filter(Boolean)
        .join(" · ")
      const lowerMime = (segment.mimeType || "").toLowerCase()
      const lowerPath = safeUrl.split(/[?#]/, 1)[0]?.toLowerCase() || ""
      const isAudio = lowerMime.startsWith("audio/") || /\.(?:mp3|wav|ogg|m4a|flac|aac)$/.test(lowerPath)
      const isVideo = lowerMime.startsWith("video/") || /\.(?:mp4|webm|mov|ogv)$/.test(lowerPath)
      const mediaPlayer =
        safeUrl && isAudio
          ? `<div class="aq-media-player"><audio controls preload="metadata" src="${escapeHtmlAttr(safeUrl)}"></audio></div>`
          : safeUrl && isVideo
            ? `<div class="aq-media-player"><video controls preload="metadata" src="${escapeHtmlAttr(safeUrl)}"></video></div>`
            : ""
      const fileTitleI18n = segment.name ? "" : ' data-i18n-key="markdownAttachmentLabel"'
      const body = `<div class="aq-file-card-main"><span class="aq-file-card-icon" aria-hidden="true">${fileDownSvg}</span><div class="aq-link-card-copy">${meta ? `<small>${escapeHtmlText(meta)}</small>` : ""}<strong${fileTitleI18n}>${escapeHtmlText(segment.name || translations.ko.markdownAttachmentLabel)}</strong>${safeUrl ? `<span>${escapeHtmlText(safeUrl)}</span>` : ""}</div></div>${safeUrl ? `<span class="aq-card-external-icon" aria-hidden="true">${arrowUpRightSvg}</span>` : ""}`
      const desc = segment.description ? `<p>${escapeHtmlText(segment.description)}</p>` : ""
      if (!safeUrl) {
        return `<div class="aq-file-card" data-disabled="true" aria-disabled="true"><div class="aq-file-card__body">${body}</div>${desc}</div>`
      }
      return `<div class="aq-file-card">${mediaPlayer}<a href="${escapeHtmlAttr(safeUrl)}" target="_blank" rel="noopener noreferrer">${body}</a>${desc}</div>`
    }

    case "formula": {
      const rendered = katex.renderToString(segment.formula, {
        displayMode: true,
        throwOnError: false,
        strict: false,
      })
      return `<div class="aq-formula-card"><div class="aq-formula-render">${rendered}</div></div>`
    }

    case "image": {
      const safeSrc = normalizePublicPostImageUrl(segment.src)
      const alt = segment.alt || ""
      if (!safeSrc) {
        const blockedI18n = alt ? "" : ' data-i18n-key="markdownBlockedImage"'
        return `<span class="aq-image-blocked" role="img"${blockedI18n} aria-label="${escapeHtmlAttr(alt || translations.ko.markdownBlockedImage)}">${escapeHtmlText(alt || translations.ko.markdownBlockedImage)}</span>`
      }
      const meta = resolveStaticRenderedImageMeta(safeSrc, imageMetadata)
      const width = segment.widthPx ?? meta?.width
      const height = segment.heightPx ?? meta?.height
      const alignAttr = segment.align ? ` data-align="${escapeHtmlAttr(segment.align)}"` : ""
      const isCustomWidth = Boolean(segment.widthPx && segment.align !== "wide" && segment.align !== "full")
      const widthModeAttr = isCustomWidth
        ? ` data-width-mode="custom" style="--aq-image-width:${segment.widthPx}px"`
        : ""
      const styleParts: string[] = []
      if (isSafeBlurDataUrl(meta?.blurDataUrl)) {
        styleParts.push(`background-image:url("${meta.blurDataUrl}")`, "background-size:cover", "background-position:center")
      }
      const imgAttrs = [
        `src="${escapeHtmlAttr(safeSrc)}"`,
        `alt="${escapeHtmlAttr(alt)}"`,
        `loading="${isFirstImage ? "eager" : "lazy"}"`,
        `decoding="async"`,
        ...(width ? [`width="${width}"`] : []),
        ...(height ? [`height="${height}"`] : []),
        ...(styleParts.length > 0 ? [`style="${escapeHtmlAttr(styleParts.join(";"))}"`] : []),
      ].join(" ")
      const caption = (segment.title || "").trim()
      return `<figure class="aq-image-frame aq-image-figure"${alignAttr}${widthModeAttr}><img ${imgAttrs} />${caption ? `<figcaption>${escapeHtmlText(caption)}</figcaption>` : ""}</figure>`
    }

    default: {
      const _exhaustive: never = segment
      return _exhaustive
    }
  }
}
