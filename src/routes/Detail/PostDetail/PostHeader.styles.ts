import styled from "@emotion/styled"
import { srOnlyClassStyles } from "src/design-system/srOnly"
import { breakpoint, control } from "src/design-system/tokens"

export const StyledWrapper = styled.header`
  width: 100%;
  margin: 0 auto;
  padding: 2.5rem 0 2.25rem;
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
      color: var(--aq-accent-link, var(--aq-accent));
      font-weight: 500;
      text-decoration: none;
      transition: color 150ms ease;

      &:hover {
        color: var(--aq-accent-hover, var(--aq-accent-link));
        text-decoration: underline;
        text-underline-offset: 3px;
      }

      &:focus-visible {
        outline: 1px solid var(--aq-focus-ring);
        outline-offset: 2px;
        border-radius: var(--aq-radius-xs, 2.4px);
      }

      @media (pointer: coarse) {
        display: inline-flex;
        align-items: center;
        min-height: ${control.lg}px;
      }
    }

    .breadcrumbCurrent {
      color: var(--aq-accent-link, var(--aq-accent));
      font-weight: 600;
    }
  }

  .heroLabel {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    gap: 0.42rem;
    margin-bottom: 0.5rem;
    color: var(--aq-accent-link, var(--aq-accent));
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    line-height: 1.4;
    letter-spacing: 0.05em;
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
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: var(--aq-radius-xs, 2.4px);
    }
  }

  .headerDateList {
    margin: 0 0 0.625rem;
  }

  .headerDate {
    margin: 0;
    display: inline-flex;
    flex-wrap: wrap;
    align-items: baseline;
    justify-content: center;
    column-gap: 0.25rem;
    row-gap: 0.125rem;
    font-size: 0.875rem;
    line-height: 1.5rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: var(--aq-muted);

    > time {
      white-space: nowrap;
    }
  }

  .headerModified {
    font-size: 0.875rem;
    white-space: nowrap;
  }

  .title {
    margin: 0;
    font-size: 1.875rem;
    line-height: 2.25rem;
    letter-spacing: -0.025em;
    font-weight: 700;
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
      line-height: 1.12;
    }
  }

  .deck {
    max-width: 42rem;
    margin: 1rem auto 0;
    color: var(--aq-muted);
    font-size: 1.125rem;
    line-height: 1.625;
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
    background: var(--aq-surface-subtle, var(--aq-surface));
    box-shadow: inset 0 0 0 1px var(--aq-border);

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
    border-radius: var(--aq-radius-xs, 2.4px);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;

    @media (hover: hover) {
      &:hover:not(:disabled) {
        border-color: var(--aq-accent-edge, var(--aq-accent));
        background: var(--aq-accent-muted);
        color: var(--aq-accent-link, var(--aq-accent));
      }
    }

    &[data-active="true"] {
      border-color: var(--aq-accent-edge, var(--aq-accent));
      background: var(--aq-accent-muted);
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
