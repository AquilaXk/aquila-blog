import { css } from "@emotion/react"
import { fontSize, fontWeight } from "src/design-system/tokens"

type ThemeLike = {
  colors: Record<string, string>
  scheme?: "light" | "dark"
  publicDesign: {
    accent: string
    accentHover: string
    inlineCodeBg?: string
    inlineCodeBorder?: string
  }
}

export const articleTypographyScale = {
  h1FontSize: fontSize["3xl"],
  h1LineHeight: "2.25rem",
  h1FontSizeMobile: fontSize["2xl"],
  h1LineHeightMobile: "2rem",
  h2FontSize: fontSize["2xl"],
  h2LineHeight: "2rem",
  h2FontSizeMobile: fontSize.xl,
  h2LineHeightMobile: "1.75rem",
  h3FontSize: fontSize.xl,
  h3LineHeight: "1.75rem",
  h3FontSizeMobile: fontSize.lg,
  h3LineHeightMobile: "1.75rem",
  h4FontSize: fontSize.lg,
  h4LineHeight: "1.75rem",
  h4FontSizeMobile: fontSize.base,
  h4LineHeightMobile: "1.5rem",
  h5FontSize: fontSize.base,
  h5LineHeight: "1.5rem",
  h5FontSizeMobile: fontSize.base,
  h5LineHeightMobile: "1.5rem",
  h6FontSize: fontSize.sm,
  h6LineHeight: "1.25rem",
  h6FontSizeMobile: fontSize.sm,
  h6LineHeightMobile: "1.25rem",
  bodyFontSize: fontSize.base,
  bodyLineHeight: "1.74",
  bodyFontSizeMobile: fontSize.base,
  bodyLineHeightMobile: "1.74",
  codeFontSize: fontSize.sm,
  codeLineHeight: "1.5rem",
  codeFontSizeMobile: fontSize.sm,
  codeLineHeightMobile: "1.25rem",
  calloutTitleFontSize: fontSize.base,
  calloutTitleLineHeight: "1.5rem",
  calloutTitleFontSizeMobile: fontSize.base,
  calloutTitleLineHeightMobile: "1.5rem",
} as const

