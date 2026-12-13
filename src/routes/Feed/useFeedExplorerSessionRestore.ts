import { type InfiniteData, useQueryClient } from "src/libs/react-query"
import type { NextRouter } from "next/router"
import {
  type Dispatch,
  type MutableRefObject,
  type SetStateAction,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import type { ExplorePostsPage } from "src/libs/staticContent/types"
import { FEED_EXPLORE_PAGE_SIZE } from "src/constants/feed"
import {
  FEED_EXPLORER_ORDER,
  getFeedExplorerRestoreKey,
  resolveRestorePageCap,
  scheduleIdleRevalidate,
  shouldRestoreFeedExplorerSession,
  toFeedExplorerInfiniteQueryKey,
  toRestoredPage,
  toRestoredPageParams,
  type FeedExplorerRestoreState,
  type FeedExplorerSnapshotPage,
  type FeedExplorerSnapshotPageParam,
} from "./FeedExplorerRestoreModel"
import {
  persistFeedExplorerSnapshotState,
  persistFeedScrollCursorOnly,
  pruneSafeSessionExplorerStorage,
  resolveInitialRestoredSession,
  shouldApplyRestoredFeedSession,
} from "./FeedExplorerSessionPersistence"
import type { FeedSortMode } from "./FeedSortMenuModel"

export { shouldApplyRestoredFeedSession }

type UseFeedExplorerSessionRestoreOptions = {
  currentTag: string | undefined
  fetchNextPage: () => Promise<unknown>
  hasNextPage: boolean
  isFetchingNextPage: boolean
  isInitialLoading: boolean
  loadedPagesCount: number
  normalizedQuery: string
  q: string
  router: NextRouter
  setQ: Dispatch<SetStateAction<string>>
  setSortMode?: (nextSort: FeedSortMode, restoredQ?: string) => void
  sortMode: FeedSortMode
}

type UseFeedExplorerSessionRestoreResult = {
  hasRestoredScrollRef: MutableRefObject<boolean>
  restoreScrollY: number
  restoreStateRef: MutableRefObject<FeedExplorerRestoreState | null>
}

export const useFeedExplorerSessionRestore = ({
  currentTag,
  fetchNextPage,
  hasNextPage,
  isFetchingNextPage,
  isInitialLoading,
  loadedPagesCount,
  normalizedQuery,
  q,
  router,
  setQ,
  setSortMode,
  sortMode,
}: UseFeedExplorerSessionRestoreOptions): UseFeedExplorerSessionRestoreResult => {
  const queryClient = useQueryClient()
  const restoreStateRef = useRef<FeedExplorerRestoreState | null>(null)
  const restoreQueryPagesRef = useRef<FeedExplorerSnapshotPage[] | null>(null)
  const restoreQueryPageParamsRef = useRef<FeedExplorerSnapshotPageParam[] | null>(null)
  const hasHydratedQuerySnapshotRef = useRef(false)
  const hasAppliedRestoreSnapshotRef = useRef(false)
  const hasScheduledIdleRevalidateRef = useRef(false)
  const restoreTargetPagesRef = useRef(1)
  const hasInitializedRestoreRef = useRef(false)
  const [restoreScrollY, setRestoreScrollY] = useState(0)
  const hasRestoredScrollRef = useRef(false)
  const lastStructureFingerprintRef = useRef("")
  const lastScrollBucketRef = useRef(-1)
  const initializedAsPathRef = useRef<string | null>(null)
  const cancelIdlePersistRef = useRef<(() => void) | null>(null)
  const restoreSnapshotRef = useRef({
    q: "",
    tag: "",
    loadedPagesCount: 1,
  })

  const restoreStorageKey = useMemo(
    () => getFeedExplorerRestoreKey(currentTag || "", FEED_EXPLORE_PAGE_SIZE, FEED_EXPLORER_ORDER, sortMode),
    [currentTag, sortMode]
  )

  useEffect(() => {
    restoreSnapshotRef.current = {
      q,
      tag: currentTag || "",
      loadedPagesCount: Math.max(1, loadedPagesCount),
    }
  }, [currentTag, loadedPagesCount, q])

  useEffect(() => {
    if (!router.isReady) return
    if (initializedAsPathRef.current && initializedAsPathRef.current !== router.asPath) {
      restoreStateRef.current = null
      restoreQueryPagesRef.current = null
      restoreQueryPageParamsRef.current = null
      hasRestoredScrollRef.current = true
      setRestoreScrollY(0)
      initializedAsPathRef.current = router.asPath
    }
  }, [router.asPath, router.isReady])

  useEffect(() => {
    if (!router.isReady || hasInitializedRestoreRef.current) return
    if (typeof window === "undefined") return

    hasInitializedRestoreRef.current = true
    initializedAsPathRef.current = router.asPath
    pruneSafeSessionExplorerStorage()

    const resolved = resolveInitialRestoredSession({
      restoreStorageKey,
      routerQuery: router.query,
      currentTag: currentTag || "",
    })
    if (!resolved) return

    const { effectiveRestored, hasExplicitRouteSort, hasExplicitRouteQ, restoredPages, restoredPageParams } =
      resolved
    restoreStateRef.current = effectiveRestored
    setRestoreScrollY(effectiveRestored.scrollY)
    restoreTargetPagesRef.current = Math.min(
      resolveRestorePageCap(),
      Math.max(1, effectiveRestored.loadedPages)
    )
    if (effectiveRestored.q.length > 0 && !hasExplicitRouteQ) {
      setQ(effectiveRestored.q)
    }
    if (effectiveRestored.sortMode && !hasExplicitRouteSort) {
      setSortMode?.(effectiveRestored.sortMode, effectiveRestored.q)
    }
    if (restoredPages) {
      restoreQueryPagesRef.current = restoredPages
      restoreQueryPageParamsRef.current = restoredPageParams
    }
  }, [currentTag, restoreStorageKey, router.asPath, router.isReady, router.query, setQ, setSortMode])

  useEffect(() => {
    if (hasHydratedQuerySnapshotRef.current) return

    const restored = restoreStateRef.current
    const restoredPages = restoreQueryPagesRef.current
    if (!restored || !restoredPages || restoredPages.length === 0) return

    const activeTag = currentTag || ""
    if (restored.tag !== activeTag || restored.q !== normalizedQuery) return
    if (!shouldRestoreFeedExplorerSession(sortMode)) return

    const restoreQueryKey = toFeedExplorerInfiniteQueryKey({
      kw: normalizedQuery,
      tag: activeTag,
      pageSize: FEED_EXPLORE_PAGE_SIZE,
      order: FEED_EXPLORER_ORDER,
      sortMode,
    })

    const existingPages = queryClient.getQueryData<InfiniteData<ExplorePostsPage>>(restoreQueryKey)?.pages
    if (existingPages && existingPages.length > 0) {
      hasHydratedQuerySnapshotRef.current = true
      return
    }

    queryClient.setQueryData<InfiniteData<ExplorePostsPage>>(restoreQueryKey, {
      pages: restoredPages.map(toRestoredPage),
      pageParams:
        restoreQueryPageParamsRef.current?.length === restoredPages.length
          ? restoreQueryPageParamsRef.current
          : toRestoredPageParams({ savedAt: restored.savedAt, pages: restoredPages }),
    })
    hasHydratedQuerySnapshotRef.current = true
    hasAppliedRestoreSnapshotRef.current = true
  }, [currentTag, normalizedQuery, queryClient, sortMode])

  useEffect(() => {
    if (
      hasScheduledIdleRevalidateRef.current ||
      !hasAppliedRestoreSnapshotRef.current ||
      !restoreQueryPagesRef.current?.length ||
      !shouldRestoreFeedExplorerSession(sortMode)
    ) {
      return
    }

    const restored = restoreStateRef.current
    const activeTag = currentTag || ""
    if (restored?.tag !== activeTag || restored.q !== normalizedQuery) return

    const restoreQueryKey = toFeedExplorerInfiniteQueryKey({
      kw: normalizedQuery,
      tag: activeTag,
      pageSize: FEED_EXPLORE_PAGE_SIZE,
      order: FEED_EXPLORER_ORDER,
      sortMode,
    })

    hasScheduledIdleRevalidateRef.current = true
    return scheduleIdleRevalidate(() => {
      void queryClient.invalidateQueries({
        queryKey: restoreQueryKey,
        exact: true,
        refetchType: "active",
      })
    })
  }, [currentTag, normalizedQuery, queryClient, sortMode])

  const persistFeedExplorerState = useCallback(() => {
    if (typeof window === "undefined" || !shouldRestoreFeedExplorerSession(sortMode)) return
    persistFeedExplorerSnapshotState({
      queryClient,
      sortMode,
      snapshot: restoreSnapshotRef.current,
      lastStructureFingerprintRef,
      lastScrollBucketRef,
    })
  }, [queryClient, sortMode])

  const persistScrollCursor = useCallback(() => {
    if (typeof window === "undefined" || !shouldRestoreFeedExplorerSession(sortMode)) return
    persistFeedScrollCursorOnly({
      sortMode,
      tag: restoreSnapshotRef.current.tag,
      lastScrollBucketRef,
    })
  }, [sortMode])

  useEffect(() => {
    if (typeof window === "undefined" || typeof document === "undefined") return

    let scrollTimerId: number | null = null
    const flushPersist = () => {
      if (scrollTimerId !== null) {
        window.clearTimeout(scrollTimerId)
        scrollTimerId = null
      }
      if (cancelIdlePersistRef.current) {
        cancelIdlePersistRef.current()
        cancelIdlePersistRef.current = null
      }
      persistFeedExplorerState()
    }

    const handleScroll = () => {
      if (scrollTimerId !== null) window.clearTimeout(scrollTimerId)
      scrollTimerId = window.setTimeout(() => {
        scrollTimerId = null
        persistScrollCursor()
      }, 180)
    }

    const handleVisibilityChange = () => {
      if (document.visibilityState === "hidden") flushPersist()
    }

    window.addEventListener("scroll", handleScroll, { passive: true })
    window.addEventListener("pagehide", flushPersist)
    window.addEventListener("beforeunload", flushPersist)
    document.addEventListener("visibilitychange", handleVisibilityChange)
    router.events.on("routeChangeStart", flushPersist)

    return () => {
      if (scrollTimerId !== null) window.clearTimeout(scrollTimerId)
      if (cancelIdlePersistRef.current) {
        cancelIdlePersistRef.current()
        cancelIdlePersistRef.current = null
      }
      window.removeEventListener("scroll", handleScroll)
      window.removeEventListener("pagehide", flushPersist)
      window.removeEventListener("beforeunload", flushPersist)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      router.events.off("routeChangeStart", flushPersist)
    }
  }, [persistFeedExplorerState, persistScrollCursor, router.events])

  useEffect(() => {
    if (!shouldRestoreFeedExplorerSession(sortMode)) return

    const restoreState = restoreStateRef.current
    if (!restoreState || hasRestoredScrollRef.current) return
    if (restoreState.tag !== (currentTag || "") || restoreState.q !== normalizedQuery) return

    const targetPages = restoreTargetPagesRef.current
    if (loadedPagesCount < targetPages && hasNextPage && !isFetchingNextPage) {
      void fetchNextPage()
      return
    }

    if (isInitialLoading) return

    hasRestoredScrollRef.current = true
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: restoreState.scrollY, behavior: "auto" })
    })
  }, [
    currentTag,
    fetchNextPage,
    hasNextPage,
    isFetchingNextPage,
    isInitialLoading,
    loadedPagesCount,
    normalizedQuery,
    sortMode,
  ])

  return {
    hasRestoredScrollRef,
    restoreScrollY,
    restoreStateRef,
  }
}
