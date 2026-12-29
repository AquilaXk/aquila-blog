import {
  Global as _Global,
  ThemeProvider as _ThemeProvider,
  css,
  useTheme,
} from "@emotion/react"
import { useMemo, type ReactNode } from "react"
import { colors, createPublicDesignTokens, createTheme } from "src/styles"
import type { BlogDesignType, SchemeType } from "src/types"

const lightDesign = createPublicDesignTokens("light")
const lightColors = colors.light

const Global = () => {
  const theme = useTheme()

  return (
    <_Global
      styles={css`
        html {
          min-height: 100%;
          color-scheme: ${theme.scheme};
          -webkit-text-size-adjust: 100%;
          text-size-adjust: 100%;
          overflow-x: visible;
          --article-readable-width: 46.5rem;
          --app-header-height: 65px;
          --aq-font-sans: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", Roboto, "Noto Sans KR", "Malgun Gothic", sans-serif;
          --aq-font-mono: ui-monospace, "SFMono-Regular", "SF Mono", Menlo, Monaco, Consolas, "Liberation Mono", monospace;
          --font-mono: var(--aq-font-mono);
          --editor-split-readable-width: 42rem;
          --aq-page-bg: ${lightDesign.pageBackgroundColor};
          --aq-page-bg-image: ${lightDesign.pageBackgroundImage};
          --aq-surface: ${lightDesign.readableSurface};
          --aq-surface-elevated: ${lightDesign.surfaceElevated};
          --aq-surface-subtle: ${lightDesign.surfaceElevated};
          --aq-border: ${lightDesign.border};
          --aq-border-strong: ${lightDesign.borderStrong};
          --aq-text: ${lightColors.gray12};
          --aq-text-secondary: ${lightColors.gray11};
          --aq-muted: ${lightColors.gray10};
          --aq-subtle: ${lightColors.gray9};
          --aq-header-bg: color-mix(in srgb, ${lightDesign.pageBackgroundColor} 92%, transparent);
          --aq-accent: ${lightDesign.accent};
          --aq-accent-muted: ${lightDesign.accentMuted};
          --aq-accent-link: ${lightDesign.accent};
          --aq-on-accent: ${lightColors.accentControlText};
          --aq-focus-ring: ${lightColors.indigo10};
          --aq-feed-chip-bg: ${lightDesign.readableSurface};
        }

        body {
          display: block;
          min-height: 100%;
          margin: 0;
          padding: 0;
          overflow-y: scroll;
          overflow-x: visible;
          color: var(--aq-text);
          background-color: var(--aq-page-bg);
          background-image: var(--aq-page-bg-image);
          font-family: var(--aq-font-sans);
          font-size: 1rem;
          line-height: 1.65;
          font-weight: 400;
          font-style: normal;
          -webkit-font-smoothing: antialiased;
          -moz-osx-font-smoothing: grayscale;
        }

        code, pre, kbd, samp {
          font-family: var(--aq-font-mono);
        }

        @media (max-width: 820px) {
          html {
            --app-header-height: 59px;
          }
        }

        @media (max-width: 1199px) {
          html,
          body {
            overflow-x: clip;
          }
        }

        @media (min-width: 1200px) {
          html {
            scrollbar-gutter: stable;
          }

          [data-sticky-rail-safe="true"] {
            overflow: visible !important;
            overflow-x: visible !important;
          }
        }

        @supports not (overflow: clip) {
          @media (max-width: 1199px) {
            html,
            body {
              overflow-x: hidden;
            }
          }
        }

        ::selection {
          background: ${theme.colors.blue4};
          color: ${theme.colors.gray12};
        }

        * {
          box-sizing: border-box;
        }

        h1,
        h2,
        h3,
        h4,
        h5,
        h6 {
          margin: 0;
          font-weight: inherit;
          font-style: inherit;
        }

        a {
          color: inherit;
          text-decoration: none;
          font: inherit;
          cursor: pointer;
        }

        ul {
          padding: 0;
        }

        button {
          border: 0;
          background: none;
          padding: 0;
          margin: 0;
          font: inherit;
          color: inherit;
          line-height: inherit;
          cursor: pointer;
          appearance: none;
          -webkit-appearance: none;
        }

        button:disabled {
          cursor: not-allowed;
          opacity: 0.58;
        }

        a:focus-visible,
        button:focus-visible,
        [role="button"]:focus-visible,
        summary:focus-visible,
        [role="listbox"]:focus-visible,
        input:focus-visible,
        textarea:focus-visible,
        select:focus-visible {
          outline: 2px solid var(--aq-focus-ring);
          outline-offset: 2px;
        }

        input {
          margin: 0;
          padding: 0;
          border: none;
          background: transparent;
          color: inherit;
          font: inherit;
          line-height: inherit;
          box-sizing: border-box;
        }

        textarea {
          border: none;
          background-color: transparent;
          font-family: inherit;
          padding: 0;
          outline: none;
          resize: none;
          color: inherit;
        }

        hr {
          width: 100%;
          border: none;
          margin: 0;
          border-top: 1px solid var(--aq-border);
        }

        @media (prefers-reduced-motion: reduce) {
          * {
            animation-duration: 0.01ms !important;
            animation-iteration-count: 1 !important;
            transition-duration: 0.01ms !important;
            scroll-behavior: auto !important;
          }
        }

        @media print {
          html,
          body {
            background: white !important;
            background-image: none !important;
            color: black !important;
            overflow: visible !important;
            height: auto !important;
            min-height: 0 !important;
          }

          main#main-content {
            max-width: 100% !important;
            width: 100% !important;
            margin: 0 !important;
            padding: 0 !important;
            overflow: visible !important;
          }

          [data-ui="app-header"],
          [data-ui="mobile-nav-menu"],
          footer,
          dialog,
          a[href="#main-content"],
          .aq-toast-region {
            display: none !important;
          }
        }
      `}
    />
  )
}

type Props = {
  scheme: SchemeType
  blogDesign?: BlogDesignType
  children?: ReactNode
}

export const ThemeProvider = ({ scheme, blogDesign, children }: Props) => {
  const theme = useMemo(() => createTheme({ scheme, blogDesign }), [blogDesign, scheme])

  return (
    <_ThemeProvider theme={theme}>
      <Global />
      {children}
    </_ThemeProvider>
  )
}
