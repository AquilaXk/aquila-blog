import styled from "@emotion/styled"
import Link from "next/link"
import { useRouter } from "next/router"
import React, { memo, startTransition, useCallback, useMemo, useState } from "react"
import { usePostsTotalCountQuery } from "src/hooks/usePostsTotalCountQuery"
import { useTagsQuery } from "src/hooks/useTagsQuery"
import { normalizeKeywordQuery, normalizeOptionalTagQuery } from "src/libs/query/normalize"
import { replaceShallowRoutePreservingScroll } from "src/libs/router"
import { extractRawRouteQueryValue } from "./FeedRouteQuerySyncModel"
import { useLanguage } from "src/libs/language"
import {
  FEED_TAG_RAIL_DESKTOP_MIN_PX,
  FEED_TAG_RAIL_WIDTH_PX,
  FEED_TAG_REPRESENTATIVE_CHIP_LIMIT,
  FEED_TAG_REPRESENTATIVE_DESKTOP_LIMIT,
  MOBILE_TOUCH_TARGET_MIN_PX,
} from "./feedUiTokens"

type TagEntry = [string, number]

export type TagExpandState = {
  desktop: boolean
  chip: boolean
}

export const INITIAL_TAG_EXPAND_STATE: TagExpandState = {
  desktop: false,
  chip: false,
}

export const toggleTagExpandTarget = (
  state: TagExpandState,
  target: keyof TagExpandState
): TagExpandState => ({
  ...state,
  [target]: !state[target],
})

export const toRepresentativeTagEntries = (
  tagEntries: TagEntry[],
  currentTag: string | undefined,
  limit: number,
  expanded: boolean
) => {
  if (expanded || tagEntries.length <= limit) return tagEntries
  if (limit <= 0) return []

  const leadingEntries = tagEntries.slice(0, limit)
  if (!currentTag) return leadingEntries

  const currentEntry = tagEntries.find(([tag]) => tag === currentTag)
  if (!currentEntry) return leadingEntries
  if (leadingEntries.some(([tag]) => tag === currentTag)) return leadingEntries
  if (limit === 1) return [currentEntry]

  return [...leadingEntries.slice(0, limit - 1), currentEntry]
}

