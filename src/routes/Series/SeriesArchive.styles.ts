/**
 * 참조 구현:
 * - timlrx/tailwind-nextjs-starter-blog (app/Main.tsx, layouts/ListLayout.tsx, components/Tag.tsx, MIT License)
 */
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
    font-weight: 800;
    letter-spacing: -0.028em;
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
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--aq-muted);
    font-variant-numeric: tabular-nums;
  }

  .seriesBody {
    padding: 0 0 3rem;
    min-width: 0;
  }

  .seriesGroupSection {
    display: grid;
    grid-template-columns: 240px minmax(0, 1fr);
    column-gap: 2.5rem;
    row-gap: 0.75rem;
    align-items: start;
    padding: 2.25rem 0;
    border-bottom: 1px solid var(--aq-border);
    scroll-margin-top: calc(var(--app-header-height, 65px) + 1.25rem);
    min-width: 0;

    @media (max-width: ${breakpoint.lg - 1}px) {
      grid-template-columns: minmax(0, 1fr);
      padding: 1.75rem 0;
    }
  }

  .seriesMetaColumn {
    margin: 0;
    display: flex;
    flex-direction: column;
    gap: 0.25rem;
    padding-top: 0.25rem;
    min-width: 0;

    @media (max-width: ${breakpoint.lg - 1}px) {
      flex-direction: row;
      flex-wrap: wrap;
      align-items: baseline;
      gap: 0.25rem 0.75rem;
      padding-top: 0;
    }
  }

  .seriesMetaDate,
  .seriesMetaCount {
    margin: 0;
    font-size: 0.9375rem;
    line-height: 1.5rem;
    font-weight: 500;
    color: var(--aq-muted);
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
    gap: 0.25rem;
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
    gap: 0.25rem 0.75rem;
    margin-top: 0.125rem;
  }

  .seriesTagLink {
    display: inline-flex;
    align-items: center;
    font-size: 0.875rem;
    line-height: 1.25rem;
    font-weight: 500;
    color: var(--aq-text-secondary);
    text-decoration: none;
    transition: color 120ms ease;

    @media (hover: hover) {
      &:hover {
        color: var(--aq-accent-link, var(--aq-accent));
      }
    }

    &:focus-visible {
      outline: 2px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: 2px;
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
      padding: 0 0.25rem;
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
    align-items: baseline;
    gap: 0.625rem;
    padding: 0.75rem 0;
    color: var(--aq-text);
    text-decoration: none;
    transition: color 120ms ease;

    @media (max-width: ${breakpoint.sm - 1}px) {
      grid-template-columns: auto minmax(0, 1fr);
    }

    @media (hover: hover) {
      &:hover {
        color: var(--aq-accent-link, var(--aq-accent));
      }
    }

    &:focus-visible {
      outline: 2px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: 2px;
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
      align-items: center;
    }
  }

  .episodeOrder {
    font-size: 0.875rem;
    font-weight: 500;
    color: var(--aq-muted);
    font-variant-numeric: tabular-nums;
    min-width: 1.5rem;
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
    font-size: 0.875rem;
    color: var(--aq-muted);
    font-variant-numeric: tabular-nums;
    white-space: nowrap;

    @media (max-width: ${breakpoint.sm - 1}px) {
      grid-column: 2;
      font-size: 0.8125rem;
    }
  }

  .seriesReadAction {
    display: flex;
    align-items: center;
  }

  .seriesStartLink {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    font-size: 0.9375rem;
    line-height: 1.5rem;
    font-weight: 500;
    color: var(--aq-accent-link, var(--aq-accent));
    text-decoration: none;
    transition: color 120ms ease;

    @media (hover: hover) {
      &:hover {
        color: var(--aq-text);
      }
    }

    &:focus-visible {
      outline: 2px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: 2px;
    }

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
    }
  }

  .seriesSkeletonList {
    display: grid;
    gap: 1.5rem;
    padding-top: 2rem;
  }

  .seriesSkeletonRow {
    min-height: 9rem;
    border-bottom: 1px solid var(--aq-border);
    background: transparent;
  }
`
