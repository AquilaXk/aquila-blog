/**
 * Build-time Markdown -> Trusted Static HTML renderer for `/posts/[id]` `getStaticProps`.
 * Pre-renders GFM, custom directives (callout/toggle/bookmark/embed/file), inline colors,
 * highlights, wikilinks, footnotes, KaTeX math, Shiki syntax highlighting, and pre-rendered
 * Mermaid SVGs so the client only loads lightweight DOM enhancers.
 */
import rehypeKatex from "rehype-katex"
import rehypeStringify from "rehype-stringify"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import remarkParse from "remark-parse"
import remarkRehype from "remark-rehype"
import { unified } from "unified"
import {
  hasPotentialCustomSegments,
  parseCommonMarkBlockRanges,
} from "./commonMarkCodeBlockRanges"
import {
  createProtectedInlineSentinels,
  escapeNonPandocSingleDollars,
  hasValidMarkdownMath,
  protectEscapedInlineSyntax,
} from "./inlineMathGuardModel"
import { remarkRestoreProtectedInlineTokensFromVFile } from "./inlineMathGuardRestore"
import {
  createMarkdownDocumentInsights,
  createMarkdownHeadingSlugAllocator,
} from "./markdownDocumentInsights"
import { translations } from "src/libs/language/translations"
import { parseMarkdownSegments, resolveMarkdownRenderModel } from "./rendering"
import {
  filterTrustedPostImageHtml,
  normalizeContentHtmlForMermaid,
} from "./renderingHtmlModel"
import {
  rehypeEnhanceStaticPostFromVFile,
  remarkConvertSafeBrHtmlToBreak,
  type StaticPostRehypeOptions,
} from "./staticMarkdownRehypeHelpers.server"
import { renderStaticSegmentToHtml } from "./staticMarkdownSegments.server"
import { escapeHtmlAttr } from "./staticMarkdownShiki.server"
import {
  createPostStaticAssetCollector,
  type PostStaticAssetCollector,
} from "./staticSvgSprite.server"
import type { MarkdownTableLayout } from "./tableMetadata"
import type { PostRenderedImageMetadata } from "src/types"

// 임의·조정 가능 값: 중첩 토글·콜아웃 재귀 분할의 스택 안전 상한(Fail-Closed).
const MAX_NESTED_SEGMENT_DEPTH = 4

const FROZEN_STATIC_MARKDOWN_PROCESSOR = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkRestoreProtectedInlineTokensFromVFile)
  .use(remarkConvertSafeBrHtmlToBreak)
  .use(remarkRehype, { allowDangerousHtml: false })
  .use(rehypeEnhanceStaticPostFromVFile)
  .use(rehypeStringify, { allowDangerousHtml: false })
  .freeze()

const FROZEN_STATIC_MATH_MARKDOWN_PROCESSOR = unified()
  .use(remarkParse)
  .use(remarkGfm)
  .use(remarkMath)
  .use(remarkRestoreProtectedInlineTokensFromVFile)
  .use(remarkConvertSafeBrHtmlToBreak)
  .use(remarkRehype, { allowDangerousHtml: false })
  .use(rehypeKatex)
  .use(rehypeEnhanceStaticPostFromVFile)
  .use(rehypeStringify, { allowDangerousHtml: false })
  .freeze()

