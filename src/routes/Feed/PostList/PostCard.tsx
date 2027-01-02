import { CONFIG } from "site.config"
import { formatDate, splitCategoryDisplay } from "src/libs/utils"
import type { TPost } from "src/types"
import type { StaticSearchPostRecord } from "src/libs/staticContent/types"
import styled from "@emotion/styled"
import { uiTokens } from "@shared/ui-tokens"
import { srOnlyClassStyles } from "src/design-system/srOnly"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import Link from "next/link"
import { memo, useCallback, useEffect, useMemo, useRef, type MouseEvent } from "react"
import Router from "next/router"
import { useLanguage } from "src/libs/language"
import { getNavigatorConnection } from "src/routes/Feed/FeedExplorerRestoreModel"
import { renderHighlightedText } from "src/components/quick-search/renderHighlightedText"
import type { FeedSortMode } from "src/routes/Feed/FeedSortMenuModel"

const prefetchedPaths = new Set<string>()

export const canPrefetchOnCurrentNetwork = () => {
  if (typeof navigator === "undefined") return true
  if (navigator.onLine === false) return false
  if (typeof document !== "undefined" && document.visibilityState === "hidden") return false
  const connection = getNavigatorConnection()
  if (!connection) return true
  if (connection.saveData) return false
  if (connection.effectiveType === "slow-2g" || connection.effectiveType === "2g") return false
  return true
}

type Props = {
  data: TPost | StaticSearchPostRecord
  layout?: "regular" | "pinned"
  searchQuery?: string
  sortMode?: FeedSortMode
}

const PostCard: React.FC<Props> = ({
  data,
  layout = "regular",
  searchQuery,
}) => {
  const { language, t } = useLanguage()
  const postPath = toCanonicalPostPath(data.id, data.slug)
  const isEn = language === "en"
  const currentLang = isEn ? "en-US" : (CONFIG.lang || "ko-KR")
  const rawDate = data.publishedAt || data.createdAt || data.date?.start_date || data.createdTime || ""
  const createdAtText = useMemo(() => formatDate(rawDate, currentLang), [rawDate, currentLang])
  const tags = useMemo(() => {
    if (!Array.isArray(data.tags)) return []
    const visibleTags: string[] = []
    const seen = new Set<string>()
    for (const rawTag of data.tags) {
      const trimmed = rawTag?.trim()
      if (!trimmed || trimmed.toLowerCase() === "pinned") continue
      const label = splitCategoryDisplay(trimmed).label.trim()
      if (!label || label.toLowerCase() === "pinned" || seen.has(label)) continue
      seen.add(label)
      visibleTags.push(label)
    }
    return visibleTags
  }, [data.tags])

  const prefetchTimerRef = useRef<number | null>(null)

  const clearPrefetchTimer = useCallback(() => {
    if (prefetchTimerRef.current !== null) {
      window.clearTimeout(prefetchTimerRef.current)
      prefetchTimerRef.current = null
    }
  }, [])

  useEffect(() => {
    return () => clearPrefetchTimer()
  }, [clearPrefetchTimer])

  const schedulePrefetch = useCallback(() => {
    if (prefetchedPaths.has(postPath)) return
    if (!canPrefetchOnCurrentNetwork()) return
    clearPrefetchTimer()
    prefetchTimerRef.current = window.setTimeout(() => {
      prefetchTimerRef.current = null
      if (prefetchedPaths.has(postPath)) return
      prefetchedPaths.add(postPath)
      if (typeof Router.prefetch === "function") {
        void Router.prefetch(postPath)
      }
    }, 65)
  }, [clearPrefetchTimer, postPath])

  const handleNavigate = useCallback(
    (event: MouseEvent<HTMLAnchorElement>) => {
      if (
        event.defaultPrevented ||
        event.button !== 0 ||
        event.metaKey ||
        event.ctrlKey ||
        event.shiftKey ||
        event.altKey
      ) {
        return
      }
      event.preventDefault()
      clearPrefetchTimer()
      void Router.push(postPath)
    },
    [clearPrefetchTimer, postPath]
  )

  const displaySummary =
    (searchQuery && "matchedSnippet" in data && data.matchedSnippet) || data.summary
  const seriesName = typeof data.seriesName === "string" ? data.seriesName.trim() : ""
  const canLinkSeries = Boolean(seriesName && data.listed !== false)

  return (
    <StyledWrapper data-layout={layout} data-ui="feed-post-card">
      <article>
        <dl className="dateList">
          <dt className="srOnly">{t("metaDate")}</dt>
          <dd className="publishedDate meta">
            {createdAtText ? <time dateTime={rawDate}>{createdAtText}</time> : null}
            {seriesName ? (
              canLinkSeries ? (
                <Link
                  href={`/series#${encodeURIComponent(seriesName)}`}
                  className="seriesBadge"
                >
                  {seriesName}
                </Link>
              ) : (
                <span className="seriesBadge">{seriesName}</span>
              )
            ) : null}
          </dd>
        </dl>
        <div className="contentBlock">
          <div className="headingGroup">
            <Link
              href={postPath}
              className="postTitleLink"
              onClick={handleNavigate}
              onMouseEnter={schedulePrefetch}
              onMouseLeave={clearPrefetchTimer}
              onTouchStart={schedulePrefetch}
              onTouchEnd={clearPrefetchTimer}
              onTouchCancel={clearPrefetchTimer}
              onFocus={schedulePrefetch}
              onBlur={clearPrefetchTimer}
            >
              {layout === "pinned" ? (
                <h3>{renderHighlightedText(data.title, searchQuery)}</h3>
              ) : (
                <h2>{renderHighlightedText(data.title, searchQuery)}</h2>
              )}
            </Link>
            {tags.length > 0 ? (
              <div className="tagRow">
                {tags.map((tag) => (
                  <Link
                    key={tag}
                    href={`/?tag=${encodeURIComponent(tag)}`}
                    className="tagLink"
                  >
                    <span className="tagHash" aria-hidden="true">#</span>
                    {tag}
                  </Link>
                ))}
              </div>
            ) : null}
          </div>
          {displaySummary ? (
            <p className="summary">{renderHighlightedText(displaySummary, searchQuery)}</p>
          ) : null}
        </div>
      </article>
    </StyledWrapper>
  )
}

