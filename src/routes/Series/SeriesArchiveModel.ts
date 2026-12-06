import { splitCategoryDisplay } from "src/libs/utils"
import type { TPost } from "src/types"

const SERIES_ARCHIVE_MAX_TAGS = 3
const KO_COLLATOR = new Intl.Collator("ko")

export type SeriesArchiveItem = {
  id: string
  slug?: string
  title: string
  summary: string
  seriesOrder: number | null
  createdAt: string
  modifiedAt: string
}

export type SeriesArchiveGroup = {
  name: string
  anchorId: string
  postCount: number
  latestUpdatedAt: string
  tags: string[]
  items: SeriesArchiveItem[]
}

const toTimestamp = (value: string | undefined): number => {
  if (!value) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

const isPublicListedPost = (post: TPost): boolean => {
  if (post.published === false || post.listed === false) return false
  if (post.status?.includes("Private") || post.status?.includes("PublicOnDetail")) return false
  return true
}

const compareSeriesItems = (a: SeriesArchiveItem, b: SeriesArchiveItem): number => {
  const aHasOrder = typeof a.seriesOrder === "number" && a.seriesOrder >= 1
  const bHasOrder = typeof b.seriesOrder === "number" && b.seriesOrder >= 1
  if (aHasOrder && bHasOrder && a.seriesOrder !== b.seriesOrder) {
    return (a.seriesOrder as number) - (b.seriesOrder as number)
  }
  if (aHasOrder !== bHasOrder) {
    return aHasOrder ? -1 : 1
  }
  const timeDiff = toTimestamp(a.createdAt) - toTimestamp(b.createdAt)
  if (timeDiff !== 0) return timeDiff
  const aId = Number(a.id)
  const bId = Number(b.id)
  if (Number.isFinite(aId) && Number.isFinite(bId) && aId !== bId) {
    return aId - bId
  }
  return a.id.localeCompare(b.id)
}

export const buildSeriesArchiveGroups = (posts: readonly TPost[]): SeriesArchiveGroup[] => {
  const seenPostIds = new Set<string>()
  const buckets = new Map<
    string,
    {
      items: SeriesArchiveItem[]
      tagCounts: Map<string, number>
      latestTimestamp: number
      latestUpdatedAt: string
    }
  >()

  for (let i = 0; i < posts.length; i += 1) {
    const post = posts[i]
    if (!post || !isPublicListedPost(post)) continue
    const id = String(post.id ?? "").trim()
    const seriesName = typeof post.seriesName === "string" ? post.seriesName.trim() : ""
    if (!id || !seriesName || seenPostIds.has(id)) continue
    seenPostIds.add(id)

    let bucket = buckets.get(seriesName)
    if (!bucket) {
      bucket = {
        items: [],
        tagCounts: new Map<string, number>(),
        latestTimestamp: 0,
        latestUpdatedAt: "",
      }
      buckets.set(seriesName, bucket)
    }

    const createdAt = post.createdAt || post.createdTime || post.date?.start_date || ""
    const modifiedAt = post.modifiedAt || post.modifiedTime || createdAt
    const order =
      typeof post.seriesOrder === "number" &&
      Number.isInteger(post.seriesOrder) &&
      post.seriesOrder >= 1
        ? post.seriesOrder
        : null

    const slug = typeof post.slug === "string" && post.slug.trim() ? post.slug.trim() : undefined

    bucket.items.push({
      id,
      slug,
      title: post.title?.trim() || id,
      summary: post.summary?.trim() || "",
      seriesOrder: order,
      createdAt,
      modifiedAt,
    })

    const effectiveUpdatedAt = modifiedAt || createdAt
    const updatedTs = toTimestamp(effectiveUpdatedAt)
    if (updatedTs >= bucket.latestTimestamp && effectiveUpdatedAt) {
      bucket.latestTimestamp = updatedTs
      bucket.latestUpdatedAt = effectiveUpdatedAt
    }

    if (Array.isArray(post.tags)) {
      for (const rawTag of post.tags) {
        const trimmed = rawTag?.trim()
        if (!trimmed || trimmed.toLowerCase() === "pinned") continue
        const label = splitCategoryDisplay(trimmed).label.trim()
        if (!label || label.toLowerCase() === "pinned") continue
        bucket.tagCounts.set(label, (bucket.tagCounts.get(label) ?? 0) + 1)
      }
    }
  }

  const groups: SeriesArchiveGroup[] = []
  for (const [name, bucket] of buckets.entries()) {
    bucket.items.sort(compareSeriesItems)
    const topTags = Array.from(bucket.tagCounts.entries())
      .sort((a, b) => (b[1] !== a[1] ? b[1] - a[1] : KO_COLLATOR.compare(a[0], b[0])))
      .slice(0, SERIES_ARCHIVE_MAX_TAGS)
      .map(([tag]) => tag)

    groups.push({
      name,
      anchorId: encodeURIComponent(name),
      postCount: bucket.items.length,
      latestUpdatedAt: bucket.latestUpdatedAt,
      tags: topTags,
      items: bucket.items,
    })
  }

  groups.sort((a, b) => {
    const timeDiff = toTimestamp(b.latestUpdatedAt) - toTimestamp(a.latestUpdatedAt)
    if (timeDiff !== 0) return timeDiff
    if (b.postCount !== a.postCount) return b.postCount - a.postCount
    return KO_COLLATOR.compare(a.name, b.name)
  })

  return groups
}
