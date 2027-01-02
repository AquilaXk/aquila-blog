import fs from "node:fs"
import path from "node:path"
import {
  escapeXmlText as escapeXml,
  toStableTimestamp,
} from "../../packages/shared-utils/src/index.mjs"
import { markdownToFeedHtml, toSafeFeedUrl } from "./feed-html.mjs"

/** @param {string} value */
const escapeCdata = (value) =>
  String(value ?? "")
    .replace(/[\x00-\x08\x0B\x0C\x0E-\x1F\x7F]/g, "")
    .replaceAll("]]>", "]]]]><![CDATA[>")

/** @param {string} ext */
const extToImageMime = (ext) => {
  switch (ext.toLowerCase()) {
    case ".webp":
      return "image/webp"
    case ".jpg":
    case ".jpeg":
      return "image/jpeg"
    case ".gif":
      return "image/gif"
    case ".avif":
      return "image/avif"
    default:
      return "image/png"
  }
}

/**
 * @param {string} id
 * @param {string} slug
 */
const toCanonicalPath = (id, slug) => {
  const seg = String(slug || id || "").trim()
  return seg ? `/posts/${encodeURIComponent(seg)}` : "/posts"
}

/**
 * @param {unknown} value
 * @param {string} [fallback]
 */
const toIsoOrFallback = (value, fallback = "1970-01-01T00:00:00.000Z") => {
  const ts = toStableTimestamp(value)
  return ts > 0 ? new Date(ts).toISOString() : fallback
}

const buildRssXslStylesheet = (blogTitle, siteUrl) => `<?xml version="1.0" encoding="UTF-8"?>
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
          <div class="notice">RSS 2.0 피드입니다. 피드 리더 앱에 현재 URL을 복사해 구독하거나 <a href="${escapeXml(siteUrl)}">${escapeXml(blogTitle)}</a>에서 바로 읽을 수 있습니다.</div>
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
`

const resolveEnclosureForPost = (post, publicDir, normalizedSiteUrl) => {
  const thumbBase = post.thumbnail ? post.thumbnail.split("#", 1)[0].trim() : ""
  let candidateRel = ""
  if (
    thumbBase.startsWith("/") &&
    !thumbBase.startsWith("//") &&
    !thumbBase.includes("..") &&
    !thumbBase.includes("\\") &&
    !/[\x00-\x1f\x7f]/.test(thumbBase)
  ) {
    candidateRel = thumbBase
  } else if (!thumbBase && post.slug && !post.slug.includes("/") && !post.slug.includes("..")) {
    candidateRel = `/og/${encodeURIComponent(post.slug)}.png`
  }

  if (candidateRel) {
    const localRelPath = candidateRel.startsWith("/og/")
      ? path.join("og", `${post.slug}.png`)
      : candidateRel.replace(/^\/+/, "")
    const resolvedRoot = path.resolve(publicDir)
    const absFile = path.resolve(resolvedRoot, localRelPath)
    if (!absFile.startsWith(`${resolvedRoot}${path.sep}`)) return null
    let length = 0
    try {
      const stat = fs.lstatSync(absFile)
      if (stat.isFile()) length = stat.size
    } catch {
      length = 0
    }
    const mime = extToImageMime(path.extname(localRelPath))
    return {
      url: `${normalizedSiteUrl}${candidateRel}`,
      length,
      type: mime,
    }
  }

  if (/^https?:\/\//i.test(thumbBase)) {
    try {
      const parsed = new URL(thumbBase)
      return {
        url: parsed.toString(),
        length: 0,
        type: extToImageMime(path.extname(parsed.pathname)),
      }
    } catch {
      return null
    }
  }
  return null
}

