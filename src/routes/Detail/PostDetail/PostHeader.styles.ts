import styled from "@emotion/styled"
import { srOnlyClassStyles } from "src/design-system/srOnly"
import { breakpoint, control } from "src/design-system/tokens"

export const StyledWrapper = styled.header`
  width: 100%;
  margin: 0 auto;
  padding: 2rem 0 2rem;
  text-align: center;
  border-bottom: 1px solid var(--aq-border);

  ${srOnlyClassStyles}

  .headerBreadcrumb {
    margin: 0 0 0.75rem;

    ol {
      list-style: none;
      margin: 0;
      padding: 0;
      display: inline-flex;
      flex-wrap: wrap;
      align-items: center;
      justify-content: center;
      gap: 0.375rem;
      font-size: 0.875rem;
      line-height: 1.25rem;
      color: var(--aq-muted);
    }

    li {
      display: inline-flex;
      align-items: center;
      gap: 0.375rem;
      min-width: 0;
    }

    .breadcrumbSep {
      color: var(--aq-subtle);
      user-select: none;
    }

    .breadcrumbLink {
      color: var(--aq-muted);
      font-weight: 500;
      text-decoration: none;
      transition: color 120ms ease;

      &:hover {
        color: var(--aq-accent-link, var(--aq-accent));
        text-decoration: underline;
        text-underline-offset: 3px;
      }

      &:focus-visible {
        outline: 2px solid var(--aq-focus-ring);
        outline-offset: 2px;
        border-radius: 3px;
      }

      @media (pointer: coarse) {
        display: inline-flex;
        align-items: center;
        min-height: ${control.lg}px;
      }
    }

    .breadcrumbCurrent {
      color: var(--aq-text-secondary);
      font-weight: 600;
    }
  }

  .heroLabel {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.42rem;
    margin-bottom: 0.5rem;
    color: var(--aq-muted);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 700;
    line-height: 1.4;
    letter-spacing: 0.08em;
    text-transform: uppercase;
  }

  .heroLabelLink {
    color: var(--aq-accent-link, var(--aq-accent));
    text-decoration: none;

    &:hover {
      text-decoration: underline;
      text-underline-offset: 3px;
    }

    &:focus-visible {
      outline: 2px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: 3px;
    }
  }

  .headerDateList {
    margin: 0 0 0.5rem;
  }

  .headerDate {
    margin: 0;
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: center;
    column-gap: 0.25rem;
    row-gap: 0.125rem;
    font-size: 1rem;
    line-height: 1.5rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--aq-muted);

    > time {
      white-space: nowrap;
    }
  }

  .headerModified,
  .headerReadingTime {
    font-size: 0.875rem;
    white-space: nowrap;
  }

  .title {
    margin: 0;
    font-size: 1.875rem;
    line-height: 2.25rem;
    letter-spacing: -0.025em;
    font-weight: 800;
    color: var(--aq-text);
    overflow-wrap: break-word;
    word-break: keep-all;
    text-wrap: balance;

    @media (min-width: ${breakpoint.sm}px) {
      font-size: 2.25rem;
      line-height: 2.5rem;
    }

    @media (min-width: ${breakpoint.md}px) {
      font-size: 3rem;
      line-height: 1.15;
    }
  }

  .deck {
    max-width: 42rem;
    margin: 0.95rem auto 0;
    color: var(--aq-text-secondary, var(--aq-muted));
    font-size: 1.125rem;
    line-height: 1.65;
    overflow-wrap: break-word;
    word-break: keep-all;
    text-wrap: pretty;
  }

  .headerMobileMeta {
    margin-top: 1.25rem;

    @media (min-width: ${breakpoint.lg}px) {
      display: none;
    }
  }

  .metaRow {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 12px 20px;
    flex-wrap: wrap;
  }

  .author {
    display: inline-flex;
    align-items: center;
    gap: 0.625rem;
    min-width: 0;
  }

  .avatar {
    position: relative;
    width: 38px;
    height: 38px;
    border-radius: 9999px;
    overflow: hidden;
    background: var(--aq-surface-elevated, var(--aq-surface));
    box-shadow: inset 0 0 0 1px var(--aq-border-strong);

    img {
      object-fit: cover;
      object-position: center 38%;
    }
  }

  .avatarFallback {
    position: absolute;
    inset: 0;
    display: grid;
    place-items: center;
    color: var(--aq-muted);

    svg {
      width: 18px;
      height: 18px;
      display: block;
    }
  }

  .authorText {
    text-align: left;

    strong {
      color: var(--aq-text);
      font-size: 0.875rem;
      font-weight: 600;
      overflow-wrap: break-word;
      word-break: keep-all;
    }
  }

  .metaUtilities {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .stats {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    gap: 0.5rem 1rem;
    color: var(--aq-muted);
    font-size: 0.875rem;
    font-variant-numeric: tabular-nums;
    line-height: 1.4;
    font-weight: 500;
  }

  .statChip {
    display: inline-flex;
    align-items: center;
  }

  .actions {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
  }

  .engagementRow {
    display: inline-flex;
    align-items: center;
    flex-wrap: wrap;
    justify-content: center;
    gap: 0.5rem;
  }

  .likeButton,
  .shareButton {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: ${control.md}px;
    padding: 0 0.75rem;
    border-radius: 0.375rem;
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-size: 0.875rem;
    font-weight: 600;
    cursor: pointer;
    transition: border-color 140ms ease, background-color 140ms ease, color 140ms ease;

    @media (hover: hover) {
      &:hover:not(:disabled) {
        border-color: var(--aq-border-strong);
        background: var(--aq-surface-subtle);
        color: var(--aq-text);
      }
    }

    &[data-active="true"] {
      border-color: var(--aq-accent);
      background: var(--aq-surface-subtle);
      color: var(--aq-accent-link, var(--aq-accent));
    }

    &:disabled {
      opacity: 0.72;
      cursor: default;
    }
  }

  .shareFeedbackPill {
    font-size: 0.75rem;
    font-weight: 600;
    color: var(--aq-muted);
  }

  @media (max-width: ${breakpoint.lg - 1}px), (pointer: coarse) {
    .likeButton,
    .shareButton {
      min-height: ${control.lg}px;
    }

    .actions[data-hide-mobile="true"] .likeButton,
    .actions[data-hide-mobile="true"] .shareButton {
      display: none;
    }
  }

  @media (max-width: ${breakpoint.lg - 1}px) {
    .headerMobileMeta .metaUtilities,
    .headerMobileMeta .stats {
      display: none;
    }
  }

  @media (min-width: ${breakpoint.lg}px) {
    .shareButton[data-hide-desktop="true"],
    .shareFeedbackPill[data-hide-desktop="true"] {
      display: none;
    }
  }
`
