import fs from "node:fs"
import path from "node:path"
import type { AdminProfile } from "src/types/adminProfile"
import type {
  PostDetail,
  PostImageMetadata,
  PostRenderedImageMetadata,
  PostSummarySource,
  TPost,
} from "src/types"
import { isSafeBlurDataUrl } from "src/libs/markdown/postImageUrlPolicy"
import {
  buildBacklinksForPost,
  buildInternalLinkPreviewsForPost,
  buildPostInternalLinkTargets,
  type InternalLinkCatalogPost,
} from "src/libs/markdown/internalWikilinkResolver"
import type { PublicSeriesPostItem, StaticSearchIndex, StaticSearchPostRecord } from "./types"

const CONTENT_ROOT = path.join(process.cwd(), "content")
const POSTS_DIR = path.join(CONTENT_ROOT, "posts")
const PROFILE_PATH = path.join(CONTENT_ROOT, "profile.json")
const MAX_POST_IMAGE_METADATA_ENTRIES = 128
// 임의·조정 가능 값: 검색 인덱스 항목당 본문 평문 최대 길이(build-static-artifacts.mjs와 동일).
const MAX_SEARCH_BODY_CHARS = 32_000

const DEFAULT_PROFILE: AdminProfile = {
  username: "aquila",
  name: "aquila",
  nickname: "aquila",
  profileImageUrl: "/avatar.png",
  profileRole: "Backend Developer",
  blogTitle: "AquilaLog",
  homeIntroTitle: "비밀스러운 IT 공작소",
  homeIntroDescription: "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다",
  blogDesign: "legacy",
  legacyBlogScheme: "light",
  serviceLinks: [],
  contactLinks: [],
}

type RawFrontmatter = Record<string, unknown>

// 근거·제약 고정 값: 비신뢰/비정상 마크다운 파일의 JSON Frontmatter 바이트 상한.
const MAX_FRONTMATTER_BYTES = 256 * 1024

export const splitFrontmatter = (raw: string): { data: RawFrontmatter; body: string } => {
  const normalized = raw.replace(/^\uFEFF/, "")
  const match = normalized.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*)|$)/)
  if (!match) return { data: {}, body: normalized.trim() }
  const rawSlice = match[1]!
  if (Buffer.byteLength(rawSlice, "utf8") > MAX_FRONTMATTER_BYTES) {
    throw new Error(`Frontmatter exceeds ${MAX_FRONTMATTER_BYTES} bytes`)
  }
  const rawHeader = rawSlice.trim()
  const parsed: unknown = JSON.parse(rawHeader)
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Frontmatter JSON must be a plain object")
  }
  return {
    data: parsed as RawFrontmatter,
    body: (match[2] ?? "").trim(),
  }
}

const toSummarySource = (raw: unknown, hasSummary: boolean): PostSummarySource => {
  if (raw === "MANUAL" || raw === "EXTRACTED" || raw === "LEADING_BLOCK" || raw === "NONE") {
    return raw
  }
  return hasSummary ? "MANUAL" : "NONE"
}

const toTimestamp = (value: string | null | undefined): number => {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const markdownToPlainText = (markdown: string): string => {
  const codeSlots: string[] = []
  const stashCode = (raw: string): string => {
    const idx = codeSlots.length
    codeSlots.push(raw)
    return `\uE030CODE${idx}\uE031`
  }

  let text = markdown
    .replace(/\r\n/g, "\n")
    .replace(/```mermaid[\s\S]*?```/gi, " ")
    .replace(/```[\s\S]*?```/g, (block) =>
      stashCode(block.replace(/^```[^\n]*\n?/, "").replace(/\n?```$/, ""))
    )
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/`([^`\n]+)`/g, (_, inner: string) => stashCode(inner))
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/gi, "$1")
    .replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
    .replace(/:::[a-zA-Z0-9_-]+[^\n]*/g, " ")
    .replace(/:::/g, " ")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/gm, " ")
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, " ")
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\s*\/?>/g, " ")
    .replace(/[#>*_`~|]/g, " ")

  if (codeSlots.length > 0) {
    text = text.replace(/\uE030CODE(\d+)\uE031/g, (_, idx: string) => codeSlots[Number(idx)] ?? "")
  }

  return text.replace(/\s+/g, " ").trim()
}

