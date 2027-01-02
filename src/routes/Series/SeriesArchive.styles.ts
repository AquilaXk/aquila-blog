import styled from "@emotion/styled"
import { srOnlyClassStyles } from "src/design-system/srOnly"
import { breakpoint, control } from "src/design-system/tokens"

export const SeriesArchiveShell = styled.div`
  width: 100%;
  min-width: 0;
  color: var(--aq-text);
  padding: 0 0 2.5rem;

  ${srOnlyClassStyles}

  .seriesPageHeader {
    display: flex;
    align-items: flex-end;
    justify-content: space-between;
    gap: 1.25rem;
    padding: 1.5rem 0;
    border-bottom: 1px solid var(--aq-border);

    @media (max-width: ${breakpoint.md - 1}px) {
      flex-direction: column;
      align-items: flex-start;
    }
  }

  .seriesPageTitleGroup {
    display: grid;
    gap: 0.5rem;
    min-width: 0;
    max-width: 40rem;
  }

  .seriesPageHeading {
    margin: 0;
    font-size: 1.875rem;
    line-height: 2.25rem;
    font-weight: 700;
    letter-spacing: -0.025em;
    color: var(--aq-text);
    text-wrap: balance;

    @media (min-width: ${breakpoint.sm}px) {
      font-size: 2.25rem;
      line-height: 2.5rem;
    }
  }

  .seriesPageDesc {
    margin: 0;
    font-size: 1rem;
    line-height: 1.625;
    color: var(--aq-muted);
    word-break: keep-all;
    text-wrap: pretty;
  }

  .seriesPageCount {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    padding: 0.25rem 0.625rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .seriesBody {
    display: grid;
    gap: 1.25rem;
    padding: 1.75rem 0 3.5rem;
    min-width: 0;
  }

  .seriesGroupSection {
    display: grid;
    grid-template-columns: 200px minmax(0, 1fr);
    column-gap: 2rem;
    row-gap: 1rem;
    align-items: start;
    padding: 1.75rem;
    background: var(--aq-surface);
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-md);
    scroll-margin-top: calc(var(--app-header-height, 65px) + 1.25rem);
    min-width: 0;
    transition:
      border-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1);

    @media (hover: hover) {
      &:hover {
        border-color: var(--aq-accent-edge);
        box-shadow: var(--aq-elev-1);
      }
    }

    @media (max-width: ${breakpoint.lg - 1}px) {
      grid-template-columns: minmax(0, 1fr);
      padding: 1.5rem;
    }

    @media (max-width: ${breakpoint.sm - 1}px) {
      padding: 1.25rem;
    }
  }

  .seriesMetaColumn {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    padding-top: 0.25rem;
    min-width: 0;

    @media (max-width: ${breakpoint.lg - 1}px) {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.5rem 0.75rem;
      padding-top: 0;
    }
  }

  .seriesMetaDate {
    margin: 0;
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    line-height: 1.25rem;
    font-weight: 500;
    color: var(--aq-muted);
    font-variant-numeric: tabular-nums;
  }

  .seriesMetaCount {
    margin: 0;
    display: inline-flex;
    align-items: center;
    align-self: flex-start;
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

  .seriesContentColumn {
    display: flex;
    flex-direction: column;
    gap: 1.125rem;
    min-width: 0;
  }

  .seriesTitleGroup {
    display: flex;
    flex-direction: column;
    gap: 0.5rem;
    min-width: 0;
  }

  .seriesTitle {
    margin: 0;
    font-size: 1.5rem;
    line-height: 2rem;
    font-weight: 700;
    letter-spacing: -0.025em;
    color: var(--aq-text);
    overflow-wrap: break-word;
    word-break: keep-all;
    text-wrap: balance;
  }

  .seriesTagRow {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem 0.5rem;
    margin-top: 0.125rem;
  }

  .seriesTagLink {
    display: inline-flex;
    align-items: center;
    padding: 0.125rem 0.5rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface-subtle);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    line-height: 1.25rem;
    font-weight: 500;
    color: var(--aq-text);
    text-decoration: none;
    transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease;

    @media (hover: hover) {
      &:hover {
        border-color: var(--aq-accent-edge);
        background: var(--aq-accent-muted);
        color: var(--aq-accent-link);
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
      padding: 0 0.625rem;
    }
  }

  .seriesEpisodeList {
    margin: 0;
    padding: 0;
    list-style: none;
    display: grid;
    grid-template-columns: minmax(0, 1fr);
    min-width: 0;
    border-top: 1px solid var(--aq-border);
  }

  .seriesEpisodeItem {
    min-width: 0;
    border-bottom: 1px solid var(--aq-border);
  }

  .seriesEpisodeLink {
    display: grid;
    grid-template-columns: auto minmax(0, 1fr) auto;
    align-items: center;
    gap: 0.75rem;
    padding: 0.75rem 0;
    color: var(--aq-text);
    text-decoration: none;
    transition: color 150ms ease;

    @media (max-width: ${breakpoint.sm - 1}px) {
      grid-template-columns: auto minmax(0, 1fr);
    }

    @media (hover: hover) {
      &:hover {
        color: var(--aq-accent-link);
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: var(--aq-radius-xs);
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
    }
  }

  .episodeOrder {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.75rem;
    height: 1.75rem;
    padding: 0 0.35rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }

  .episodeTitle {
    font-size: 1rem;
    line-height: 1.5;
    font-weight: 500;
    color: currentColor;
    overflow-wrap: break-word;
    word-break: keep-all;
  }

  .episodeDate {
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    color: var(--aq-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;

    @media (max-width: ${breakpoint.sm - 1}px) {
      grid-column: 2;
      font-size: 0.75rem;
    }
  }

  .seriesReadAction {
    display: flex;
    align-items: center;
    padding-top: 0.25rem;
  }

  .seriesStartLink {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 36px;
    padding: 0 0.875rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-weight: 600;
    text-decoration: none;
    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;

    @media (hover: hover) {
      &:hover {
        border-color: var(--aq-accent);
        background: var(--aq-accent);
        color: var(--aq-on-accent);
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
    }
  }

  .seriesSkeletonList {
    display: grid;
    gap: 1.25rem;
  }

  .seriesSkeletonRow {
    min-height: 10rem;
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-md);
    background: var(--aq-surface);
  }
`
