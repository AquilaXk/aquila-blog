import { type InfiniteData, useQueryClient } from "src/libs/react-query"
import type { NextRouter } from "next/router"
import {
  type Dispatch,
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

type PendingRestoreSnapshot = {
  pages: FeedExplorerSnapshotPage[]
  pageParams: FeedExplorerSnapshotPageParam[] | null
}

type FeedRestoreFsm =
  | { phase: "idle" }
  | {
      phase: "restoring"
      state: FeedExplorerRestoreState
      targetPages: number
      pendingSnapshot: PendingRestoreSnapshot | null
    }
  | { phase: "restored" }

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
  cancelRestore: () => void
  restoreScrollY: number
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
  const fsmRef = useRef<FeedRestoreFsm>({ phase: "idle" })
  const [restoreScrollY, setRestoreScrollY] = useState(0)
  const lastStructureFingerprintRef = useRef("")
  const lastScrollBucketRef = useRef(-1)
  const initializedAsPathRef = useRef<string | null>(null)
  const restoreSnapshotRef = useRef({
    q: "",
    tag: "",
    loadedPagesCount: 1,
  })

  const restoreStorageKey = useMemo(
    () => getFeedExplorerRestoreKey(currentTag || "", FEED_EXPLORE_PAGE_SIZE, FEED_EXPLORER_ORDER, sortMode),
    [currentTag, sortMode]
  )

  const cancelRestore = useCallback(() => {
    fsmRef.current = { phase: "restored" }
  }, [])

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
      fsmRef.current = { phase: "restored" }
      setRestoreScrollY(0)
      initializedAsPathRef.current = router.asPath
    }
  }, [router.asPath, router.isReady])

  useEffect(() => {
    if (!router.isReady || typeof window === "undefined") return
    const current = fsmRef.current
    switch (current.phase) {
      case "restoring":
      case "restored":
        return
      case "idle":
        break
      default: {
        const _exhaustive: never = current
        return _exhaustive
      }
    }

    initializedAsPathRef.current = router.asPath
    pruneSafeSessionExplorerStorage()

    const resolved = resolveInitialRestoredSession({
      restoreStorageKey,
      routerQuery: router.query,
      currentTag: currentTag || "",
    })
    if (!resolved) {
      fsmRef.current = { phase: "restored" }
      return
    }

    const { effectiveRestored, hasExplicitRouteSort, hasExplicitRouteQ, restoredPages, restoredPageParams } =
      resolved
    fsmRef.current = {
      phase: "restoring",
      state: effectiveRestored,
      targetPages: Math.min(resolveRestorePageCap(), Math.max(1, effectiveRestored.loadedPages)),
      pendingSnapshot: restoredPages
        ? { pages: restoredPages, pageParams: restoredPageParams }
        : null,
    }
    setRestoreScrollY(effectiveRestored.scrollY)
    if (effectiveRestored.q.length > 0 && !hasExplicitRouteQ) {
      setQ(effectiveRestored.q)
    }
    if (effectiveRestored.sortMode && !hasExplicitRouteSort) {
      setSortMode?.(effectiveRestored.sortMode, effectiveRestored.q)
    }
  }, [currentTag, restoreStorageKey, router.asPath, router.isReady, router.query, setQ, setSortMode])

  useEffect(() => {
    const current = fsmRef.current
    switch (current.phase) {
      case "idle":
      case "restored":
        return
      case "restoring": {
        const snapshot = current.pendingSnapshot
        if (!snapshot || snapshot.pages.length === 0) return

        const activeTag = currentTag || ""
        if (current.state.tag !== activeTag || current.state.q !== normalizedQuery) return
        if (!shouldRestoreFeedExplorerSession(sortMode)) return

        const restoreQueryKey = toFeedExplorerInfiniteQueryKey({
          kw: normalizedQuery,
          tag: activeTag,
          pageSize: FEED_EXPLORE_PAGE_SIZE,
          order: FEED_EXPLORER_ORDER,
          sortMode,
        })

        const existingPages =
          queryClient.getQueryData<InfiniteData<ExplorePostsPage>>(restoreQueryKey)?.pages
        if (!existingPages || existingPages.length === 0) {
          queryClient.setQueryData<InfiniteData<ExplorePostsPage>>(restoreQueryKey, {
            pages: snapshot.pages.map(toRestoredPage),
            pageParams:
              snapshot.pageParams?.length === snapshot.pages.length
                ? snapshot.pageParams
                : toRestoredPageParams({
                    savedAt: current.state.savedAt,
                    pages: snapshot.pages,
                  }),
          })
        }

        fsmRef.current = {
          ...current,
          pendingSnapshot: null,
        }
        return
      }
      default: {
        const _exhaustive: never = current
        return _exhaustive
      }
    }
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
      window.removeEventListener("scroll", handleScroll)
      window.removeEventListener("pagehide", flushPersist)
      window.removeEventListener("beforeunload", flushPersist)
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      router.events.off("routeChangeStart", flushPersist)
    }
  }, [persistFeedExplorerState, persistScrollCursor, router.events])

  useEffect(() => {
    if (!shouldRestoreFeedExplorerSession(sortMode)) return

    const current = fsmRef.current
    switch (current.phase) {
      case "idle":
      case "restored":
        return
      case "restoring": {
        if (current.state.tag !== (currentTag || "") || current.state.q !== normalizedQuery) return

        if (loadedPagesCount < current.targetPages && hasNextPage && !isFetchingNextPage) {
          void fetchNextPage()
          return
        }

        if (isInitialLoading) return

        const targetScrollY = current.state.scrollY
        fsmRef.current = { phase: "restored" }
        window.requestAnimationFrame(() => {
          window.scrollTo({ top: targetScrollY, behavior: "auto" })
        })
        return
      }
      default: {
        const _exhaustive: never = current
        return _exhaustive
      }
    }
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
    cancelRestore,
    restoreScrollY,
  }
}
