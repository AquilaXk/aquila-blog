import type { PostDetail } from "src/types"
import { getRssPostDate, normalizeFeedSiteUrl, toStableFeedDate } from "src/libs/rssFeed"
import { stripControlChars } from "src/libs/textSanitization"
import { normalizeSafeCanonicalUrl } from "src/libs/utils/canonicalUrl"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import { isValidPublicPostId } from "src/libs/utils/postSlugPolicy"

export const POST_MARKDOWN_CONTENT_TYPE = "text/markdown; charset=utf-8"
export { isValidPublicPostId }

export const isPublicMarkdownPost = (
  post: PostDetail | null | undefined,
  nowMs = Date.now()
): post is PostDetail => {
  if (!post) return false
  if (post.published !== true) return false
  if (post.status?.includes("Private")) return false
  if (post.tempDraft === true) return false
  if (!post.publishedAt && typeof post.scheduledAt === "string" && post.scheduledAt.trim().length > 0) {
    const scheduledTime = Date.parse(post.scheduledAt)
    if (!Number.isFinite(scheduledTime) || scheduledTime > nowMs) {
      return false
    }
  }
  return true
}

const HTML_ENTITY_DECODE_MAP: Readonly<Record<string, string>> = {
  "&amp;": "&",
  "&lt;": "<",
  "&gt;": ">",
  "&quot;": '"',
  "&#39;": "'",
}

const HTML_ENTITY_DECODE_PATTERN = /&(?:amp|lt|gt|quot|#39);/g

const stripHtmlTagsLinear = (html: string): string => {
  if (!html) return ""
  let out = ""
  let inTag = false
  let skipTagContent = false
  for (let i = 0; i < html.length; i += 1) {
    const ch = html[i]!
    if (!inTag && ch === "<") {
      const sliceLower = html.slice(i, i + 8).toLowerCase()
      if (sliceLower.startsWith("<script") || sliceLower.startsWith("<style")) {
        skipTagContent = true
      } else if (sliceLower.startsWith("</script") || sliceLower.startsWith("</style")) {
        skipTagContent = false
      }
      inTag = true
      continue
    }
    if (inTag) {
      if (ch === ">") inTag = false
      continue
    }
    if (!skipTagContent) {
      out += ch
    }
  }
  return out
    .replace(HTML_ENTITY_DECODE_PATTERN, (entity) => HTML_ENTITY_DECODE_MAP[entity] ?? entity)
    .trim()
}

const resolveMarkdownBody = (post: PostDetail): string => {
  const rawContent = stripControlChars(post.content ?? "", { preserveNewlines: true }).trim()
  if (rawContent.length > 0) return rawContent
  const fallbackHtml = post.trustedContentHtml?.html
  if (!fallbackHtml) return ""
  return stripControlChars(stripHtmlTagsLinear(fallbackHtml), { preserveNewlines: true }).trim()
}

export const buildPostMarkdownDocument = (post: PostDetail, rawSiteUrl: string): string => {
  const siteUrl = normalizeFeedSiteUrl(rawSiteUrl)
  const canonicalUrl = `${siteUrl}${toCanonicalPostPath(post.id, post.slug)}`
  const externalCanonical = normalizeSafeCanonicalUrl(post.canonicalUrl)
  const cleanTitle = stripControlChars(post.title ?? "", { preserveNewlines: false }).trim() || `Post ${post.id}`
  const cleanAuthor =
    stripControlChars(post.authorName || post.author?.[0]?.name || "익명", {
      preserveNewlines: false,
    }).trim() || "익명"
  const cleanSummary = stripControlChars(post.summary ?? "", { preserveNewlines: false }).trim()
  const publishedAt = getRssPostDate(post).toISOString()
  const updatedAt = (
    toStableFeedDate(post.modifiedAt) ?? toStableFeedDate(post.modifiedTime)
  )?.toISOString()
  const seriesName = stripControlChars(post.seriesName ?? "", { preserveNewlines: false }).trim()
  const cleanTags = (post.tags ?? [])
    .map((tag) => stripControlChars(tag, { preserveNewlines: false }).trim())
    .filter((tag) => tag.length > 0)

  const frontmatterLines: string[] = [
    "---",
    `id: ${JSON.stringify(String(post.id))}`,
    `title: ${JSON.stringify(cleanTitle)}`,
    `url: ${JSON.stringify(canonicalUrl)}`,
    ...(externalCanonical ? [`canonical_url: ${JSON.stringify(externalCanonical)}`] : []),
    `author: ${JSON.stringify(cleanAuthor)}`,
    `published_at: ${JSON.stringify(publishedAt)}`,
    ...(updatedAt ? [`updated_at: ${JSON.stringify(updatedAt)}`] : []),
    ...(cleanSummary ? [`summary: ${JSON.stringify(cleanSummary)}`] : []),
    ...(seriesName ? [`series: ${JSON.stringify(seriesName)}`] : []),
    ...(typeof post.seriesOrder === "number" && Number.isFinite(post.seriesOrder)
      ? [`series_order: ${Math.trunc(post.seriesOrder)}`]
      : []),
    ...(cleanTags.length > 0
      ? [`tags: [${cleanTags.map((tag) => JSON.stringify(tag)).join(", ")}]`]
      : []),
    "---",
  ]

  const body = resolveMarkdownBody(post)
  const startsWithH1 = body.startsWith("# ")
  const sections = [...frontmatterLines, ""]
  if (!startsWithH1) {
    sections.push(`# ${cleanTitle}`, "")
  }
  if (body) {
    sections.push(body, "")
  }

  return sections.join("\n")
}