const renderMarkdownChunkToHtml = async ({
  markdown,
  headingAllocator,
  internalLinkTargets,
  imageMetadata,
  footnoteMarker,
  sentinels,
  tableLayouts,
  tableIndexRef,
  assetCollector,
}: {
  markdown: string
  headingAllocator: ReturnType<typeof createMarkdownHeadingSlugAllocator>
  internalLinkTargets?: Readonly<Record<string, string>>
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
  footnoteMarker: string
  sentinels: ReturnType<typeof createProtectedInlineSentinels>
  tableLayouts?: ReadonlyArray<MarkdownTableLayout | null>
  tableIndexRef?: { current: number }
  assetCollector?: PostStaticAssetCollector
}): Promise<string> => {
  if (!markdown.trim()) return ""

  const hasMath = hasValidMarkdownMath(markdown)
  const protectedState = protectEscapedInlineSyntax(
    hasMath ? escapeNonPandocSingleDollars(markdown) : markdown,
    sentinels
  )

  const preBlockPlaceholders: Array<{ token: string; html: string }> = []
  const footnoteMarkerPrefix = footnoteMarker ? `${footnoteMarker}:` : ""

  const rehypeOptions: StaticPostRehypeOptions = {
    headingAllocator,
    internalLinkTargets,
    imageMetadata,
    footnoteMarkerPrefix,
    sentinels,
    protectedMarkdown: protectedState.markdown,
    tableLayouts,
    tableIndexRef,
    preBlockPlaceholders,
    assetCollector,
  }

  const processor = hasMath
    ? FROZEN_STATIC_MATH_MARKDOWN_PROCESSOR
    : FROZEN_STATIC_MARKDOWN_PROCESSOR

  let html = String(
    await processor.process({
      value: protectedState.markdown,
      data: {
        protectedState,
        rehypeOptions,
      },
    })
  )
  for (const item of preBlockPlaceholders) {
    html = html.replace(item.token, () => item.html)
  }
  return html
}

export const renderStaticPostMarkdownToHtml = async ({
  content,
  internalLinkTargets,
  imageMetadata,
}: {
  content: string
  internalLinkTargets?: Readonly<Record<string, string>>
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
}): Promise<string> => {
  if (!content.trim()) return ""
  const model = resolveMarkdownRenderModel({ content })
  const headingAllocator = createMarkdownHeadingSlugAllocator()
  const baseSentinels = createProtectedInlineSentinels(`${content}\n${model.normalizedContent}`)
  const sentinels = internalLinkTargets
    ? { ...baseSentinels, internalLinkTargets }
    : baseSentinels

  const tableIndexRef = { current: 0 }
  const assetCollector = createPostStaticAssetCollector()

  const renderMarkdown = (chunk: string) =>
    renderMarkdownChunkToHtml({
      markdown: chunk,
      headingAllocator,
      internalLinkTargets,
      imageMetadata,
      footnoteMarker: model.footnoteMarker,
      sentinels,
      tableLayouts: model.tableLayouts,
      tableIndexRef,
      assetCollector,
    })

  const renderNestedSegments = async (chunk: string, depth: number): Promise<string> => {
    if (!chunk.trim()) return ""
    if (depth >= MAX_NESTED_SEGMENT_DEPTH || !hasPotentialCustomSegments(chunk)) {
      return renderMarkdown(chunk)
    }
    const nestedSegments = parseMarkdownSegments(chunk)
    if (nestedSegments.length === 1 && nestedSegments[0]!.type === "markdown") {
      return renderMarkdown(nestedSegments[0]!.content)
    }
    const nestedParts: string[] = []
    for (const nested of nestedSegments) {
      const part = await renderStaticSegmentToHtml({
        segment: nested,
        renderMarkdown,
        renderNestedMarkdown: (inner) => renderNestedSegments(inner, depth + 1),
        imageMetadata,
        isFirstImage: false,
        assetCollector,
      })
      if (part) nestedParts.push(part)
    }
    return nestedParts.join("\n")
  }

  let imageCount = 0
  const htmlParts: string[] = []
  for (const segment of model.segments) {
    const isFirstImage = segment.type === "image" && imageCount === 0
    if (segment.type === "image") imageCount += 1
    const part = await renderStaticSegmentToHtml({
      segment,
      renderMarkdown,
      renderNestedMarkdown: (inner) => renderNestedSegments(inner, 1),
      imageMetadata,
      isFirstImage,
      assetCollector,
    })
    if (part) htmlParts.push(part)
  }

  if (model.footnotes.length > 0) {
    const footnoteItems: string[] = []
    for (const fn of model.footnotes) {
      const fnHtml = await renderMarkdownChunkToHtml({
        markdown: fn.content,
        headingAllocator,
        internalLinkTargets,
        imageMetadata,
        footnoteMarker: "",
        sentinels,
        assetCollector,
      })
      const refIds = fn.referenceIds.length > 0 ? fn.referenceIds : [`fnref-${fn.number}`]
      const backrefsHtml = refIds
        .map((refId, idx) => {
          const suffix = refIds.length > 1 ? `<sup>${idx + 1}</sup>` : ""
          const ariaLabel = refIds.length > 1 ? `본문으로 돌아가기 (${idx + 1})` : "본문으로 돌아가기"
          const argAttr = refIds.length > 1 ? ` data-i18n-arg="${idx + 1}"` : ""
          return `<a class="aq-footnote-backref" data-footnote-backref="true" data-i18n-key="markdownFootnoteBackrefAria"${argAttr} href="#${escapeHtmlAttr(refId)}" aria-label="${escapeHtmlAttr(ariaLabel)}">↩${suffix}</a>`
        })
        .join(" ")
      footnoteItems.push(
        `<li id="${escapeHtmlAttr(fn.targetId)}">${fnHtml} ${backrefsHtml}</li>`
      )
    }
    htmlParts.push(
      `<section class="aq-footnotes" aria-labelledby="aq-footnotes-heading"><h2 id="aq-footnotes-heading" data-i18n-key="markdownFootnotesHeading">각주</h2><ol>${footnoteItems.join("")}</ol></section>`
    )
  }

  const assetPrefix = assetCollector.buildPrefixHtml()
  if (assetPrefix) {
    htmlParts.unshift(assetPrefix)
  }

  return htmlParts.join("\n")
}

