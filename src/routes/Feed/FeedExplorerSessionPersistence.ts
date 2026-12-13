import type { InfiniteData, QueryClient } from "src/libs/react-query"
import type { ExplorePostsPage } from "src/libs/staticContent/types"
import { FEED_EXPLORE_PAGE_SIZE } from "src/constants/feed"
import { normalizeKeywordQuery, normalizeTagQuery } from "src/libs/query/normalize"
import {
  getSafeSessionStorage,
  safeStorageGetItem,
  safeStorageRemoveItem,
  safeStorageSetItem,
} from "src/libs/storage/safeStorage"
import {
  FEED_EXPLORER_ORDER,
  FEED_EXPLORER_SCROLL_BUCKET_PX,
  FEED_EXPLORER_SNAPSHOT_MAX_BYTES,
  getFeedExplorerCursorKey,
  getFeedExplorerRestoreKey,
  getFeedExplorerSnapshotKey,
  isCursorOnlyPublicFeedRestoreSnapshot,
  parseFeedExplorerCursorScrollY,
  parseFeedExplorerRestoreSnapshot,
  parseFeedExplorerRestoreState,
  pruneFeedExplorerStateStorage,
  resolveSnapshotPageCap,
  toFeedExplorerInfiniteQueryKey,
  toRestoredPageParams,
  toSnapshotPage,
  toSnapshotPageParam,
  type FeedExplorerRestoreSnapshot,
  type FeedExplorerRestoreState,
  type FeedExplorerSnapshotPage,
  type FeedExplorerSnapshotPageParam,
} from "./FeedExplorerRestoreModel"
import type { FeedSortMode } from "./FeedSortMenuModel"

const safeGetSessionItem = (key: string): string | null => safeStorageGetItem("session", key)
const safeSetSessionItem = (key: string, value: string): boolean =>
  safeStorageSetItem("session", key, value)
const safeRemoveSessionItem = (key: string): void => {
  safeStorageRemoveItem("session", key)
}

export const pruneSafeSessionExplorerStorage = () => {
  const sessionStore = getSafeSessionStorage()
  if (!sessionStore) return
  try {
    pruneFeedExplorerStateStorage(sessionStore)
  } catch {}
}

export const shouldApplyRestoredFeedSession = (
  restored: FeedExplorerRestoreState | null,
  routerQuery: Record<string, unknown>,
  currentTag: string
): boolean => {
  if (!restored || restored.tag !== currentTag) return false

  if ("q" in routerQuery && routerQuery.q !== undefined) {
    const rawRouteQ = typeof routerQuery.q === "string" ? routerQuery.q.trim() : ""
    const normalizedRouteQ = normalizeKeywordQuery(rawRouteQ)
    if (restored.q !== normalizedRouteQ) return false
  }

  const routeSort = routerQuery.sort
  if (routeSort === "latest" || routeSort === "oldest" || routeSort === "title") {
    if ((restored.sortMode ?? "latest") !== routeSort) return false
  }

  return true
}

export const resolveInitialRestoredSession = ({
  restoreStorageKey,
  routerQuery,
  currentTag,
}: {
  restoreStorageKey: string
  routerQuery: Record<string, unknown>
  currentTag: string
}): {
  effectiveRestored: FeedExplorerRestoreState
  hasExplicitRouteSort: boolean
  hasExplicitRouteQ: boolean
  restoredPages: FeedExplorerSnapshotPage[] | null
  restoredPageParams: FeedExplorerSnapshotPageParam[] | null
} | null => {
  let resolvedRestoreKey = restoreStorageKey
  let restored = parseFeedExplorerRestoreState(safeGetSessionItem(resolvedRestoreKey))
  const hasExplicitRouteSort =
    routerQuery.sort === "latest" || routerQuery.sort === "oldest" || routerQuery.sort === "title"
  if (!hasExplicitRouteSort) {
    const sortCandidates: FeedSortMode[] = ["latest", "oldest", "title"]
    for (const candidateSort of sortCandidates) {
      const candidateKey = getFeedExplorerRestoreKey(
        currentTag,
        FEED_EXPLORE_PAGE_SIZE,
        FEED_EXPLORER_ORDER,
        candidateSort
      )
      const candidateState = parseFeedExplorerRestoreState(safeGetSessionItem(candidateKey))
      if (
        candidateState &&
        candidateState.tag === currentTag &&
        (!restored || candidateState.savedAt > restored.savedAt)
      ) {
        restored = candidateState
        resolvedRestoreKey = candidateKey
      }
    }
  }
  if (!shouldApplyRestoredFeedSession(restored, routerQuery, currentTag) || !restored) {
    return null
  }

  const cursorEntry = parseFeedExplorerCursorScrollY(
    safeGetSessionItem(getFeedExplorerCursorKey(resolvedRestoreKey))
  )
  const effectiveScrollY =
    cursorEntry && cursorEntry.savedAt >= restored.savedAt ? cursorEntry.scrollY : restored.scrollY
  const effectiveRestored: FeedExplorerRestoreState = {
    ...restored,
    scrollY: effectiveScrollY,
  }

  let restoredPages: FeedExplorerSnapshotPage[] | null = null
  let restoredPageParams: FeedExplorerSnapshotPageParam[] | null = null
  const restoredSnapshot = parseFeedExplorerRestoreSnapshot(
    safeGetSessionItem(getFeedExplorerSnapshotKey(resolvedRestoreKey))
  )
  if (
    restoredSnapshot?.pages?.length &&
    (restored.q.length > 0 || isCursorOnlyPublicFeedRestoreSnapshot(restoredSnapshot))
  ) {
    const slicedPages = restoredSnapshot.pages.slice(0, resolveSnapshotPageCap())
    restoredPages = slicedPages
    restoredPageParams = toRestoredPageParams({
      ...restoredSnapshot,
      pages: slicedPages,
      pageParams: restoredSnapshot.pageParams?.slice(0, slicedPages.length),
    })
  }

  return {
    effectiveRestored,
    hasExplicitRouteSort,
    hasExplicitRouteQ: "q" in routerQuery && routerQuery.q !== undefined,
    restoredPages,
    restoredPageParams,
  }
}