const TagList: React.FC = () => {
  const router = useRouter()
  const { t } = useLanguage()
  const currentTag = normalizeOptionalTagQuery(
    typeof router.query.tag === "string" ? router.query.tag : undefined
  )
  const [expandState, setExpandState] = useState<TagExpandState>(INITIAL_TAG_EXPAND_STATE)
  const desktopExpanded = expandState.desktop
  const chipExpanded = expandState.chip
  const totalPostCount = usePostsTotalCountQuery()
  const { tagEntries } = useTagsQuery()
  const allCount = totalPostCount

  const navigateWithTag = useCallback((value?: string) => {
    const {
      category: _deprecatedCategory,
      q: rawQ,
      sort: rawSort,
      ...restQuery
    } = router.query
    const preservedQ = normalizeKeywordQuery(extractRawRouteQueryValue(rawQ)) || undefined
    const preservedSort =
      rawSort === "oldest" || rawSort === "title" ? rawSort : undefined
    startTransition(() => {
      void replaceShallowRoutePreservingScroll(router, {
        pathname: "/",
        query: {
          ...restQuery,
          q: preservedQ,
          sort: preservedSort,
          tag: value,
        },
      })
    })
  }, [router])

  const handleClickAll = useCallback(() => {
    if (!currentTag) return
    navigateWithTag(undefined)
  }, [currentTag, navigateWithTag])

  const handleClickTag = useCallback((value: string) => {
    if (currentTag === value) {
      navigateWithTag(undefined)
      return
    }
    navigateWithTag(value)
  }, [currentTag, navigateWithTag])

  const handleClickTagButton = useCallback(
    (event: React.MouseEvent<HTMLButtonElement>) => {
      const value = event.currentTarget.dataset.tag
      if (!value) return
      handleClickTag(value)
    },
    [handleClickTag]
  )

  const desktopTagEntries = useMemo(
    () =>
      toRepresentativeTagEntries(
        tagEntries,
        currentTag,
        FEED_TAG_REPRESENTATIVE_DESKTOP_LIMIT,
        desktopExpanded
      ),
    [currentTag, desktopExpanded, tagEntries]
  )
  const chipTagEntries = useMemo(
    () =>
      toRepresentativeTagEntries(
        tagEntries,
        currentTag,
        FEED_TAG_REPRESENTATIVE_CHIP_LIMIT,
        chipExpanded
      ),
    [chipExpanded, currentTag, tagEntries]
  )
  const hasExcessDesktopTags = tagEntries.length > FEED_TAG_REPRESENTATIVE_DESKTOP_LIMIT
  const hasExcessChipTags = tagEntries.length > FEED_TAG_REPRESENTATIVE_CHIP_LIMIT
  const hiddenDesktopTagCount = Math.max(tagEntries.length - FEED_TAG_REPRESENTATIVE_DESKTOP_LIMIT, 0)
  const hiddenChipTagCount = Math.max(tagEntries.length - FEED_TAG_REPRESENTATIVE_CHIP_LIMIT, 0)

  return (
    <StyledWrapper id="topics">
      <section className="desktopPanel" aria-label={t("tagListAria")}>
        <div className="panelInner">
          <button
            type="button"
            className="allPostsButton"
            data-active={!currentTag}
            aria-pressed={!currentTag}
            aria-label={t("tagViewAllAria")}
            onClick={handleClickAll}
          >
            <span>{t("tagAll")}</span>
            {typeof allCount === "number" ? <span className="allCount">({allCount})</span> : null}
          </button>
          <ul className="desktopList">
            {desktopTagEntries.map(([key, count]) => (
              <li key={key}>
                <button
                  type="button"
                  data-tag={key}
                  data-active={key === currentTag}
                  aria-pressed={key === currentTag}
                  onClick={handleClickTagButton}
                >
                  <span className="name">{key}</span>
                  <span className="count">({count})</span>
                </button>
              </li>
            ))}
          </ul>
          {hasExcessDesktopTags && (
            <button
              type="button"
              className="toggleButton"
              aria-expanded={desktopExpanded}
              onClick={() => setExpandState((prev) => toggleTagExpandTarget(prev, "desktop"))}
            >
              {desktopExpanded ? t("foldTags") : `${t("moreTags")} (+${hiddenDesktopTagCount})`}
            </button>
          )}
          <Link href="/tags" className="archiveLink">
            <span>{t("tagArchiveAllRssLink")}</span>
            <span aria-hidden="true">→</span>
          </Link>
        </div>
      </section>

      <div
        className="chipRail mobileTags"
        data-topics-mobile="true"
        data-ui="feed-tag-chip-rail"
        role="group"
        aria-label={t("tagSelectAria")}
      >
        <button
          type="button"
          data-active={!currentTag}
          aria-pressed={!currentTag}
          aria-label={t("tagViewAllAria")}
          onClick={handleClickAll}
        >
          <span className="name">{t("tagAll")}</span>
          {typeof allCount === "number" && <span className="count">({allCount})</span>}
        </button>
        {chipTagEntries.map(([key, count]) => (
          <button
            type="button"
            key={key}
            data-tag={key}
            data-active={key === currentTag}
            aria-pressed={key === currentTag}
            onClick={handleClickTagButton}
          >
            <span className="name">{key}</span>
            <span className="count">({count})</span>
          </button>
        ))}
        {hasExcessChipTags && (
          <button
            type="button"
            className="chipToggle"
            aria-expanded={chipExpanded}
            onClick={() => setExpandState((prev) => toggleTagExpandTarget(prev, "chip"))}
          >
            <span className="name">{chipExpanded ? t("foldTags") : t("moreTags")}</span>
            {!chipExpanded && <span className="count">(+{hiddenChipTagCount})</span>}
          </button>
        )}
        <Link href="/tags" className="chipArchiveLink">
          <span>{t("tagArchiveAllRssLink")}</span>
          <span aria-hidden="true">→</span>
        </Link>
      </div>
    </StyledWrapper>
  )
}

export default memo(TagList)

