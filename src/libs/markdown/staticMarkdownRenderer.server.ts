/**
 * Build-time Markdown -> Trusted Static HTML renderer for `/posts/[id]` `getStaticProps`.
 * Pre-renders GFM, custom directives (callout/toggle/bookmark/embed/file), inline colors,
 * highlights, wikilinks, footnotes, KaTeX math, Shiki syntax highlighting, and pre-rendered
 * Mermaid SVGs so the client only loads lightweight DOM enhancers.
 *
 * References:
 * - shikijs/shiki (MIT)
 * - rehype-pretty/rehype-pretty-code (MIT)
 * - shuding/nextra (MIT, packages/nextra/src/server/rehype-plugins/rehype.ts)
 */
import rehypeKatex from "rehype-katex"
import rehypeStringify from "rehype-stringify"
import remarkGfm from "remark-gfm"
import remarkMath from "remark-math"
import remarkParse from "remark-parse"
import remarkRehype from "remark-rehype"
import { unified } from "unified"
import { translations } from "src/libs/language/translations"
import { extractCodeBlockTitle } from "./codeBlockMetaScanner"
import {
  createProtectedInlineSentinels,
  escapeNonPandocSingleDollars,
  hasValidMarkdownMath,
  protectEscapedInlineSyntax,
  remarkRestoreProtectedInlineTokens,
} from "./inlineMathGuardModel"
import { createMarkdownHeadingSlugAllocator } from "./markdownDocumentInsights"
import { normalizePublicPostImageUrl } from "./postImageUrlPolicy"
import { resolveMarkdownRenderModel } from "./rendering"
import { extractCodeHighlightSpec } from "./renderingCodeModel"
import { normalizeSafeMarkdownUrl } from "./safeMarkdownUrl"
import {
  INLINE_SOFT_BREAK_PARENT_TAGS,
  resolveSiblingDoubleBraceColors,
  transformStaticInlineTextPatterns,
  type StaticHastNode,
} from "./staticMarkdownInline.server"
import {
  renderStaticSegmentToHtml,
  resolveStaticRenderedImageMeta,
} from "./staticMarkdownSegments.server"
import {
  escapeHtmlAttr,
  renderCodeBlockWithShiki,
  renderMermaidBlockHtml,
} from "./staticMarkdownShiki.server"
import type { PostRenderedImageMetadata } from "src/types"

const extractHastText = (node: StaticHastNode): string => {
  if (node.type === "text" && typeof node.value === "string") return node.value
  if (!Array.isArray(node.children)) return ""
  return node.children.map(extractHastText).join("")
}

const readClassList = (properties?: Record<string, unknown>): string[] => {
  const raw = properties?.className
  if (Array.isArray(raw)) return raw.map(String)
  if (typeof raw === "string") return raw.split(/\s+/).filter(Boolean)
  return []
}

