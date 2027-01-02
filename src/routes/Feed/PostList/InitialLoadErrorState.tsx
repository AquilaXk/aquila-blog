/**
 * Asset license:
 * - lucide-icons/lucide (icons/circle-alert.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import React, { memo } from "react"
import styled from "@emotion/styled"
import { useLanguage } from "src/libs/language"

type Props = {
  hasFilter: boolean
  onRetryInitialLoad?: () => void
}

const InitialLoadErrorState: React.FC<Props> = ({ hasFilter, onRetryInitialLoad }) => {
  const { t } = useLanguage()
  return (
    <StyledWrapper role="alert" aria-live="assertive">
      <div className="initialLoadErrorIcon" aria-hidden="true">
        <svg
          viewBox="0 0 24 24"
          width={20}
          height={20}
          fill="none"
          stroke="currentColor"
          strokeWidth={2}
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <circle cx="12" cy="12" r="10" />
          <line x1="12" x2="12" y1="8" y2="12" />
          <line x1="12" x2="12.01" y1="16" y2="16" />
        </svg>
      </div>
      <h2>{hasFilter ? t("initialErrorFilterTitle") : t("initialErrorTitle")}</h2>
      <p>{t("initialErrorDesc")}</p>
      <button type="button" className="retryBtn" onClick={onRetryInitialLoad}>
        {t("initialErrorRetry")}
      </button>
    </StyledWrapper>
  )
}

export default memo(InitialLoadErrorState)

const StyledWrapper = styled.section`
  grid-column: 1 / -1;
  border: 1px solid var(--aq-status-danger-edge);
  border-radius: var(--aq-radius-md);
  background: var(--aq-surface);
  min-height: 12rem;
  padding: 2.25rem 1.5rem;
  display: grid;
  align-content: center;
  justify-items: center;
  gap: 0.65rem;
  text-align: center;

  .initialLoadErrorIcon {
    width: 3rem;
    height: 3rem;
    border-radius: var(--aq-radius-sm);
    background: var(--aq-status-danger-bg);
    border: 1px solid var(--aq-status-danger-edge);
    color: var(--aq-status-danger);
    display: inline-flex;
    align-items: center;
    justify-content: center;
  }

  h2 {
    margin: 0;
    color: var(--aq-status-danger);
    font-size: 1.125rem;
    font-weight: 600;
    line-height: 1.5;
  }

  p {
    margin: 0;
    max-width: 29rem;
    color: var(--aq-muted);
    font-size: 0.875rem;
    line-height: 1.625;
  }

  button,
  .retryBtn {
    margin-top: 0.25rem;
    min-height: 40px;
    padding: 0 1.125rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid transparent;
    background: var(--aq-accent);
    color: var(--aq-on-accent);
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 150ms cubic-bezier(0.4, 0, 0.2, 1);

    &:hover {
      background: var(--aq-accent-hover);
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
`
