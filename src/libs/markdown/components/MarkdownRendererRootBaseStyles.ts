/**
 * 참조 구현:
 * - fuma-nama/fumadocs (MIT License)
 */
import { css, type Theme } from "@emotion/react"
import { boxShadowColor, typeScale } from "src/design-system/tokens"

export const markdownRendererRootBaseStyles = (theme: Theme) => css`
  h1,
  h2,
  h3,
  h4,
  h5,
  h6 {
    scroll-margin-top: 6.8rem;
  }

  .aq-heading-anchor {
    position: relative;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    width: 1.65rem;
    height: 1.65rem;
    margin-left: 0.38rem;
    padding: 0;
    border: 1px solid transparent;
    border-radius: 5px;
    background: transparent;
    color: var(--aq-muted);
    line-height: 1;
    vertical-align: middle;
    cursor: pointer;
    opacity: 0;
    transition: opacity 0.14s ease, color 0.14s ease, background-color 0.14s ease,
      border-color 0.14s ease;

    svg {
      width: 0.95rem;
      height: 0.95rem;
      flex-shrink: 0;
      pointer-events: none;
    }

    &[data-copied="true"] {
      opacity: 1;
      color: var(--aq-accent-link);
      background: var(--aq-accent-muted);
      border-color: var(--aq-border);
    }

    &:focus-visible {
      opacity: 1;
      color: var(--aq-accent-link);
      outline: 2px solid var(--aq-focus-ring);
      outline-offset: 2px;
    }
  }

  h2:focus-within > .aq-heading-anchor,
  h3:focus-within > .aq-heading-anchor,
  h4:focus-within > .aq-heading-anchor {
    opacity: 1;
  }

  @media (hover: hover) {
    h2:hover > .aq-heading-anchor,
    h3:hover > .aq-heading-anchor,
    h4:hover > .aq-heading-anchor {
      opacity: 1;
    }

    .aq-heading-anchor:hover {
      opacity: 1;
      color: var(--aq-accent-link);
      background: var(--aq-surface-subtle);
      border-color: var(--aq-border);
    }
  }

  @media (pointer: coarse) {
    .aq-heading-anchor::after {
      content: "";
      position: absolute;
      inset: -9px;
    }
  }

  figure {
    margin: 1.25rem 0;
  }

  .aq-image-frame {
    width: 100%;
    margin: 30px 0;
    position: relative;
    min-width: 0;
    border-radius: 0.75rem;
    overflow: hidden;
    border: 1px solid ${ theme.colors.gray6};
    background: ${ theme.publicDesign.readableSurface};
  }

  .aq-image-frame[data-width-mode="custom"] {
    width: min(100%, var(--aq-image-width));
  }

  .aq-image-frame[data-align="left"] {
    margin-left: 0;
    margin-right: auto;
  }

  .aq-image-frame[data-align="center"] {
    margin-left: auto;
    margin-right: auto;
  }

  .aq-image-frame[data-align="right"] {
    margin-left: auto;
    margin-right: 0;
  }

  .aq-image-frame[data-align="wide"],
  .aq-image-frame[data-align="full"] {
    width: 100%;
    max-width: 100%;
    margin-left: auto;
    margin-right: auto;
  }

  .aq-image-frame img {
    display: block;
    width: 100%;
    max-width: 100%;
    height: auto;
    max-height: min(76vh, 880px);
    object-fit: contain;
    border-radius: 0;
    border: 0;
    background: transparent;
    box-shadow: none;
  }

  &:not([data-editable="true"]) .aq-image-frame:not([data-editable="true"]) img,
  .aq-markdown:not([data-editable="true"]) .aq-image-frame img {
    cursor: zoom-in;
  }

  .aq-image-frame[data-editable="true"] .aq-image-resize-handle {
    position: absolute;
    right: 0.85rem;
    bottom: 0.85rem;
    width: 2rem;
    height: 2rem;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    border-radius: 4px;
    background: var(--aq-surface-elevated);
    border: 1px solid var(--aq-border-strong);
    color: var(--aq-text);
    cursor: ew-resize;

    @media (max-width: 820px), (pointer: coarse) {
      min-width: 44px;
      min-height: 44px;
    }
  }

  .aq-image-frame[data-editable="true"] .aq-image-resize-handle span {
    display: inline-block;
    width: 0.95rem;
    height: 0.95rem;
    border-right: 2px solid currentColor;
    border-bottom: 2px solid currentColor;
    transform: rotate(0deg);
    opacity: 0.92;
  }

  .aq-image-frame[data-editable="true"] .aq-image-resize-handle:hover {
    color: ${ theme.publicDesign.accent};
  }

  .aq-image-frame figcaption {
    margin-top: 0;
    padding: 12px 15px;
    border-top: 1px solid ${ theme.colors.gray6};
    color: ${ theme.colors.gray11};
    font-size: 0.75rem;
    line-height: 1.5;
    text-align: left;
  }

  ul.contains-task-list,
  ol.contains-task-list {
    list-style: none;
    padding-left: 0.2rem;
  }

  li.task-list-item {
    list-style: none;
    position: relative;
    display: block;
    padding-left: 1.55rem;
  }

  li.task-list-item input[type="checkbox"] {
    position: absolute;
    left: 0;
    top: 0.34rem;
    margin: 0;
    width: 0.95rem;
    height: 0.95rem;
    accent-color: ${theme.publicDesign.accent};
  }

  .aq-footnote-reference {
    position: relative;
    display: inline-flex;
    align-items: baseline;
    font-size: 0.78em;
    line-height: 1;
    margin: 0 0.1em;
  }

  .aq-footnote-reference > a[data-footnote-ref] {
    color: ${theme.publicDesign.accent};
    text-decoration: none;
    font-weight: 600;
    padding: 0.08rem 0.24rem;
    border-radius: 3px;
    transition: background-color 0.15s ease;
  }

  .aq-footnote-reference > a[data-footnote-ref]:hover,
  .aq-footnote-reference > a[data-footnote-ref]:focus-visible {
    background: color-mix(in srgb, ${theme.publicDesign.accent} 12%, transparent);
  }

  .aq-footnote-popover {
    min-width: 12rem;
    max-width: min(22rem, calc(100vw - 2rem));
    padding: 0.625rem 0.75rem;
    border: 1px solid ${theme.colors.gray6};
    border-radius: 0.5rem;
    background: ${theme.publicDesign.readableSurface};
    color: ${theme.colors.gray12};
    font-size: 0.875rem;
    font-weight: 400;
    line-height: 1.5;
    white-space: normal;
    text-align: left;
    box-shadow: 0 2px 8px ${boxShadowColor.cardHover};
  }

  @supports not selector(:popover-open) {
    .aq-footnote-popover:not(.\:popover-open) {
      display: none;
    }
  }

  .aq-footnote-popover:is(:popover-open, .\:popover-open) {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  .aq-footnote-popover-text {
    color: ${theme.colors.gray12};
  }

  .aq-footnote-popover-jump {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    min-height: 32px;
    color: ${theme.publicDesign.accent};
    font-size: 0.75rem;
    font-weight: 600;
    text-decoration: underline;
    text-underline-offset: 2px;

    @media (pointer: coarse) {
      min-height: 44px;
    }
  }

  @supports (position-area: block-start) {
    .aq-footnote-popover {
      position: fixed;
      inset: auto;
      margin: 0;
      position-area: block-start;
      position-try-fallbacks: flip-block;
    }
  }

  @supports not (position-area: block-start) {
    .aq-footnote-popover {
      position: fixed;
      inset: auto 1rem 1rem 1rem;
      margin: 0;
      width: auto;
      max-width: min(26rem, calc(100vw - 2rem));
      margin-inline: auto;
    }
  }

  .aq-footnotes {
    margin-top: 3rem;
    padding-top: 1.5rem;
    border-top: 1px solid ${theme.colors.gray5};
    color: ${theme.colors.gray11};
    font-size: 0.875rem;
    line-height: 1.65;
  }

  .aq-footnotes > h2 {
    margin: 0 0 0.75rem;
    padding-bottom: 0;
    border-bottom: 0;
    font-size: ${typeScale.sectionTitle.size};
    line-height: ${typeScale.sectionTitle.line};
    font-weight: ${typeScale.sectionTitle.weight};
    letter-spacing: -0.025em;
    color: ${theme.colors.gray12};
  }

  .aq-footnotes > ol {
    margin: 0;
    padding-left: 1.35rem;
  }

  .aq-footnotes > ol > li {
    margin-bottom: 0.5rem;
  }

  .aq-footnotes > ol > li > p {
    display: inline;
    margin: 0;
    font-size: inherit;
    line-height: inherit;
  }

  .aq-footnotes > ol > li > p + p {
    display: block;
    margin-top: 0.35rem;
  }

  .aq-footnotes a[data-footnote-backref] {
    display: inline-flex;
    align-items: center;
    vertical-align: middle;
    margin-left: 0.35rem;
    color: ${theme.publicDesign.accent};
    text-decoration: none;
  }

  .aq-footnotes li:target,
  [id^="aq-footnote-"]:target,
  [id^="aq-footnote-ref-"]:target {
    background-color: ${theme.colors.blue3};
    border-radius: 4px;
    outline: 2px solid ${theme.colors.blue7};
    outline-offset: 2px;
    transition: background-color 0.3s ease;
  }

  .aq-highlight {
    background-color: color-mix(in srgb, ${theme.colors.orange4} 72%, transparent);
    color: inherit;
    border-radius: 3px;
    padding: 0.04em 0.22em;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
  }

  a.aq-wikilink {
    display: inline;
    color: ${theme.publicDesign.accent};
    background-color: ${theme.colors.accentSurfaceSubtle};
    border-bottom: 1px solid ${theme.colors.accentBorder};
    border-radius: 3px;
    padding: 0.04em 0.28em;
    text-decoration: none;
    font-weight: 500;
    word-break: keep-all;
    overflow-wrap: break-word;
    box-decoration-break: clone;
    -webkit-box-decoration-break: clone;
    transition: background-color 0.15s ease, border-color 0.15s ease;

    &:hover,
    &:focus-visible {
      background-color: ${theme.colors.accentSurfaceStrong};
    }
  }

  @media (max-width: 768px), (pointer: coarse) {
    a[data-footnote-ref] {
      position: relative;
      display: inline-block;
      line-height: 1;

      &::after {
        content: "";
        position: absolute;
        left: 50%;
        top: 50%;
        width: 44px;
        height: 44px;
        transform: translate(-50%, -50%);
      }
    }

    a[data-footnote-backref] {
      min-width: 44px;
      min-height: 44px;
      display: inline-flex;
      align-items: center;
      justify-content: center;
    }

    @supports (position-area: block-start) {
      .aq-footnote-popover {
        margin-inline: 0.75rem;
        margin-block: 0.5rem;
        max-width: min(26rem, calc(100vw - 1.5rem));
      }
    }
  }

  @media print {
    color: black;
    max-width: 100%;
    width: 100%;
    margin: 0;

    .aq-heading-anchor,
    .aq-footnote-popover {
      display: none !important;
    }

    h1,
    h2,
    h3,
    h4,
    h5,
    h6 {
      break-after: avoid;
      page-break-after: avoid;
      color: black;
    }

    blockquote,
    figure,
    .aq-image-frame,
    .aq-callout,
    table,
    pre,
    .aq-code-block,
    .aq-toggle,
    .aq-bookmark-card,
    .aq-embed-card {
      break-inside: avoid;
      page-break-inside: avoid;
    }

    a[href^="http"]:not(.aq-heading-anchor):not([data-footnote-ref]):not([data-footnote-backref]):not(.aq-bookmark-card a):not(.aq-file-card a)::after {
      content: " (" attr(href) ")";
      font-size: 0.82em;
      color: ${theme.colors.gray11};
      word-break: break-all;
    }
  }
`
