/**
 * Semantic tinted callout / admonition cards visually distinct from editorial blockquotes.
 */
import { css, type Theme } from "@emotion/react"
import { boxShadowColor } from "src/design-system/tokens"
import { articleTypographyScale } from "src/libs/markdown/contentTypography"

export const markdownRendererRootCalloutStyles = (theme: Theme) => css`
  .aq-callout.aq-admonition {
    --ad-accent: ${theme.colors.blue10};
    --ad-title: ${theme.colors.blue11};
    --ad-body-bg: ${theme.colors.blue2};
    --ad-border: ${theme.colors.blue6};
    --ad-text: ${theme.colors.gray12};
    position: relative;
    border: 1px solid var(--ad-border);
    border-radius: 0.75rem;
    overflow: hidden;
    padding: 0.9rem 1.05rem;
    margin: 1.25rem 0;
    background: var(--ad-body-bg);
    color: var(--ad-text);
    box-shadow: 0 1px 2px 0 ${boxShadowColor.cardSubtle};
    font-size: ${articleTypographyScale.bodyFontSize};
  }

  .aq-callout.aq-admonition:not(details) {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
  }

  details.aq-callout.aq-admonition {
    display: block;
    padding: 0;
  }

  .aq-callout.aq-admonition > * {
    position: relative;
    z-index: 2;
  }

  .aq-callout.aq-admonition .aq-callout-head {
    display: flex;
    align-items: flex-start;
    gap: 0.45rem;
    min-height: 24px;
    margin: 0;
    padding: 0;
    background: transparent;
    border-bottom: 0;
  }

  .aq-callout.aq-admonition .aq-callout-emoji {
    width: 18px;
    height: 18px;
    margin-top: 3px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    flex-shrink: 0;
    border: 0;
    border-radius: 0;
    background: transparent;
    color: var(--ad-accent);
    line-height: 1;
  }

  .aq-callout.aq-admonition .aq-callout-emoji > svg {
    width: 18px;
    height: 18px;
    display: block;
    flex-shrink: 0;
  }

  .aq-callout.aq-admonition .aq-callout-title {
    color: var(--ad-title);
    font-size: ${articleTypographyScale.calloutTitleFontSize};
    font-weight: 600;
    line-height: ${articleTypographyScale.calloutTitleLineHeight};
    letter-spacing: -0.01em;
  }

  .aq-callout.aq-admonition .aq-callout-box-text {
    display: flex;
    flex-direction: column;
    gap: 0.45rem;
    min-width: 0;
    margin-left: 0;
    padding: 0;
    color: var(--ad-text);

    > :first-child {
      margin-top: 0;
    }

    > :last-child {
      margin-bottom: 0;
    }

    p {
      margin: 0.35rem 0;
      color: var(--ad-text);
    }

    p:first-child {
      margin-top: 0;
    }

    p:last-child {
      margin-bottom: 0;
    }

    ul,
    ol {
      margin: 0.2rem 0 0;
      padding-left: 1.25rem;
    }

    li + li {
      margin-top: 4px;
    }

    .aq-callout.aq-admonition {
      margin: 0.5rem 0 0;
    }
  }

  details.aq-callout.aq-admonition > .aq-callout-box-text {
    padding: 0 1.05rem 0.9rem;
  }

  .aq-callout.aq-admonition .aq-page-icon-inline {
    display: none;
  }

  .aq-callout.aq-admonition .aq-markdown-text {
    color: var(--ad-text);
    font-size: ${articleTypographyScale.bodyFontSize};
    line-height: ${articleTypographyScale.bodyLineHeight};
  }

  .aq-callout.aq-admonition-tip {
    --ad-accent: ${theme.colors.green10};
    --ad-title: ${theme.colors.green11};
    --ad-body-bg: ${theme.colors.green2};
    --ad-border: ${theme.colors.green6};
  }

  .aq-callout.aq-admonition-info {
    --ad-accent: ${theme.colors.blue10};
    --ad-title: ${theme.colors.blue11};
    --ad-body-bg: ${theme.colors.blue2};
    --ad-border: ${theme.colors.blue6};
  }

  .aq-callout.aq-admonition-warning {
    --ad-accent: ${theme.colors.orange10};
    --ad-title: ${theme.colors.orange11};
    --ad-body-bg: ${theme.colors.orange2};
    --ad-border: ${theme.colors.orange6};
  }

  .aq-callout.aq-admonition-danger {
    --ad-accent: ${theme.colors.red10};
    --ad-title: ${theme.colors.red11};
    --ad-body-bg: ${theme.colors.red2};
    --ad-border: ${theme.colors.red6};
  }

  .aq-callout.aq-admonition-outline {
    --ad-accent: ${theme.colors.gray11};
    --ad-title: ${theme.colors.gray12};
    --ad-body-bg: ${theme.colors.gray3};
    --ad-border: ${theme.colors.gray6};
  }

  .aq-callout.aq-admonition-example {
    --ad-accent: ${theme.colors.indigo10};
    --ad-title: ${theme.colors.indigo11};
    --ad-body-bg: ${theme.colors.indigo2};
    --ad-border: ${theme.colors.indigo6};
  }

  .aq-callout.aq-admonition-summary {
    --ad-accent: ${theme.colors.indigo10};
    --ad-title: ${theme.colors.gray12};
    --ad-body-bg: ${theme.colors.gray3};
    --ad-border: ${theme.colors.gray6};
  }

  .aq-callout.aq-admonition-important {
    --ad-accent: ${theme.colors.indigo10};
    --ad-title: ${theme.colors.indigo11};
    --ad-body-bg: ${theme.colors.indigo2};
    --ad-border: ${theme.colors.indigo6};
  }

  .aq-callout.aq-admonition-success {
    --ad-accent: ${theme.colors.green10};
    --ad-title: ${theme.colors.green11};
    --ad-body-bg: ${theme.colors.green2};
    --ad-border: ${theme.colors.green6};
  }

  .aq-callout.aq-admonition-question {
    --ad-accent: ${theme.colors.blue10};
    --ad-title: ${theme.colors.blue11};
    --ad-body-bg: ${theme.colors.blue2};
    --ad-border: ${theme.colors.blue6};
  }

  .aq-callout.aq-admonition-quote {
    --ad-accent: ${theme.colors.gray10};
    --ad-title: ${theme.colors.gray12};
    --ad-body-bg: ${theme.colors.gray2};
    --ad-border: ${theme.colors.gray6};
  }

  .aq-callout.aq-admonition[data-callout-foldable="true"] > summary.aq-callout-head {
    display: flex;
    align-items: flex-start;
    gap: 0.45rem;
    min-height: 44px;
    padding: 0.65rem 1.05rem;
    cursor: pointer;
    list-style: none;
    user-select: none;
    margin-bottom: 0;
  }

  .aq-callout.aq-admonition[data-callout-foldable="true"] > summary.aq-callout-head:focus-visible {
    outline: 2px solid var(--aq-focus-ring);
    outline-offset: -2px;
    border-radius: 0.65rem;
  }

  .aq-callout.aq-admonition[data-callout-foldable="true"] > summary.aq-callout-head::-webkit-details-marker {
    display: none;
  }

  .aq-callout.aq-admonition .aq-callout-fold-chevron {
    margin-left: auto;
    margin-top: 4px;
    display: inline-flex;
    align-items: center;
    justify-content: center;
    color: var(--ad-title);
    transform: rotate(-90deg);
    transition: transform 0.16s ease;
    opacity: 0.8;
    flex-shrink: 0;
  }

  .aq-callout.aq-admonition[data-callout-foldable="true"][open] > summary.aq-callout-head > .aq-callout-fold-chevron {
    transform: rotate(0deg);
  }

  @media (prefers-reduced-motion: reduce) {
    .aq-callout.aq-admonition .aq-callout-fold-chevron {
      transition: none;
    }
  }

  @media (max-width: 820px) {
    .aq-callout.aq-admonition {
      margin: 1.25rem 0;
    }

    .aq-callout.aq-admonition:not(details) {
      padding: 0.85rem 0.95rem;
    }

    .aq-callout.aq-admonition[data-callout-foldable="true"] > summary.aq-callout-head {
      padding: 0.6rem 0.95rem;
    }

    details.aq-callout.aq-admonition > .aq-callout-box-text {
      padding: 0 0.95rem 0.85rem;
    }

    .aq-callout.aq-admonition .aq-callout-title {
      font-size: ${articleTypographyScale.calloutTitleFontSizeMobile};
      line-height: ${articleTypographyScale.calloutTitleLineHeightMobile};
    }

    .aq-callout.aq-admonition .aq-markdown-text {
      font-size: ${articleTypographyScale.bodyFontSizeMobile};
      line-height: ${articleTypographyScale.bodyLineHeightMobile};
    }
  }
`
