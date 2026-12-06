import { useInfiniteQuery, useQueryClient } from "@tanstack/react-query"
import { toSafeInt } from "@shared/utils"
import { FEED_EXPLORE_PAGE_SIZE } from "src/constants/feed"
import { queryKey } from "src/constants/queryKey"
import { normalizeKeywordQuery, normalizeOptionalTagQuery } from "src/libs/query/normalize"
import { queryStaticExplorePage } from "src/libs/staticContent/staticSearchClient"
import type { StaticFeedSortMode, StaticSearchPostRecord } from "src/libs/staticContent/types"
import { useEffect, useMemo } from "react"

type Params = {
  kw: string
  tag?: string
  pageSize?: number
  order?: "asc" | "desc"
  sortMode?: StaticFeedSortMode
  enabled?: boolean
}

const EMPTY_POSTS: StaticSearchPostRecord[] = []
const INITIAL_PAGE_PARAM = 1

const normalizeSortMode = (sortMode?: StaticFeedSortMode): StaticFeedSortMode =>
  sortMode === "oldest" || sortMode === "title" ? sortMode : "latest"

const useExplorePostsQuery = ({
  kw,
  tag,
  pageSize = FEED_EXPLORE_PAGE_SIZE,
  order = "desc",
  sortMode = "latest",
  enabled = true,
}: Params) => {
  const queryClient = useQueryClient()
  const normalizedKw = normalizeKeywordQuery(kw)
  const normalizedTag = normalizeOptionalTagQuery(tag)
  const searchMode = normalizedKw.length > 0 && !normalizedTag
  const feedMode = normalizedKw.length === 0 && !normalizedTag
  const normalizedSortMode = normalizeSortMode(sortMode)

  const query = useInfiniteQuery({
    enabled,
    queryKey: feedMode
      ? queryKey.postsFeedInfinite({
          pageSize,
          order,
          sortMode: normalizedSortMode,
        })
      : searchMode
        ? queryKey.postsSearchInfinite({
            kw: normalizedKw,
            pageSize,
            order,
            sortMode: normalizedSortMode,
          })
        : queryKey.postsExploreInfinite({
            kw: normalizedKw,
            tag: normalizedTag,
            pageSize,
            order,
            sortMode: normalizedSortMode,
          }),
    queryFn: ({ pageParam, signal }: { pageParam: number; signal?: AbortSignal }) => {
      const pageNumber = toSafeInt(pageParam, 1)
      return queryStaticExplorePage({
        kw: normalizedKw,
        tag: normalizedTag,
        order,
        sortMode: normalizedSortMode,
        page: pageNumber,
        pageSize,
        signal,
      })
    },
    staleTime: Infinity,
    retry: 1,
    refetchOnMount: false,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    initialPageParam: INITIAL_PAGE_PARAM,
    getNextPageParam: (lastPage) => {
      if (lastPage.posts.length === 0) return undefined
      if (lastPage.pageNumber * lastPage.pageSize >= lastPage.totalCount) return undefined
      return lastPage.pageNumber + 1
    },
  })

  const { allPosts, pinnedPosts, regularPosts, totalCount } = useMemo(() => {
    const pages = query.data?.pages
    if (!pages || pages.length === 0) {
      return {
        allPosts: EMPTY_POSTS,
        pinnedPosts: EMPTY_POSTS,
        regularPosts: EMPTY_POSTS,
        totalCount: 0,
      }
    }

    const all: StaticSearchPostRecord[] = []
    const pinned: StaticSearchPostRecord[] = []
    const regular: StaticSearchPostRecord[] = []
    const seenPostIds = new Set<string>()

    for (const page of pages) {
      for (const post of page.posts) {
        const postId = String(post.id)
        if (seenPostIds.has(postId)) continue
        seenPostIds.add(postId)
        all.push(post)

        if (post.tags?.includes("Pinned")) {
          pinned.push(post)
          continue
        }
        regular.push(post)
      }
    }

    const firstPage = pages[0]!
    const resolvedTotalCount =
      typeof firstPage.totalCount === "number" && Number.isFinite(firstPage.totalCount)
        ? Math.max(all.length, firstPage.totalCount)
        : all.length

    return {
      allPosts: all,
      pinnedPosts: pinned,
      regularPosts: regular,
      totalCount: resolvedTotalCount,
    }
  }, [query.data])

  const hasNextPage = query.hasNextPage ?? false
  const hasInitialLoadSucceeded = query.isSuccess

  useEffect(() => {
    if (!feedMode || !hasInitialLoadSucceeded || hasNextPage) return
    const key = queryKey.postsTotalCount()
    if (queryClient.getQueryData<number>(key) !== totalCount) {
      queryClient.setQueryData(key, totalCount)
    }
  }, [feedMode, hasInitialLoadSucceeded, hasNextPage, queryClient, totalCount])

  return {
    allPosts,
    pinnedPosts,
    regularPosts,
    totalCount,
    loadedPagesCount: query.data?.pages.length ?? 0,
    hasNextPage,
    isInitialLoading: query.isPending,
    isInitialLoadError: query.isError && !(query.data?.pages.length),
    isRetainedDataError: query.isRefetchError,
    hasInitialLoadSucceeded,
    isFetchingNextPage: query.isFetchingNextPage,
    isFetchNextPageError: query.isFetchNextPageError,
    fetchNextPage: query.fetchNextPage,
    refetchInitialPage: query.refetch,
  }
}

export default useExplorePostsQuery
