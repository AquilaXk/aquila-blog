import type { TPost } from "src/types"
import { resolveMetadataImageUrl } from "src/components/MetaConfig"
import {
  RSS_FEED_MAX_ITEMS,
  getRssPostDate,
  isRssVisiblePost,
  normalizeFeedSelfPath,
  normalizeFeedSiteUrl,
  toStableFeedDate,
} from "src/libs/rssFeed"
import { stripControlChars } from "src/libs/textSanitization"
import { toCanonicalPostPath } from "src/libs/utils/postPath"

export const JSON_FEED_VERSION_1_1 = "https://jsonfeed.org/version/1.1"
export const JSON_FEED_CONTENT_TYPE = "application/feed+json; charset=utf-8"
const JSON_FEED_MAX_TAGS = 10

export type JsonFeedAuthor = {
  name: string
  url?: string
}

export type JsonFeedItem = {
  id: string
  url: string
  title: string
  content_text: string
  summary?: string
  image?: string
  date_published: string
  date_modified?: string
  authors?: JsonFeedAuthor[]
  tags?: string[]
}

export type JsonFeedDocument = {
  version: typeof JSON_FEED_VERSION_1_1
  title: string
  home_page_url: string
  feed_url: string
  description?: string
  language?: string
  authors?: JsonFeedAuthor[]
  items: JsonFeedItem[]
}

export type BuildJsonFeedOptions = {
  siteUrl: string
  title: string
  description?: string
  lang?: string
  authorName?: string
  authorUrl?: string
  selfPath?: string
}

const normalizeTags = (tags?: string[]): string[] => {
  if (!Array.isArray(tags) || tags.length === 0) return []
  const seen = new Set<string>()
  const normalized: string[] = []
  for (const tag of tags) {
    const clean = stripControlChars(tag ?? "", { preserveNewlines: false }).trim()
    if (!clean || seen.has(clean)) continue
    seen.add(clean)
    normalized.push(clean)
    if (normalized.length >= JSON_FEED_MAX_TAGS) break
  }
  return normalized
}

export const buildJsonFeedObject = (
  posts: TPost[],
  options: BuildJsonFeedOptions
): JsonFeedDocument => {
  const siteUrl = normalizeFeedSiteUrl(options.siteUrl)
  const selfFeedUrl = `${siteUrl}${normalizeFeedSelfPath(options.selfPath, "/feed.json")}`
  const title = stripControlChars(options.title, { preserveNewlines: false }).trim()
  const description = stripControlChars(options.description ?? "", { preserveNewlines: true }).trim()
  const language = stripControlChars(options.lang ?? "", { preserveNewlines: false }).trim()
  const topAuthorName = stripControlChars(options.authorName ?? "", { preserveNewlines: false }).trim()
  const topAuthorUrl = resolveMetadataImageUrl(options.authorUrl, siteUrl)

  const items: JsonFeedItem[] = []
  for (const post of posts) {
    if (!post?.id || !isRssVisiblePost(post)) continue
    const canonicalUrl = `${siteUrl}${toCanonicalPostPath(post.id, post.slug)}`
    const postTitle = stripControlChars(post.title ?? "", { preserveNewlines: false }).trim() || post.id
    const postSummary = stripControlChars(post.summary ?? "", { preserveNewlines: true }).trim()
    const publishedDate = getRssPostDate(post).toISOString()
    const modifiedDate = (
      toStableFeedDate(post.modifiedAt) ?? toStableFeedDate(post.modifiedTime)
    )?.toISOString()
    const authorName = stripControlChars(
      post.authorName || post.author?.[0]?.name || "",
      { preserveNewlines: false }
    ).trim()
    const imageUrl = resolveMetadataImageUrl(post.thumbnail, siteUrl)
    const tags = normalizeTags(post.tags)

    items.push({
      id: canonicalUrl,
      url: canonicalUrl,
      title: postTitle,
      content_text: postSummary || postTitle,
      ...(postSummary ? { summary: postSummary } : {}),
      ...(imageUrl ? { image: imageUrl } : {}),
      date_published: publishedDate,
      ...(modifiedDate ? { date_modified: modifiedDate } : {}),
      ...(authorName ? { authors: [{ name: authorName }] } : {}),
      ...(tags.length > 0 ? { tags } : {}),
    })

    if (items.length >= RSS_FEED_MAX_ITEMS) break
  }

  return {
    version: JSON_FEED_VERSION_1_1,
    title,
    home_page_url: siteUrl,
    feed_url: selfFeedUrl,
    ...(description ? { description } : {}),
    ...(language ? { language } : {}),
    ...(topAuthorName
      ? { authors: [{ name: topAuthorName, ...(topAuthorUrl ? { url: topAuthorUrl } : {}) }] }
      : {}),
    items,
  }
}

export const buildJsonFeed = (posts: TPost[], options: BuildJsonFeedOptions): string =>
  `${JSON.stringify(buildJsonFeedObject(posts, options), null, 2)}\n`
