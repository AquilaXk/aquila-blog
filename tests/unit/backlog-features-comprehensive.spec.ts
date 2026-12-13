import { expect, test } from "@playwright/test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import zlib from "node:zlib"
import sharp from "sharp"
import {
  buildBacklinksForPost,
  buildInternalLinkPreviewsForPost,
} from "../../src/libs/markdown/internalWikilinkResolver"
import { createMarkdownDocumentInsights } from "../../src/libs/markdown/markdownDocumentInsights"
import { estimateMixedReadingStats } from "../../src/libs/markdown/readingTimeModel"
import { resolveMarkdownRenderModel } from "../../src/libs/markdown/rendering"
import { renderStaticPostMarkdownToHtml } from "../../src/libs/markdown/staticMarkdownRenderer.server"
import { buildPostOgImagePath, OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, STATIC_DEFAULT_OG_IMAGE_PATH } from "../../src/libs/og/ogUrl"
import {
  decomposeHangulJamo,
  extractHangulChoseong,
  isChoseongOnlyToken,
  normalizeHangulJamoToCompat,
} from "../../src/libs/staticContent/hangulSearch"
import {
  normalizeKeywordQuery,
  normalizeShallowRouteValue,
  normalizeUnicode,
} from "../../src/libs/query/normalize"
import {
  executeStaticPostSearch,
  tokenizeStaticSearchQuery,
} from "../../src/libs/staticContent/staticSearchEngine"
import { replaceShallowRoutePreservingScroll } from "../../src/libs/router"
import {
  enqueuePendingReplacedRouteQ,
  extractRawRouteQueryValue,
  INITIAL_FEED_ROUTE_QUERY_SYNC_STATE,
  resolveFeedRouteQuerySync,
  type FeedRouteQuerySyncState,
} from "../../src/routes/Feed/FeedRouteQuerySyncModel"
import { isGiscusConfigured } from "../../src/routes/Detail/PostDetail/PostDetailCommentsSection"

const importMjs = async <T = Record<string, any>>(relPath: string): Promise<T> => {
  const fullPath = path.resolve(process.cwd(), relPath)
  return (await Function("u", "return import(u)")(pathToFileURL(fullPath).href)) as T
}