export type CachedStaticPostRenderArtifacts = {
  headings: ReturnType<typeof createMarkdownDocumentInsights>["headings"]
  readingMinutes: number
  prerenderedHtml: string
}

const cachedPostRenderArtifacts = new Map<string, Promise<CachedStaticPostRenderArtifacts>>()

/**
 * Memoizes markdown insights and pre-rendered HTML per post ID across canonical slug,
 * legacyId, and legacyId-slug static routes during a single build process.
 */
export const getOrRenderCachedStaticPostArtifacts = ({
  postId,
  content,
  internalLinkTargets,
  imageMetadata,
}: {
  postId: string
  content: string
  internalLinkTargets?: Readonly<Record<string, string>>
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
}): Promise<CachedStaticPostRenderArtifacts> => {
  const shouldCache = process.env.NODE_ENV !== "development"
  if (shouldCache) {
    const cached = cachedPostRenderArtifacts.get(postId)
    if (cached) return cached
  }

  const task = (async (): Promise<CachedStaticPostRenderArtifacts> => {
    const blockRanges = content.includes("$$") ? parseCommonMarkBlockRanges(content) : null
    const insights = createMarkdownDocumentInsights(content, { blockRanges })
    const rawPrerenderedHtml = await renderStaticPostMarkdownToHtml({
      content,
      internalLinkTargets,
      imageMetadata,
    })
    const prerenderedHtml = rawPrerenderedHtml
      ? filterTrustedPostImageHtml(
          normalizeContentHtmlForMermaid(rawPrerenderedHtml.trim()),
          translations.ko.markdownBlockedImage
        )
      : ""
    return {
      headings: insights.headings,
      readingMinutes: insights.readingMinutes,
      prerenderedHtml,
    }
  })()

  if (shouldCache) {
    cachedPostRenderArtifacts.set(postId, task)
    task.catch(() => {
      if (cachedPostRenderArtifacts.get(postId) === task) {
        cachedPostRenderArtifacts.delete(postId)
      }
    })
  }
  return task
}
