/**
 * 참조 구현:
 * - shadcn-ui/ui (apps/v4/registry/new-york-v4/ui/empty.tsx, MIT License)
 * - timlrx/tailwind-nextjs-starter-blog (layouts/ListLayoutWithTags.tsx, MIT License)
 */
import React, { memo } from "react"
import styled from "@emotion/styled"
import Link from "next/link"
import AppIcon from "src/components/icons/AppIcon"
import { useLanguage } from "src/libs/language"

type EmptyPostStateProps = {
  hasFilter: boolean
  onClearFilters?: () => void
}

const EmptyPostStateInner: React.FC<EmptyPostStateProps> = ({ hasFilter, onClearFilters }) => {
  const { t } = useLanguage()
  return (
    <section className="emptyState" aria-live="polite">
      <div className="emptyIcon" aria-hidden="true">
        <AppIcon name={hasFilter ? "search" : "edit"} />
      </div>
      <h2>{hasFilter ? t("emptyFilterTitle") : t("emptyNoPostsTitle")}</h2>
      <p>{hasFilter ? t("emptyFilterDesc") : t("emptyNoPostsDesc")}</p>
      <div className="emptyActions">
        {hasFilter ? (
          <button type="button" onClick={onClearFilters} className="actionBtn actionBtn--primary">
            <AppIcon name="search" />
            {t("filterReset")}
          </button>
        ) : (
          <Link href="/about" className="actionBtn actionBtn--primary">
            <AppIcon name="service" />
            {t("emptyAboutButton")}
          </Link>
        )}
      </div>
    </section>
  )
}

export const EmptyPostState = memo(EmptyPostStateInner)
EmptyPostState.displayName = "EmptyPostState"

const FILTER_SKELETON_KEYS = Array.from({ length: 4 }, (_, index) => `skeleton-filter-${index}`)

const FilterLoadingStateInner: React.FC = () => {
  const { t } = useLanguage()
  return (
    <section className="searchLoadingState" aria-live="polite">
      <div className="searchLoadingHeading">
        <div className="searchLoadingIcon" aria-hidden="true">
          <AppIcon name="search" />
        </div>
        <div className="searchLoadingCopy">
          <h3>{t("loadingTitle")}</h3>
        </div>
      </div>
      <div className="searchLoadingGrid skeletonGrid" aria-hidden="true">
        {FILTER_SKELETON_KEYS.map((key) => (
          <article key={key} className="skeletonCard" />
        ))}
      </div>
    </section>
  )
}

export const FilterLoadingState = memo(FilterLoadingStateInner)
FilterLoadingState.displayName = "FilterLoadingState"

export const PostListStatesWrapper = styled.div`
  margin: 0;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0;
  align-items: start;
  overflow-anchor: none;

  .emptyState {
    grid-column: 1 / -1;
    border-radius: 8px;
    border: 0;
    background: transparent;
    padding: 3rem 1rem;
    min-height: 12rem;
    display: grid;
    align-content: center;
    justify-items: center;
    text-align: center;
    gap: 0.55rem;

    .emptyIcon {
      width: 2.5rem;
      height: 2.5rem;
      border-radius: 8px;
      border: 0;
      background: var(--aq-surface-subtle);
      color: var(--aq-muted);
      font-size: 1.08rem;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 0.2rem;
    }

    h2,
    h3 {
      margin: 0;
      color: var(--aq-text);
      font-size: 1.0625rem;
      font-weight: 600;
      letter-spacing: -0.015em;
    }

    p {
      margin: 0;
      max-width: 26rem;
      color: var(--aq-muted);
      line-height: 1.6;
      font-size: 0.9rem;
    }

    .emptyActions {
      margin-top: 0.45rem;
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
      justify-content: center;
    }

    .actionBtn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.35rem;
      min-height: 36px;
      padding: 0 0.875rem;
      border-radius: 6px;
      border: 0;
      background: var(--aq-surface-subtle);
      color: var(--aq-text);
      font-size: 0.84rem;
      font-weight: 600;
      cursor: pointer;
      text-decoration: none;
      transition: background-color 0.15s ease, opacity 0.15s ease;

      &:hover {
        background: var(--aq-surface-elevated);
      }

      @media (max-width: 820px), (pointer: coarse) {
        min-height: 44px;
      }
    }

    .actionBtn--primary {
      background: var(--aq-text);
      color: var(--aq-page-bg);

      &:hover {
        opacity: 0.88;
        background: var(--aq-text);
        color: var(--aq-page-bg);
      }
    }
  }

  .searchLoadingState {
    grid-column: 1 / -1;
    border-bottom: 1px solid var(--aq-border);
    min-height: 16rem;
    padding: 1rem 0;
    display: grid;
    gap: 0.9rem;

    .searchLoadingHeading {
      display: flex;
      align-items: center;
      gap: 0.65rem;
    }

    .searchLoadingIcon {
      width: 2rem;
      height: 2rem;
      border-radius: 6px;
      border: 0;
      color: var(--aq-muted);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 0.95rem;
      background: var(--aq-surface-subtle);
    }

    .searchLoadingCopy {
      display: grid;
      gap: 0.16rem;
    }

    h3 {
      margin: 0;
      color: var(--aq-text);
      font-size: 0.95rem;
      font-weight: 600;
      line-height: 1.35;
    }
  }

  .searchLoadingGrid {
    padding-top: 0.1rem;
  }
`
