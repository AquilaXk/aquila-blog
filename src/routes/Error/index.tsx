/**
 * Asset license:
 * - lucide-icons/lucide (icons/compass.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import styled from "@emotion/styled"
import Link from "next/link"
import { useRouter } from "next/router"
import { useCallback } from "react"
import { focusVisibleRing } from "src/design-system/focusRing"
import { useLanguage } from "src/libs/language"
import { prefetchStaticSearchAssets } from "src/libs/staticContent/staticSearchClient"

const CustomError = () => {
  const { t } = useLanguage()
  const router = useRouter()

  const handleOpenQuickSearch = useCallback(() => {
    void prefetchStaticSearchAssets()
    if (typeof window !== "undefined") {
      const event = new CustomEvent("aq:open-quick-search", { cancelable: true })
      const unhandled = window.dispatchEvent(event)
      if (!unhandled) return
    }
    void router.push("/")
  }, [router])

  return (
    <StyledWrapper>
      <section className="errorCard" aria-labelledby="error-404-heading">
        <div className="iconTile" aria-hidden="true">
          <svg
            viewBox="0 0 24 24"
            width={24}
            height={24}
            fill="none"
            stroke="currentColor"
            strokeWidth={2}
            strokeLinecap="round"
            strokeLinejoin="round"
            aria-hidden="true"
            focusable="false"
          >
            <circle cx="12" cy="12" r="10" />
            <polygon points="16.24 7.76 14.12 14.12 7.76 16.24 9.88 9.88 16.24 7.76" />
          </svg>
        </div>
        <span className="codeBadge">404</span>
        <h1 id="error-404-heading" className="lead">
          {t("error404Title")}
        </h1>
        <p className="desc">{t("error404Desc")}</p>
        <div className="actions">
          <Link href="/" className="primary">
            {t("error404HomeButton")}
          </Link>
          <button
            type="button"
            className="secondary"
            data-ui="error-404-quick-search"
            onMouseEnter={() => {
              void prefetchStaticSearchAssets()
            }}
            onFocus={() => {
              void prefetchStaticSearchAssets()
            }}
            onClick={handleOpenQuickSearch}
          >
            {t("error404QuickSearchButton")}
          </button>
          <Link href="/series" className="secondary">
            {t("navSeries")}
          </Link>
          <Link href="/tags" className="secondary">
            {t("navTopics")}
          </Link>
          <Link href="/about" className="secondary">
            {t("emptyAboutButton")}
          </Link>
        </div>
      </section>
    </StyledWrapper>
  )
}

export default CustomError

const StyledWrapper = styled.div`
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: min(65vh, 38rem);
  padding: 2.5rem 0 4.5rem;
  color: var(--aq-text);

  .errorCard {
    width: min(100%, 38rem);
    background: var(--aq-surface);
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-md);
    box-shadow: var(--aq-elev-2);
    padding: 2.5rem 2rem;
    display: flex;
    flex-direction: column;
    align-items: center;
    text-align: center;
    gap: 0.75rem;

    @media (max-width: 640px) {
      padding: 2rem 1.25rem;
    }
  }

  .iconTile {
    width: 3.5rem;
    height: 3.5rem;
    border-radius: var(--aq-radius-sm);
    background: var(--aq-accent-muted);
    border: 1px solid var(--aq-accent-edge);
    color: var(--aq-accent-link);
    display: inline-flex;
    align-items: center;
    justify-content: center;
    margin-bottom: 0.25rem;
  }

  .codeBadge {
    display: inline-flex;
    align-items: center;
    padding: 0.125rem 0.5rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    line-height: 1.25rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .lead {
    margin: 0;
    font-size: 1.5rem;
    line-height: 2rem;
    font-weight: 700;
    letter-spacing: -0.025em;
    color: var(--aq-text);
    word-break: keep-all;
    text-wrap: balance;

    @media (min-width: 768px) {
      font-size: 1.875rem;
      line-height: 2.25rem;
    }
  }

  .desc {
    margin: 0 0 1rem;
    max-width: 28rem;
    font-size: 1rem;
    line-height: 1.625;
    color: var(--aq-muted);
    word-break: keep-all;
  }

  .actions {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.625rem;
  }

  .actions a,
  .actions button {
    ${focusVisibleRing};
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-height: 44px;
    padding: 0.5rem 1rem;
    border-radius: var(--aq-radius-xs);
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-weight: 500;
    text-decoration: none;
    box-shadow: none;
    transition: background-color 150ms cubic-bezier(0.4, 0, 0.2, 1), border-color 150ms ease;
  }

  .actions a.primary,
  .actions button.primary {
    border: 1px solid transparent;
    background: var(--aq-accent);
    color: var(--aq-on-accent);

    &:hover {
      background: var(--aq-accent-hover);
    }
  }

  .actions a.secondary,
  .actions button.secondary {
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text);

    &:hover {
      border-color: var(--aq-border-strong);
      background: var(--aq-surface-subtle);
    }
  }
`
