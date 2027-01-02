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
          <h2>{t("loadingTitle")}</h2>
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
    border-radius: var(--aq-radius-md);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    padding: 3rem 1.5rem;
    min-height: 14rem;
    display: grid;
    align-content: center;
    justify-items: center;
    text-align: center;
    gap: 0.625rem;

    .emptyIcon {
      width: 3rem;
      height: 3rem;
      border-radius: var(--aq-radius-sm);
      border: 1px solid var(--aq-accent-edge);
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link);
      font-size: 1.25rem;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      margin-bottom: 0.25rem;
    }

    h2,
    h3 {
      margin: 0;
      color: var(--aq-text);
      font-size: 1.125rem;
      font-weight: 600;
      letter-spacing: -0.025em;
    }

    p {
      margin: 0;
      max-width: 26rem;
      color: var(--aq-muted);
      line-height: 1.625;
      font-size: 0.875rem;
    }

    .emptyActions {
      margin-top: 0.5rem;
      display: flex;
      gap: 0.5rem;
      flex-wrap: wrap;
      justify-content: center;
    }

    .actionBtn {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 0.375rem;
      min-height: 40px;
      padding: 0 1rem;
      border-radius: var(--aq-radius-xs);
      border: 1px solid var(--aq-border);
      background: var(--aq-surface);
      color: var(--aq-text);
      font-size: 0.875rem;
      font-weight: 500;
      cursor: pointer;
      text-decoration: none;
      transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;

      &:hover {
        border-color: var(--aq-border-strong);
        background: var(--aq-surface-subtle);
      }

      &:focus-visible {
        outline: 1px solid var(--aq-focus-ring);
        outline-offset: 0;
        box-shadow: 0 0 0 4px var(--aq-focus-halo);
      }

      @media (max-width: 820px), (pointer: coarse) {
        min-height: 44px;
      }
    }

    .actionBtn--primary {
      border: 1px solid transparent;
      background: var(--aq-accent);
      color: var(--aq-on-accent);

      &:hover {
        border-color: transparent;
        background: var(--aq-accent-hover);
        color: var(--aq-on-accent);
      }
    }
  }

  .searchLoadingState {
    grid-column: 1 / -1;
    min-height: 16rem;
    padding: 0.5rem 0 1rem;
    display: grid;
    gap: 1rem;

    .searchLoadingHeading {
      display: flex;
      align-items: center;
      gap: 0.65rem;
    }

    .searchLoadingIcon {
      width: 2rem;
      height: 2rem;
      border-radius: var(--aq-radius-xs);
      border: 1px solid var(--aq-accent-edge);
      color: var(--aq-accent-link);
      display: inline-flex;
      align-items: center;
      justify-content: center;
      font-size: 1rem;
      background: var(--aq-accent-muted);
    }

    .searchLoadingCopy {
      display: grid;
      gap: 0.16rem;
    }

    h2 {
      margin: 0;
      color: var(--aq-text);
      font-size: 1rem;
      font-weight: 600;
      line-height: 1.5;
    }
  }

  .searchLoadingGrid {
    padding-top: 0.1rem;
  }
`
