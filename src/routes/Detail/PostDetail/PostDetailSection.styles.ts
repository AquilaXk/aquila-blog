import { css } from "@emotion/react"
import styled from "@emotion/styled"
import { breakpoint, control, fontSize, fontWeight, typeScale } from "src/design-system/tokens"

export const mobileTocStyles = css`
  .mobileToc,
  .mobileTocBlock {
    display: none;
  }

  @media (max-width: ${breakpoint.lg - 1}px) {
    .mobileToc {
      display: block;
      position: sticky;
      top: calc(var(--app-header-height, var(--app-header-mobile-height, 64px)) + 8px);
      z-index: 20;
      margin: 0 0 1.5rem;
      border: 1px solid var(--aq-border);
      border-radius: var(--aq-radius-xs, 2.4px);
      background: var(--aq-surface);
      box-shadow: var(--aq-elev-1, none);
    }

    .mobileTocSummary {
      display: flex;
      align-items: center;
      justify-content: space-between;
      gap: 0.65rem;
      min-width: 0;
      min-height: ${control.lg}px;
      padding: 0 0.9rem;
      color: var(--aq-text);
      font-size: ${fontSize.sm};
      font-weight: ${fontWeight.semibold};
      line-height: 1.25rem;
      cursor: pointer;
      list-style: none;

      &::-webkit-details-marker {
        display: none;
      }
    }

    .mobileTocChevron {
      display: inline-flex;
      align-items: center;
      justify-content: center;
      flex-shrink: 0;
      color: var(--aq-muted);
      transition: transform 180ms ease;
      pointer-events: none;
    }

    .mobileTocSummaryLabel {
      flex-shrink: 0;
      color: var(--aq-muted);
      font-size: ${fontSize.xs};
      font-weight: ${fontWeight.semibold};
      letter-spacing: 0.04em;
      text-transform: uppercase;
    }

    .mobileTocCurrentSection {
      flex: 1 1 auto;
      min-width: 0;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      color: var(--aq-text);
      font-size: ${fontSize.sm};
      font-weight: ${fontWeight.semibold};
    }

    .mobileToc[open] .mobileTocChevron {
      transform: rotate(180deg);
    }

    .mobileTocHead {
      display: flex;
      justify-content: flex-end;
      padding: 0.45rem 0.7rem 0.25rem;
      border-top: 1px solid var(--aq-border);
    }

    .mobileTocDepthToggle {
      border: 1px solid var(--aq-border);
      border-radius: var(--aq-radius-xs, 2.4px);
      background: var(--aq-surface);
      color: var(--aq-text-secondary);
      font-size: 0.75rem;
      font-weight: 500;
      min-height: ${control.lg}px;
      min-width: ${control.lg}px;
      padding: 0 0.65rem;
      cursor: pointer;
      transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;

      &:hover {
        border-color: var(--aq-accent-edge, var(--aq-accent));
        background: var(--aq-accent-muted);
        color: var(--aq-accent-link, var(--aq-accent));
      }
    }

    .mobileTocList {
      margin: 0;
      padding: 0.35rem 0.5rem 0.5rem;
      list-style: none;
      border-top: 1px solid var(--aq-border);
      max-height: min(52dvh, 360px);
      overflow-y: auto;
    }

    .mobileTocList li {
      margin: 0 0 0 0.25rem;
      border-left: 1px solid var(--aq-border);
      padding-left: 0.5rem;
      min-width: 0;
    }

    .mobileTocList li[data-level="3"] a,
    .mobileTocList li[data-level="3"] button {
      padding-left: 1.1rem;
    }

    .mobileTocList li[data-level="4"] a,
    .mobileTocList li[data-level="4"] button {
      padding-left: 1.7rem;
    }

    .mobileTocList a,
    .mobileTocList button {
      width: 100%;
      display: flex;
      align-items: center;
      min-height: ${control.lg}px;
      box-sizing: border-box;
      padding: 0.5rem 0.55rem;
      border: 0;
      border-radius: var(--aq-radius-xs, 2.4px);
      background: transparent;
      color: var(--aq-muted);
      font-size: 0.875rem;
      line-height: 1.4;
      text-align: left;
      text-decoration: none;
      cursor: pointer;
      white-space: normal;
      overflow-wrap: break-word;
      word-break: keep-all;
      transition: background-color 150ms ease, color 150ms ease;

      &:hover {
        color: var(--aq-text);
        background: var(--aq-surface-subtle);
      }
    }

    .mobileTocList a[data-active="true"],
    .mobileTocList button[data-active="true"] {
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link, var(--aq-accent));
      font-weight: 600;
    }
  }
`