const buildSitemapXml = ({
  normalizedSiteUrl,
  listedPosts,
  sortedTags,
  latestLastmod,
  aboutLastmod,
}) => {
  const sitemapEntries = [
    { loc: normalizedSiteUrl, lastmod: latestLastmod, changefreq: "daily", priority: "1" },
    { loc: `${normalizedSiteUrl}/projects`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.7" },
    { loc: `${normalizedSiteUrl}/easysubway`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/download`, lastmod: latestLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/about`, lastmod: aboutLastmod, changefreq: "monthly", priority: "0.6" },
    { loc: `${normalizedSiteUrl}/series`, lastmod: latestLastmod, changefreq: "weekly", priority: "0.8" },
    { loc: `${normalizedSiteUrl}/tags`, lastmod: latestLastmod, changefreq: "weekly", priority: "0.7" },
    ...sortedTags.map((tag) => ({
      loc: `${normalizedSiteUrl}/tags/${encodeURIComponent(tag)}`,
      lastmod: latestLastmod,
      changefreq: "weekly",
      priority: "0.6",
    })),
    ...listedPosts.map((post) => ({
      loc: `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`,
      lastmod: toIsoOrFallback(post.modifiedAt || post.publishedAt || post.createdAt),
      changefreq: "daily",
      priority: "0.7",
    })),
  ]

  return (
    '<?xml version="1.0" encoding="UTF-8"?>\n' +
    '<urlset xmlns="http://www.sitemaps.org/schemas/sitemap/0.9">\n' +
    sitemapEntries
      .map(
        (entry) =>
          `<url><loc>${escapeXml(entry.loc)}</loc><lastmod>${escapeXml(entry.lastmod)}</lastmod><changefreq>${entry.changefreq}</changefreq><priority>${entry.priority}</priority></url>`
      )
      .join("\n") +
    "\n</urlset>\n"
  )
}

const buildLlmsArtifacts = ({ blogTitle, blogDescription, normalizedSiteUrl, listedPosts }) => {
  const llmsTxt = [
    `# ${blogTitle}`,
    "",
    `> ${blogDescription}`,
    "",
    "## Full Content Export",
    `- [Full Markdown Corpus](${normalizedSiteUrl}/llms-full.txt)`,
    "",
    "## Primary Pages",
    `- [Home](${normalizedSiteUrl})`,
    `- [Projects](${normalizedSiteUrl}/projects)`,
    `- [EasySubway](${normalizedSiteUrl}/easysubway)`,
    `- [About](${normalizedSiteUrl}/about)`,
    `- [Series](${normalizedSiteUrl}/series)`,
    `- [Tags](${normalizedSiteUrl}/tags)`,
    `- [RSS Feed](${normalizedSiteUrl}/rss.xml)`,
    `- [JSON Feed](${normalizedSiteUrl}/feed.json)`,
    "",
    "## Recent Posts",
    ...listedPosts.slice(0, 50).map((post) => {
      const url = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
      const mdUrl = `${normalizedSiteUrl}/posts/${encodeURIComponent(post.slug)}.md`
      const desc = post.summary ? `: ${post.summary}` : ""
      return `- [${post.title}](${url}) ([Markdown](${mdUrl}))${desc}`
    }),
    "",
  ].join("\n")

  const llmsFullTxt = [
    `# ${blogTitle} — Full Content Export`,
    "",
    `> ${blogDescription}`,
    `> Source: ${normalizedSiteUrl}`,
    "",
    ...listedPosts.map((post) => {
      const url = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
      const mdUrl = `${normalizedSiteUrl}/posts/${encodeURIComponent(post.slug)}.md`
      const tagsLine = post.tags.length > 0 ? `Tags: ${post.tags.join(", ")}` : ""
      return [
        "---",
        `## ${post.title}`,
        `URL: ${url}`,
        `Markdown: ${mdUrl}`,
        `Published: ${toIsoOrFallback(post.publishedAt || post.createdAt)}`,
        ...(tagsLine ? [tagsLine] : []),
        ...(post.summary ? [`Summary: ${post.summary}`] : []),
        "",
        post.body,
        "",
      ].join("\n")
    }),
  ].join("\n")

  return { llmsTxt, llmsFullTxt }
}

const writeRawPostMarkdownExports = (listedPosts, publicDir, normalizedSiteUrl) => {
  const publicPostsDir = path.join(publicDir, "posts")
  fs.mkdirSync(publicPostsDir, { recursive: true })
  const expectedMdFiles = new Set()
  for (const post of listedPosts) {
    const slug = post.slug.normalize("NFC")
    if (!slug || slug.includes("/") || slug.includes("..")) continue
    const fileName = `${slug}.md`
    expectedMdFiles.add(fileName)
    const rawDoc = [
      `# ${post.title}`,
      "",
      `- URL: ${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`,
      `- Published: ${toIsoOrFallback(post.publishedAt || post.createdAt)}`,
      ...(post.tags.length > 0 ? [`- Tags: ${post.tags.join(", ")}`] : []),
      ...(post.summary ? [`- Summary: ${post.summary}`] : []),
      "",
      post.body,
      "",
    ].join("\n")
    fs.writeFileSync(path.join(publicPostsDir, fileName), rawDoc, "utf8")
  }
  for (const entry of fs.readdirSync(publicPostsDir, { withFileTypes: true })) {
    if (entry.isFile() && entry.name.endsWith(".md") && !expectedMdFiles.has(entry.name)) {
      fs.unlinkSync(path.join(publicPostsDir, entry.name))
    }
  }
}

/**
 * Generates and writes sitemap, robots, RSS/JSON feeds, per-tag RSS feeds, llms texts, and raw markdown copies.
 */
export const writeFeedAndDiscoveryArtifacts = ({
  profile,
  listedPosts,
  postsByTag,
  fullPlainTextByPostId,
  publicDir,
  normalizedSiteUrl,
  blogTitle,
  blogDescription,
  authorName,
}) => {
  const latestLastmod = listedPosts.reduce((latest, post) => {
    const candidate = toIsoOrFallback(post.modifiedAt || post.publishedAt || post.createdAt)
    return Date.parse(candidate) > Date.parse(latest) ? candidate : latest
  }, "1970-01-01T00:00:00.000Z")
  const profileModifiedMs =
    typeof profile?.modifiedAt === "string" ? Date.parse(profile.modifiedAt) : Number.NaN
  const aboutLastmod =
    Number.isFinite(profileModifiedMs) && profileModifiedMs > Date.parse(latestLastmod)
      ? new Date(profileModifiedMs).toISOString()
      : latestLastmod

  const sortedTags = Array.from(postsByTag.keys()).sort((a, b) => a.localeCompare(b, "ko"))

  const sitemapXml = buildSitemapXml({
    normalizedSiteUrl,
    listedPosts,
    sortedTags,
    latestLastmod,
    aboutLastmod,
  })
  const robotsTxt = [
    "User-agent: *",
    "Allow: /",
    "",
    `Sitemap: ${normalizedSiteUrl}/sitemap.xml`,
    "",
  ].join("\n")

  // Precompute feed HTML, enclosure stat, and serialized <item> XML once per post.
  const feedHtmlByPostId = new Map()
  const rssItemXmlByPostId = new Map()
  for (const post of listedPosts) {
    const contentHtml = markdownToFeedHtml(post.body, normalizedSiteUrl)
    feedHtmlByPostId.set(post.id, contentHtml)

    const link = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
    const pubDate = new Date(toStableTimestamp(post.publishedAt || post.createdAt)).toUTCString()
    const cats = post.tags
      .slice(0, 10)
      .map((tag) => `      <category>${escapeXml(tag)}</category>`)
    const enclosure = resolveEnclosureForPost(post, publicDir, normalizedSiteUrl)
    rssItemXmlByPostId.set(
      post.id,
      [
        "    <item>",
        `      <title>${escapeXml(post.title)}</title>`,
        `      <link>${escapeXml(link)}</link>`,
        `      <guid isPermaLink="true">${escapeXml(link)}</guid>`,
        ...(post.summary ? [`      <description>${escapeXml(post.summary)}</description>`] : []),
        ...(contentHtml
          ? [`      <content:encoded><![CDATA[${escapeCdata(contentHtml)}]]></content:encoded>`]
          : []),
        ...(enclosure
          ? [
              `      <enclosure url="${escapeXml(enclosure.url)}" length="${enclosure.length}" type="${escapeXml(enclosure.type)}" />`,
            ]
          : []),
        ...(post.authorName ? [`      <dc:creator>${escapeXml(post.authorName)}</dc:creator>`] : []),
        ...cats,
        `      <pubDate>${pubDate}</pubDate>`,
        "    </item>",
      ].join("\n")
    )
  }

  const buildRss = (selfPath, targetPosts, channelMeta = {}) => {
    const channelTitle = channelMeta.title || blogTitle
    const channelDescription = channelMeta.description || blogDescription
    const channelLink = channelMeta.link || normalizedSiteUrl

    const itemsXml = targetPosts
      .slice(0, 50)
      .map((post) => rssItemXmlByPostId.get(post.id) || "")
      .filter(Boolean)
      .join("\n")

    const targetLatestTs = targetPosts.reduce(
      (maxTs, post) =>
        Math.max(maxTs, toStableTimestamp(post.modifiedAt || post.publishedAt || post.createdAt)),
      0
    )
    const channelLastBuildDate = new Date(
      targetLatestTs > 0 ? targetLatestTs : Date.parse(latestLastmod)
    ).toUTCString()

    return [
      '<?xml version="1.0" encoding="UTF-8"?>',
      '<?xml-stylesheet type="text/xsl" href="/rss.xsl"?>',
      '<rss version="2.0" xmlns:atom="http://www.w3.org/2005/Atom" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:content="http://purl.org/rss/1.0/modules/content/">',
      "  <channel>",
      `    <title>${escapeXml(channelTitle)}</title>`,
      `    <link>${escapeXml(channelLink)}</link>`,
      `    <atom:link href="${escapeXml(`${normalizedSiteUrl}${selfPath}`)}" rel="self" type="application/rss+xml" />`,
      `    <description>${escapeXml(channelDescription)}</description>`,
      "    <language>ko-KR</language>",
      `    <lastBuildDate>${channelLastBuildDate}</lastBuildDate>`,
      itemsXml,
      "  </channel>",
      "</rss>",
      "",
    ]
      .filter((line) => line.length > 0)
      .join("\n")
  }

  const rssXsl = buildRssXslStylesheet(blogTitle, normalizedSiteUrl)
  const rssXml = buildRss("/rss.xml", listedPosts)
  const feedXml = buildRss("/feed.xml", listedPosts)

  const feedJson = `${JSON.stringify(
    {
      version: "https://jsonfeed.org/version/1.1",
      title: blogTitle,
      home_page_url: normalizedSiteUrl,
      feed_url: `${normalizedSiteUrl}/feed.json`,
      description: blogDescription,
      language: "ko-KR",
      authors: [{ name: authorName, url: `${normalizedSiteUrl}/about` }],
      items: listedPosts.slice(0, 50).map((post) => {
        const canonicalUrl = `${normalizedSiteUrl}${toCanonicalPath(post.id, post.slug)}`
        const imageBase = post.thumbnail ? post.thumbnail.split("#", 1)[0].trim() : ""
        const safeThumbImage = imageBase ? toSafeFeedUrl(imageBase, normalizedSiteUrl, false) : ""
        const image =
          safeThumbImage ||
          (!imageBase && post.slug && !post.slug.includes("/") && !post.slug.includes("..")
            ? `${normalizedSiteUrl}/og/${encodeURIComponent(post.slug)}.png`
            : undefined)
        const contentHtml = feedHtmlByPostId.get(post.id) || ""
        const contentText = fullPlainTextByPostId.get(post.id) || post.summary || post.title
        return {
          id: canonicalUrl,
          url: canonicalUrl,
          title: post.title,
          content_text: contentText,
          ...(contentHtml ? { content_html: contentHtml } : {}),
          ...(post.summary ? { summary: post.summary } : {}),
          ...(image ? { image } : {}),
          date_published: toIsoOrFallback(post.publishedAt || post.createdAt),
          date_modified: toIsoOrFallback(post.modifiedAt || post.publishedAt || post.createdAt),
          authors: [{ name: post.authorName }],
          ...(post.tags.length > 0 ? { tags: post.tags.slice(0, 10) } : {}),
        }
      }),
    },
    null,
    2
  )}\n`

  const { llmsTxt, llmsFullTxt } = buildLlmsArtifacts({
    blogTitle,
    blogDescription,
    normalizedSiteUrl,
    listedPosts,
  })

  fs.mkdirSync(publicDir, { recursive: true })
  fs.writeFileSync(path.join(publicDir, "sitemap.xml"), sitemapXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "robots.txt"), robotsTxt, "utf8")
  fs.writeFileSync(path.join(publicDir, "rss.xsl"), rssXsl, "utf8")
  fs.writeFileSync(path.join(publicDir, "rss.xml"), rssXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "feed.xml"), feedXml, "utf8")
  fs.writeFileSync(path.join(publicDir, "feed.json"), feedJson, "utf8")
  fs.writeFileSync(path.join(publicDir, "llms.txt"), llmsTxt, "utf8")
  fs.writeFileSync(path.join(publicDir, "llms-full.txt"), llmsFullTxt, "utf8")

  // Per-tag RSS feeds: public/tags/<tag>/rss.xml
  const tagsRootDir = path.join(publicDir, "tags")
  fs.mkdirSync(tagsRootDir, { recursive: true })
  const expectedTagDirs = new Set()
  for (const tag of sortedTags) {
    const safeDirName = tag.normalize("NFC")
    if (!safeDirName || safeDirName.includes("/") || safeDirName.includes("..")) continue
    expectedTagDirs.add(safeDirName)
    const tagDir = path.join(tagsRootDir, safeDirName)
    fs.mkdirSync(tagDir, { recursive: true })
    const tagPosts = postsByTag.get(tag) || []
    const tagRss = buildRss(`/tags/${encodeURIComponent(safeDirName)}/rss.xml`, tagPosts, {
      title: `${blogTitle} — #${tag}`,
      description: `${blogTitle}에서 #${tag} 태그로 분류된 글 모음`,
      link: `${normalizedSiteUrl}/tags/${encodeURIComponent(safeDirName)}`,
    })
    fs.writeFileSync(path.join(tagDir, "rss.xml"), tagRss, "utf8")
  }
  for (const entry of fs.readdirSync(tagsRootDir, { withFileTypes: true })) {
    if (entry.isDirectory() && !expectedTagDirs.has(entry.name)) {
      fs.rmSync(path.join(tagsRootDir, entry.name), { recursive: true, force: true })
    }
  }

  writeRawPostMarkdownExports(listedPosts, publicDir, normalizedSiteUrl)
}
