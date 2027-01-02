import React, { RefObject, memo, useEffect, useRef, useState } from "react"
import styled from "@emotion/styled"
import PostCard from "src/routes/Feed/PostList/PostCard"
import InitialLoadErrorState from "src/routes/Feed/PostList/InitialLoadErrorState"
import { skeletonShimmerCss } from "src/design-system/StatePresenters"
import { TPost } from "src/types"
import { useLanguage } from "src/libs/language"
import { resolveFeedInitialMountCount } from "../FeedExplorerRestoreModel"
import type { FeedSortMode } from "../FeedSortMenuModel"
import {
  EmptyPostState,
  FilterLoadingState,
  PostListStatesWrapper,
} from "./PostListStates"

type Props = {
  posts: TPost[]
  searchQuery?: string
  sortMode?: FeedSortMode
  hasFilter?: boolean
  hasSearchFilter?: boolean
  hasExternalResults?: boolean
  onClearFilters?: () => void
  isInitialLoading?: boolean
  isInitialLoadError?: boolean
  isFetchingNextPage?: boolean
  isFetchNextPageError?: boolean
  hasNextPage?: boolean
  restoreScrollY?: number
  onLoadMore?: () => void
  onRetryInitialLoad?: () => void
  onRetryLoadMore?: () => void
  loadMoreTriggerRef?: RefObject<HTMLDivElement | null>
}

const INITIAL_SKELETON_KEYS = Array.from({ length: 6 }, (_, index) => `skeleton-initial-${index}`)
const NEXT_SKELETON_KEYS = Array.from({ length: 4 }, (_, index) => `skeleton-next-${index}`)
const DEFERRED_MOUNT_INITIAL_COUNT = 8
const DEFERRED_MOUNT_BATCH_COUNT = 8
const DEFERRED_MOUNT_ROOT_MARGIN = "680px 0px"

const PostList: React.FC<Props> = ({
  posts,
  searchQuery,
  sortMode = "latest",
  hasFilter = false,
  hasSearchFilter = false,
  hasExternalResults = false,
  onClearFilters,
  isInitialLoading = false,
  isInitialLoadError = false,
  isFetchingNextPage = false,
  isFetchNextPageError = false,
  hasNextPage = false,
  restoreScrollY = 0,
  onLoadMore,
  onRetryInitialLoad,
  onRetryLoadMore,
  loadMoreTriggerRef,
}) => {
  const { t } = useLanguage()
  const deferredMountTriggerRef = useRef<HTMLLIElement | null>(null)
  const previousFirstPostIdRef = useRef<string | null>(null)
  const targetInitialMountCount = resolveFeedInitialMountCount(
    posts.length,
    restoreScrollY,
    DEFERRED_MOUNT_INITIAL_COUNT
  )
  const [mountedCardCount, setMountedCardCount] = useState(targetInitialMountCount)
  const showInitialLoadError = !isInitialLoading && isInitialLoadError && !posts.length && !hasExternalResults
  const showEmptyState = !showInitialLoadError && !isInitialLoading && !posts.length && !hasExternalResults

  useEffect(() => {
    const nextFirstPostId = posts[0] ? String(posts[0].id) : null
    const previousFirstPostId = previousFirstPostIdRef.current
    previousFirstPostIdRef.current = posts.length ? nextFirstPostId : null
    const hasListReplaced =
      Boolean(previousFirstPostId) && Boolean(nextFirstPostId) && previousFirstPostId !== nextFirstPostId
    const nextInitialCount = targetInitialMountCount

    if (hasListReplaced && mountedCardCount !== nextInitialCount) {
      setMountedCardCount(nextInitialCount)
      return
    }
    if (posts.length < mountedCardCount) {
      setMountedCardCount(posts.length)
      return
    }
    if (mountedCardCount < nextInitialCount) {
      setMountedCardCount(nextInitialCount)
      return
    }
    if (mountedCardCount >= posts.length) return

    const triggerNode = deferredMountTriggerRef.current
    if (!triggerNode || typeof IntersectionObserver === "undefined") {
      setMountedCardCount(posts.length)
      return
    }

    let disposed = false
    let observer: IntersectionObserver | null = null
    const advanceBatch = () => {
      if (disposed) return
      disposed = true
      observer?.disconnect()
      setMountedCardCount((prev) =>
        Math.min(posts.length, Math.max(prev, DEFERRED_MOUNT_INITIAL_COUNT) + DEFERRED_MOUNT_BATCH_COUNT)
      )
    }
    const checkTriggerViewport = () => {
      if (disposed || typeof window === "undefined") return
      if (triggerNode.getBoundingClientRect().top <= window.innerHeight + 680) {
        advanceBatch()
      }
    }

    observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          advanceBatch()
          return
        }
        checkTriggerViewport()
      },
      { root: null, rootMargin: DEFERRED_MOUNT_ROOT_MARGIN, threshold: 0.01 }
    )

    observer.observe(triggerNode)
    checkTriggerViewport()
    return () => {
      disposed = true
      observer?.disconnect()
    }
  }, [mountedCardCount, posts, targetInitialMountCount])

  return (
    <StyledWrapper>
      {isInitialLoading &&
        (hasFilter ? (
          <FilterLoadingState />
        ) : (
          <div className="skeletonGrid" aria-hidden="true">
            {INITIAL_SKELETON_KEYS.map((key) => (
              <article key={key} className="skeletonCard" />
            ))}
          </div>
        ))}
      {showInitialLoadError && (
        <InitialLoadErrorState hasFilter={hasSearchFilter} onRetryInitialLoad={onRetryInitialLoad} />
      )}
      {showEmptyState && <EmptyPostState hasFilter={hasFilter} onClearFilters={onClearFilters} />}
      {posts.length > 0 && (
        <ul className="postFeedList">
          {posts.map((post, index) => {
            const shouldMountCard = index < mountedCardCount
            const isTriggerCard = !shouldMountCard && index === mountedCardCount

            return (
              <li
                key={post.id}
                ref={isTriggerCard ? deferredMountTriggerRef : null}
                className="deferredPostCardWrap"
              >
                {shouldMountCard ? (
                  <PostCard
                    data={post}
                    layout="regular"
                    searchQuery={searchQuery}
                    sortMode={sortMode}
                  />
                ) : (
                  <article className="deferredPostCardPlaceholder" aria-hidden="true" />
                )}
              </li>
            )
          })}
        </ul>
      )}
      {(hasNextPage || isFetchingNextPage || isFetchNextPageError) && (
        <section className="loadMoreArea">
          <div ref={loadMoreTriggerRef} className="loadMoreTrigger" aria-hidden="true" />
          {isFetchNextPageError && !isFetchingNextPage && (
            <div className="loadMoreError" role="alert" aria-live="assertive">
              <strong>{t("loadMoreErrorTitle")}</strong>
              <span>{t("loadMoreErrorDesc")}</span>
              <button type="button" className="loadMoreButton" onClick={onRetryLoadMore ?? onLoadMore}>
                {t("loadMoreRetry")}
              </button>
            </div>
          )}
          {hasNextPage && !isFetchNextPageError && (
            <button
              type="button"
              className="loadMoreButton"
              onClick={onLoadMore}
              disabled={isFetchingNextPage}
            >
              {isFetchingNextPage ? t("loadingMore") : t("loadMore")}
            </button>
          )}
          {isFetchingNextPage && (
            <div className="loadMoreSkeletonShell" aria-hidden="true">
              <div className="loadMoreSkeletonCopy">
                <strong>{t("loadMorePreparingTitle")}</strong>
              </div>
              <div className="skeletonGrid">
                {NEXT_SKELETON_KEYS.map((key) => (
                  <article key={key} className="skeletonCard" />
                ))}
              </div>
            </div>
          )}
        </section>
      )}
    </StyledWrapper>
  )
}