const StyledWrapper = styled.div`
  min-width: 0;
  scroll-margin-top: calc(var(--app-header-height, 65px) + 12px);
  border-radius: var(--aq-radius-xs);
  transition: outline-color 180ms ease, background-color 180ms ease;

  &[data-topics-highlighted="true"] {
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 4px;
    box-shadow: 0 0 0 4px var(--aq-focus-halo);
    background: var(--aq-surface-subtle);
  }

  .desktopPanel {
    display: none;
    width: ${FEED_TAG_RAIL_WIDTH_PX}px;
    min-width: ${FEED_TAG_RAIL_WIDTH_PX}px;
    max-width: ${FEED_TAG_RAIL_WIDTH_PX}px;
    align-self: flex-start;
    border: 0;
    border-right: 1px solid var(--aq-border);
    border-radius: 0;
    background: transparent;
    box-shadow: none;
    position: sticky;
    top: calc(var(--app-header-height, 65px) + 1.5rem);
    max-height: calc(100vh - var(--app-header-height, 65px) - 2.5rem);
    max-height: calc(100dvh - var(--app-header-height, 65px) - 2.5rem);
    overflow: hidden;
  }

  .panelInner {
    display: flex;
    flex-direction: column;
    padding: 0.25rem 1.25rem 0.25rem 0;
    max-height: inherit;
    min-height: 0;
  }

  .allPostsButton {
    width: 100%;
    display: inline-flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.25rem 0.75rem;
    min-height: 36px;
    border: 1px solid transparent;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-muted);
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    flex-shrink: 0;
    transition:
      background-color 150ms ease,
      border-color 150ms ease,
      color 150ms ease;

    &[data-active="true"] {
      background: var(--aq-accent-muted);
      border-color: var(--aq-accent-edge);
      color: var(--aq-accent-link);
      font-weight: 600;
      cursor: default;
    }

    @media (hover: hover) {
      &:hover:not([data-active="true"]) {
        background: var(--aq-surface-subtle);
        color: var(--aq-text);
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    .allCount {
      font-family: var(--aq-font-mono);
      font-size: 0.75rem;
      font-weight: 500;
      font-variant-numeric: tabular-nums;
      color: inherit;
      opacity: 0.85;
    }
  }

  .desktopList {
    list-style: none;
    margin: 0.375rem 0 0;
    padding: 0;
    flex: 1 1 auto;
    min-height: 0;
    overflow-y: auto;
    overscroll-behavior: contain;
    scrollbar-width: none;
    -ms-overflow-style: none;

    &::-webkit-scrollbar {
      display: none;
      width: 0;
      height: 0;
    }
  }

  .desktopList li {
    margin: 0.25rem 0;
    min-width: 0;
  }

  .desktopList button {
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 0.5rem;
    padding: 0.375rem 0.75rem;
    min-height: 36px;
    border: 1px solid transparent;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-muted);
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-weight: 500;
    text-align: left;
    cursor: pointer;
    transition:
      background-color 150ms ease,
      border-color 150ms ease,
      color 150ms ease;

    @media (hover: hover) {
      &:hover:not([data-active="true"]) {
        background: var(--aq-surface-subtle);
        color: var(--aq-text);
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    &[data-active="true"] {
      background: var(--aq-accent-muted);
      border-color: var(--aq-accent-edge);
      color: var(--aq-accent-link);
      font-weight: 600;
    }

    .name {
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
    }

    .count {
      flex-shrink: 0;
      font-family: var(--aq-font-mono);
      font-size: 0.75rem;
      font-variant-numeric: tabular-nums;
      opacity: 0.85;
    }
  }

  .toggleButton {
    margin-top: 0.5rem;
    min-height: 36px;
    border: 1px solid transparent;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-muted);
    font-size: 0.875rem;
    font-weight: 500;
    text-align: left;
    padding: 0.25rem 0.75rem;
    cursor: pointer;
    flex-shrink: 0;
    transition: background-color 150ms ease, color 150ms ease;

    @media (hover: hover) {
      &:hover {
        background: var(--aq-surface-subtle);
        color: var(--aq-text);
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }
  }

  .archiveLink {
    display: inline-flex;
    align-items: center;
    gap: 0.3rem;
    margin-top: 0.75rem;
    padding: 0.625rem 0.75rem 0.25rem;
    border-top: 1px solid var(--aq-border);
    color: var(--aq-accent-link);
    font-size: 0.75rem;
    line-height: 1.25rem;
    font-weight: 600;
    text-decoration: none;
    flex-shrink: 0;
    transition: color 150ms ease;

    @media (hover: hover) {
      &:hover {
        text-decoration: underline;
        text-underline-offset: 3px;
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: var(--aq-radius-xs);
    }
  }

  @media (pointer: coarse) {
    .allPostsButton,
    .desktopList button,
    .toggleButton,
    .archiveLink {
      min-height: ${MOBILE_TOUCH_TARGET_MIN_PX}px;
    }
  }

  .chipRail {
    display: flex;
    width: 100%;
    max-width: 100%;
    flex-wrap: wrap;
    justify-content: flex-start;
    align-items: center;
    gap: 0.375rem 0.5rem;
  }

  .chipRail button {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: ${MOBILE_TOUCH_TARGET_MIN_PX}px;
    padding: 0.25rem 0.75rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition:
      border-color 150ms ease,
      background-color 150ms ease,
      color 150ms ease;

    @media (hover: hover) {
      &:hover:not([data-active="true"]) {
        border-color: var(--aq-accent-edge);
        background: var(--aq-surface-subtle);
        color: var(--aq-text);
      }
    }

    &[data-active="true"] {
      border-color: var(--aq-accent-edge);
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link);
      font-weight: 600;
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    .count {
      font-family: var(--aq-font-mono);
      font-size: 0.75rem;
      font-variant-numeric: tabular-nums;
      opacity: 0.85;
    }
  }

  .chipRail .chipToggle {
    background: var(--aq-surface-subtle);
  }

  .chipRail .chipArchiveLink {
    display: inline-flex;
    align-items: center;
    gap: 0.25rem;
    min-height: ${MOBILE_TOUCH_TARGET_MIN_PX}px;
    padding: 0.25rem 0.65rem;
    border-radius: var(--aq-radius-xs);
    color: var(--aq-accent-link);
    font-size: 0.875rem;
    font-weight: 600;
    text-decoration: none;

    @media (hover: hover) {
      &:hover {
        text-decoration: underline;
        text-underline-offset: 3px;
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
    }
  }

  @media (min-width: ${FEED_TAG_RAIL_DESKTOP_MIN_PX}px) {
    .desktopPanel {
      display: flex;
      flex-direction: column;
    }

    .chipRail {
      display: none;
    }
  }
`