const renderMarkdownChunkToHtml = async ({
  markdown,
  headingAllocator,
  internalLinkTargets,
  imageMetadata,
  footnoteMarker,
  footnotes,
  sentinels,
}: {
  markdown: string
  headingAllocator: ReturnType<typeof createMarkdownHeadingSlugAllocator>
  internalLinkTargets?: Readonly<Record<string, string>>
  imageMetadata?: Readonly<Record<string, PostRenderedImageMetadata>>
  footnoteMarker: string
  footnotes: readonly Readonly<{
    identifier: string
    number: number
    content: string
    targetId: string
    referenceIds: readonly string[]
  }>[]
  sentinels: ReturnType<typeof createProtectedInlineSentinels>
}): Promise<string> => {
  if (!markdown.trim()) return ""

  const hasMath = hasValidMarkdownMath(markdown)
  const protectedState = protectEscapedInlineSyntax(
    hasMath ? escapeNonPandocSingleDollars(markdown) : markdown,
    sentinels
  )

  const preBlockPlaceholders: Array<{ token: string; html: string }> = []
  const footnoteByNumber = new Map(footnotes.map((fn) => [fn.number, fn]))

  const rehypeEnhanceStaticPost = () => async (tree: StaticHastNode) => {
    const walk = async (node: StaticHastNode, inCodeOrPre: boolean): Promise<void> => {
      if (!Array.isArray(node.children)) return
      const parentTag = node.type === "element" ? (node.tagName || "").toLowerCase() : ""
      const allowSoftBreaks = !inCodeOrPre && INLINE_SOFT_BREAK_PARENT_TAGS.has(parentTag)

      const nextChildren: StaticHastNode[] = []
      for (const child of node.children) {
        if (child.type === "text" && typeof child.value === "string" && !inCodeOrPre) {
          const textVal = child.value
          const childAllowSoftBreaks = allowSoftBreaks && textVal.trim().length > 0
          if (footnoteMarker && textVal.includes(footnoteMarker)) {
            const parts = textVal.split(
              new RegExp(`(${footnoteMarker.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\d+\\uE002)`, "g")
            )
            for (const part of parts) {
              if (!part) continue
              if (part.startsWith(footnoteMarker) && part.endsWith("\uE002")) {
                const idxNum = Number.parseInt(part.slice(footnoteMarker.length, -1), 10)
                const fn = footnoteByNumber.get(idxNum)
                if (fn) {
                  const refId = fn.referenceIds[0] || `fnref-${fn.number}`
                  nextChildren.push({
                    type: "element",
                    tagName: "sup",
                    properties: { className: ["aq-footnote-ref"], id: refId },
                    children: [
                      {
                        type: "element",
                        tagName: "a",
                        properties: { href: `#${fn.targetId}`, "aria-label": `각주 ${fn.number}` },
                        children: [{ type: "text", value: `[${fn.number}]` }],
                      },
                    ],
                  })
                  continue
                }
              }
              nextChildren.push(
                ...transformStaticInlineTextPatterns(part, internalLinkTargets, childAllowSoftBreaks)
              )
            }
            continue
          }
          nextChildren.push(
            ...transformStaticInlineTextPatterns(textVal, internalLinkTargets, childAllowSoftBreaks)
          )
          continue
        }

        if (child.type === "element") {
          const tag = child.tagName || ""

          if (tag === "h1" || tag === "h2" || tag === "h3" || tag === "h4") {
            await walk(child, false)
            const headingText = extractHastText(child).trim()
            const existingId = typeof child.properties?.id === "string" ? child.properties.id : undefined
            const allocatedId = headingAllocator.allocate(headingText || "section", existingId)
            child.properties = {
              ...(child.properties ?? {}),
              id: allocatedId,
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
                  "aria-label": translations.ko.headingCopyAnchorAria,
                  title: translations.ko.headingCopyAnchorAria,
                },
                children: [{ type: "text", value: "#" }],
              },
            ]
            nextChildren.push(child)
            continue
          }

          if (tag === "pre") {
            const codeChild = child.children?.find(
              (sub) => sub.type === "element" && sub.tagName === "code"
            )
            if (codeChild) {
              const classes = readClassList(codeChild.properties)
              const langClass = classes.find((c) => c.startsWith("language-")) || ""
              const rawLanguage = langClass ? langClass.slice("language-".length) : ""
              const rawSource = extractHastText(codeChild)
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
                  html: renderMermaidBlockHtml(rawSource),
                })
              } else {
                const title = extractCodeBlockTitle(meta) || ""
                const highlightSpec = extractCodeHighlightSpec(meta) || ""
                const shikiHtml = await renderCodeBlockWithShiki({
                  rawSource,
                  rawLanguage,
                  title,
                  highlightSpec,
                })
                preBlockPlaceholders.push({ token, html: shikiHtml })
              }
              nextChildren.push({ type: "text", value: token })
              continue
            }
          }

          if (tag === "a") {
            await walk(child, false)
            const rawHref = typeof child.properties?.href === "string" ? child.properties.href : ""
            const safeHref = normalizeSafeMarkdownUrl(rawHref)
            if (!safeHref) {
              nextChildren.push({
                type: "element",
                tagName: "span",
                properties: { className: ["aq-invalid-link"] },
                children: child.children ?? [],
              })
              continue
            }
            const isExternal = /^https?:\/\//i.test(safeHref)
            const isInternalPost = safeHref.startsWith("/posts/")
            child.properties = {
              ...(child.properties ?? {}),
              href: safeHref,
              ...(isExternal ? { target: "_blank", rel: "noopener noreferrer" } : {}),
              ...(isInternalPost ? { "data-internal-link": "true" } : {}),
            }
            nextChildren.push(child)
            continue
          }

          if (tag === "img") {
            const rawSrc = typeof child.properties?.src === "string" ? child.properties.src : ""
            const safeSrc = normalizePublicPostImageUrl(rawSrc)
            const alt = typeof child.properties?.alt === "string" ? child.properties.alt : ""
            if (!safeSrc) {
              nextChildren.push({
                type: "element",
                tagName: "span",
                properties: {
                  className: ["aq-image-blocked"],
                  role: "img",
                  "aria-label": alt || translations.ko.markdownBlockedImage,
                },
                children: [{ type: "text", value: alt || translations.ko.markdownBlockedImage }],
              })
              continue
            }
            const meta = resolveStaticRenderedImageMeta(safeSrc, imageMetadata)
            child.properties = {
              ...(child.properties ?? {}),
              src: safeSrc,
              alt,
              loading: "lazy",
              decoding: "async",
              ...(meta?.width && meta?.height ? { width: meta.width, height: meta.height } : {}),
              ...(meta?.blurDataUrl
                ? {
                    style: `background-image:url("${meta.blurDataUrl}");background-size:cover;background-position:center`,
                  }
                : {}),
            }
            nextChildren.push(child)
            continue
          }

          if (tag === "table") {
            await walk(child, false)
            nextChildren.push({
              type: "element",
              tagName: "div",
              properties: {
                className: ["aq-table-scroll"],
                tabIndex: 0,
                role: "region",
                "aria-label": translations.ko.markdownTableScrollAria,
              },
              children: [child],
            })
            continue
          }

          await walk(child, inCodeOrPre || tag === "code" || tag === "pre")
        }

        nextChildren.push(child)
      }

      node.children = inCodeOrPre
        ? nextChildren
        : resolveSiblingDoubleBraceColors(nextChildren)
    }

    await walk(tree, false)
  }

  const processor = unified().use(remarkParse).use(remarkGfm)
  if (hasMath) processor.use(remarkMath)
  if (protectedState.tokens.length > 0) {
    processor.use(remarkRestoreProtectedInlineTokens as never, protectedState as never)
  }
  processor.use(remarkRehype, { allowDangerousHtml: false })
  if (hasMath) processor.use(rehypeKatex)
  processor.use(rehypeEnhanceStaticPost as never)
  processor.use(rehypeStringify, { allowDangerousHtml: false })

  let html = String(await processor.process(protectedState.markdown))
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

  const renderMarkdown = (chunk: string) =>
    renderMarkdownChunkToHtml({
      markdown: chunk,
      headingAllocator,
      internalLinkTargets,
      imageMetadata,
      footnoteMarker: model.footnoteMarker,
      footnotes: model.footnotes,
      sentinels,
    })

  let imageCount = 0
  const htmlParts: string[] = []
  for (const segment of model.segments) {
    const isFirstImage = segment.type === "image" && imageCount === 0
    if (segment.type === "image") imageCount += 1
    const part = await renderStaticSegmentToHtml({
      segment,
      renderMarkdown,
      imageMetadata,
      isFirstImage,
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
        footnotes: [],
        sentinels,
      })
      const backRefId = fn.referenceIds[0] || `fnref-${fn.number}`
      footnoteItems.push(
        `<li id="${escapeHtmlAttr(fn.targetId)}">${fnHtml} <a class="aq-footnote-backref" href="#${escapeHtmlAttr(backRefId)}" aria-label="본문으로 돌아가기">↩</a></li>`
      )
    }
    htmlParts.push(`<section class="aq-footnotes" aria-label="각주"><ol>${footnoteItems.join("")}</ol></section>`)
  }

  return htmlParts.join("\n")
}
