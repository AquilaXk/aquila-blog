import { normalizeKeywordQuery, normalizeTagQuery } from "src/libs/query/normalize"
import type { StaticFeedSortMode } from "src/libs/staticContent/types"

const normalizePostQueryKeyId = (postId: string | number) => String(postId).trim()

const normalizeSortMode = (sortMode?: StaticFeedSortMode): StaticFeedSortMode =>
  sortMode === "oldest" || sortMode === "title" ? sortMode : "latest"

export const queryKey = {
  scheme: () => ["scheme"] as const,
  adminProfile: () => ["member", "adminProfile"] as const,
  postsExplore: (params: {
    kw: string
    tag?: string
    page: number
    pageSize: number
    order?: "asc" | "desc"
  }) => {
    const normalizedKw = normalizeKeywordQuery(params.kw)
    const normalizedTag = normalizeTagQuery(params.tag)
    const normalizedOrder = params.order === "asc" ? "asc" : "desc"
    return [
      "posts",
      "explore",
      {
        kw: normalizedKw,
        page: params.page,
        pageSize: params.pageSize,
        order: normalizedOrder,
        ...(normalizedTag ? { tag: normalizedTag } : {}),
      },
    ] as const
  },
  postsExploreInfinite: (params: {
    kw: string
    tag?: string
    pageSize: number
    order?: "asc" | "desc"
    sortMode?: StaticFeedSortMode
  }) => {
    const normalizedKw = normalizeKeywordQuery(params.kw)
    const normalizedTag = normalizeTagQuery(params.tag)
    const normalizedOrder = params.order === "asc" ? "asc" : "desc"
    const normalizedSortMode = normalizeSortMode(params.sortMode)
    return [
      "posts",
      "explore",
      "infinite",
      {
        kw: normalizedKw,
        pageSize: params.pageSize,
        order: normalizedOrder,
        sortMode: normalizedSortMode,
        ...(normalizedTag ? { tag: normalizedTag } : {}),
      },
    ] as const
  },
  postsFeedInfinite: (params: {
    pageSize: number
    order?: "asc" | "desc"
    sortMode?: StaticFeedSortMode
  }) => {
    const normalizedOrder = params.order === "asc" ? "asc" : "desc"
    const normalizedSortMode = normalizeSortMode(params.sortMode)
    return [
      "posts",
      "feed",
      "infinite",
      {
        pageSize: params.pageSize,
        order: normalizedOrder,
        sortMode: normalizedSortMode,
      },
    ] as const
  },
  postsSearchInfinite: (params: {
    kw: string
    pageSize: number
    order?: "asc" | "desc"
    sortMode?: StaticFeedSortMode
  }) => {
    const normalizedKw = normalizeKeywordQuery(params.kw)
    const normalizedOrder = params.order === "asc" ? "asc" : "desc"
    const normalizedSortMode = normalizeSortMode(params.sortMode)
    return [
      "posts",
      "search",
      "infinite",
      {
        kw: normalizedKw,
        pageSize: params.pageSize,
        order: normalizedOrder,
        sortMode: normalizedSortMode,
      },
    ] as const
  },
  postsTotalCount: () => ["posts", "totalCount"] as const,
  tags: () => ["tags"] as const,
  categories: () => ["categories"] as const,
  post: (postId: string | number) => ["post", normalizePostQueryKeyId(postId)] as const,
  postSeries: (postId: string | number, seriesName: string) =>
    ["posts", "detail", "series", normalizePostQueryKeyId(postId), seriesName.trim()] as const,
  publicSeriesArchive: () => ["posts", "series", "archive"] as const,
} as const
