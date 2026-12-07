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
} from "../../src/libs/staticContent/hangulSearch"
import { executeStaticPostSearch } from "../../src/libs/staticContent/staticSearchEngine"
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
      expect(fs.existsSync(path.join(tmpPublic, "search-chunks", "minisearch.json"))).toBe(true)
      expect(fs.existsSync(path.join(tmpPublic, "search-chunks", "snippets-0.json"))).toBe(true)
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
})
