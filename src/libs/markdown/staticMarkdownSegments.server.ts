/**
 * Segment HTML builders (callout, toggle, bookmark, embed, file, formula, standalone image)
 * for build-time static post pre-rendering.
 */
import katex from "katex"
import { translations } from "src/libs/language/translations"
import { normalizePublicExternalThumbnailUrl } from "./externalThumbnailUrlPolicy"
import { isSafeBlurDataUrl, normalizePublicPostImageUrl } from "./postImageUrlPolicy"
import type { CalloutKind, MarkdownSegment } from "./rendering"
import { normalizeSafeMarkdownUrl } from "./safeMarkdownUrl"
import { escapeHtmlAttr, escapeHtmlText } from "./staticMarkdownShiki.server"
import {
  formatReadableFileSize,
  inferLinkProvider,
  resolveEmbedPreviewUrl,
} from "src/libs/unfurl/extractMeta"
import type { PostRenderedImageMetadata } from "src/types"

const CALLOUT_TITLES_KO: Record<CalloutKind, string> = {
  summary: translations.ko.calloutTitleSummary,
  info: translations.ko.calloutTitleInfo,
  tip: translations.ko.calloutTitleTip,
  warning: translations.ko.calloutTitleWarning,
  danger: translations.ko.calloutTitleDanger,
  example: translations.ko.calloutTitleExample,
  outline: translations.ko.calloutTitleOutline,
}

const CALLOUT_ICON_PATHS: Record<CalloutKind, string> = {
  tip: '<path d="M15 14c.2-1 .7-1.7 1.5-2.5 1-.9 1.5-2.2 1.5-3.5A6 6 0 0 0 6 8c0 1 .2 2.2 1.5 3.5.7.7 1.3 1.5 1.5 2.5"/><path d="M9 18h6"/><path d="M10 22h4"/>',
  danger: '<path d="M12 16h.01"/><path d="M12 8v4"/><path d="M15.312 2a2 2 0 0 1 1.414.586l4.688 4.688A2 2 0 0 1 22 8.688v6.624a2 2 0 0 1-.586 1.414l-4.688 4.688a2 2 0 0 1-1.414.586H8.688a2 2 0 0 1-1.414-.586l-4.688-4.688A2 2 0 0 1 2 15.312V8.688a2 2 0 0 1 .586-1.414l4.688-4.688A2 2 0 0 1 8.688 2z"/>',
  warning: '<path d="m21.73 18-8-14a2 2 0 0 0-3.48 0l-8 14A2 2 0 0 0 4 21h16a2 2 0 0 0 1.73-3"/><path d="M12 9v4"/><path d="M12 17h.01"/>',
  example: '<circle cx="12" cy="12" r="10"/><path d="m9 12 2 2 4-4"/>',
  summary: '<path d="M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2 2 0 0 1 20 8v12a2 2 0 0 1-2 2z"/><path d="M14 2v5a1 1 0 0 0 1 1h5"/><path d="M10 9H8"/><path d="M16 13H8"/><path d="M16 17H8"/>',
  outline: '<path d="M3 5h.01"/><path d="M3 12h.01"/><path d="M3 19h.01"/><path d="M8 5h13"/><path d="M8 12h13"/><path d="M8 19h13"/>',
  info: '<circle cx="12" cy="12" r="10"/><path d="M12 16v-4"/><path d="M12 8h.01"/>',
}

const renderSvgIcon = (paths: string, size = 20) =>
  `<svg viewBox="0 0 24 24" width="${size}" height="${size}" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${paths}</svg>`

