/**
 * Internal wikilink resolution, bidirectional backlinks graph, and link preview metadata.
 */
import { findWikilinkSpans } from "./inlineTokenScanners"
import { slugifyMarkdownHeading } from "./markdownHeadingSlug"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import { isValidCanonicalPostSlug, isValidPublicPostId } from "src/libs/utils/postSlugPolicy"

export type InternalLinkCatalogPost = {
  id: string
  slug?: string
  title: string
  summary?: string
  publishedAt?: string | null
  createdAt?: string | null
  readingMinutes?: number | null
  tags?: string[]
  legacyId?: number | null
  content?: string
}

export type BacklinkItem = {
  id: string
  slug: string
  title: string
  summary: string
  publishedAt: string
  excerpt: string
}

export type InternalLinkPreviewItem = {
  id: string
  slug: string
  title: string
  summary: string
  publishedAt: string
  readingMinutes: number | null
  tags: string[]
}

const isValidResolvedCanonicalPostPath = (matchedPath: string): boolean => {
  if (!matchedPath.startsWith("/posts/")) return false
  const rawSegment = matchedPath.slice("/posts/".length)
  if (!rawSegment || rawSegment.includes("/") || rawSegment.includes("?") || rawSegment.includes("#")) {
    return false
  }
  if (rawSegment.includes("..") || rawSegment.includes("\\")) return false
  let decoded: string
  try {
    decoded = decodeURIComponent(rawSegment)
  } catch {
    return false
  }
  if (!decoded || decoded.endsWith(".md")) return false
  for (let i = 0; i < decoded.length; i += 1) {
    const code = decoded.charCodeAt(i)
    if (code < 0x20 || code === 0x7f) return false
  }
  return isValidPublicPostId(decoded) || isValidCanonicalPostSlug(decoded.normalize("NFC"))
}

export const normalizeWikilinkLookupKey = (rawTarget: string): string =>
  rawTarget.trim().replace(/\s+/g, " ").toLowerCase()

export const splitWikilinkTargetAndAnchor = (
  rawTarget: string
): {
  baseTarget: string
  anchorSlug: string
} => {
  const hashIndex = rawTarget.indexOf("#")
  if (hashIndex < 0) {
    return { baseTarget: rawTarget.trim(), anchorSlug: "" }
  }
  const baseTarget = rawTarget.slice(0, hashIndex).trim()
  const rawAnchor = rawTarget.slice(hashIndex + 1).trim()
  return {
    baseTarget,
    anchorSlug: rawAnchor ? slugifyMarkdownHeading(rawAnchor) : "",
  }
}

const assignResolvedTarget = (
  resolved: Record<string, string>,
  key: string,
  href: string
) => {
  if (!key || Object.hasOwn(resolved, key)) return
  if (key === "__proto__") {
    Object.defineProperty(resolved, key, {
      value: href,
      enumerable: true,
      writable: true,
      configurable: true,
    })
    return
  }
  resolved[key] = href
}