export default memo(PostCard)

const StyledWrapper = styled.div`
  position: relative;
  min-width: 0;
  color: var(--aq-text);
  background: var(--aq-surface);
  border: 1px solid var(--aq-border);
  border-radius: var(--aq-radius-md);
  padding: 1.5rem;
  transition:
    border-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
    box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1);

  @media (hover: hover) {
    &:hover {
      border-color: var(--aq-accent-edge);
      box-shadow: var(--aq-elev-1);
    }
  }

  @media (max-width: 640px) {
    padding: 1.25rem;
  }

  a:not(.postTitleLink),
  button {
    position: relative;
    z-index: 1;
  }

  &[data-layout="pinned"] {
    border-color: var(--aq-accent-edge);
  }

  article {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
    background: transparent;
    border: 0;
  }

  ${srOnlyClassStyles}

  .dateList {
    margin: 0;
  }

  .publishedDate {
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 0.375rem 0.5rem;
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-weight: 500;
    color: var(--aq-muted);
    font-variant-numeric: tabular-nums;
  }

  .seriesBadge {
    display: inline-flex;
    align-items: center;
    padding: 0.125rem 0.5rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.35;
    text-decoration: none;
    transition: border-color 150ms ease, background-color 150ms ease;

    &:hover {
      border-color: var(--aq-accent);
      background: var(--aq-accent-muted);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    @media (pointer: coarse) {
      min-height: 36px;
      padding: 0.125rem 0.625rem;
    }
  }

  .sortMetric {
    font-variant-numeric: tabular-nums;
  }

  .contentBlock {
    display: flex;
    flex-direction: column;
    gap: 0.75rem;
    min-width: 0;
  }

  .headingGroup {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  .postTitleLink {
    display: block;
    color: var(--aq-text);
    text-decoration: none;

    &::after {
      content: "";
      position: absolute;
      inset: 0;
    }

    &:hover h2,
    &:hover h3 {
      color: var(--aq-accent-link);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: var(--aq-radius-xs);
    }
  }

  h2 {
    margin: 0;
    color: var(--aq-text);
    font-size: 1.25rem;
    line-height: 1.75rem;
    font-weight: 700;
    letter-spacing: -0.025em;
    overflow-wrap: break-word;
    word-break: keep-all;
    text-wrap: balance;
    transition: color 150ms ease;

    @media (min-width: 640px) {
      font-size: 1.5rem;
      line-height: 2rem;
    }
  }

  h3 {
    margin: 0;
    color: var(--aq-text);
    font-size: 1.125rem;
    line-height: 1.75rem;
    font-weight: 600;
    letter-spacing: -0.025em;
    overflow-wrap: break-word;
    word-break: keep-all;
    text-wrap: balance;
    transition: color 150ms ease;

    @media (min-width: 640px) {
      font-size: 1.25rem;
    }
  }

  .tagRow {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 0.5rem;
    margin-top: 0.125rem;
  }

  .tagLink {
    display: inline-flex;
    align-items: center;
    padding: 0.125rem 0.5rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border);
    background: var(--aq-feed-chip-bg, var(--aq-surface-subtle));
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    line-height: 1.25rem;
    font-weight: 500;
    color: var(--aq-text);
    text-decoration: none;
    transition:
      color 150ms ease,
      border-color 150ms ease,
      background-color 150ms ease;

    .tagHash {
      color: var(--aq-muted);
      margin-right: 0.125rem;
      transition: color 150ms ease;
    }

    &:hover {
      border-color: var(--aq-accent-edge);
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link);

      .tagHash {
        color: var(--aq-accent-link);
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    @media (pointer: coarse) {
      min-height: 44px;
      padding: 0 0.625rem;
    }
  }

  .summary {
    margin: 0;
    color: var(--aq-muted);
    font-size: 0.875rem;
    line-height: 1.625;
    font-weight: 400;
    max-width: none;
    word-break: keep-all;
    overflow-wrap: break-word;
    text-wrap: pretty;
    display: -webkit-box;
    -webkit-line-clamp: ${uiTokens.feed.card.summaryLines};
    -webkit-box-orient: vertical;
    overflow: hidden;

    @media (min-width: 640px) {
      font-size: 1rem;
    }
  }

  mark {
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    border-radius: var(--aq-radius-xs);
    padding: 0 0.14em;
    font-weight: 600;
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;

    h2,
    h3,
    .tagLink {
      transition: none;
    }
  }
`
