import type { TPost } from "src/types"

export type StaticFeedSortMode = "latest" | "oldest" | "title"

export type StaticSearchPostRecord = TPost & {
  bodyText?: string
  matchedSnippet?: string
}

export type StaticSearchIndex = {
  version: number
  totalCount: number
  tagCounts: Record<string, number>
  categoryCounts: Record<string, number>
  posts: StaticSearchPostRecord[]
}

export type ExplorePostsPage = {
  posts: StaticSearchPostRecord[]
  totalCount: number
  pageNumber: number
  pageSize: number
  hasNext?: boolean
  nextCursor?: string | null
  paginationMode?: "offset" | "cursor"
}

export type PublicSeriesPostItem = {
  id: string
  slug: string
  title: string
  seriesOrder: number | null
}