const normalizeImageMetadataMap = (
  raw: unknown
): Record<string, PostImageMetadata> | undefined => {
  if (!raw || typeof raw !== "object") return undefined
  const out: Record<string, PostImageMetadata> = {}
  for (const [key, entry] of Object.entries(raw as Record<string, unknown>)) {
    if (!entry || typeof entry !== "object") continue
    const rec = entry as Record<string, unknown>
    const width = typeof rec.width === "number" && Number.isFinite(rec.width) ? Math.trunc(rec.width) : 0
    const height = typeof rec.height === "number" && Number.isFinite(rec.height) ? Math.trunc(rec.height) : 0
    if (width <= 0 || height <= 0) continue
    out[key] = {
      width,
      height,
      blurDataUrl: isSafeBlurDataUrl(rec.blurDataUrl) ? rec.blurDataUrl : null,
    }
  }
  return Object.keys(out).length > 0 ? out : undefined
}

export const loadStaticAdminProfile = (): AdminProfile => {
  if (!fs.existsSync(PROFILE_PATH)) return DEFAULT_PROFILE
  try {
    const parsed = JSON.parse(fs.readFileSync(PROFILE_PATH, "utf8")) as Partial<AdminProfile>
    return {
      ...DEFAULT_PROFILE,
      ...parsed,
      blogDesign: "legacy",
      legacyBlogScheme: "light",
    }
  } catch {
    return DEFAULT_PROFILE
  }
}

export type LoadedStaticPost = {
  detail: PostDetail
  summary: TPost
  legacyId: number | null
  searchRecord: StaticSearchPostRecord
}

export const loadAllStaticPosts = (): LoadedStaticPost[] => {
  if (!fs.existsSync(POSTS_DIR)) return []
  const profile = loadStaticAdminProfile()
  const files = fs
    .readdirSync(POSTS_DIR)
    .filter((file) => file.endsWith(".md"))
    .sort()

  const loaded: LoadedStaticPost[] = []

  for (const file of files) {
    const raw = fs.readFileSync(path.join(POSTS_DIR, file), "utf8")
    const { data, body } = splitFrontmatter(raw)
    if (typeof data.status === "string" && data.status.toLowerCase() !== "published") {
      continue
    }

    const legacyId =
      typeof data.legacyId === "number" && Number.isInteger(data.legacyId) && data.legacyId > 0
        ? data.legacyId
        : null
    const id = String(data.id ?? legacyId ?? data.slug ?? file.replace(/\.md$/, "")).trim()
    const slug = String(data.slug ?? id).trim().normalize("NFC")
    const title = String(data.title ?? slug).trim()
    const listed = data.listed !== false
    const category = Array.isArray(data.category)
      ? data.category.map((v) => String(v).trim()).filter(Boolean)
      : []
    const tags = Array.isArray(data.tags)
      ? data.tags.map((v) => String(v).trim()).filter(Boolean)
      : []
    const summaryText = typeof data.summary === "string" ? data.summary.trim() : ""
    const summarySource = toSummarySource(data.summarySource, summaryText.length > 0)
    const seriesName =
      typeof data.seriesName === "string" && data.seriesName.trim() ? data.seriesName.trim() : null
    const seriesOrder =
      typeof data.seriesOrder === "number" && Number.isInteger(data.seriesOrder)
        ? data.seriesOrder
        : null
    const publishedAt =
      typeof data.publishedAt === "string" && data.publishedAt.trim()
        ? data.publishedAt.trim()
        : typeof data.createdAt === "string"
          ? data.createdAt.trim()
          : ""
    const createdAt =
      typeof data.createdAt === "string" && data.createdAt.trim() ? data.createdAt.trim() : publishedAt
    const modifiedAt =
      typeof data.modifiedAt === "string" && data.modifiedAt.trim()
        ? data.modifiedAt.trim()
        : publishedAt || createdAt
    const thumbnail = typeof data.thumbnail === "string" && data.thumbnail.trim() ? data.thumbnail.trim() : undefined
    const canonicalUrl =
      typeof data.canonicalUrl === "string" && data.canonicalUrl.trim()
        ? data.canonicalUrl.trim()
        : null
    const authorName =
      typeof data.authorName === "string" && data.authorName.trim()
        ? data.authorName.trim()
        : profile.nickname || profile.name
    const authorProfileImgUrl =
      typeof data.authorProfileImgUrl === "string" && data.authorProfileImgUrl.trim()
        ? data.authorProfileImgUrl.trim()
        : profile.profileImageUrl
    const wordCount =
      typeof data.wordCount === "number" && Number.isFinite(data.wordCount) ? data.wordCount : null
    const readingMinutes =
      typeof data.readingMinutes === "number" && Number.isFinite(data.readingMinutes)
        ? data.readingMinutes
        : null
    const imageMetadata = normalizeImageMetadataMap(data.imageMetadata)

    const summaryPost: TPost = {
      id,
      title,
      slug,
      createdAt,
      modifiedAt,
      published: true,
      listed,
      authorName,
      authorProfileImgUrl,
      ...(thumbnail ? { thumbnail } : {}),
      summary: summaryText,
      summarySource,
      tags,
      category,
      publishedAt,
      seriesName,
      seriesOrder,
      wordCount,
      readingMinutes,
      canonicalUrl,
      date: { start_date: publishedAt || createdAt },
      type: ["Post"],
      status: [listed ? "Public" : "PublicOnDetail"],
      author: [{ id: "1", name: authorName, profile_photo: authorProfileImgUrl }],
      createdTime: createdAt,
      modifiedTime: modifiedAt,
    }

    const detail: PostDetail = {
      ...summaryPost,
      content: body,
      hasExplicitThumbnail: Boolean(thumbnail),
      ...(imageMetadata ? { imageMetadata } : {}),
    }

    const searchRecord: StaticSearchPostRecord = {
      ...summaryPost,
      bodyText: markdownToPlainText(body).slice(0, MAX_SEARCH_BODY_CHARS),
    }

    loaded.push({ detail, summary: summaryPost, legacyId, searchRecord })
  }

  loaded.sort((a, b) => {
    const diff =
      toTimestamp(b.summary.publishedAt || b.summary.createdAt) -
      toTimestamp(a.summary.publishedAt || a.summary.createdAt)
    if (diff !== 0) return diff
    const aNum = Number(a.summary.id)
    const bNum = Number(b.summary.id)
    if (Number.isFinite(aNum) && Number.isFinite(bNum) && aNum !== bNum) {
      return bNum - aNum
    }
    return b.summary.id.localeCompare(a.summary.id)
  })

  return loaded
}

