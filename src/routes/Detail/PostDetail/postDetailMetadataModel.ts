import { CONFIG } from "site.config"
import type { SiteLanguage } from "src/libs/language"
import { extractFirstPostContentImageUrl } from "src/libs/markdown/extractFirstContentImageUrl"
import {
  resolveMetadataImageUrl,
  resolveOpenGraphType,
  type MetaConfigProps,
} from "src/components/MetaConfig"
import { buildPostOgImagePath } from "src/libs/og/ogUrl"
import type { TPost } from "src/types"
import { normalizeSafeCanonicalUrl as normalizeExternalCanonicalUrl } from "src/libs/utils/canonicalUrl"
import { toCanonicalPostPath } from "src/libs/utils/postPath"

type JsonLdObject = Record<string, unknown>

const trimTrailingSlashes = (value: string): string => {
  let end = value.length
  while (end > 0 && value.codePointAt(end - 1) === 47) {
    end -= 1
  }
  return value.slice(0, end)
}

const SITE_TITLE = CONFIG.blog.title || "AquilaLog"
const SITE_URL = trimTrailingSlashes(CONFIG.link)

const resolvePrimaryPostType = (type: TPost["type"]): string => {
  const candidate = Array.isArray(type) ? (type[0] ?? "") : (type ?? "")
  const trimmed = candidate.trim()
  return trimmed.length > 0 ? trimmed : "Post"
}

const toIsoDate = (value: string | null | undefined) => {
  if (!value) return undefined
  const date = new Date(value)
  return Number.isNaN(date.getTime()) ? undefined : date.toISOString()
}

const normalizePostImage = (post: TPost) => {
  const postWithContent = post as TPost & {
    content?: string
    trustedContentHtml?: { html?: string }
  }
  const candidate =
    post.thumbnail?.trim() ||
    extractFirstPostContentImageUrl(
      postWithContent.content,
      postWithContent.trustedContentHtml?.html
    )
  const resolvedCandidate = resolveMetadataImageUrl(candidate, SITE_URL)
  if (resolvedCandidate) return resolvedCandidate

  const fallbackOgPath = buildPostOgImagePath({
    slug: post.slug,
    title: post.title,
    category: post.category,
    tags: post.tags,
  })
  return resolveMetadataImageUrl(fallbackOgPath, SITE_URL)
}

const normalizeAuthorName = (post: TPost) =>
  post.authorName?.trim() ||
  post.author?.find((author) => author.name.trim().length > 0)?.name.trim() ||
  "익명"

const normalizeBlogPostingTags = (tags?: string[]) =>
  Array.isArray(tags)
    ? tags.map((tag) => tag.trim()).filter((tag) => tag.length > 0).slice(0, 10)
    : []

const buildBlogPostingJsonLd = ({
  post,
  canonicalUrl,
  publishedDate,
  modifiedDate,
  image,
  language,
}: {
  post: TPost
  canonicalUrl: string
  publishedDate?: string
  modifiedDate?: string
  image: string
  language: SiteLanguage
}): JsonLdObject => {
  const keywords = normalizeBlogPostingTags(post.tags)
  const primarySection = post.category?.find((entry) => entry.trim().length > 0)?.trim()
  const seriesName = post.seriesName?.trim()
  const readingMinutes =
    typeof post.readingMinutes === "number" && Number.isFinite(post.readingMinutes) && post.readingMinutes > 0
      ? Math.max(1, Math.trunc(post.readingMinutes))
      : undefined

  return {
    "@context": "https://schema.org",
    "@type": "BlogPosting",
    headline: post.title,
    description: post.summary || "",
    url: canonicalUrl,
    mainEntityOfPage: canonicalUrl,
    inLanguage: language === "en" ? "en-US" : "ko-KR",
    ...(publishedDate ? { datePublished: publishedDate } : {}),
    ...(modifiedDate ? { dateModified: modifiedDate } : {}),
    ...(image ? { image: [image] } : {}),
    ...(keywords.length > 0 ? { keywords } : {}),
    ...(primarySection ? { articleSection: primarySection } : {}),
    ...(readingMinutes ? { timeRequired: `PT${readingMinutes}M` } : {}),
    ...(seriesName
      ? {
          isPartOf: {
            "@type": "CreativeWorkSeries",
            name: seriesName,
          },
        }
      : {}),
    author: {
      "@type": "Person",
      name: normalizeAuthorName(post),
      url: `${SITE_URL}/about`,
    },
    publisher: {
      "@type": "Organization",
      name: SITE_TITLE,
      url: SITE_URL,
    },
  }
}

const buildBreadcrumbJsonLd = (
  post: TPost,
  canonicalUrl: string
): JsonLdObject => ({
  "@context": "https://schema.org",
  "@type": "BreadcrumbList",
  itemListElement: [
    {
      "@type": "ListItem",
      position: 1,
      name: "홈",
      item: SITE_URL,
    },
    {
      "@type": "ListItem",
      position: 2,
      name: post.title,
      item: canonicalUrl,
    },
  ],
})

export const resolvePostRawMarkdownPath = (post: TPost): string | undefined => {
  if (resolvePrimaryPostType(post.type) !== "Post") return undefined
  if (post.published === false || post.listed === false) return undefined
  if (post.status?.includes("Private") || post.status?.includes("PublicOnDetail")) return undefined
  const slug = typeof post.slug === "string" ? post.slug.trim().normalize("NFC") : ""
  if (!slug || slug.includes("/") || slug.includes("..")) return undefined
  return `/posts/${encodeURIComponent(slug)}.md`
}

export { normalizeExternalCanonicalUrl }

export const buildPostDetailMetadata = (
  post: TPost,
  { language = "ko" }: { language?: SiteLanguage } = {}
): MetaConfigProps => {
  const canonicalPath = toCanonicalPostPath(post.id, post.slug)
  const selfCanonicalUrl = `${SITE_URL}${canonicalPath}`
  const externalCanonicalUrl = normalizeExternalCanonicalUrl(post.canonicalUrl)
  const canonicalUrl = externalCanonicalUrl || selfCanonicalUrl
  const publishedDate =
    toIsoDate(post.publishedAt) ??
    toIsoDate(post.createdAt) ??
    toIsoDate(post.createdTime) ??
    toIsoDate(post.date?.start_date)
  const modifiedDate =
    toIsoDate(post.modifiedAt) ?? toIsoDate(post.modifiedTime) ?? publishedDate
  const image = normalizePostImage(post)
  const rawType = resolvePrimaryPostType(post.type)
  const alternateMarkdownUrl = resolvePostRawMarkdownPath(post)

  return {
    title: post.title,
    date: publishedDate,
    modifiedDate,
    author: normalizeAuthorName(post),
    tags: normalizeBlogPostingTags(post.tags),
    image,
    description: post.summary || "",
    type: resolveOpenGraphType(rawType),
    url: selfCanonicalUrl,
    canonicalUrl,
    ...(alternateMarkdownUrl ? { alternateMarkdownUrl } : {}),
    jsonLd: [
      buildBlogPostingJsonLd({
        post,
        canonicalUrl: selfCanonicalUrl,
        publishedDate,
        modifiedDate,
        image,
        language,
      }),
      buildBreadcrumbJsonLd(post, selfCanonicalUrl),
    ],
  }
}
