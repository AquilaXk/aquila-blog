import { css } from "@emotion/react"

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
  postTitleFontSize: "2.75rem",
  postTitleLineHeight: "52px",
  postTitleFontSizeMobile: "2.5rem",
  postTitleLineHeightMobile: "48px",
  h1FontSize: "2rem",
  h1LineHeight: "40px",
  h1FontSizeMobile: "1.875rem",
  h1LineHeightMobile: "39px",
  h2FontSize: "1.625rem",
  h2LineHeight: "36px",
  h2FontSizeMobile: "1.5rem",
  h2LineHeightMobile: "31.2px",
  h3FontSize: "1.375rem",
  h3LineHeight: "31px",
  h3FontSizeMobile: "1.25rem",
  h3LineHeightMobile: "26px",
  h4FontSize: "1.125rem",
  h4LineHeight: "27px",
  h4FontSizeMobile: "1rem",
  h4LineHeightMobile: "24px",
  bodyFontSize: "1rem",
  bodyLineHeight: "1.74",
  bodyFontSizeMobile: "1rem",
  bodyLineHeightMobile: "1.74",
  codeFontSize: "0.9375rem",
  codeLineHeight: "23px",
  codeFontSizeMobile: "0.85rem",
  codeLineHeightMobile: "20.4px",
  calloutTitleFontSize: "0.975rem",
  calloutTitleLineHeight: "22px",
  calloutTitleFontSizeMobile: "0.95rem",
  calloutTitleLineHeightMobile: "22px",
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
  ${selector} h4 {
    letter-spacing: -0.015em;
    margin-top: 1.75rem;
    margin-bottom: 0.72rem;
    font-weight: 600;
    text-wrap: balance;
  }

  ${selector} h1 {
    font-size: ${articleTypographyScale.h1FontSize};
    line-height: ${articleTypographyScale.h1LineHeight};
  }

  ${selector} h2 {
    margin-top: 2.25rem;
    padding-bottom: 0.42rem;
    border-bottom: 1px solid ${theme.colors.gray5};
    font-size: ${articleTypographyScale.h2FontSize};
    line-height: ${articleTypographyScale.h2LineHeight};
  }

  ${selector} h3 {
    margin-top: 1.85rem;
    font-size: ${articleTypographyScale.h3FontSize};
    line-height: ${articleTypographyScale.h3LineHeight};
  }

  ${selector} h4 {
    font-size: ${articleTypographyScale.h4FontSize};
    line-height: ${articleTypographyScale.h4LineHeight};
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
    color: ${theme.publicDesign.accent};
    text-decoration: underline;
    text-underline-offset: 0.16em;
    text-decoration-thickness: 0.08em;
    word-break: keep-all;
    overflow-wrap: break-word;
  }

  ${selector} a:hover {
    color: ${theme.publicDesign.accentHover};
  }

  ${selector} blockquote {
    margin: 0.95rem 0;
    padding: 0.12rem 0 0.12rem 1rem;
    border-left: 4px solid ${theme.colors.gray7};
    border-radius: 0;
    color: ${theme.colors.gray11};
    background: transparent;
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
    border-radius: 0.42rem;
    padding: 0.14em 0.4em 0.16em;
    background: var(
      --aq-inline-code-bg,
      ${theme.publicDesign.inlineCodeBg}
    );
    color: var(--aq-inline-code-fg, ${theme.colors.gray12});
    box-shadow: inset 0 0 0 1px
      var(
        --aq-inline-code-border,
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