export const buildStaticFeedSnapshot = (): {
  posts: TPost[]
  searchIndex: StaticSearchIndex
  tagCounts: Record<string, number>
  categoryCounts: Record<string, number>
  totalCount: number
} => {
  const all = loadAllStaticPosts().filter((entry) => entry.summary.listed !== false)
  const tagCounts: Record<string, number> = {}
  const categoryCounts: Record<string, number> = {}

  for (const entry of all) {
    for (const tag of entry.summary.tags ?? []) {
      const trimmed = tag.trim()
      if (!trimmed || trimmed.toLowerCase() === "pinned") continue
      tagCounts[trimmed] = (tagCounts[trimmed] ?? 0) + 1
    }
    for (const cat of entry.summary.category ?? []) {
      const trimmed = cat.trim()
      if (!trimmed) continue
      categoryCounts[trimmed] = (categoryCounts[trimmed] ?? 0) + 1
    }
  }

  const posts = all.map((entry) => entry.summary)
  const searchIndex: StaticSearchIndex = {
    version: 1,
    totalCount: posts.length,
    tagCounts,
    categoryCounts,
    posts: all.map((entry) => entry.searchRecord),
  }

  return { posts, searchIndex, tagCounts, categoryCounts, totalCount: posts.length }
}

/**
 * Enumerates all static route segments for `/posts/[id]`:
 * - canonical `<slug>`
 * - legacy numeric `<legacyId>` (e.g., `/posts/507`)
 * - legacy composite `<legacyId>-<slug>` (e.g., `/posts/507-stateless란-무엇인가`)
 */
export const collectStaticPostRouteSegments = (): string[] => {
  const all = loadAllStaticPosts()
  const segments = new Set<string>()

  for (const entry of all) {
    const slug = entry.summary.slug.trim().normalize("NFC")
    if (slug) segments.add(slug)
    if (entry.legacyId !== null) {
      const idStr = String(entry.legacyId)
      segments.add(idStr)
      if (slug) segments.add(`${idStr}-${slug}`)
    } else if (entry.summary.id && entry.summary.id !== slug) {
      segments.add(entry.summary.id)
    }
  }

  return Array.from(segments)
}

export const findStaticPostByRouteSegment = (
  rawSegment: string,
  preloadedPosts?: readonly LoadedStaticPost[]
): LoadedStaticPost | null => {
  const normalized = rawSegment.trim().normalize("NFC")
  if (!normalized) return null
  const all = preloadedPosts ?? loadAllStaticPosts()

  for (const entry of all) {
    const slug = entry.summary.slug.trim().normalize("NFC")
    if (slug === normalized || entry.summary.id === normalized) {
      return entry
    }
    if (entry.legacyId !== null) {
      const idStr = String(entry.legacyId)
      if (normalized === idStr || normalized === `${idStr}-${slug}`) {
        return entry
      }
    }
  }
  return null
}

