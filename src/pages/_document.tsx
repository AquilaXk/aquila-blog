import type { EmotionCache } from "@emotion/cache"
import createEmotionServer from "@emotion/server/create-instance"
import type { AppProps } from "next/app"
import Document, {
  DocumentContext,
  DocumentInitialProps,
  Head,
  Html,
  Main,
  NextScript,
} from "next/document"
import React, { type ComponentType } from "react"
import { CONFIG } from "site.config"
import createEmotionCache from "src/libs/emotion/createEmotionCache"
import { isStandaloneSurfacePathname } from "src/libs/publicSurfaceUrl"
import type { SiteLanguage } from "src/libs/language"
import {
  AQUILA_LANGUAGE_BOOTSTRAP_SCRIPT,
  AQUILA_SCHEME_BOOTSTRAP_SCRIPT,
  CLIENT_RUNTIME_RECOVERY_SCRIPT,
} from "src/libs/security/documentInlineScripts"
import { THEME_COLOR_LIGHT } from "src/styles/theme"

const AQUILA_BUILD_SHA =
  process.env.AQUILA_BUILD_SHA ||
  process.env.NEXT_PUBLIC_AQUILA_BUILD_SHA ||
  process.env.GITHUB_SHA ||
  "unknown"

/**
 * RSS는 블로그 호스트의 자산이다. 회사·제품 표면은 전용 호스트의 루트로 서빙되므로, 무조건 붙는
 * alternate 링크는 그 호스트들이 남의 피드를 자기 것으로 광고하게 만든다(표면 catch-all이 `/feed`를
 * 실제로 서빙하기까지 한다 - 그쪽은 표면 vhost가 거부한다).
 */
type SurfaceAwareDocumentProps = {
  hasBlogFeedAlternate: boolean
  ssrLanguage: SiteLanguage
}

class MyDocument extends Document<SurfaceAwareDocumentProps> {
  static async getInitialProps(
    ctx: DocumentContext
  ): Promise<DocumentInitialProps & SurfaceAwareDocumentProps> {
    const originalRenderPage = ctx.renderPage
    const cache = createEmotionCache()
    const { extractCriticalToChunks } = createEmotionServer(cache)
    let ssrLanguage: SiteLanguage = "ko"

    ctx.renderPage = () =>
      originalRenderPage({
        enhanceApp: (App: ComponentType<AppProps & { emotionCache?: EmotionCache }>) =>
          function EnhanceApp(props) {
            const pageProps = props?.pageProps as { initialLanguage?: unknown } | undefined
            const pageInitialLanguage = pageProps?.initialLanguage
            if (pageInitialLanguage === "en" || pageInitialLanguage === "ko") {
              ssrLanguage = pageInitialLanguage
            }
            return <App emotionCache={cache} {...props} />
          },
      })

    const initialProps = await Document.getInitialProps(ctx)
    const emotionChunks = extractCriticalToChunks(initialProps.html)
    const emotionStyleTags = emotionChunks.styles.map((style) => (
      <style
        data-emotion={`${style.key} ${style.ids.join(" ")}`}
        key={style.key}
        dangerouslySetInnerHTML={{ __html: style.css }}
      />
    ))

    return {
      ...initialProps,
      styles: [...React.Children.toArray(initialProps.styles), ...emotionStyleTags],
      hasBlogFeedAlternate: !isStandaloneSurfacePathname(ctx.pathname),
      ssrLanguage,
    }
  }

  render() {
    const { hasBlogFeedAlternate, ssrLanguage = "ko" } = this.props
    const htmlLang = ssrLanguage === "en" ? "en-US" : CONFIG.lang

    return (
      <Html lang={htmlLang} data-ssr-lang={ssrLanguage}>
        <Head>
          <meta name="theme-color" content={THEME_COLOR_LIGHT} />
          <link
            rel="preload"
            href="/fonts/AquilaSans-latin.woff2"
            as="font"
            type="font/woff2"
            crossOrigin="anonymous"
          />
          <script dangerouslySetInnerHTML={{ __html: AQUILA_SCHEME_BOOTSTRAP_SCRIPT }} />
          <script dangerouslySetInnerHTML={{ __html: AQUILA_LANGUAGE_BOOTSTRAP_SCRIPT }} />
          <link rel="icon" href="/favicon.ico" />
          <link
            rel="apple-touch-icon"
            sizes="180x180"
            href="/apple-touch-icon.png"
          ></link>
          {hasBlogFeedAlternate && (
            <>
              <link
                rel="alternate"
                type="application/rss+xml"
                title="RSS 2.0"
                href="/rss.xml"
              ></link>
              <link
                rel="alternate"
                type="application/feed+json"
                title="JSON Feed 1.1"
                href="/feed.json"
              ></link>
            </>
          )}
          <meta name="aquila-build-sha" content={AQUILA_BUILD_SHA} />
          {CONFIG.googleSearchConsole.enable === true && (
            <>
              <meta
                name="google-site-verification"
                content={CONFIG.googleSearchConsole.config.siteVerification}
              />
            </>
          )}
          {CONFIG.naverSearchAdvisor.enable === true && (
            <>
              <meta
                name="naver-site-verification"
                content={CONFIG.naverSearchAdvisor.config.siteVerification}
              />
            </>
          )}
        </Head>
        <body>
          <script dangerouslySetInnerHTML={{ __html: CLIENT_RUNTIME_RECOVERY_SCRIPT }} />
          <Main />
          <NextScript />
        </body>
      </Html>
    )
  }
}

export default MyDocument
