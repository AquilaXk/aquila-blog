/**
 * 참조 구현:
 * - timlrx/tailwind-nextjs-starter-blog (layouts/ListLayoutWithTags.tsx, MIT License)
 * - shadcn-ui/ui (apps/v4/registry/new-york-v4/ui/dropdown-menu.tsx, MIT License)
 * - lucide-icons/lucide (icons/chevron-down.svg, icons/check.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import {
  startTransition,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type KeyboardEvent,
} from "react"
import SearchInput from "./SearchInput"
import PinnedPosts from "./PostList/PinnedPosts"
import PostList from "./PostList"
import TagList from "./TagList"
import type { AdminProfile } from "src/hooks/useAdminProfile"
import useExplorePostsQuery from "src/hooks/useExplorePostsQuery"
import { useDebouncedValue } from "src/hooks/useDebouncedValue"
import { useRouter } from "next/router"
import { replaceShallowRoutePreservingScroll } from "src/libs/router"
import { FEED_EXPLORE_PAGE_SIZE } from "src/constants/feed"
import { normalizeKeywordQuery, normalizeOptionalTagQuery } from "src/libs/query/normalize"
import { useLanguage } from "src/libs/language"
import type { TPost } from "src/types"
import { ExplorerCard, FeedBody, FilterContextBar } from "./FeedExplorer.styles"
import { FEED_EXPLORER_ORDER, shouldRestoreFeedExplorerSession } from "./FeedExplorerRestoreModel"
import {
  enqueuePendingReplacedRouteQ,
  extractRawRouteQueryValue,
  INITIAL_FEED_ROUTE_QUERY_SYNC_STATE,
  resolveFeedFilterSummary,
  resolveFeedRouteQuerySync,
  type FeedRouteQuerySyncState,
} from "./FeedRouteQuerySyncModel"
import {
  FEED_SORT_OPTIONS,
  feedSortOptionId,
  resolveFeedSortListboxKeyDown,
  resolveFeedSortTriggerKeyDown,
  type FeedSortMode,
} from "./FeedSortMenuModel"
import { useFeedExplorerSessionRestore } from "./useFeedExplorerSessionRestore"
import { focusTopicsRailElement } from "src/layouts/RootLayout/Header/NavBarSearchModel"
import { Toast } from "src/design-system/Toast"

const LOAD_MORE_THROTTLE_MS = 800
const LOAD_MORE_OBSERVER_THROTTLE_MS = 180

type FeedExplorerProps = {
  adminProfile?: AdminProfile | null
  initialBootstrapDegraded?: boolean
}

const resolveSortOptionLabel = (
  value: FeedSortMode,
  t: (key: "sortLatest" | "sortOldest" | "sortTitle") => string
) => {
  switch (value) {
    case "latest":
      return t("sortLatest")
    case "oldest":
      return t("sortOldest")
    case "title":
      return t("sortTitle")
    default: {
      const _exhaustive: never = value
      return _exhaustive
    }
  }
}

const FeedExplorer: React.FC<FeedExplorerProps> = ({
  initialBootstrapDegraded = false,
}) => {
  const { t } = useLanguage()
  const router = useRouter()
  const [q, setQ] = useState(() =>
    router.isReady ? normalizeKeywordQuery(extractRawRouteQueryValue(router.query.q)) : ""
  )
  const [sortOpen, setSortOpen] = useState(false)
  const [sortActiveIndex, setSortActiveIndex] = useState(0)
  const [isComposing, setIsComposing] = useState(false)
  const [dismissedRetainedError, setDismissedRetainedError] = useState(false)
  const searchInputRef = useRef<HTMLInputElement | null>(null)
  const sortMenuRef = useRef<HTMLDivElement | null>(null)
  const sortTriggerRef = useRef<HTMLButtonElement | null>(null)
  const sortListboxRef = useRef<HTMLDivElement | null>(null)
  const routeQuerySyncStateRef = useRef<FeedRouteQuerySyncState>(
    INITIAL_FEED_ROUTE_QUERY_SYNC_STATE
  )
  const currentTag = normalizeOptionalTagQuery(
    typeof router.query.tag === "string" ? router.query.tag : undefined
  )
  const rawRouteQ = extractRawRouteQueryValue(router.query.q)
  const routeQ = normalizeKeywordQuery(rawRouteQ)
  const rawRouteSort = typeof router.query.sort === "string" ? router.query.sort.trim() : ""
  const sortMode: FeedSortMode =
    rawRouteSort === "oldest" || rawRouteSort === "title" ? rawRouteSort : "latest"
  const normalizedInputQuery = normalizeKeywordQuery(q)
  const isInputSyncedWithRoute =
    router.isReady && !isComposing && normalizedInputQuery === routeQ
  const debouncedQ = useDebouncedValue(q, isComposing, isInputSyncedWithRoute)
  const normalizedQuery = normalizeKeywordQuery(debouncedQ)

  const replaceExploreRouteQuery = useCallback(
    (params: {
      nextQ?: string
      nextSort?: FeedSortMode
      nextTag?: string | null
    } = {}) => {
      if (!router.isReady) return
      const nextQ = params.nextQ ?? normalizedQuery
      const nextSort = params.nextSort ?? sortMode
      const nextTag = params.nextTag === undefined ? currentTag : (params.nextTag ?? undefined)
      const desiredQ = normalizeKeywordQuery(nextQ) || undefined
      const desiredSort = nextSort === "latest" ? undefined : nextSort
      const hasRedundantQ = "q" in router.query && !desiredQ
      const hasNonCanonicalQ =
        desiredQ !== undefined &&
        (Array.isArray(router.query.q) || router.query.q !== desiredQ)
      const hasRedundantSort = "sort" in router.query && !desiredSort
      const hasDeprecatedCategory = "category" in router.query
      const tagChanged = nextTag !== currentTag

      if (
        routeQ === (desiredQ ?? "") &&
        sortMode === nextSort &&
        !hasRedundantQ &&
        !hasNonCanonicalQ &&
        !hasRedundantSort &&
        !hasDeprecatedCategory &&
        !tagChanged
      ) {
        return
      }

      const nextDesiredRouteQ = desiredQ ?? ""
      if (nextDesiredRouteQ !== routeQ) {
        routeQuerySyncStateRef.current = enqueuePendingReplacedRouteQ(
          routeQuerySyncStateRef.current,
          nextDesiredRouteQ
        )
      }
      const {
        category: _deprecatedCategory,
        q: _prevQ,
        sort: _prevSort,
        tag: _prevTag,
        ...restQuery
      } = router.query

      startTransition(() => {
        void replaceShallowRoutePreservingScroll(router, {
          pathname: "/",
          query: {
            ...restQuery,
            ...(nextTag ? { tag: nextTag } : {}),
            ...(desiredQ ? { q: desiredQ } : {}),
            ...(desiredSort ? { sort: desiredSort } : {}),
          },
        })
      })
    },
    [currentTag, normalizedQuery, routeQ, router, sortMode]
  )

  useEffect(() => {
    const decision = resolveFeedRouteQuerySync({
      isRouterReady: router.isReady,
      isComposing,
      routeQ,
      normalizedInputQ: normalizedInputQuery,
      normalizedDebouncedQ: normalizedQuery,
      state: routeQuerySyncStateRef.current,
    })
    routeQuerySyncStateRef.current = decision.nextState

    switch (decision.kind) {
      case "noop":
        return
      case "sync-input-from-route":
        setQ(decision.nextInput)
        return
      case "replace-route-from-input":
        replaceExploreRouteQuery({ nextQ: decision.nextQ })
        return
      default: {
        const _exhaustive: never = decision
        return _exhaustive
      }
    }
  }, [
    isComposing,
    normalizedInputQuery,
    normalizedQuery,
    replaceExploreRouteQuery,
    routeQ,
    router.isReady,
  ])

  useEffect(() => {
    if (typeof window === "undefined") return
    if (window.location.hash === "#topics" || router.asPath.endsWith("#topics")) {
      window.requestAnimationFrame(() => focusTopicsRailElement())
    }
  }, [router.asPath])

  const {
    allPosts,
    pinnedPosts,
    regularPosts,
    totalCount,
    loadedPagesCount,
    hasNextPage,
    isInitialLoading,
    isInitialLoadError,
    isRetainedDataError,
    hasInitialLoadSucceeded,
    isFetchingNextPage,
    isFetchNextPageError,
    fetchNextPage,
    refetchInitialPage,
  } = useExplorePostsQuery({
    kw: debouncedQ,
    tag: currentTag,
    pageSize: FEED_EXPLORE_PAGE_SIZE,
    order: FEED_EXPLORER_ORDER,
    sortMode,
    enabled: router.isReady,
  })
  const handleRestoreSortMode = useCallback(
    (nextSort: FeedSortMode, restoredQ?: string) => {
      replaceExploreRouteQuery({
        nextSort,
        nextQ: routeQ || normalizedQuery || restoredQ || "",
      })
    },
    [normalizedQuery, replaceExploreRouteQuery, routeQ]
  )
  const { hasRestoredScrollRef, restoreScrollY, restoreStateRef } = useFeedExplorerSessionRestore({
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
    setSortMode: handleRestoreSortMode,
    sortMode,
  })
  useEffect(() => {
    if (!isRetainedDataError) {
      setDismissedRetainedError(false)
    }
  }, [isRetainedDataError])
  const loadMoreTriggerRef = useRef<HTMLDivElement | null>(null)
  const lastLoadMoreAtRef = useRef(0)
  const lastObserverTriggerAtRef = useRef(0)
  const hasNextPageRef = useRef(hasNextPage)
  const isFetchingNextPageRef = useRef(isFetchingNextPage)
  const isFetchNextPageErrorRef = useRef(isFetchNextPageError)

  useEffect(() => {
    hasNextPageRef.current = hasNextPage
  }, [hasNextPage])

  useEffect(() => {
    isFetchingNextPageRef.current = isFetchingNextPage
  }, [isFetchingNextPage])

  useEffect(() => {
    isFetchNextPageErrorRef.current = isFetchNextPageError
  }, [isFetchNextPageError])

  const closeSortMenu = useCallback((restoreTriggerFocus: boolean) => {
    setSortOpen(false)
    if (!restoreTriggerFocus) return
    window.requestAnimationFrame(() => {
      sortTriggerRef.current?.focus()
    })
  }, [])

  useEffect(() => {
    if (!sortOpen) return

    const handlePointerDown = (event: PointerEvent) => {
      if (sortMenuRef.current?.contains(event.target as Node)) return
      closeSortMenu(true)
    }

    document.addEventListener("pointerdown", handlePointerDown)
    const frameId = window.requestAnimationFrame(() => {
      sortListboxRef.current?.focus()
    })
    return () => {
      document.removeEventListener("pointerdown", handlePointerDown)
      window.cancelAnimationFrame(frameId)
    }
  }, [closeSortMenu, sortOpen])

  const handleLoadMore = useCallback(() => {
    if (isFetchNextPageErrorRef.current || !hasNextPageRef.current || isFetchingNextPageRef.current) return
    const now = Date.now()
    if (now - lastLoadMoreAtRef.current < LOAD_MORE_THROTTLE_MS) return
    lastLoadMoreAtRef.current = now
    void fetchNextPage()
  }, [fetchNextPage])
  const handleRetryLoadMore = useCallback(() => {
    if (!hasNextPageRef.current || isFetchingNextPageRef.current) return
    lastLoadMoreAtRef.current = 0
    void fetchNextPage()
  }, [fetchNextPage])
  const handleLoadMoreRef = useRef(handleLoadMore)

  useEffect(() => {
    handleLoadMoreRef.current = handleLoadMore
  }, [handleLoadMore])

  useEffect(() => {
    const target = loadMoreTriggerRef.current
    if (!target) return

    const observer = new IntersectionObserver(
      (entries) => {
        if (!entries.some((entry) => entry.isIntersecting)) return
        if (isFetchNextPageErrorRef.current) return
        if (typeof document !== "undefined" && document.visibilityState !== "visible") return
        const now = Date.now()
        if (now - lastObserverTriggerAtRef.current < LOAD_MORE_OBSERVER_THROTTLE_MS) return
        lastObserverTriggerAtRef.current = now
        handleLoadMoreRef.current()
      },
      {
        rootMargin: "220px 0px",
      }
    )

    observer.observe(target)
    return () => observer.disconnect()
  }, [])

  const hasFilter = Boolean(normalizedQuery || currentTag)
  const rawVisiblePosts = resolveFeedVisiblePosts(pinnedPosts, regularPosts, isRetainedDataError)
  const visiblePosts = hasFilter
    ? {
        pinnedPosts: [] as TPost[],
        regularPosts:
          allPosts.length > 0
            ? allPosts
            : [...rawVisiblePosts.pinnedPosts, ...rawVisiblePosts.regularPosts],
      }
    : rawVisiblePosts
  const loadedCount = visiblePosts.pinnedPosts.length + visiblePosts.regularPosts.length
  const resultCount = totalCount > 0 ? Math.max(totalCount, loadedCount) : loadedCount
  const showBootstrapDegraded = initialBootstrapDegraded && !hasInitialLoadSucceeded
  const filterSummary = useMemo(
    () => resolveFeedFilterSummary(normalizedQuery, currentTag, t),
    [currentTag, normalizedQuery, t]
  )

  const handleClearFilters = useCallback(() => {
    setIsComposing(false)
    setQ("")
    replaceExploreRouteQuery({
      nextQ: "",
      nextSort: "latest",
      nextTag: null,
    })
  }, [replaceExploreRouteQuery])
  const currentSortLabel = resolveSortOptionLabel(sortMode, t)

  const handleSortSelect = useCallback(
    (value: FeedSortMode) => {
      if (value !== sortMode) {
        if (!shouldRestoreFeedExplorerSession(value) || shouldRestoreFeedExplorerSession(sortMode)) {
          restoreStateRef.current = null
          hasRestoredScrollRef.current = true
        }
        window.scrollTo({ top: 0, behavior: "auto" })
        replaceExploreRouteQuery({ nextSort: value })
      }
      closeSortMenu(true)
    },
    [closeSortMenu, hasRestoredScrollRef, replaceExploreRouteQuery, restoreStateRef, sortMode]
  )

  const openSortMenu = useCallback((activeIndex: number) => {
    setSortActiveIndex(activeIndex)
    setSortOpen(true)
  }, [])

  const handleSortTriggerKeyDown = useCallback(
    (event: KeyboardEvent<HTMLButtonElement>) => {
      const result = resolveFeedSortTriggerKeyDown(event.key, FEED_SORT_OPTIONS, sortMode)
      if (result.type === "none") return
      event.preventDefault()
      if (result.type === "open") {
        openSortMenu(result.activeIndex)
      }
    },
    [openSortMenu, sortMode]
  )

  const handleSortListboxKeyDown = useCallback(
    (event: KeyboardEvent<HTMLDivElement>) => {
      const result = resolveFeedSortListboxKeyDown(event.key, sortActiveIndex, FEED_SORT_OPTIONS)
      if (result.type === "none") return
      event.preventDefault()
      if (result.type === "close") {
        closeSortMenu(true)
        return
      }
      if (result.type === "move") {
        setSortActiveIndex(result.activeIndex)
        return
      }
      if (result.type === "select") {
        handleSortSelect(result.value)
      }
    },
    [closeSortMenu, handleSortSelect, sortActiveIndex]
  )

  const activeSortOptionId =
    sortActiveIndex >= 0 && sortActiveIndex < FEED_SORT_OPTIONS.length
      ? feedSortOptionId(FEED_SORT_OPTIONS[sortActiveIndex].value)
      : undefined

  return (
    <>
      <PinnedPosts posts={visiblePosts.pinnedPosts} />
      <ExplorerCard>
        <div className="feedTitle">
          <h1 className="feedHeading">{currentTag ? currentTag : t("recentPosts")}</h1>
        </div>
        <div className="searchSlot">
          <SearchInput
            inputRef={searchInputRef}
            value={q}
            onClear={() => {
              setIsComposing(false)
              setQ("")
            }}
            onChange={(event) => setQ(event.target.value)}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={() => setIsComposing(false)}
          />
          <div
            className="sortDropdown"
            ref={sortMenuRef}
            onBlur={(event) => {
              if (!event.currentTarget.contains(event.relatedTarget as Node | null)) {
                closeSortMenu(false)
              }
            }}
          >
            <button
              type="button"
              ref={sortTriggerRef}
              className="sortTrigger"
              aria-haspopup="listbox"
              aria-expanded={sortOpen}
              aria-controls="feed-sort-listbox"
              aria-label={t("sortTriggerLabel")}
              onClick={() => {
                if (sortOpen) {
                  closeSortMenu(false)
                  return
                }
                const selectedIndex = Math.max(
                  0,
                  FEED_SORT_OPTIONS.findIndex((option) => option.value === sortMode)
                )
                openSortMenu(selectedIndex)
              }}
              onKeyDown={handleSortTriggerKeyDown}
            >
              {currentSortLabel}
              <span className="sortChevron" aria-hidden="true">
                <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                  <path d="m6 9 6 6 6-6" />
                </svg>
              </span>
            </button>
            {sortOpen && (
              <div
                id="feed-sort-listbox"
                ref={sortListboxRef}
                className="sortMenu"
                role="listbox"
                tabIndex={0}
                aria-label={t("sortTriggerLabel")}
                aria-activedescendant={activeSortOptionId}
                onKeyDown={handleSortListboxKeyDown}
              >
                {FEED_SORT_OPTIONS.map((option, index) => (
                  <button
                    type="button"
                    key={option.value}
                    id={feedSortOptionId(option.value)}
                    className="sortOption"
                    role="option"
                    tabIndex={-1}
                    aria-selected={sortMode === option.value}
                    data-active={sortActiveIndex === index}
                    data-selected={sortMode === option.value}
                    onClick={() => handleSortSelect(option.value)}
                    onMouseEnter={() => setSortActiveIndex(index)}
                  >
                    <span>{resolveSortOptionLabel(option.value, t)}</span>
                    {sortMode === option.value ? (
                      <svg className="sortCheck" viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                        <path d="M20 6 9 17l-5-5" />
                      </svg>
                    ) : null}
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>
      </ExplorerCard>
      <FeedBody data-sticky-rail-safe="true">
        <aside className="tagColumn">
          <TagList />
        </aside>
        <section className="postColumn">
          {hasFilter && (
            <FilterContextBar>
              <div className="contextMain">
                <strong className="contextCount">
                  {`${resultCount}${t("filterResultUnit")}`}
                </strong>
                <span className="filterSummary">{filterSummary}</span>
              </div>
              <div className="contextActions">
                <button type="button" className="resetButton" onClick={handleClearFilters}>
                  {t("filterReset")}
                </button>
              </div>
            </FilterContextBar>
          )}
          <PostList
            posts={visiblePosts.regularPosts}
            searchQuery={normalizedQuery}
            sortMode={sortMode}
            hasFilter={hasFilter}
            hasSearchFilter={Boolean(normalizedQuery)}
            hasExternalResults={visiblePosts.pinnedPosts.length > 0}
            onClearFilters={handleClearFilters}
            isInitialLoading={isInitialLoading}
            isInitialLoadError={
              isInitialLoadError ||
              (isRetainedDataError && resultCount === 0) ||
              (showBootstrapDegraded && resultCount === 0)
            }
            isFetchingNextPage={isFetchingNextPage}
            isFetchNextPageError={isFetchNextPageError}
            hasNextPage={hasNextPage}
            restoreScrollY={restoreScrollY}
            onLoadMore={handleLoadMore}
            onRetryInitialLoad={refetchInitialPage}
            onRetryLoadMore={handleRetryLoadMore}
            loadMoreTriggerRef={loadMoreTriggerRef}
          />
        </section>
      </FeedBody>
      <Toast
        open={Boolean(isRetainedDataError && resultCount > 0 && !dismissedRetainedError)}
        tone="danger"
        message={t("feedRefetchError")}
        onOpenChange={(open) => {
          if (!open) setDismissedRetainedError(true)
        }}
        actions={
          <button type="button" onClick={() => void refetchInitialPage()}>
            {t("initialErrorRetry")}
          </button>
        }
      />
    </>
  )
}

export default FeedExplorer
export const resolveFeedVisiblePosts = <T,>(
  pinnedPosts: T[],
  regularPosts: T[],
  _isRetainedDataError: boolean
) => ({ pinnedPosts, regularPosts })