export const buildRenderedImageMetadata = (
  imageMetadata?: Record<string, PostImageMetadata>
): Record<string, PostRenderedImageMetadata> => {
  if (!imageMetadata || typeof imageMetadata !== "object") return {}
  const resolved: Record<string, PostRenderedImageMetadata> = {}
  let count = 0
  for (const [rawKey, entry] of Object.entries(imageMetadata)) {
    const key = rawKey.trim()
    if (!key || !entry || entry.width <= 0 || entry.height <= 0) continue
    const blurDataUrl = isSafeBlurDataUrl(entry.blurDataUrl) ? entry.blurDataUrl : null
    resolved[key] = blurDataUrl
      ? { width: entry.width, height: entry.height, blurDataUrl }
      : { width: entry.width, height: entry.height }
    count += 1
    if (count >= MAX_POST_IMAGE_METADATA_ENTRIES) break
  }
  return resolved
}

export const resolveStaticPostDetailBundle = (routeSegment: string) => {
  const all = loadAllStaticPosts()
  const matched = findStaticPostByRouteSegment(routeSegment, all)
  if (!matched) return null

  const listed = all.filter((entry) => entry.summary.listed !== false)
  const listedSummaries = listed.map((entry) => entry.summary)
  const currentIndex = listedSummaries.findIndex((p) => p.id === matched.summary.id)

  const previousPost =
    currentIndex >= 0 && currentIndex + 1 < listedSummaries.length
      ? listedSummaries[currentIndex + 1]!
      : null
  const nextPost = currentIndex > 0 ? listedSummaries[currentIndex - 1]! : null

  const primaryTag = (matched.summary.tags ?? []).find(
    (tag) => tag.trim().length > 0 && tag.trim().toLowerCase() !== "pinned"
  )
  const relatedByTagPosts = primaryTag
    ? listedSummaries
        .filter(
          (p) =>
            p.id !== matched.summary.id &&
            (p.tags ?? []).some((t) => t.trim().toLowerCase() === primaryTag.trim().toLowerCase())
        )
        .slice(0, 4)
    : []

  const relatedByAuthorPosts = listedSummaries
    .filter((p) => p.id !== matched.summary.id)
    .slice(0, 4)

  const seriesName = matched.summary.seriesName?.trim() || null
  const seriesItems: PublicSeriesPostItem[] = seriesName
    ? listedSummaries
        .filter((p) => p.seriesName?.trim() === seriesName)
        .sort((a, b) => {
          const ao = typeof a.seriesOrder === "number" ? a.seriesOrder : Number.MAX_SAFE_INTEGER
          const bo = typeof b.seriesOrder === "number" ? b.seriesOrder : Number.MAX_SAFE_INTEGER
          if (ao !== bo) return ao - bo
          return toTimestamp(a.createdAt) - toTimestamp(b.createdAt)
        })
        .map((p) => ({
          id: p.id,
          slug: p.slug,
          title: p.title,
          seriesOrder: p.seriesOrder ?? null,
        }))
    : []

  const catalogWithContent: InternalLinkCatalogPost[] = listed.map((entry) => ({
    id: entry.summary.id,
    slug: entry.summary.slug,
    title: entry.summary.title,
    summary: entry.summary.summary,
    publishedAt: entry.summary.publishedAt,
    createdAt: entry.summary.createdAt,
    readingMinutes: entry.summary.readingMinutes,
    tags: entry.summary.tags,
    legacyId: entry.legacyId,
    content: entry.detail.content,
  }))

  const internalLinkTargets = matched.detail.content.includes("[[")
    ? buildPostInternalLinkTargets(matched.detail.content, listedSummaries)
    : {}

  const backlinks = buildBacklinksForPost(
    {
      id: matched.summary.id,
      slug: matched.summary.slug,
      title: matched.summary.title,
      legacyId: matched.legacyId,
    },
    catalogWithContent
  )

  const internalLinkPreviews = buildInternalLinkPreviewsForPost(
    matched.detail.content,
    catalogWithContent
  )

  const renderedImageMetadata = buildRenderedImageMetadata(matched.detail.imageMetadata)

  return {
    post: matched.detail,
    adjacentPosts: { previousPost, nextPost },
    relatedByTagPosts,
    relatedByAuthorPosts,
    seriesItems,
    internalLinkTargets,
    backlinks,
    internalLinkPreviews,
    renderedImageMetadata,
  }
}