test.describe("Section 1: Notion sync, block conversion, image pipeline, reading time, and bookmark unfurl", () => {
  test("fetchBlockTree resolves synced_block references via synced_from.block_id and blocks circular references", async () => {
    const { fetchBlockTree } = await importMjs<{
      fetchBlockTree: (notion: any, blockId: string, budget?: any) => Promise<any[]>
    }>("scripts/notion/sync-posts.mjs")

    const visitedCalls: string[] = []
    const mockNotion = {
      blocks: {
        children: {
          list: async ({ block_id }: { block_id: string }) => {
            visitedCalls.push(block_id)
            if (block_id === "page-root") {
              return {
                results: [
                  {
                    id: "sync-ref-1",
                    type: "synced_block",
                    has_children: false,
                    synced_block: { synced_from: { block_id: "sync-orig-1" } },
                  },
                ],
                has_more: false,
              }
            }
            if (block_id === "sync-orig-1") {
              return {
                results: [
                  {
                    id: "p-inside",
                    type: "paragraph",
                    has_children: false,
                    paragraph: { rich_text: [{ plain_text: "동기화 원본 문단" }] },
                  },
                  {
                    id: "sync-cycle",
                    type: "synced_block",
                    has_children: false,
                    synced_block: { synced_from: { block_id: "sync-orig-1" } },
                  },
                ],
                has_more: false,
              }
            }
            return { results: [], has_more: false }
          },
        },
      },
    }

    const tree = await fetchBlockTree(mockNotion, "page-root", { count: 0 })
    expect(tree).toHaveLength(1)
    expect(tree[0].children).toHaveLength(2)
    expect(tree[0].children[0].paragraph.rich_text[0].plain_text).toBe("동기화 원본 문단")
    // Cycle back to sync-orig-1 must terminate with empty children instead of recursing forever.
    expect(tree[0].children[1].children).toEqual([])
    expect(visitedCalls).toEqual(["page-root", "sync-orig-1"])
  })

  test("notionBlocksToMarkdown converts heading_4, toggleable headings, file/pdf/audio/video mirroring, link_preview, link_to_page, mentions, and table header flags", async () => {
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[], options?: Record<string, any>) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")

    const md = await notionBlocksToMarkdown(
      [
        {
          id: "h4-1",
          type: "heading_4",
          heading_4: { rich_text: [{ plain_text: "네 번째 제목" }], is_toggleable: true },
          children: [
            {
              id: "h4-p",
              type: "paragraph",
              paragraph: {
                rich_text: [
                  { plain_text: "참조: " },
                  { type: "mention", plain_text: "Stateless 글", mention: { type: "page", page: { id: "pg-507" } } },
                  { plain_text: " (" },
                  { type: "mention", plain_text: "2026-05-01", mention: { type: "date", date: { start: "2026-05-01", end: "2026-05-03" } } },
                  { plain_text: ")" },
                ],
              },
            },
          ],
        },
        {
          id: "pdf-1",
          type: "pdf",
          pdf: {
            type: "file",
            file: { url: "https://prod-files-secure.s3.example/spec.pdf?X-Amz-Expires=3600" },
            caption: [{ plain_text: "아키텍처 PDF" }],
          },
        },
        {
          id: "aud-1",
          type: "audio",
          audio: {
            type: "file",
            file: { url: "https://prod-files-secure.s3.example/voice.mp3" },
            caption: [{ plain_text: "발표 녹음" }],
          },
        },
        {
          id: "lp-1",
          type: "link_preview",
          link_preview: { url: "https://github.com/AquilaXk/aquila-blog" },
        },
        {
          id: "ltp-1",
          type: "link_to_page",
          link_to_page: { type: "page_id", page_id: "pg-507" },
        },
        {
          id: "tbl-no-col-hdr",
          type: "table",
          table: { has_column_header: false, has_row_header: true },
          children: [
            {
              id: "r1",
              type: "table_row",
              table_row: { cells: [[{ plain_text: "메트릭" }], [{ plain_text: "99.9%" }]] },
            },
          ],
        },
      ],
      {
        toggleableHeadingStyle: "toggle",
        resolveMedia: async (_url: string, ctx: { kind: string; name: string }) => ({
          url: `/post-media/notion-${ctx.kind}.bin`,
          name: ctx.name,
          mimeType: ctx.kind === "pdf" ? "application/pdf" : "audio/mpeg",
          sizeBytes: 1024,
        }),
        resolveBookmark: async (url: string) =>
          `<!-- aq-bookmark {"url":"${url}","title":"Aquila Blog Repo"} -->`,
        resolvePageLink: (id: string) =>
          id === "pg-507" ? { slug: "stateless란-무엇인가", title: "Stateless란 무엇인가?" } : null,
      }
    )

    expect(md).toContain("#### 네 번째 제목")
    expect(md).toContain(':::toggle title="네 번째 제목"')
    expect(md).toContain("[[stateless란-무엇인가|Stateless 글]]")
    expect(md).toContain("2026-05-01 ~ 2026-05-03")
    expect(md).toContain(':::file /post-media/notion-pdf.bin title="아키텍처 PDF"')
    expect(md).toContain(':::file /post-media/notion-audio.bin title="발표 녹음"')
    expect(md).toContain('<!-- aq-bookmark {"url":"https://github.com/AquilaXk/aquila-blog","title":"Aquila Blog Repo"} -->')
    expect(md).toContain("[[stateless란-무엇인가|Stateless란 무엇인가?]]")
    // Table without column header keeps an empty header row and bolds row header cells.
    expect(md).toContain("|  |  |\n| --- | --- |\n| **메트릭** | 99.9% |")
  })

  test("syncNotionPosts supports incremental cache hits, scheduled publish filtering, 429 retry backoff, WebP EXIF stripping, and orphan image pruning", async () => {
    const { syncNotionPosts, downloadImageToStaticDir } = await importMjs<{
      syncNotionPosts: (opts: Record<string, any>) => Promise<any>
      downloadImageToStaticDir: (url: string, opts: Record<string, any>) => Promise<any>
    }>("scripts/notion/sync-posts.mjs")

    // Create oversized 2000x1000 PNG with EXIF metadata
    const largePng = await sharp({
      create: { width: 2000, height: 1000, channels: 3, background: { r: 20, g: 80, b: 140 } },
    })
      .withMetadata({ exif: { IFD0: { Copyright: "SECRET_EXIF_TAG" } } })
      .png()
      .toBuffer()

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sync-adv-test-"))
    const postsDir = path.join(tempRoot, "posts")
    const imagesDir = path.join(tempRoot, "images")
    const cachePath = path.join(tempRoot, "cache.json")
    fs.mkdirSync(imagesDir, { recursive: true })
    // Seed an orphan image that must be pruned after sync
    fs.writeFileSync(path.join(imagesDir, "stale-orphan.png"), "orphan")

    let imageFetchAttempts = 0
    let blockListCalls = 0

    try {
      const dl = await downloadImageToStaticDir("https://cdn.example.com/big.png", {
        publicImagesDir: imagesDir,
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        retryBaseDelayMs: 0,
        fetchImpl: async () => {
          imageFetchAttempts += 1
          if (imageFetchAttempts === 1) {
            return new Response("rate limited", { status: 429, headers: { "retry-after": "0" } })
          }
          return new Response(largePng, { status: 200, headers: { "content-type": "image/png" } })
        },
      })

      expect(imageFetchAttempts).toBe(2)
      expect(dl.url).toMatch(/^\/post-images\/notion-[a-f0-9]{16}\.webp$/)
      expect(dl.meta.width).toBe(1600)
      expect(dl.meta.height).toBe(800)
      const savedBytes = fs.readFileSync(path.join(imagesDir, dl.url.slice("/post-images/".length)))
      const savedMeta = await sharp(savedBytes).metadata()
      expect(savedMeta.format).toBe("webp")
      expect(savedMeta.exif).toBeUndefined()

      // End-to-end incremental sync + scheduled publish filter + orphan cleanup
      const mockFetch = async (url: string) => {
        const target = String(url)
        if (target.endsWith("/v1/data_sources/ds-inc/query")) {
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: "page-ready",
                  created_time: "2026-03-01T00:00:00.000Z",
                  last_edited_time: "2026-03-10T00:00:00.000Z",
                  properties: {
                    Title: { type: "title", title: [{ plain_text: "Ready Post" }] },
                    Slug: { type: "rich_text", rich_text: [{ plain_text: "ready-post" }] },
                    PublishedAt: { type: "date", date: { start: "2026-03-05T00:00:00.000Z" } },
                    Thumbnail: {
                      type: "files",
                      files: [{ type: "external", external: { url: "https://cdn.example.com/big.png" } }],
                    },
                  },
                },
                {
                  id: "page-future",
                  created_time: "2026-03-01T00:00:00.000Z",
                  last_edited_time: "2026-03-10T00:00:00.000Z",
                  properties: {
                    Title: { type: "title", title: [{ plain_text: "Future Post" }] },
                    Slug: { type: "rich_text", rich_text: [{ plain_text: "future-post" }] },
                    PublishedAt: { type: "date", date: { start: "2099-01-01T00:00:00.000Z" } },
                  },
                },
              ],
              has_more: false,
            }),
            { status: 200 }
          )
        }
        if (target.includes("/blocks/page-ready/children")) {
          blockListCalls += 1
          return new Response(
            JSON.stringify({
              results: [
                {
                  id: "b1",
                  type: "paragraph",
                  has_children: false,
                  paragraph: { rich_text: [{ plain_text: "캐시 테스트 본문" }] },
                },
              ],
              has_more: false,
            }),
            { status: 200 }
          )
        }
        if (target === "https://cdn.example.com/big.png") {
          return new Response(largePng, { status: 200, headers: { "content-type": "image/png" } })
        }
        return new Response("not found", { status: 404 })
      }

      const first = await syncNotionPosts({
        token: "tok",
        dataSourceId: "ds-inc",
        postsDir,
        publicImagesDir: imagesDir,
        cachePath,
        now: new Date("2026-04-01T00:00:00.000Z"),
        minIntervalMs: 0,
        retryBaseDelayMs: 0,
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchImpl: mockFetch,
      })

      expect(first.synced).toBe(1)
      expect(first.scheduledSkipped).toBe(1)
      expect(blockListCalls).toBe(1)
      expect(fs.existsSync(path.join(imagesDir, "stale-orphan.png"))).toBe(false)

      // Second sync with unchanged last_edited_time reuses cache without calling blocks API
      const second = await syncNotionPosts({
        token: "tok",
        dataSourceId: "ds-inc",
        postsDir,
        publicImagesDir: imagesDir,
        cachePath,
        now: new Date("2026-04-01T00:00:00.000Z"),
        minIntervalMs: 0,
        retryBaseDelayMs: 0,
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchImpl: mockFetch,
      })

      expect(second.synced).toBe(1)
      expect(second.cacheHits).toBe(1)
      expect(blockListCalls).toBe(1)
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  test("mixed Korean/CJK + Latin reading stats stay in exact parity between sync-posts and markdownDocumentInsights", async () => {
    const { estimateReadingStats } = await importMjs<{
      estimateReadingStats: (md: string) => { wordCount: number; readingMinutes: number }
    }>("scripts/notion/reading-stats.mjs")

    const samples = [
      "",
      "안녕하세요 반갑습니다. Hello world from TypeScript and Kotlin.",
      `${"한글본문테스트".repeat(120)} ${"english word ".repeat(140)}`,
    ]

    for (const sample of samples) {
      const syncStats = estimateReadingStats(sample)
      const tsStats = estimateMixedReadingStats(sample)
      const docInsights = createMarkdownDocumentInsights(sample)
      expect(syncStats.readingMinutes).toBe(tsStats.readingMinutes)
      expect(docInsights.readingMinutes).toBe(tsStats.readingMinutes)
    }
  })

  test("unfurlBookmarkMetadata extracts OG metadata, blocks SSRF hosts, and fails closed on decompression bombs", async () => {
    const { unfurlBookmarkMetadata, decompressBookmarkPayload, formatBookmarkMetadataComment } =
      await importMjs<{
        unfurlBookmarkMetadata: (url: string, opts?: Record<string, any>) => Promise<any>
        decompressBookmarkPayload: (buf: Buffer, encoding: string, maxBytes: number) => Buffer
        formatBookmarkMetadataComment: (meta: Record<string, string>) => string
      }>("scripts/notion/bookmark-unfurl.mjs")

    const html = `<!doctype html><html><head><title>Fallback</title><meta property="og:title" content="Aquila &amp; Docs" /><meta property="og:description" content="Static blog architecture" /><meta property="og:site_name" content="AquilaLog" /><meta property="og:image" content="/og/card.png" /></head><body>ok</body></html>`
    const meta = await unfurlBookmarkMetadata("https://example.com/guide", {
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      retryBaseDelayMs: 0,
      fetchImpl: async () =>
        new Response(html, { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }),
    })

    expect(meta).toEqual({
      url: "https://example.com/guide",
      title: "Aquila & Docs",
      description: "Static blog architecture",
      siteName: "AquilaLog",
      thumbnailUrl: "https://example.com/og/card.png",
    })
    expect(formatBookmarkMetadataComment(meta)).toContain("<!-- aq-bookmark ")

    // SSRF blocked
    await expect(
      unfurlBookmarkMetadata("http://169.254.169.254/latest/meta-data/", {
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      })
    ).rejects.toThrow(/forbidden host/i)

    // Gzip decompression bomb blocked by maxOutputLength
    const huge = Buffer.alloc(10_000, "a")
    const gzipped = zlib.gzipSync(huge)
    expect(() => decompressBookmarkPayload(gzipped, "gzip", 512)).toThrow()
  })
})

