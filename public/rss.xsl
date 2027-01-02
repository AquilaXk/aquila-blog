<?xml version="1.0" encoding="UTF-8"?>
<xsl:stylesheet version="1.0" xmlns:xsl="http://www.w3.org/1999/XSL/Transform">
  <xsl:output method="html" version="1.0" encoding="UTF-8" indent="yes"/>
  <xsl:template match="/">
    <html lang="ko">
      <head>
        <meta charset="utf-8"/>
        <meta name="viewport" content="width=device-width, initial-scale=1"/>
        <title><xsl:value-of select="/rss/channel/title"/> — RSS Feed</title>
        <style>
          body { font-family: -apple-system, BlinkMacSystemFont, "Apple SD Gothic Neo", "Segoe UI", sans-serif; max-width: 780px; margin: 2rem auto; padding: 0 1.25rem; color: #18132a; background: #faf9fe; line-height: 1.65; word-break: keep-all; overflow-wrap: break-word; }
          header { border-bottom: 1px solid #e7e3f4; padding-bottom: 1rem; margin-bottom: 1.5rem; }
          h1 { margin: 0 0 0.4rem; font-size: 1.5rem; letter-spacing: -0.025em; }
          .desc { color: #625c7c; margin: 0 0 0.75rem; }
          .notice { font-size: 0.875rem; color: #3d3756; background: #f4f2fb; border: 1px solid #e7e3f4; border-radius: 12px; padding: 0.75rem 1rem; }
          .notice a { color: #5937c7; font-weight: 500; text-decoration: none; }
          .notice a:hover { color: #5433c2; text-decoration: underline; text-underline-offset: 3px; }
          article { padding: 1rem 0; border-bottom: 1px solid #e7e3f4; }
          article h2 { margin: 0 0 0.35rem; font-size: 1.125rem; letter-spacing: -0.015em; }
          article a { color: #18132a; text-decoration: none; }
          article a:hover { color: #5937c7; text-decoration: underline; text-underline-offset: 3px; }
          .meta { font-size: 0.875rem; color: #625c7c; margin-bottom: 0.4rem; font-variant-numeric: tabular-nums; }
          p { margin: 0; color: #3d3756; font-size: 0.875rem; }
        </style>
      </head>
      <body>
        <header>
          <h1><xsl:value-of select="/rss/channel/title"/></h1>
          <p class="desc"><xsl:value-of select="/rss/channel/description"/></p>
          <div class="notice">RSS 2.0 피드입니다. 피드 리더 앱에 현재 URL을 복사해 구독하거나 <a href="https://www.aquilaxk.site">AquilaLog</a>에서 바로 읽을 수 있습니다.</div>
        </header>
        <main>
          <xsl:for-each select="/rss/channel/item">
            <article>
              <h2><a href="{link}"><xsl:value-of select="title"/></a></h2>
              <div class="meta"><xsl:value-of select="pubDate"/></div>
              <p><xsl:value-of select="description"/></p>
            </article>
          </xsl:for-each>
        </main>
      </body>
    </html>
  </xsl:template>
</xsl:stylesheet>