const writeSnapshotPagesToSessionStorage = (
  snapshotKey: string,
  savedAt: number,
  queryData: InfiniteData<ExplorePostsPage> | undefined
) => {
  const pages = queryData?.pages ?? []
  if (pages.length === 0) {
    safeRemoveSessionItem(snapshotKey)
    return
  }

  const snapshotPages = pages.slice(0, resolveSnapshotPageCap()).map(toSnapshotPage)
  const snapshotPageParams = (queryData?.pageParams ?? [])
    .slice(0, snapshotPages.length)
    .map(toSnapshotPageParam)
  const snapshotPayload: FeedExplorerRestoreSnapshot = {
    savedAt,
    pages: snapshotPages,
    ...(snapshotPageParams.length === snapshotPages.length ? { pageParams: snapshotPageParams } : {}),
  }
  const snapshotJson = JSON.stringify(snapshotPayload)
  if (snapshotJson.length <= FEED_EXPLORER_SNAPSHOT_MAX_BYTES) {
    safeSetSessionItem(snapshotKey, snapshotJson)
  } else {
    safeRemoveSessionItem(snapshotKey)
  }
}

export const persistFeedExplorerSnapshotState = ({
  queryClient,
  sortMode,
  snapshot,
  lastStructureFingerprintRef,
  lastScrollBucketRef,
}: {
  queryClient: QueryClient
  sortMode: FeedSortMode
  snapshot: { q: string; tag: string; loadedPagesCount: number }
  lastStructureFingerprintRef: { current: string }
  lastScrollBucketRef: { current: number }
}) => {
  const normalizedSnapshotTag = normalizeTagQuery(snapshot.tag)
  const normalizedSnapshotQuery = normalizeKeywordQuery(snapshot.q)
  const restoreKey = getFeedExplorerRestoreKey(
    normalizedSnapshotTag,
    FEED_EXPLORE_PAGE_SIZE,
    FEED_EXPLORER_ORDER,
    sortMode
  )
  const snapshotKey = getFeedExplorerSnapshotKey(restoreKey)
  const cursorKey = getFeedExplorerCursorKey(restoreKey)
  const scrollY = Math.max(0, Math.trunc(window.scrollY || 0))
  const loadedPages = Math.max(1, snapshot.loadedPagesCount)
  const scrollBucket = Math.trunc(scrollY / FEED_EXPLORER_SCROLL_BUCKET_PX)
  const structureFingerprint = `${normalizedSnapshotQuery}\u0000${normalizedSnapshotTag}\u0000${loadedPages}\u0000${sortMode}`

  if (
    lastStructureFingerprintRef.current === structureFingerprint &&
    lastScrollBucketRef.current === scrollBucket
  ) {
    return
  }

  const savedAt = Date.now()
  if (lastStructureFingerprintRef.current === structureFingerprint) {
    safeSetSessionItem(cursorKey, JSON.stringify({ scrollY, savedAt }))
    lastScrollBucketRef.current = scrollBucket
    return
  }

  const state: FeedExplorerRestoreState = {
    q: normalizedSnapshotQuery,
    tag: normalizedSnapshotTag,
    scrollY,
    loadedPages,
    savedAt,
    sortMode,
  }
  safeSetSessionItem(restoreKey, JSON.stringify(state))
  safeSetSessionItem(cursorKey, JSON.stringify({ scrollY, savedAt }))
  lastStructureFingerprintRef.current = structureFingerprint
  lastScrollBucketRef.current = scrollBucket

  const feedQueryKey = toFeedExplorerInfiniteQueryKey({
    kw: normalizedSnapshotQuery,
    tag: normalizedSnapshotTag,
    pageSize: FEED_EXPLORE_PAGE_SIZE,
    order: FEED_EXPLORER_ORDER,
    sortMode,
  })
  const queryData = queryClient.getQueryData<InfiniteData<ExplorePostsPage>>(feedQueryKey)
  writeSnapshotPagesToSessionStorage(snapshotKey, savedAt, queryData)
  pruneSafeSessionExplorerStorage()
}

export const persistFeedScrollCursorOnly = ({
  sortMode,
  tag,
  lastScrollBucketRef,
}: {
  sortMode: FeedSortMode
  tag: string
  lastScrollBucketRef: { current: number }
}) => {
  const normalizedSnapshotTag = normalizeTagQuery(tag)
  const scrollY = Math.max(0, Math.trunc(window.scrollY || 0))
  const scrollBucket = Math.trunc(scrollY / FEED_EXPLORER_SCROLL_BUCKET_PX)
  if (lastScrollBucketRef.current === scrollBucket) return
  const restoreKey = getFeedExplorerRestoreKey(
    normalizedSnapshotTag,
    FEED_EXPLORE_PAGE_SIZE,
    FEED_EXPLORER_ORDER,
    sortMode
  )
  safeSetSessionItem(
    getFeedExplorerCursorKey(restoreKey),
    JSON.stringify({ scrollY, savedAt: Date.now() })
  )
  lastScrollBucketRef.current = scrollBucket
}