const CHEVRON_SVG = renderSvgIcon('<path d="m6 9 6 6 6-6"/>', 16)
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
  imageMetadata,
  isFirstImage,
}: {
  segment: MarkdownSegment
  renderMarkdown: (markdown: string) => Promise<string>
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
  isFirstImage: boolean
}): Promise<string> => {
  switch (segment.type) {
    case "markdown":
      return renderMarkdown(segment.content)

    case "toggle": {
      const innerHtml = segment.content ? await renderMarkdown(segment.content) : ""
      const title = escapeHtmlText(segment.title || translations.ko.markdownToggleLabel)
      return `<details class="aq-toggle"><summary><span class="aq-toggle__caret" aria-hidden="true">${CHEVRON_SVG}</span><span class="aq-toggle__title">${title}</span></summary>${innerHtml ? `<div class="aq-toggle__body">${innerHtml}</div>` : ""}</details>`
    }

    case "callout": {
      const innerHtml = segment.content ? await renderMarkdown(segment.content) : ""
      const iconSvg = renderSvgIcon(CALLOUT_ICON_PATHS[segment.kind], 20)
      if (segment.foldable) {
        const title = escapeHtmlText(segment.title || CALLOUT_TITLES_KO[segment.kind])
        const openAttr = segment.defaultCollapsed ? "" : " open"
        return `<details class="aq-callout aq-callout-box aq-admonition aq-admonition-${segment.kind}" data-callout="${segment.kind}" data-callout-foldable="true"${openAttr}><summary class="aq-callout-head aq-callout-header"><div role="none" class="aq-callout-rail"></div><span class="aq-callout-emoji" aria-hidden="true">${iconSvg}</span><strong class="aq-callout-title">${title}</strong><span class="aq-callout-fold-chevron" aria-hidden="true">${CHEVRON_SVG}</span></summary>${innerHtml ? `<div class="aq-callout-box-text aq-callout-body aq-callout-content">${innerHtml}</div>` : ""}</details>`
      }
      const titleText =
        segment.title || (segment.kind === "summary" ? translations.ko.calloutTitleSummary : "")
      const hasTitle = Boolean(titleText)
      return `<div class="aq-callout aq-callout-box aq-admonition aq-admonition-${segment.kind}" data-callout="${segment.kind}" data-has-title="${hasTitle ? "true" : "false"}"><div role="none" class="aq-callout-rail"></div><span class="aq-callout-emoji" aria-hidden="true">${iconSvg}</span><div class="aq-callout-box-text">${hasTitle ? `<div class="aq-callout-head" data-has-title="true"><strong class="aq-callout-title">${escapeHtmlText(titleText)}</strong></div>` : ""}${innerHtml}</div></div>`
    }

    case "bookmark": {
      const safeUrl = normalizeSafeMarkdownUrl(segment.url || "")
      const providerLabel =
        segment.provider || segment.siteName || (safeUrl ? inferLinkProvider(safeUrl) : "")
      const rawThumb = segment.thumbnailUrl || ""
      const thumbSrc =
        normalizePublicPostImageUrl(rawThumb) || normalizePublicExternalThumbnailUrl(rawThumb)
      const inner = [
        `<div class="aq-link-card-copy">`,
        `<div class="aq-link-card-meta"><span class="aq-link-card-favicon" aria-hidden="true">${GLOBE_SVG}</span>`,
        providerLabel ? `<small>${escapeHtmlText(providerLabel)}</small>` : "",
        safeUrl ? `<span class="aq-card-external-icon" aria-hidden="true">${ARROW_UP_RIGHT_SVG}</span>` : "",
        `</div>`,
        `<strong>${escapeHtmlText(segment.title || safeUrl || translations.ko.markdownBookmarkLabel)}</strong>`,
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
      const frameOrFallback = previewUrl
        ? `<div class="aq-embed-frame"><iframe src="${escapeHtmlAttr(previewUrl)}" title="${escapeHtmlAttr(title)}" loading="lazy" sandbox="allow-scripts allow-same-origin allow-popups allow-presentation" allowfullscreen></iframe></div>`
        : `<div class="aq-embed-fallback"><p>${escapeHtmlText(translations.ko.markdownEmbedFallback)}</p></div>`
      return `<div class="aq-embed-card"${safeUrl ? "" : ' data-disabled="true"'}><div class="aq-embed-header"><div class="aq-embed-copy">${providerLabel ? `<small>${escapeHtmlText(providerLabel)}</small>` : ""}<strong>${escapeHtmlText(title)}</strong></div>${safeUrl ? `<a href="${escapeHtmlAttr(safeUrl)}" target="_blank" rel="noopener noreferrer"><span>${escapeHtmlText(translations.ko.markdownEmbedOpenSource)}</span>${ARROW_UP_RIGHT_SVG}</a>` : ""}</div>${frameOrFallback}${segment.caption ? `<p class="aq-embed-caption">${escapeHtmlText(segment.caption)}</p>` : ""}</div>`
    }

    case "file": {
      const safeUrl = normalizeSafeMarkdownUrl(segment.url || "")
      const meta = [segment.mimeType || "", formatReadableFileSize(segment.sizeBytes)]
        .filter(Boolean)
        .join(" · ")
      const body = `<div class="aq-file-card-main"><span class="aq-file-card-icon" aria-hidden="true">${FILE_DOWN_SVG}</span><div class="aq-link-card-copy">${meta ? `<small>${escapeHtmlText(meta)}</small>` : ""}<strong>${escapeHtmlText(segment.name || translations.ko.markdownAttachmentLabel)}</strong>${safeUrl ? `<span>${escapeHtmlText(safeUrl)}</span>` : ""}</div></div>${safeUrl ? `<span class="aq-card-external-icon" aria-hidden="true">${ARROW_UP_RIGHT_SVG}</span>` : ""}`
      const desc = segment.description ? `<p>${escapeHtmlText(segment.description)}</p>` : ""
      if (!safeUrl) {
        return `<div class="aq-file-card" data-disabled="true" aria-disabled="true"><div class="aq-file-card__body">${body}</div>${desc}</div>`
      }
      return `<div class="aq-file-card"><a href="${escapeHtmlAttr(safeUrl)}" target="_blank" rel="noopener noreferrer">${body}</a>${desc}</div>`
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
        return `<span class="aq-image-blocked" role="img" aria-label="${escapeHtmlAttr(alt || translations.ko.markdownBlockedImage)}">${escapeHtmlText(alt || translations.ko.markdownBlockedImage)}</span>`
      }
      const meta = resolveStaticRenderedImageMeta(safeSrc, imageMetadata)
      const width = segment.widthPx ?? meta?.width
      const height = segment.heightPx ?? meta?.height
      const alignAttr = segment.align ? ` data-align="${escapeHtmlAttr(segment.align)}"` : ""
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
      return `<figure class="aq-image-figure"${alignAttr}><img ${imgAttrs} />${alt ? `<figcaption>${escapeHtmlText(alt)}</figcaption>` : ""}</figure>`
    }

    default: {
      const _exhaustive: never = segment
      return _exhaustive
    }
  }
}