export const buildPostInternalLinkTargets = (
  markdown: string,
  catalogPosts: readonly { id?: string | number; title: string; slug?: string }[]
): Record<string, string> => {
  if (!markdown || !markdown.includes("[[") || catalogPosts.length === 0) return {}
  const spans = findWikilinkSpans(markdown)
  if (spans.length === 0) return {}

  const neededKeys = new Set<string>()
  for (const span of spans) {
    const { baseTarget } = splitWikilinkTargetAndAnchor(span.rawTarget)
    if (!baseTarget || baseTarget.startsWith("/") || /^https?:\/\//i.test(baseTarget)) continue
    neededKeys.add(normalizeWikilinkLookupKey(baseTarget))
  }
  if (neededKeys.size === 0) return {}

  const resolved: Record<string, string> = {}
  for (const post of catalogPosts) {
    const postId = String(post.id ?? "").trim()
    const rawSlug = typeof post.slug === "string" ? post.slug.trim().normalize("NFC") : ""
    const postSlug = rawSlug && isValidCanonicalPostSlug(rawSlug) ? rawSlug : ""
    if (!/^[1-9]\d*$/.test(postId) && !postSlug) continue
    const href = toCanonicalPostPath(postId, postSlug)
    const titleKey = normalizeWikilinkLookupKey(post.title || "")
    if (titleKey && neededKeys.has(titleKey)) {
      assignResolvedTarget(resolved, titleKey, href)
    }
    const slugKey = postSlug ? normalizeWikilinkLookupKey(postSlug) : ""
    if (slugKey && neededKeys.has(slugKey)) {
      assignResolvedTarget(resolved, slugKey, href)
    }
    if (postId && neededKeys.has(postId)) {
      assignResolvedTarget(resolved, postId, href)
    }
  }
  return resolved
}

export const resolveInternalWikilinkHref = (
  rawTarget: string,
  fallbackHref: string,
  internalLinkTargets?: Readonly<Record<string, string>>
): { href: string; isResolvedPost: boolean } => {
  if (!internalLinkTargets) return { href: fallbackHref, isResolvedPost: false }
  const trimmed = rawTarget.trim()
  if (!trimmed || trimmed.startsWith("#") || trimmed.startsWith("/") || /^https?:\/\//i.test(trimmed)) {
    return { href: fallbackHref, isResolvedPost: false }
  }
  const { baseTarget, anchorSlug } = splitWikilinkTargetAndAnchor(trimmed)
  if (!baseTarget) return { href: fallbackHref, isResolvedPost: false }
  const normalizedKey = normalizeWikilinkLookupKey(baseTarget)
  if (!Object.hasOwn(internalLinkTargets, normalizedKey)) {
    return { href: fallbackHref, isResolvedPost: false }
  }
  const matchedPath = internalLinkTargets[normalizedKey]
  if (typeof matchedPath !== "string" || !isValidResolvedCanonicalPostPath(matchedPath)) {
    return { href: fallbackHref, isResolvedPost: false }
  }
  return {
    href: anchorSlug ? `${matchedPath}#${encodeURIComponent(anchorSlug)}` : matchedPath,
    isResolvedPost: true,
  }
}

const extractLinkContextExcerpt = (markdown: string, offset: number): string => {
  const start = Math.max(0, offset - 64)
  const end = Math.min(markdown.length, offset + 96)
  const raw = markdown
    .slice(start, end)
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target: string, alias?: string) => (alias || target).trim())
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/[#>*_`~]/g, " ")
    .replace(/\s+/g, " ")
    .trim()
  const prefix = start > 0 ? "…" : ""
  const suffix = end < markdown.length ? "…" : ""
  return raw ? `${prefix}${raw}${suffix}` : ""
}

export type InternalLinkCatalogIndex = {
  byKey: Map<string, InternalLinkCatalogPost>
  byCanonicalPath: Map<string, InternalLinkCatalogPost>
}

export const buildInternalLinkCatalogIndex = (
  catalogPosts: readonly InternalLinkCatalogPost[]
): InternalLinkCatalogIndex => {
  const byKey = new Map<string, InternalLinkCatalogPost>()
  const byCanonicalPath = new Map<string, InternalLinkCatalogPost>()

  for (const post of catalogPosts) {
    const postId = String(post.id ?? "").trim()
    const slug = (post.slug ?? "").trim().normalize("NFC")
    const canonicalPath = toCanonicalPostPath(postId, slug)
    byCanonicalPath.set(canonicalPath, post)

    const keys = [
      normalizeWikilinkLookupKey(post.title || ""),
      slug ? normalizeWikilinkLookupKey(slug) : "",
      postId ? normalizeWikilinkLookupKey(postId) : "",
      post.legacyId ? String(post.legacyId) : "",
      post.legacyId && slug ? normalizeWikilinkLookupKey(`${post.legacyId}-${slug}`) : "",
    ]
    for (const key of keys) {
      if (key && !byKey.has(key)) {
        byKey.set(key, post)
      }
    }
  }

  return { byKey, byCanonicalPath }
}

