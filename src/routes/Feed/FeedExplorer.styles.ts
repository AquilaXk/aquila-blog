import styled from "@emotion/styled"
import { breakpoint } from "src/design-system/tokens"
import { FEED_TAG_RAIL_CHIP_MAX_PX } from "./feedUiTokens"

const FEED_POST_COLUMN_MAX_WIDTH_REM = 100

export const ExplorerCard = styled.section`
  --feed-post-column-max-width: ${FEED_POST_COLUMN_MAX_WIDTH_REM}rem;
  display: flex;
  align-items: flex-end;
  justify-content: space-between;
  gap: 20px;
  padding: 1.5rem 0;
  min-width: 0;
  min-height: 0;
  height: auto;
  overflow: visible;
  margin: 0;
  border-bottom: 1px solid var(--aq-border);

  .feedTitle {
    min-width: 0;
    display: block;
  }

  .feedHeading,
  .feedTitle h1 {
    margin: 0;
    color: var(--aq-text);
    font-size: 1.875rem;
    line-height: 2.25rem;
    letter-spacing: -0.025em;
    font-weight: 700;
    text-wrap: balance;

    @media (min-width: ${breakpoint.sm}px) {
      font-size: 2.25rem;
      line-height: 2.5rem;
    }
  }

  .searchSlot {
    min-width: 0;
    display: flex;
    gap: 8px;
    align-items: center;
  }

  .sortDropdown {
    position: relative;
    flex: 0 0 auto;
  }

  .sortTrigger {
    min-height: 36px;
    border: 1px solid var(--aq-border-strong);
    border-radius: var(--aq-radius-xs);
    background: var(--aq-surface);
    display: inline-flex;
    color: var(--aq-text-secondary);
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    min-width: 86px;
    padding: 0.375rem 10px;
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-weight: 500;
    letter-spacing: 0;
    cursor: pointer;
    transition:
      border-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      background-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1);
  }

  .sortTrigger:hover,
  .sortTrigger[aria-expanded="true"] {
    border-color: var(--aq-border-strong);
    color: var(--aq-text);
    background: var(--aq-surface-subtle);
  }

  .sortTrigger:focus-visible {
    border-color: var(--aq-accent);
    color: var(--aq-text);
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 0;
    box-shadow: 0 0 0 4px var(--aq-focus-halo);
  }

  .sortChevron {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    color: var(--aq-text-secondary);
    transition: transform 150ms cubic-bezier(0.4, 0, 0.2, 1);
    pointer-events: none;
  }

  .sortTrigger[aria-expanded="true"] .sortChevron {
    transform: rotate(180deg);
  }

  @media (prefers-reduced-motion: reduce) {
    .sortTrigger,
    .sortChevron {
      transition: none;
    }
  }

  .sortMenu {
    position: absolute;
    right: 0;
    top: calc(100% + 4px);
    z-index: 20;
    min-width: 148px;
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-xs);
    background: var(--aq-surface);
    box-shadow: var(--aq-elev-1);
    padding: 4px;
    display: grid;
    gap: 2px;
  }

  .sortOption {
    width: 100%;
    min-height: 32px;
    border: 0;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-text-secondary);
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    text-align: left;
    padding: 0.25rem 8px;
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition: background-color 150ms ease, color 150ms ease;
  }

  .sortCheck {
    flex-shrink: 0;
    color: var(--aq-accent-link);
  }

  .sortOption:hover,
  .sortOption[data-active="true"] {
    background: var(--aq-surface-subtle);
    color: var(--aq-text);
  }

  .sortOption:focus-visible {
    background: var(--aq-surface-subtle);
    color: var(--aq-text);
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: -1px;
  }

  .sortOption[aria-selected="true"],
  .sortOption[data-selected="true"] {
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    font-weight: 600;
  }

  @media (max-width: 820px), (pointer: coarse) {
    .sortTrigger {
      min-height: 44px;
      min-width: 86px;
    }

    .sortOption {
      min-height: 44px;
    }
  }

  @media (max-width: 768px) {
    flex-direction: column;
    align-items: start;
    gap: 20px;
    padding-bottom: 18px;

    .searchSlot {
      width: 100%;
    }

    .sortDropdown {
      flex: 0 0 auto;
    }

    .sortMenu {
      left: auto;
      right: 0;
    }
  }
`

export const FeedBody = styled.section`
  --feed-post-column-max-width: ${FEED_POST_COLUMN_MAX_WIDTH_REM}rem;
  display: flex;
  align-items: flex-start;
  gap: 3rem;
  min-width: 0;
  overflow: visible;
  padding: 2rem 0 4.5rem;

  .tagColumn {
    flex: 0 0 auto;
    min-width: 0;
    display: block;
  }

  .postColumn {
    flex: 1 1 0%;
    min-width: 0;
    width: 100%;
  }

  @media (min-width: ${breakpoint.xl}px) {
    gap: 4.5rem;
  }

  @media (max-width: ${breakpoint.lg - 1}px) {
    gap: 2.5rem;
  }

  @media (max-width: ${FEED_TAG_RAIL_CHIP_MAX_PX}px) {
    flex-direction: column;
    gap: 1.5rem;
    padding: 1.5rem 0 3.5rem;

    .tagColumn {
      width: 100%;
    }
  }
`

export const FilterContextBar = styled.div`
  min-height: 2rem;
  margin: 0 0 1rem;
  padding-bottom: 0.75rem;
  border-bottom: 1px solid var(--aq-border);
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 0.5rem;
  color: var(--aq-muted);

  .contextMain {
    flex: 1 1 0%;
    min-width: 0;
    display: flex;
    align-items: center;
    flex-wrap: nowrap;
    gap: 0.5rem;
  }

  .contextActions {
    display: inline-flex;
    align-items: center;
    gap: 0.38rem;
    flex: 0 0 auto;
  }

  .contextCount {
    font-family: var(--aq-font-mono);
    font-size: 0.875rem;
    color: var(--aq-accent-link);
    font-weight: 600;
    letter-spacing: -0.015em;
    font-variant-numeric: tabular-nums;
  }

  .filterSummary {
    flex: 1 1 0%;
    min-width: 0;
    color: var(--aq-muted);
    font-size: 0.75rem;
    line-height: 1.25rem;
    font-weight: 500;
    max-width: 100%;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }

  .resetButton {
    flex: 0 0 auto;
    min-height: 1.875rem;
    padding: 0 0.625rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-size: 0.75rem;
    font-weight: 500;
    cursor: pointer;
    transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease;

    &:hover {
      border-color: var(--aq-border-strong);
      background: var(--aq-surface-subtle);
      color: var(--aq-text);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }
  }

  @media (max-width: 820px), (pointer: coarse) {
    .resetButton {
      min-height: 44px;
      padding: 0 0.8rem;
    }
  }

  @media (max-width: 768px) {
    margin-top: 0;
    margin-bottom: 0.75rem;

    .contextCount {
      font-size: 0.875rem;
    }

    .filterSummary {
      font-size: 0.75rem;
      max-width: 100%;
    }
  }
`