export const MobileSummaryBar = styled.div`
  display: none;

  @media (max-width: ${breakpoint.lg - 1}px) {
    position: static;
    display: flex;
    flex-wrap: wrap;
    gap: 8px;
    padding: 0;
    margin-bottom: 28px;

    button {
      width: 44px;
      height: 44px;
      min-width: 44px;
      min-height: 44px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      padding: 0;
      border-radius: var(--aq-radius-xs, 2.4px);
      border: 1px solid var(--aq-border);
      background: var(--aq-surface);
      color: var(--aq-text-secondary);
      box-shadow: none;
      cursor: pointer;
      transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;

      &:hover:not(:disabled) {
        border-color: var(--aq-accent-edge, var(--aq-accent));
        background: var(--aq-accent-muted);
        color: var(--aq-accent-link, var(--aq-accent));
      }

      &:disabled {
        cursor: default;
        opacity: 0.72;
      }
    }

    button[data-active="true"] {
      border-color: var(--aq-accent-edge, var(--aq-accent));
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link, var(--aq-accent));
    }

    button span,
    button strong {
      display: none;
    }

    button[data-feedback="true"] {
      width: auto;
      padding: 0 12px;
      gap: 6px;

      span {
        min-height: 44px;
        display: inline-flex;
        align-items: center;
        font-size: ${fontSize.sm};
        font-weight: ${fontWeight.semibold};
      }
    }

    a.mobileActionLink {
      min-height: 44px;
      padding: 0 12px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
      gap: 6px;
      border-radius: var(--aq-radius-xs, 2.4px);
      border: 1px solid var(--aq-border);
      background: var(--aq-surface);
      color: var(--aq-text-secondary);
      font-family: var(--aq-font-mono);
      font-size: ${fontSize.xs};
      font-weight: ${fontWeight.semibold};
      text-decoration: none;
      transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;

      &:hover {
        border-color: var(--aq-accent-edge, var(--aq-accent));
        background: var(--aq-accent-muted);
        color: var(--aq-accent-link, var(--aq-accent));
      }

      &:focus-visible {
        outline: 1px solid var(--aq-focus-ring);
        outline-offset: 2px;
      }
    }
  }
`

export const RelatedSection = styled.section`
  margin-top: 2.5rem;
  padding-top: 1.75rem;
  border-top: 1px solid var(--aq-border);
  content-visibility: auto;
  contain-intrinsic-size: 1px 420px;

  h2 {
    margin: 0 0 1rem;
    color: var(--aq-text);
    font-size: ${typeScale.sectionTitle.size};
    line-height: ${typeScale.sectionTitle.line};
    font-weight: ${typeScale.sectionTitle.weight};
    letter-spacing: -0.025em;
  }

  ul {
    list-style: none;
    margin: 0;
    padding: 0;
    display: grid;
    gap: 0.75rem;
  }

  li {
    min-width: 0;
  }

  li a {
    display: grid;
    grid-template-columns: minmax(0, 1fr) auto;
    align-items: center;
    gap: 20px;
    min-width: 0;
    padding: 1.125rem 1.25rem;
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-md, 16px);
    background: var(--aq-surface);
    color: var(--aq-text);
    text-decoration: none;
    transition: border-color 150ms ease, box-shadow 150ms ease, color 150ms ease;

    @media (hover: hover) and (pointer: fine) {
      &:hover {
        border-color: var(--aq-accent-edge, var(--aq-accent));
        box-shadow: var(--aq-elev-1, none);
        color: var(--aq-accent-link, var(--aq-accent));

        .relatedArrow {
          transform: translateX(4px);
        }
      }
    }
  }

  .relatedItemCopy {
    display: grid;
    gap: 6px;
    min-width: 0;
  }

  strong {
    color: currentColor;
    font-size: ${fontSize.base};
    line-height: 1.5;
    font-weight: ${fontWeight.semibold};
    letter-spacing: -0.015em;
    word-break: keep-all;
    overflow-wrap: anywhere;
  }

  .relatedMeta {
    color: var(--aq-muted);
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    line-height: 1rem;
    font-weight: ${fontWeight.medium};
  }

  .relatedArrow {
    display: inline-flex;
    align-items: center;
    color: currentColor;
    line-height: 1;
    transition: transform 0.22s cubic-bezier(0.215, 0.61, 0.355, 1);
  }

  @media (prefers-reduced-motion: reduce) {
    li a,
    .relatedArrow {
      transition: none;
    }

    li a:hover .relatedArrow {
      transform: none;
    }
  }
`