const MARKDOWN_INTERNAL_POST_LINK_RE = /\[[^\]]*\]\((\/posts\/[^)\s#?]+)(?:[#?][^)\s]*)?\)/g

const safeDecodeUriComponent = (raw: string): string => {
  try {
    return decodeURIComponent(raw)
  } catch {
    return raw
  }
}

export const extractOutgoingInternalPostLinks = (
  markdown: string,
  catalogPosts: readonly InternalLinkCatalogPost[],
  prebuiltIndex?: InternalLinkCatalogIndex
): Array<{ targetPost: InternalLinkCatalogPost; canonicalPath: string; excerpt: string }> => {
  if (!markdown || catalogPosts.length === 0) return []
  const hasWiki = markdown.includes("[[")
  const hasPostPath = markdown.includes("/posts/")
  if (!hasWiki && !hasPostPath) return []

  const { byKey } = prebuiltIndex ?? buildInternalLinkCatalogIndex(catalogPosts)
  const seen = new Map<string, { targetPost: InternalLinkCatalogPost; canonicalPath: string; excerpt: string }>()

  if (hasWiki) {
    const spans = findWikilinkSpans(markdown)
    for (const span of spans) {
      const { baseTarget } = splitWikilinkTargetAndAnchor(span.rawTarget)
      if (!baseTarget || /^https?:\/\//i.test(baseTarget)) continue
      const lookupSegment = baseTarget.startsWith("/posts/")
        ? baseTarget.slice("/posts/".length)
        : baseTarget
      const decoded = safeDecodeUriComponent(lookupSegment)
      const matched = byKey.get(normalizeWikilinkLookupKey(decoded.normalize("NFC")))
      if (!matched) continue
      const canonicalPath = toCanonicalPostPath(matched.id, matched.slug)
      if (!seen.has(canonicalPath)) {
        seen.set(canonicalPath, {
          targetPost: matched,
          canonicalPath,
          excerpt: extractLinkContextExcerpt(markdown, span.from),
        })
      }
    }
  }

  if (hasPostPath) {
    MARKDOWN_INTERNAL_POST_LINK_RE.lastIndex = 0
    let match: RegExpExecArray | null
    while ((match = MARKDOWN_INTERNAL_POST_LINK_RE.exec(markdown)) !== null) {
      const rawPath = match[1] ?? ""
      const rawSeg = rawPath.slice("/posts/".length)
      const decoded = safeDecodeUriComponent(rawSeg)
      const matched = byKey.get(normalizeWikilinkLookupKey(decoded.normalize("NFC")))
      if (!matched) continue
      const canonicalPath = toCanonicalPostPath(matched.id, matched.slug)
      if (!seen.has(canonicalPath)) {
        seen.set(canonicalPath, {
          targetPost: matched,
          canonicalPath,
          excerpt: extractLinkContextExcerpt(markdown, match.index),
        })
      }
    }
  }

  return Array.from(seen.values())
}

export const buildBacklinksGraph = (
  allPosts: readonly InternalLinkCatalogPost[],
  prebuiltIndex?: InternalLinkCatalogIndex
): Map<string, BacklinkItem[]> => {
  const graph = new Map<string, BacklinkItem[]>()
  if (allPosts.length === 0) return graph
  const catalogIndex = prebuiltIndex ?? buildInternalLinkCatalogIndex(allPosts)

  for (const candidate of allPosts) {
    if (!candidate.content) continue
    const outgoing = extractOutgoingInternalPostLinks(candidate.content, allPosts, catalogIndex)
    for (const entry of outgoing) {
      if (entry.targetPost.id === candidate.id) continue
      let list = graph.get(entry.canonicalPath)
      if (!list) {
        list = []
        graph.set(entry.canonicalPath, list)
      }
      list.push({
        id: candidate.id,
        slug: candidate.slug ?? candidate.id,
        title: candidate.title,
        summary: candidate.summary ?? "",
        publishedAt: candidate.publishedAt || candidate.createdAt || "",
        excerpt: entry.excerpt,
      })
    }
  }

  return graph
}

export const buildBacklinksForPost = (
  targetPost: InternalLinkCatalogPost,
  allPosts: readonly InternalLinkCatalogPost[]
): BacklinkItem[] => {
  const targetCanonical = toCanonicalPostPath(targetPost.id, targetPost.slug)
  const catalogIndex = buildInternalLinkCatalogIndex(allPosts)
  const backlinks: BacklinkItem[] = []

  for (const candidate of allPosts) {
    if (candidate.id === targetPost.id || !candidate.content) continue
    const outgoing = extractOutgoingInternalPostLinks(candidate.content, allPosts, catalogIndex)
    const hit = outgoing.find((entry) => entry.canonicalPath === targetCanonical)
    if (!hit) continue
    backlinks.push({
      id: candidate.id,
      slug: candidate.slug ?? candidate.id,
      title: candidate.title,
      summary: candidate.summary ?? "",
      publishedAt: candidate.publishedAt || candidate.createdAt || "",
      excerpt: hit.excerpt,
    })
  }

  return backlinks
}

export const buildInternalLinkPreviewsForPost = (
  markdown: string,
  catalogPosts: readonly InternalLinkCatalogPost[],
  prebuiltIndex?: InternalLinkCatalogIndex
): Record<string, InternalLinkPreviewItem> => {
  const outgoing = extractOutgoingInternalPostLinks(markdown, catalogPosts, prebuiltIndex)
  const previews: Record<string, InternalLinkPreviewItem> = {}
  for (const entry of outgoing) {
    const post = entry.targetPost
    previews[entry.canonicalPath] = {
      id: post.id,
      slug: post.slug ?? post.id,
      title: post.title,
      summary: post.summary ?? "",
      publishedAt: post.publishedAt || post.createdAt || "",
      readingMinutes: post.readingMinutes ?? null,
      tags: Array.isArray(post.tags) ? post.tags.slice(0, 4) : [],
    }
  }
  return previews
}