export const markdownContentTypography = (selector: string, theme: ThemeLike) => css`
  ${selector} {
    color: ${theme.colors.gray12};
    line-height: ${articleTypographyScale.bodyLineHeight};
    font-size: ${articleTypographyScale.bodyFontSize};
  }

  ${selector} h1,
  ${selector} h2,
  ${selector} h3,
  ${selector} h4,
  ${selector} h5,
  ${selector} h6 {
    color: var(--aq-text, ${theme.colors.gray12});
    letter-spacing: -0.025em;
    margin-top: 1.75rem;
    margin-bottom: 0.75rem;
    font-weight: ${fontWeight.semibold};
    text-wrap: balance;
  }

  ${selector} h1 {
    font-size: ${articleTypographyScale.h1FontSize};
    line-height: ${articleTypographyScale.h1LineHeight};
    font-weight: ${fontWeight.bold};
  }

  ${selector} h2 {
    margin-top: 2.25rem;
    padding-bottom: 0.375rem;
    border-bottom: 1px solid ${theme.colors.gray5};
    font-size: ${articleTypographyScale.h2FontSize};
    line-height: ${articleTypographyScale.h2LineHeight};
    font-weight: ${fontWeight.bold};
  }

  ${selector} h3 {
    margin-top: 1.75rem;
    font-size: ${articleTypographyScale.h3FontSize};
    line-height: ${articleTypographyScale.h3LineHeight};
    font-weight: ${fontWeight.semibold};
  }

  ${selector} h4 {
    font-size: ${articleTypographyScale.h4FontSize};
    line-height: ${articleTypographyScale.h4LineHeight};
    font-weight: ${fontWeight.semibold};
  }

  ${selector} h5 {
    margin-top: 1.5rem;
    font-size: ${articleTypographyScale.h5FontSize};
    line-height: ${articleTypographyScale.h5LineHeight};
    font-weight: ${fontWeight.semibold};
  }

  ${selector} h6 {
    margin-top: 1.25rem;
    color: ${theme.colors.gray11};
    font-size: ${articleTypographyScale.h6FontSize};
    line-height: ${articleTypographyScale.h6LineHeight};
    font-weight: ${fontWeight.semibold};
  }

  ${selector} p {
    margin: 0.75rem 0;
    font-size: ${articleTypographyScale.bodyFontSize};
    line-height: ${articleTypographyScale.bodyLineHeight};
    word-break: keep-all;
    overflow-wrap: break-word;
    text-wrap: pretty;
  }

  ${selector} a {
    color: var(--aq-accent-link, ${theme.publicDesign.accent});
    text-decoration: underline;
    text-underline-offset: 3px;
    text-decoration-thickness: 0.08em;
    word-break: keep-all;
    overflow-wrap: break-word;
  }

  ${selector} a:hover {
    color: var(--aq-accent-hover, ${theme.publicDesign.accentHover});
  }

  ${selector} blockquote {
    margin: 1rem 0;
    padding: 0.75rem 1.125rem;
    border-left: 3px solid var(--aq-accent, ${theme.publicDesign.accent});
    border-radius: 0 var(--aq-radius-xs, 2.4px) var(--aq-radius-xs, 2.4px) 0;
    color: var(--aq-text-secondary, ${theme.colors.gray11});
    background: var(--aq-surface-subtle, transparent);
    text-wrap: pretty;
  }

  ${selector} blockquote > :first-of-type {
    margin-top: 0;
  }

  ${selector} blockquote > :last-child {
    margin-bottom: 0;
  }

  ${selector} ul,
  ${selector} ol {
    margin: 0.68rem 0;
    padding-left: 1.28rem;
  }

  ${selector} li + li {
    margin-top: 0.25rem;
  }

  ${selector} li {
    line-height: ${articleTypographyScale.bodyLineHeight};
    word-break: keep-all;
    overflow-wrap: break-word;
    text-wrap: pretty;
  }

  ${selector} hr {
    border: 0;
    border-top: 1px solid ${theme.colors.gray6};
    margin: 1rem 0;
  }

  ${selector} :not(pre) > code,
  ${selector} li > code,
  ${selector} p > code,
  ${selector} blockquote > code,
  ${selector} .aq-inline-code {
    border-radius: var(--aq-radius-xs, 2.4px);
    padding: 0.14em 0.4em 0.16em;
    background: var(
      --aq-surface-subtle,
      ${theme.publicDesign.inlineCodeBg}
    );
    color: var(--aq-text, ${theme.colors.gray12});
    box-shadow: inset 0 0 0 1px
      var(
        --aq-border,
        ${theme.publicDesign.inlineCodeBorder}
      );
    overflow-wrap: break-word;
    word-break: normal;
    letter-spacing: -0.01em;
    font-size: ${articleTypographyScale.codeFontSize};
    line-height: ${articleTypographyScale.codeLineHeight};
    font-family: var(--aq-font-mono);
  }

  @media (max-width: 768px) {
    ${selector} {
      line-height: ${articleTypographyScale.bodyLineHeightMobile};
      font-size: ${articleTypographyScale.bodyFontSizeMobile};
    }

    ${selector} h1 {
      font-size: ${articleTypographyScale.h1FontSizeMobile};
      line-height: ${articleTypographyScale.h1LineHeightMobile};
    }

    ${selector} h2 {
      font-size: ${articleTypographyScale.h2FontSizeMobile};
      line-height: ${articleTypographyScale.h2LineHeightMobile};
    }

    ${selector} h3 {
      font-size: ${articleTypographyScale.h3FontSizeMobile};
      line-height: ${articleTypographyScale.h3LineHeightMobile};
    }

    ${selector} h4 {
      font-size: ${articleTypographyScale.h4FontSizeMobile};
      line-height: ${articleTypographyScale.h4LineHeightMobile};
    }

    ${selector} h5 {
      font-size: ${articleTypographyScale.h5FontSizeMobile};
      line-height: ${articleTypographyScale.h5LineHeightMobile};
    }

    ${selector} h6 {
      font-size: ${articleTypographyScale.h6FontSizeMobile};
      line-height: ${articleTypographyScale.h6LineHeightMobile};
    }

    ${selector} p,
    ${selector} li {
      font-size: ${articleTypographyScale.bodyFontSizeMobile};
      line-height: ${articleTypographyScale.bodyLineHeightMobile};
    }

    ${selector} :not(pre) > code,
    ${selector} li > code,
    ${selector} p > code,
    ${selector} blockquote > code,
    ${selector} .aq-inline-code {
      font-size: ${articleTypographyScale.codeFontSizeMobile};
      line-height: ${articleTypographyScale.codeLineHeightMobile};
    }
  }
`