export default memo(PostList)

const StyledWrapper = styled(PostListStatesWrapper)`
  .loadMoreArea {
    grid-column: 1 / -1;
    display: grid;
    justify-items: center;
    gap: 0.85rem;
    padding-top: 1rem;
  }

  .loadMoreSkeletonShell {
    width: 100%;
    display: grid;
    gap: 0.72rem;
  }

  .loadMoreError {
    width: min(100%, 34rem);
    display: grid;
    justify-items: center;
    gap: 0.5rem;
    border: 1px solid var(--aq-status-danger-edge);
    border-radius: var(--aq-radius-md);
    background: var(--aq-status-danger-bg);
    padding: 1.25rem 1.5rem;
    text-align: center;

    strong {
      color: var(--aq-status-danger);
      font-size: 0.875rem;
      font-weight: 600;
    }

    span {
      color: var(--aq-text-secondary);
      font-size: 0.875rem;
      line-height: 1.5;
    }

    .loadMoreButton {
      border: 1px solid transparent;
      background: var(--aq-accent);
      color: var(--aq-on-accent);

      &:hover:not(:disabled) {
        background: var(--aq-accent-hover);
      }
    }
  }

  .loadMoreSkeletonCopy {
    display: grid;
    gap: 0.12rem;
    justify-items: center;
    text-align: center;

    strong {
      color: var(--aq-text);
      font-size: 0.875rem;
      font-weight: 600;
    }
  }

  .loadMoreTrigger {
    width: 100%;
    height: 1px;
  }

  .loadMoreButton {
    min-height: 40px;
    padding: 0 1.125rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text);
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      opacity 150ms ease,
      border-color 150ms ease,
      background-color 150ms ease;

    &:hover:not(:disabled) {
      border-color: var(--aq-border-strong);
      background: var(--aq-surface-subtle);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    &:disabled {
      cursor: wait;
      opacity: 0.72;
    }

    @media (max-width: 820px), (pointer: coarse) {
      min-height: 44px;
    }
  }

  .skeletonGrid {
    width: 100%;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    gap: 1rem;
    align-items: start;
  }

  .skeletonCard {
    position: relative;
    overflow: hidden;
    min-height: 11rem;
    padding: 1.5rem;
    border-radius: var(--aq-radius-md);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);

    &::before,
    &::after {
      content: "";
      display: block;
      ${skeletonShimmerCss}
      background: var(--aq-surface-subtle);
      border-radius: var(--aq-radius-xs);
    }

    &::before {
      width: 65%;
      height: 1.75rem;
    }

    &::after {
      margin: 0.95rem 0 0;
      min-height: 4.2rem;
    }
  }

  .postFeedList {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 1rem;
  }

  .deferredPostCardWrap {
    width: 100%;
    min-width: 0;
    padding: 0;
    border-bottom: 0;
  }

  .deferredPostCardWrap:last-child {
    border-bottom: 0;
  }

  .deferredPostCardPlaceholder {
    width: 100%;
    min-height: 11.5rem;
    border-radius: var(--aq-radius-md);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
  }
`