test.describe("Section 2, 3, 4: Build-time Shiki/KaTeX/Mermaid HTML, Hangul search, OG cards, Feeds, Backlinks, and Giscus", () => {
  test("renderStaticPostMarkdownToHtml pre-renders Shiki code, KaTeX math, wikilinks, callouts, and prerendered Mermaid SVGs", async () => {
    const sampleMd = [
      "## 개요",
      "",
      '인라인 수식 $E = mc^2$ 와 {{color:#34d399|**"어디에"**}} 및 [[stateless란-무엇인가|Stateless 글]] 참조.',
      "",
      "> 첫째 줄",
      "> 둘째 줄",
      "",
      "```ts title=\"demo.ts\"",
      "const count: number = 42",
      "```",
      "",
      ":::callout tip",
      "빌드 타임 사전 렌더링 확인",
      ":::",
    ].join("\n")

    const html = await renderStaticPostMarkdownToHtml({
      content: sampleMd,
      internalLinkTargets: {
        "stateless란-무엇인가": "/posts/stateless%EB%9E%80-%EB%AC%B4%EC%97%87%EC%9D%B8%EA%B0%80",
      },
    })

    expect(html).toContain('id="개요"')
    expect(html).toContain('data-heading-anchor="true"')
    expect(html).toContain('data-shiki-highlighted="true"')
    expect(html).toContain("katex")
    expect(html).toContain('data-internal-link="true"')
    expect(html).toContain('data-callout="tip"')
    expect(html).toContain('class="aq-inline-color"')
    expect(html).not.toContain("{{color:")
    expect(html).toContain("<br>")

    // resolveMarkdownRenderModel now prefers trustedContentHtml when provided
    const model = resolveMarkdownRenderModel({
      content: sampleMd,
      trustedContentHtml: { kind: "trusted-content-html", html },
    })
    expect(model.resolvedContentHtml).toContain('data-shiki-highlighted="true"')
  })

  test("Hangul choseong & jamo search matches Korean titles, tags, and body snippets", () => {
    expect(extractHangulChoseong("부하 테스트와 성능 튜닝")).toBe("ㅂㅎ ㅌㅅㅌㅇ ㅅㄴ ㅌㄴ")
    expect(isChoseongOnlyToken("ㅂㅎ")).toBe(true)
    expect(isChoseongOnlyToken("부하")).toBe(false)
    expect(decomposeHangulJamo("테ㅅ")).toBe("ㅌㅔㅅ")

    const index = {
      version: 2,
      totalCount: 2,
      tagCounts: { 성능: 1, 채팅: 1 },
      categoryCounts: {},
      posts: [
        {
          id: "1",
          slug: "perf",
          title: "부하 테스트와 성능 튜닝 설계기",
          summary: "k6 부하 테스트 가이드",
          tags: ["성능", "K6"],
          category: [],
          publishedAt: "2026-03-23T00:00:00.000Z",
          createdAt: "2026-03-23T00:00:00.000Z",
          modifiedAt: "2026-03-23T00:00:00.000Z",
          bodyText: "실시간 모니터링과 병목 제거 기록입니다.",
        },
        {
          id: "2",
          slug: "chat",
          title: "WebSocket 실시간 채팅 설계기",
          summary: "STOMP 브로커 구조",
          tags: ["채팅"],
          category: [],
          publishedAt: "2026-03-24T00:00:00.000Z",
          createdAt: "2026-03-24T00:00:00.000Z",
          modifiedAt: "2026-03-24T00:00:00.000Z",
          bodyText: "양방향 통신 구조 설명.",
        },
      ],
    }

    // Choseong search: ㅂㅎ ㅌㅅㅌ (both raw compat jamo and NFKC conjoining jamo) -> matches "부하 테스트와 성능 튜닝 설계기"
    const choResult = executeStaticPostSearch(index as any, { kw: "ㅂㅎ ㅌㅅㅌ" })
    expect(choResult.totalCount).toBe(1)
    expect(choResult.posts[0]!.id).toBe("1")
    const nfkcChoResult = executeStaticPostSearch(index as any, { kw: "ㅂㅎ ㅌㅅㅌ".normalize("NFKC") })
    expect(nfkcChoResult.totalCount).toBe(1)
    expect(nfkcChoResult.posts[0]!.id).toBe("1")

    // Partial jamo prefix search: "부하 테ㅅ"
    const jamoResult = executeStaticPostSearch(index as any, { kw: "부하 테ㅅ" })
    expect(jamoResult.totalCount).toBe(1)
    expect(jamoResult.posts[0]!.id).toBe("1")

    // Body choseong search: "ㅁㄴㅌㄹ" -> matches "모니터링" in body and returns snippet
    const bodyChoResult = executeStaticPostSearch(index as any, { kw: "ㅁㄴㅌㄹ" })
    expect(bodyChoResult.totalCount).toBe(1)
    expect(bodyChoResult.posts[0]!.matchedSnippet).toContain("모니터링")
  })

  test("OG URL helper, static 1200x630 OG PNG generator, per-tag RSS, RSS XSLT/enclosure/content:encoded, llms-full.txt, and raw .md exports work", async () => {
    expect(STATIC_DEFAULT_OG_IMAGE_PATH).toBe("/og/site-default.png")
    expect(OG_IMAGE_WIDTH).toBe(1200)
    expect(OG_IMAGE_HEIGHT).toBe(630)
    expect(buildPostOgImagePath({ slug: "stateless란-무엇인가" })).toBe(
      "/og/stateless%EB%9E%80-%EB%AC%B4%EC%97%87%EC%9D%B8%EA%B0%80.png"
    )
    expect(buildPostOgImagePath({})).toBe("/og/site-default.png")

    const { buildAllStaticArtifactsAsync } = await importMjs<{
      buildAllStaticArtifactsAsync: (opts: Record<string, any>) => Promise<any>
    }>("scripts/notion/build-static-artifacts.mjs")
    const { generateStaticOgImages } = await importMjs<{
      generateStaticOgImages: (opts: Record<string, any>) => Promise<{ count: number; totalBytes: number }>
    }>("scripts/notion/generate-og-images.mjs")

    const tmpPublic = fs.mkdtempSync(path.join(os.tmpdir(), "all-artifacts-test-"))
    try {
      const res = await buildAllStaticArtifactsAsync({
        publicDir: tmpPublic,
        siteUrl: "https://www.aquilaxk.site",
      })
      expect(res.postCount).toBe(11)
      expect(res.ogImageCount).toBeGreaterThanOrEqual(1)

      // Verify actual PNG dimensions 1200x630 for site-default card
      const ogMeta = await sharp(path.join(tmpPublic, "og", "site-default.png")).metadata()
      expect(ogMeta.width).toBe(1200)
      expect(ogMeta.height).toBe(630)

      // Verify a post without thumbnail gets its own 1200x630 /og/<slug>.png card
      const customOgDir = fs.mkdtempSync(path.join(os.tmpdir(), "og-no-thumb-test-"))
      try {
        const ogRes = await generateStaticOgImages({
          posts: [
            { id: "1", slug: "no-thumb-post", title: "썸네일 없는 글 테스트", summary: "요약", tags: ["SSG"] },
            { id: "2", slug: "has-thumb-post", title: "썸네일 있는 글", thumbnail: "/post-images/a.webp" },
          ],
          profile: { blogTitle: "AquilaLog" },
          publicDir: customOgDir,
        })
        expect(ogRes.count).toBe(2) // site-default.png + no-thumb-post.png (no orphan for has-thumb-post)
        const postOgMeta = await sharp(path.join(customOgDir, "og", "no-thumb-post.png")).metadata()
        expect(postOgMeta.width).toBe(1200)
        expect(postOgMeta.height).toBe(630)
        expect(fs.existsSync(path.join(customOgDir, "og", "has-thumb-post.png"))).toBe(false)
      } finally {
        fs.rmSync(customOgDir, { recursive: true, force: true })
      }

      // Verify RSS content:encoded, enclosure, XSLT, per-tag RSS
      const rss = fs.readFileSync(path.join(tmpPublic, "rss.xml"), "utf8")
      expect(rss).toContain('<?xml-stylesheet type="text/xsl" href="/rss.xsl"?>')
      expect(rss).toContain("<content:encoded><![CDATA[")
      expect(rss).toContain("<enclosure ")
      expect(fs.existsSync(path.join(tmpPublic, "rss.xsl"))).toBe(true)
      expect(fs.existsSync(path.join(tmpPublic, "tags", "JWT", "rss.xml"))).toBe(true)

      // Verify JSON Feed content_html
      const feedJson = JSON.parse(fs.readFileSync(path.join(tmpPublic, "feed.json"), "utf8"))
      expect(feedJson.items[0].content_html.length).toBeGreaterThan(50)

      // Verify llms-full.txt, sitemap /tags, and raw .md copies
      expect(fs.existsSync(path.join(tmpPublic, "llms-full.txt"))).toBe(true)
      expect(fs.readFileSync(path.join(tmpPublic, "llms-full.txt"), "utf8")).toContain("Stateless란 무엇인가?")
      expect(fs.readFileSync(path.join(tmpPublic, "sitemap.xml"), "utf8")).toContain("/tags/JWT")
      expect(fs.existsSync(path.join(tmpPublic, "posts", "stateless란-무엇인가.md"))).toBe(true)

      // Verify chunked search index size & chunks
      expect(res.searchIndexBytes).toBeLessThan(25 * 1024)
      expect(fs.existsSync(path.join(tmpPublic, "search-chunks", "inverted-index.json"))).toBe(true)
      expect(fs.existsSync(path.join(tmpPublic, "search-chunks", "snippets-0.json"))).toBe(true)
      const invertedRaw = JSON.parse(
        fs.readFileSync(path.join(tmpPublic, "search-chunks", "inverted-index.json"), "utf8")
      )
      expect(invertedRaw.v).toBe(1)
      expect(Array.isArray(invertedRaw.terms)).toBe(true)
      expect(invertedRaw.terms.length).toBeGreaterThan(0)
      const outOfOrderPairs: Array<[string, string]> = []
      for (let i = 1; i < invertedRaw.terms.length; i += 1) {
        if (!(invertedRaw.terms[i - 1] < invertedRaw.terms[i])) {
          outOfOrderPairs.push([invertedRaw.terms[i - 1], invertedRaw.terms[i]])
        }
      }
      expect(outOfOrderPairs).toEqual([])
    } finally {
      fs.rmSync(tmpPublic, { recursive: true, force: true })
    }
  })

  test("backlinks graph, internal link previews, and giscus configuration gating work cleanly", () => {
    const posts = [
      {
        id: "507",
        slug: "stateless란-무엇인가",
        title: "Stateless란 무엇인가?",
        summary: "Stateless 개념 정리",
        publishedAt: "2026-04-08T00:00:00.000Z",
        readingMinutes: 5,
        tags: ["JWT"],
        content: "자세한 OIDC 내용은 [[oauth-oidc|OIDC 글]]과 [보안](/posts/csrf-cors)에서 다룹니다.",
      },
      {
        id: "464",
        slug: "oauth-oidc",
        title: "OAuth 2.0과 OIDC",
        summary: "인증과 인가의 차이",
        publishedAt: "2026-03-23T00:00:00.000Z",
        readingMinutes: 8,
        tags: ["OAuth"],
        content: "토큰 설계는 [[stateless란-무엇인가]]를 먼저 읽으면 좋습니다.",
      },
      {
        id: "463",
        slug: "csrf-cors",
        title: "CSRF와 CORS",
        summary: "웹 보안 기초",
        publishedAt: "2026-03-23T00:00:00.000Z",
        readingMinutes: 6,
        tags: ["Security"],
        content: "독립 문서입니다.",
      },
    ]

    const backlinksFor507 = buildBacklinksForPost(posts[0]!, posts)
    expect(backlinksFor507).toHaveLength(1)
    expect(backlinksFor507[0]!.id).toBe("464")
    expect(backlinksFor507[0]!.excerpt).toContain("토큰 설계는")

    const backlinksFor463 = buildBacklinksForPost(posts[2]!, posts)
    expect(backlinksFor463).toHaveLength(1)
    expect(backlinksFor463[0]!.id).toBe("507")

    const previews = buildInternalLinkPreviewsForPost(posts[0]!.content, posts)
    expect(Object.keys(previews).sort()).toEqual(["/posts/csrf-cors", "/posts/oauth-oidc"])
    expect(previews["/posts/oauth-oidc"]!.title).toBe("OAuth 2.0과 OIDC")

    // Giscus fails closed when any required identifier is missing
    expect(isGiscusConfigured({ repo: "", repoId: "", category: "", categoryId: "" })).toBe(false)
    expect(
      isGiscusConfigured({
        repo: "AquilaXk/aquila-blog",
        repoId: "R_123",
        category: "Comments",
        categoryId: "DIC_456",
      })
    ).toBe(true)
  })

  test("regression: static renderer handles out-of-order/nested inline syntax, escaped sentinels, duplicate footnotes, and table <br />", async () => {
    const html = await renderStaticPostMarkdownToHtml({
      content: [
        "==강조 먼저== 그리고 [[stateless|Stateless]] 링크",
        "",
        "{{color:red|참고: [[stateless|Stateless]] 와 ==중첩 강조==}}",
        "",
        "미해결 [[Unknown Topic]] 및 [[#Heading Section]] 앵커, [섹션 이동](#intro) 및 [문의](mailto:aquila@aquilaxk.site)",
        "",
        "이스케이프 \\==하이라이트아님== 과 \\<br> 문자",
        "",
        "첫 번째 참조[^1] 그리고 두 번째 참조[^1]",
        "",
        "| 컬럼 | 내용 |",
        "| --- | --- |",
        "| A | 첫줄<br />둘째줄 |",
        "",
        "[^1]: 공통 각주 본문",
      ].join("\n"),
      internalLinkTargets: {
        stateless: "/posts/stateless란-무엇인가",
      },
    })

    // Zero private-use sentinel leakage
    expect(html).not.toMatch(/[\uE000-\uE04F]/)
    // Out-of-order & nested inline patterns
    expect(html).toContain('<mark class="aq-inline-highlight">강조 먼저</mark>')
    expect(html).toContain('<a href="/posts/stateless란-무엇인가"')
    expect(html).toContain('<mark class="aq-inline-highlight">중첩 강조</mark>')
    // Unresolved wikilink falls back to /?q=..., heading anchor uses slugifyMarkdownHeading, #hash & mailto: allowed
    expect(html).toContain('href="/?q=Unknown%20Topic"')
    expect(html).toContain('href="#heading-section"')
    expect(html).toContain('<a href="#intro">섹션 이동</a>')
    expect(html).toContain('<a href="mailto:aquila@aquilaxk.site">문의</a>')
    // Escaped delimiters stay literal (rehype-stringify encodes '<' as &#x3C; or &lt;)
    expect(html).toContain("==하이라이트아님==")
    expect(html).toMatch(/(?:&#x3C;|&lt;)br(?:&#x3E;|&gt;|>)/)
    // Repeated footnote refs render clickable <sup><a> with distinct reference IDs matching backref
    expect(html).toContain('<sup class="aq-footnote-ref" id="aq-footnote-ref-1-1"><a href="#aq-footnote-1"')
    expect(html).toContain('<sup class="aq-footnote-ref" id="aq-footnote-ref-1-2"><a href="#aq-footnote-1"')
    expect(html).not.toContain('class="aq-invalid-link"')
    // Safe <br /> inside table cells preserved as <br>
    expect(html).toMatch(/첫줄<br>\s*둘째줄/)
  })

  test("regression: OG title wrapping avoids duplicate-word reset and feed HTML blocks javascript: URLs and preserves inline code *", async () => {
    const { buildOgCardSvg } = await importMjs<{
      buildOgCardSvg: (opts: { title: string }) => string
    }>("scripts/notion/generate-og-images.mjs")
    const { markdownToFeedHtml } = await importMjs<{
      markdownToFeedHtml: (md: string, siteUrl: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")

    const svg = buildOgCardSvg({
      title: "Spring Boot와 Spring Security 실전 가이드와 Spring 최적화 전략",
    })
    const titleLines = svg.match(/<text[^>]*font-weight="800"[^>]*>.*?<\/text>/g) ?? []
    expect(titleLines).toHaveLength(3)
    expect(titleLines[2]).toContain("Spring 최적화 전략")
    expect(titleLines[2]).not.toContain("Spring Boot와")

    const feedHtml = markdownToFeedHtml(
      [
        "[위험](javascript:alert(1)) 및 [안전](https://example.com)",
        "",
        "코드 `a * b * c` 와 `**kwargs` 보존",
        "",
        "````markdown",
        "```ts",
        "const x = 1",
        "```",
        "````",
      ].join("\n"),
      "https://www.aquilaxk.site"
    )
    expect(feedHtml).not.toContain("javascript:")
    expect(feedHtml).toContain('<a href="https://example.com">안전</a>')
    expect(feedHtml).toContain("<code>a * b * c</code>")
    expect(feedHtml).toContain("<code>**kwargs</code>")
    expect(feedHtml).toContain("const x = 1")
  })

  test("regression: incremental sync cache fails closed on stale git markdown and restores verified cache copies", async () => {
    const { syncNotionPosts } = await importMjs<{
      syncNotionPosts: (opts: Record<string, any>) => Promise<any>
    }>("scripts/notion/sync-posts.mjs")
    const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "notion-cache-poison-"))
    try {
      const postsDir = path.join(tmp, "posts")
      const imagesDir = path.join(tmp, "post-images")
      const mediaDir = path.join(tmp, "post-media")
      const cachePath = path.join(tmp, ".cache", "notion-sync", "cache.json")
      const profilePath = path.join(tmp, "profile.json")
      fs.mkdirSync(postsDir, { recursive: true })
      fs.writeFileSync(profilePath, JSON.stringify({ nickname: "aquila", profileImageUrl: "/avatar.png" }))

      const pageId = "44444444-4444-4444-4444-444444444444"
      let blockListCalls = 0
      const mockNotion = {
        dataSources: {
          query: async () => ({
            results: [
              {
                object: "page",
                id: pageId,
                created_time: "2026-04-01T00:00:00.000Z",
                last_edited_time: "2026-04-02T12:00:00.000Z",
                properties: {
                  Title: { type: "title", title: [{ plain_text: "Cache Integrity Post" }] },
                  Slug: { type: "rich_text", rich_text: [{ plain_text: "cache-integrity" }] },
                  PublishedAt: { type: "date", date: { start: "2026-04-01T00:00:00.000Z" } },
                },
              },
            ],
            has_more: false,
            next_cursor: null,
          }),
        },
        blocks: {
          children: {
            list: async () => {
              blockListCalls += 1
              return {
                results: [
                  {
                    id: "blk-1",
                    type: "paragraph",
                    has_children: false,
                    paragraph: { rich_text: [{ plain_text: "Fresh Notion body v2" }] },
                  },
                ],
                has_more: false,
                next_cursor: null,
              }
            },
          },
        },
      }

      // Run 1: populate cache + posts
      const r1 = await syncNotionPosts({
        notionClient: mockNotion as never,
        dataSourceId: "ds-1",
        postsDir,
        profilePath,
        publicImagesDir: imagesDir,
        publicMediaDir: mediaDir,
        cachePath,
        minIntervalMs: 0,
        unfurlBookmarks: false,
      })
      expect(r1.synced).toBe(1)
      expect(blockListCalls).toBe(1)

      // Simulate Run 2 after fresh git checkout (stale content/posts/ file) while .cache/notion-sync was restored
      fs.writeFileSync(
        path.join(postsDir, "cache-integrity.md"),
        `---\n${JSON.stringify({ id: "cache-integrity", notionPageId: "44444444-4444-4444-4444-444444444444", modifiedAt: "2026-04-01T00:00:00.000Z" }, null, 2)}\n---\n\nStale git body v1\n`,
        "utf8"
      )
      const r2 = await syncNotionPosts({
        notionClient: mockNotion as never,
        dataSourceId: "ds-1",
        postsDir,
        profilePath,
        publicImagesDir: imagesDir,
        publicMediaDir: mediaDir,
        cachePath,
        minIntervalMs: 0,
        unfurlBookmarks: false,
      })
      expect(r2.cacheHits).toBe(1)
      expect(blockListCalls).toBe(1)
      // Must overwrite stale git checkout with fresh cached body v2
      expect(fs.readFileSync(path.join(postsDir, "cache-integrity.md"), "utf8")).toContain(
        "Fresh Notion body v2"
      )

      // Simulate corrupted/missing cachePosts copy + stale git file -> must fail closed and re-fetch
      fs.rmSync(path.join(path.dirname(cachePath), "posts"), { recursive: true, force: true })
      fs.writeFileSync(
        path.join(postsDir, "cache-integrity.md"),
        `---\n${JSON.stringify({ id: "cache-integrity", notionPageId: "44444444-4444-4444-4444-444444444444", modifiedAt: "2026-04-01T00:00:00.000Z" }, null, 2)}\n---\n\nStale git body v1\n`,
        "utf8"
      )
      const r3 = await syncNotionPosts({
        notionClient: mockNotion as never,
        dataSourceId: "ds-1",
        postsDir,
        profilePath,
        publicImagesDir: imagesDir,
        publicMediaDir: mediaDir,
        cachePath,
        minIntervalMs: 0,
        unfurlBookmarks: false,
      })
      expect(r3.cacheHits).toBeUndefined()
      expect(blockListCalls).toBe(2)
      expect(fs.readFileSync(path.join(postsDir, "cache-integrity.md"), "utf8")).toContain(
        "Fresh Notion body v2"
      )
    } finally {
      fs.rmSync(tmp, { recursive: true, force: true })
    }
  })

  test("regression: bookmark unfurl decompresses Brotli even when compressed bytes contain '<' (0x3c)", async () => {
    const { unfurlBookmarkMetadata } = await importMjs<{
      unfurlBookmarkMetadata: (url: string, opts: Record<string, any>) => Promise<any>
    }>("scripts/notion/bookmark-unfurl.mjs")
    const html =
      "<!doctype html><html><head><meta property='og:title' content='Brotli Safe Card' /><meta name='description' content='Works with 0x3c byte' /></head><body>" +
      "A".repeat(400) +
      "</body></html>"
    const compressed = zlib.brotliCompressSync(Buffer.from(html, "utf8"))
    const res = await unfurlBookmarkMetadata("https://example.com/br-card", {
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchImpl: async () =>
        new Response(compressed, {
          status: 200,
          headers: {
            "content-type": "text/html; charset=utf-8",
            "content-encoding": "br",
          },
        }),
    })
    expect(res?.title).toBe("Brotli Safe Card")
    expect(res?.description).toBe("Works with 0x3c byte")
  })

  test("regression: direct /?q=... hydration and external route changes never overwrite route query with empty local input", () => {
    // 1. Before router.isReady -> noop
    const preReady = resolveFeedRouteQuerySync({
      isRouterReady: false,
      isComposing: false,
      routeQ: "",
      normalizedInputQ: "",
      normalizedDebouncedQ: "",
      state: INITIAL_FEED_ROUTE_QUERY_SYNC_STATE,
    })
    expect(preReady.kind).toBe("noop")

    // 2. First commit when router.isReady becomes true on /?q=ㅅㅍ -> must sync input from route, NOT replace URL with ""
    const coldLoad = resolveFeedRouteQuerySync({
      isRouterReady: true,
      isComposing: false,
      routeQ: "ㅅㅍ",
      normalizedInputQ: "",
      normalizedDebouncedQ: "",
      state: preReady.nextState,
    })
    expect(coldLoad.kind).toBe("sync-input-from-route")
    if (coldLoad.kind === "sync-input-from-route") {
      expect(coldLoad.nextInput).toBe("ㅅㅍ")
    }
    expect(coldLoad.nextState.lastObservedRouteQ).toBe("ㅅㅍ")

    // 3. Next commit after setQ("ㅅㅍ") -> debounced input matches route -> replace decision carries "ㅅㅍ" (no wipe)
    const afterSync = resolveFeedRouteQuerySync({
      isRouterReady: true,
      isComposing: false,
      routeQ: "ㅅㅍ",
      normalizedInputQ: "ㅅㅍ",
      normalizedDebouncedQ: "ㅅㅍ",
      state: coldLoad.nextState,
    })
    expect(afterSync.kind).toBe("replace-route-from-input")
    if (afterSync.kind === "replace-route-from-input") {
      expect(afterSync.nextQ).toBe("ㅅㅍ")
    }

    // 4. External navigation (browser Back or <Link href="/?q=Unknown Topic">) -> syncs input, does NOT revert URL
    const externalNav = resolveFeedRouteQuerySync({
      isRouterReady: true,
      isComposing: false,
      routeQ: "Unknown Topic",
      normalizedInputQ: "ㅅㅍ",
      normalizedDebouncedQ: "ㅅㅍ",
      state: afterSync.nextState,
    })
    expect(externalNav.kind).toBe("sync-input-from-route")
    if (externalNav.kind === "sync-input-from-route") {
      expect(externalNav.nextInput).toBe("Unknown Topic")
    }

    // 5. Async router.replace("/") in flight after user clears input -> intermediate render does not revert input,
    //    and landing does not clobber a new query typed before replace completed
    const pendingClearState = enqueuePendingReplacedRouteQ(
      { lastObservedRouteQ: "ㅅㅍ", pendingReplacedRouteQs: [] },
      ""
    )
    const midClear = resolveFeedRouteQuerySync({
      isRouterReady: true,
      isComposing: false,
      routeQ: "ㅅㅍ",
      normalizedInputQ: "",
      normalizedDebouncedQ: "",
      state: pendingClearState,
    })
    expect(midClear.kind).toBe("noop")

    const clearLandedWhileRetyping = resolveFeedRouteQuerySync({
      isRouterReady: true,
      isComposing: false,
      routeQ: "",
      normalizedInputQ: "JWT",
      normalizedDebouncedQ: "",
      state: pendingClearState,
    })
    expect(clearLandedWhileRetyping.kind).toBe("noop")
    expect(clearLandedWhileRetyping.nextState).toEqual({
      lastObservedRouteQ: "",
      pendingReplacedRouteQs: [],
    })

    // 6. Overlapping in-flight replaces ("a" then "ab"): when "a" lands before "ab", newer input "ab" is NOT clobbered
    let rapidState: FeedRouteQuerySyncState = {
      lastObservedRouteQ: "",
      pendingReplacedRouteQs: [],
    }
    rapidState = enqueuePendingReplacedRouteQ(rapidState, "a")
    rapidState = enqueuePendingReplacedRouteQ(rapidState, "ab")
    const firstReplaceLanded = resolveFeedRouteQuerySync({
      isRouterReady: true,
      isComposing: false,
      routeQ: "a",
      normalizedInputQ: "ab",
      normalizedDebouncedQ: "ab",
      state: rapidState,
    })
    expect(firstReplaceLanded.kind).toBe("noop")
    expect(firstReplaceLanded.nextState).toEqual({
      lastObservedRouteQ: "a",
      pendingReplacedRouteQs: ["ab"],
    })

    // If first replace was cancelled and second ("ab") lands directly, queue drains cleanly
    const secondLandedDirectly = resolveFeedRouteQuerySync({
      isRouterReady: true,
      isComposing: false,
      routeQ: "ab",
      normalizedInputQ: "ab",
      normalizedDebouncedQ: "ab",
      state: rapidState,
    })
    expect(secondLandedDirectly.nextState).toEqual({
      lastObservedRouteQ: "ab",
      pendingReplacedRouteQs: [],
    })

    // 7. Duplicate query param arrays preserve the first non-empty value
    expect(extractRawRouteQueryValue(["", "ㅅㅍ", "extra"])).toBe("ㅅㅍ")
    expect(extractRawRouteQueryValue(undefined)).toBe("")
  })

  test("regression: replaceShallowRoutePreservingScroll canonicalizes legacy conjoining jamo and redundant empty params without looping", async () => {
    const calls: Array<{ pathname?: string; query?: Record<string, unknown> }> = []
    const makeRouter = (query: Record<string, string | string[] | undefined>) =>
      ({
        pathname: "/",
        query,
        replace: async (url: { pathname?: string; query?: Record<string, unknown> }) => {
          calls.push(url)
          return true
        },
      }) as any

    // Legacy conjoining jamo URL (?q=%E1%84%89%E1%84%91) MUST replace to compat jamo (?q=%E3%85%85%E3%85%8D)
    await replaceShallowRoutePreservingScroll(makeRouter({ q: "\u1109\u1111" }), {
      pathname: "/",
      query: { q: "\u3145\u314d" },
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.query).toEqual({ q: "\u3145\u314d" })

    // Redundant empty query (?q=) MUST replace to clean /
    calls.length = 0
    await replaceShallowRoutePreservingScroll(makeRouter({ q: "" }), {
      pathname: "/",
      query: {},
    })
    expect(calls).toHaveLength(1)
    expect(calls[0]?.query).toEqual({})

    // Already canonical query skips replace cleanly
    calls.length = 0
    await replaceShallowRoutePreservingScroll(makeRouter({ q: "\u3145\u314d" }), {
      pathname: "/",
      query: { q: "\u3145\u314d", sort: undefined },
    })
    expect(calls).toHaveLength(0)
  })

  test("regression: markdownToPlainText strips HTML comments, table separators, and HTML tags while preserving code generics and URLs", async () => {
    const { markdownToPlainText } = await importMjs<{
      markdownToPlainText: (md: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")

    const sample = [
      "운영 체크리스트",
      '<!-- aq-table {"overflowMode":"normal","columnWidths":[119,192,210]} -->',
      "| 영역 | 항목 |",
      "| --- | :---: |",
      "| 보안 | 첫줄<br />둘째줄 |",
      "---",
      '<!-- aq-bookmark {"url":"https://example.com","title":"Docs"} -->',
      "<!-- multi-line",
      "internal comment -->",
      "클라이언트는 <code>/ws-stomp</code> 와 [[Stateless란 무엇인가?|Stateless 글]] 로 연결합니다.",
      "이때 `Origin: <https://front.example.com`과> <https://api.example.com> 헤더를 확인합니다.",
      "```java",
      "public interface MemberRepository extends JpaRepository<Member, Long> {}",
      "```",
    ].join("\n")

    const plain = markdownToPlainText(sample)
    expect(plain).not.toContain("<!--")
    expect(plain).not.toContain("-->")
    expect(plain).not.toContain("aq-table")
    expect(plain).not.toContain("aq-bookmark")
    expect(plain).not.toContain("internal comment")
    expect(plain).not.toContain("<code")
    expect(plain).not.toContain("<br")
    expect(plain).not.toContain("---")
    expect(plain).not.toContain("[[")
    expect(plain).toContain("운영 체크리스트")
    expect(plain).toContain("/ws-stomp")
    expect(plain).toContain("Stateless 글")
    expect(plain).toContain("JpaRepository<Member, Long>")
    expect(plain).toContain("front.example.com")
    expect(plain).toContain("https://api.example.com")

    // Verify real generated public/search-chunks/*.json have zero leaked HTML comments/separators
    // and retain code generics + URLs from posts 460 & 463
    const chunksDir = path.resolve(process.cwd(), "public", "search-chunks")
    const chunkFiles = fs.readdirSync(chunksDir).filter((name) => name.startsWith("snippets-") && name.endsWith(".json"))
    expect(chunkFiles.length).toBeGreaterThan(0)
    const combinedByPostId: Record<string, string> = {}
    for (const fileName of chunkFiles) {
      const content = fs.readFileSync(path.join(chunksDir, fileName), "utf8")
      expect(content).not.toContain("<!--")
      expect(content).not.toContain("aq-table")
      expect(content).not.toContain("aq-bookmark")
      expect(content).not.toContain("---")
      Object.assign(combinedByPostId, JSON.parse(content))
    }
    expect(combinedByPostId["460"]).toContain("JpaRepository<Member, Long>")
    expect(combinedByPostId["463"]).toContain("front.example.com")
  })

  test("regression: Hangul compatibility jamo stays U+3131..U+3163 across normalizeUnicode, URL encoding, and search tokenization", () => {
    // Exhaustively verify all 51 modern Compatibility Jamo (U+3131..U+3163) stay verbatim through normalizeUnicode
    // and round-trip cleanly from their NFKC conjoining jamo forms
    for (let cp = 0x3131; cp <= 0x3163; cp += 1) {
      const compat = String.fromCodePoint(cp)
      expect(normalizeUnicode(compat)).toBe(compat)
      expect(normalizeHangulJamoToCompat(compat.normalize("NFKC"))).toBe(compat)
    }

    // Compatibility jamo (U+3145 U+314D) must NOT turn into conjoining jamo (U+1109 U+1111)
    expect(normalizeUnicode("ㅅㅍ")).toBe("\u3145\u314d")
    expect(normalizeKeywordQuery("  ㅅㅍ  ")).toBe("\u3145\u314d")
    expect(encodeURIComponent(normalizeKeywordQuery("ㅅㅍ"))).toBe("%E3%85%85%E3%85%8D")
    expect(normalizeKeywordQuery("ㅂㅎ ㅌㅅㅌ")).toBe("ㅂㅎ ㅌㅅㅌ")
    expect(normalizeKeywordQuery("부하 테ㅅ")).toBe("부하 테\u3145")
    expect(normalizeUnicode("ㄱㅏ")).toBe("\u3131\u314f")
    expect(normalizeUnicode("ㄳㅀㅄ")).toBe("ㄳㅀㅄ")

    // Legacy conjoining jamo URLs (?q=%E1%84%89%E1%84%91) normalize back to compatibility jamo
    expect(normalizeKeywordQuery("\u1109\u1111")).toBe("\u3145\u314d")
    expect(normalizeShallowRouteValue("q", "\u1109\u1111")).toBe("\u3145\u314d")
    expect(normalizeHangulJamoToCompat("\u1109\u1111\u111a\u1121\u11aa")).toBe("ㅅㅍㅀㅄㄳ")
    expect(tokenizeStaticSearchQuery("\u1109\u1111")).toEqual(["\u3145\u314d"])

    // Fullwidth Latin and NFD Hangul syllables still normalize cleanly alongside compat jamo
    expect(normalizeUnicode("Ｒｅａｃｔ ㅅㅍ")).toBe("React \u3145\u314d")
    expect(normalizeUnicode("한글".normalize("NFD"))).toBe("한글")
  })
})
