import type { TPost } from "src/types"
import {
  RSS_FEED_MAX_ITEMS,
  getRssPostDate,
  isRssVisiblePost,
  normalizeFeedSiteUrl,
} from "src/libs/rssFeed"
import { escapeMarkdownLinkText, normalizeSingleLineText } from "src/libs/textSanitization"
import { toCanonicalPostPath } from "src/libs/utils/postPath"

export const LLMS_TXT_CONTENT_TYPE = "text/plain; charset=utf-8"

export type BuildLlmsTxtOptions = {
  siteUrl: string
  title: string
  description?: string
}

const toIsoDateOnly = (post: TPost): string => getRssPostDate(post).toISOString().slice(0, 10)

export const buildLlmsTxt = (posts: TPost[], options: BuildLlmsTxtOptions): string => {
  const siteUrl = normalizeFeedSiteUrl(options.siteUrl)
  const siteTitle = normalizeSingleLineText(options.title) || "AquilaLog"
  const siteDescription = normalizeSingleLineText(options.description ?? "")

  const lines: string[] = [
    `# ${siteTitle}`,
    "",
    ...(siteDescription ? [`> ${siteDescription}`, ""] : []),
    `Canonical URL: ${siteUrl}`,
    `Markdown versions of public articles are available at \`/posts/{slug}.md\`.`,
    "",
    "## Site",
    "",
    `- [Home](${siteUrl}): Published engineering posts feed`,
    `- [About](${siteUrl}/about): Author profile and projects`,
    `- [Series](${siteUrl}/series): Curated multi-part post series archive`,
    `- [RSS Feed](${siteUrl}/feed): RSS 2.0 syndication feed (also at /rss.xml and /feed.xml)`,
    `- [JSON Feed](${siteUrl}/feed.json): JSON Feed 1.1 syndication feed`,
    `- [Sitemap](${siteUrl}/sitemap.xml): XML sitemap`,
  ]

  const visiblePosts: TPost[] = []
  for (const post of posts) {
    if (!post?.id || !isRssVisiblePost(post)) continue
    visiblePosts.push(post)
    if (visiblePosts.length >= RSS_FEED_MAX_ITEMS) break
  }

  lines.push("", "## Recent Posts", "")
  if (visiblePosts.length === 0) {
    lines.push("- No public posts available.")
  } else {
    for (const post of visiblePosts) {
      const safeTitle = escapeMarkdownLinkText(post.title || `Post ${post.id}`)
      const safeSummary = normalizeSingleLineText(post.summary ?? "")
      const markdownUrl = `${siteUrl}${toCanonicalPostPath(post.id, post.slug)}.md`
      const dateLabel = toIsoDateOnly(post)
      const suffix = safeSummary ? `: (${dateLabel}) ${safeSummary}` : `: (${dateLabel})`
      lines.push(`- [${safeTitle}](${markdownUrl})${suffix}`)
    }
  }

  return `${lines.join("\n")}\n`
}
