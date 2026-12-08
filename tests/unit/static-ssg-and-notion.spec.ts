import { expect, test } from "@playwright/test"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { isSafeBlurDataUrl } from "../../src/libs/markdown/postImageUrlPolicy"

const importMjs = async <T = Record<string, any>>(relPath: string): Promise<T> => {
  const fullPath = path.resolve(process.cwd(), relPath)
  return (await Function("u", "return import(u)")(pathToFileURL(fullPath).href)) as T
}
import {
  buildStaticFeedSnapshot,
  collectStaticPostRouteSegments,
  findStaticPostByRouteSegment,
  loadAllStaticPosts,
  loadStaticAdminProfile,
  resolveStaticPostDetailBundle,
} from "../../src/libs/staticContent/contentLoader.server"
import {
  executeStaticPostSearch,
  tokenizeStaticSearchQuery,
} from "../../src/libs/staticContent/staticSearchEngine"
import { normalizePublicPostImageUrl } from "../../src/libs/markdown/postImageUrlPolicy"
import { parseMarkdownSegments } from "../../src/libs/markdown/renderingSegmentModel"
import { FEED_SORT_OPTIONS } from "../../src/routes/Feed/FeedSortMenuModel"

test.describe("Notion blocks to Markdown converter", () => {
  test("converts headings, nested lists, code, mermaid, tables, callouts, toggles, inline colors, equations, images, and bookmarks", async () => {
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[], options?: unknown) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")
    const blocks = [
      {
        id: "h1",
        type: "heading_2",
        heading_2: { rich_text: [{ plain_text: "아키텍처 개요", annotations: { bold: true } }] },
      },
      {
        id: "p1",
        type: "paragraph",
        paragraph: {
          rich_text: [
            { plain_text: "핵심은 ", annotations: {} },
            { plain_text: "정적 생성", annotations: { bold: true, color: "green" } },
            { plain_text: "과 ", annotations: {} },
            { type: "equation", equation: { expression: "O(n \\log n)" } },
            { plain_text: " 입니다.", annotations: {} },
          ],
        },
      },
      {
        id: "b1",
        type: "bulleted_list_item",
        bulleted_list_item: { rich_text: [{ plain_text: "항목 1", annotations: {} }] },
        children: [
          {
            id: "b1-c",
            type: "numbered_list_item",
            numbered_list_item: { rich_text: [{ plain_text: "하위 번호", annotations: { code: true } }] },
          },
        ],
      },
      {
        id: "c1",
        type: "code",
        code: {
          language: "mermaid",
          rich_text: [{ plain_text: "graph TD\n  A-->B" }],
          caption: [],
        },
      },
      {
        id: "q1",
        type: "quote",
        quote: { rich_text: [{ plain_text: "단순함이 최선이다", annotations: {} }] },
      },
      {
        id: "cal1",
        type: "callout",
        callout: {
          icon: { type: "emoji", emoji: "⚠️" },
          color: "yellow_background",
          rich_text: [{ plain_text: "주의사항 본문", annotations: {} }],
        },
      },
      {
        id: "tog1",
        type: "toggle",
        toggle: { rich_text: [{ plain_text: "상세 로그 보기" }] },
        children: [
          {
            id: "tog1-p",
            type: "paragraph",
            paragraph: { rich_text: [{ plain_text: "내부 내용", annotations: {} }] },
          },
        ],
      },
      {
        id: "tbl1",
        type: "table",
        table: { has_column_header: true },
        children: [
          {
            id: "r1",
            type: "table_row",
            table_row: {
              cells: [[{ plain_text: "항목" }], [{ plain_text: "값 | 비고" }]],
            },
          },
          {
            id: "r2",
            type: "table_row",
            table_row: {
              cells: [[{ plain_text: "SSG" }], [{ plain_text: "100%" }]],
            },
          },
        ],
      },
      {
        id: "eq1",
        type: "equation",
        equation: { expression: "E = mc^2" },
      },
      {
        id: "img1",
        type: "image",
        image: {
          type: "file",
          file: { url: "https://prod-files-secure.s3.example/pic.png" },
          caption: [{ plain_text: "구조 다이어그램" }],
        },
      },
      {
        id: "bm1",
        type: "bookmark",
        bookmark: {
          url: "https://www.aquilaxk.site",
          caption: [{ plain_text: "AquilaLog" }],
        },
      },
      {
        id: "emb1",
        type: "embed",
        embed: {
          url: "https://www.youtube.com/watch?v=dQw4w9WgXcQ",
          caption: [],
        },
      },
    ]

    const md = await notionBlocksToMarkdown(blocks, {
      resolveImage: async () => "/post-images/notion-abc123.png",
    })

    expect(md).toContain("## **아키텍처 개요**")
    expect(md).toContain("{{color:green|**정적 생성**}}")
    expect(md).toContain("$O(n \\log n)$")
    expect(md).toContain("- 항목 1\n  1. `하위 번호`")
    expect(md).toContain("```mermaid\ngraph TD\n  A-->B\n```")
    expect(md).toContain("> 단순함이 최선이다")
    expect(md).toContain(":::callout warning\n주의사항 본문\n:::")
    expect(md).toContain(':::toggle title="상세 로그 보기"\n내부 내용\n:::')
    expect(md).toContain("| 항목 | 값 \\| 비고 |\n| --- | --- |\n| SSG | 100% |")
    expect(md).toContain("$$\nE = mc^2\n$$")
    expect(md).toContain("![구조 다이어그램](/post-images/notion-abc123.png)")
    expect(md).toContain(':::bookmark https://www.aquilaxk.site title="AquilaLog"\n:::')
    expect(md).toContain(":::embed https://www.youtube.com/watch?v=dQw4w9WgXcQ\n:::")
  })

  test("handles empty blocks safely", async () => {
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[]) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")
    expect(await notionBlocksToMarkdown([])).toBe("")
  })

  test("preserves toggleable heading children and escalates nested directive fences for MarkdownRenderer parity", async () => {
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[]) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")

    const md = await notionBlocksToMarkdown([
      {
        id: "h2-toggle",
        type: "heading_2",
        heading_2: { rich_text: [{ plain_text: "토글 제목" }], is_toggleable: true },
        children: [
          {
            id: "h2-child",
            type: "paragraph",
            paragraph: { rich_text: [{ plain_text: "토글 제목 하위 본문" }] },
          },
        ],
      },
      {
        id: "outer-toggle",
        type: "toggle",
        toggle: { rich_text: [{ plain_text: "바깥 토글" }] },
        children: [
          {
            id: "inner-callout",
            type: "callout",
            callout: {
              icon: { type: "emoji", emoji: "💡" },
              rich_text: [{ plain_text: "안쪽 콜아웃 내용" }],
            },
          },
        ],
      },
    ])

    expect(md).toContain("## 토글 제목\n\n토글 제목 하위 본문")
    expect(md).toContain('::::toggle title="바깥 토글"\n:::callout tip\n안쪽 콜아웃 내용\n:::\n::::')

    const segments = parseMarkdownSegments(md)
    const toggleSeg = segments.find((seg) => seg.type === "toggle")
    expect(toggleSeg).toBeTruthy()
    expect(toggleSeg && toggleSeg.type === "toggle" ? toggleSeg.content : "").toContain(":::callout tip")
    // No stray closing ::: leaked as a trailing markdown segment.
    const strayFence = segments.some((seg) => seg.type === "markdown" && seg.content.trim() === ":::")
    expect(strayFence).toBe(false)
  })
})

test.describe("Notion seed script robustness & DB schema compatibility", () => {
  test("converts H4 headings, #hashtags, and jsx/tsx code fences without infinite loop or invalid Notion languages", async () => {
    const { markdownToNotionBlocks, normalizeNotionCodeLanguage, buildNotionPageProperties } =
      await importMjs<{
        markdownToNotionBlocks: (md: string) => Array<Record<string, any>>
        normalizeNotionCodeLanguage: (lang: string) => string
        buildNotionPageProperties: (
          data: Record<string, any>,
          opts?: Record<string, any>
        ) => Record<string, any>
      }>("scripts/notion/seed-from-snapshot.mjs")

    const sampleMd = [
      "#### 네 번째 단계 제목",
      "",
      "#해시태그로 시작하는 단락",
      "",
      "```jsx",
      "const x = <div />",
      "```",
      "",
      "```unknownlang",
      "raw",
      "```",
    ].join("\n")

    const blocks = markdownToNotionBlocks(sampleMd)
    expect(blocks).toHaveLength(4)
    expect(blocks[0]!.type).toBe("heading_3")
    expect(blocks[1]!.type).toBe("paragraph")
    expect(blocks[2]!.code.language).toBe("javascript")
    expect(blocks[3]!.code.language).toBe("plain text")

    expect(normalizeNotionCodeLanguage("tsx")).toBe("typescript")
    expect(normalizeNotionCodeLanguage("yml")).toBe("yaml")
    expect(normalizeNotionCodeLanguage("sh")).toBe("bash")

    const props = buildNotionPageProperties({
      title: "Test Post",
      slug: "test-post",
      legacyId: 458,
      category: ["Backend"],
      tags: ["k6"],
      thumbnail: "/post-images/sample.png#::aqfx=50::aqfy=38::aqfz=1",
    })
    expect(props.Category).toEqual({ select: { name: "Backend" } })
    expect(props.Thumbnail).toEqual({
      files: [
        {
          name: "sample.png",
          type: "external",
          external: { url: "https://www.aquilaxk.site/post-images/sample.png" },
        },
      ],
    })
    expect(props.ThumbnailFocus.rich_text[0].text.content).toBe("#::aqfx=50::aqfy=38::aqfz=1")

    const uploadedProps = buildNotionPageProperties(
      {
        title: "Uploaded Thumb Post",
        slug: "uploaded-thumb-post",
        thumbnail: "/post-images/sample.png",
      },
      { uploadedThumbnail: { id: "file-upload-123", name: "sample.png" } }
    )
    expect(uploadedProps.Thumbnail).toEqual({
      files: [
        {
          name: "sample.png",
          type: "file_upload",
          file_upload: { id: "file-upload-123" },
        },
      ],
    })
  })

  test("seedNotionFromSnapshot uses cleanroom Notion REST client dataSources, fileUploads, pages.create, and blocks.children.append", async () => {
    const { seedNotionFromSnapshot } = await importMjs<{
      seedNotionFromSnapshot: (opts: Record<string, any>) => Promise<{ created: number; skipped: number }>
    }>("scripts/notion/seed-from-snapshot.mjs")

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "seed-sdk-test-"))
    const postsDir = path.join(tempRoot, "posts")
    const imagesDir = path.join(tempRoot, "images")
    fs.mkdirSync(postsDir, { recursive: true })
    fs.mkdirSync(imagesDir, { recursive: true })
    fs.writeFileSync(path.join(imagesDir, "thumb.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))
    fs.writeFileSync(
      path.join(postsDir, "101-existing.md"),
      `---\n${JSON.stringify({ id: "101", legacyId: 101, slug: "existing-post", title: "Existing" }, null, 2)}\n---\n\nSkip me.\n`,
      "utf8"
    )
    const manyParagraphs = Array.from({ length: 100 }, (_, i) => `문단 ${i + 1}`).join("\n\n")
    fs.writeFileSync(
      path.join(postsDir, "102-new-post.md"),
      `---\n${JSON.stringify({ id: "102", legacyId: 102, slug: "new-post", title: "New SDK Post", thumbnail: "/post-images/thumb.png" }, null, 2)}\n---\n\n${manyParagraphs}\n`,
      "utf8"
    )

    const calls: string[] = []
    const createdPayloads: Array<Record<string, any>> = []
    let appendedCount = 0

    try {
      const result = await seedNotionFromSnapshot({
        dryRun: false,
        token: "test-token",
        databaseId: "db-seed",
        dataSourceId: "ds-seed",
        postsDir,
        publicImagesDir: imagesDir,
        fetchImpl: async (url: string, init?: RequestInit) => {
          const target = String(url)
          const method = String(init?.method || "GET").toUpperCase()
          calls.push(`${method} ${new URL(target).pathname}`)

          if (method === "GET" && target.endsWith("/v1/data_sources/ds-seed")) {
            return new Response(
              JSON.stringify({
                object: "data_source",
                id: "ds-seed",
                properties: {
                  Status: { type: "select" },
                  Category: { type: "select" },
                  Thumbnail: { type: "files" },
                },
              }),
              { status: 200 }
            )
          }
          if (method === "POST" && target.endsWith("/v1/data_sources/ds-seed/query")) {
            return new Response(
              JSON.stringify({
                results: [
                  {
                    id: "existing-page",
                    properties: {
                      Slug: { rich_text: [{ plain_text: "existing-post" }] },
                      LegacyId: { number: 101 },
                    },
                  },
                ],
                has_more: false,
                next_cursor: null,
              }),
              { status: 200 }
            )
          }
          if (method === "POST" && target.endsWith("/v1/file_uploads")) {
            return new Response(JSON.stringify({ id: "fu-1", status: "pending" }), { status: 200 })
          }
          if (method === "POST" && target.endsWith("/v1/file_uploads/fu-1/send")) {
            return new Response(JSON.stringify({ id: "fu-1", status: "uploaded" }), { status: 200 })
          }
          if (method === "POST" && target.endsWith("/v1/pages")) {
            createdPayloads.push(JSON.parse(String(init?.body || "{}")))
            return new Response(JSON.stringify({ id: "created-page-1" }), { status: 200 })
          }
          if (method === "PATCH" && target.endsWith("/v1/blocks/created-page-1/children")) {
            const body = JSON.parse(String(init?.body || "{}"))
            appendedCount += Array.isArray(body.children) ? body.children.length : 0
            return new Response(JSON.stringify({ results: [] }), { status: 200 })
          }
          return new Response(JSON.stringify({ code: "object_not_found" }), { status: 404 })
        },
      })

      expect(result).toEqual({ created: 1, skipped: 1 })
      expect(calls).toContain("POST /v1/file_uploads")
      expect(calls).toContain("POST /v1/file_uploads/fu-1/send")
      expect(calls).toContain("POST /v1/pages")
      expect(calls).toContain("PATCH /v1/blocks/created-page-1/children")
      expect(createdPayloads).toHaveLength(1)
      const createdPayload = createdPayloads[0]!
      expect(createdPayload.parent).toEqual({ data_source_id: "ds-seed" })
      expect(createdPayload.properties?.Thumbnail?.files?.[0]).toEqual({
        name: "thumb.png",
        type: "file_upload",
        file_upload: { id: "fu-1" },
      })
      expect(createdPayload.children).toHaveLength(95)
      expect(appendedCount).toBe(5)
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  test("seedNotionFromSnapshot detects custom title column name, rejects symlink thumbnails, and falls back when fileUploads.send does not complete", async () => {
    const { seedNotionFromSnapshot, uploadLocalThumbnail } = await importMjs<{
      seedNotionFromSnapshot: (opts: Record<string, any>) => Promise<{ created: number; skipped: number }>
      uploadLocalThumbnail: (notion: any, rawThumb: string, opts?: Record<string, any>) => Promise<any>
    }>("scripts/notion/seed-from-snapshot.mjs")

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "seed-edge-test-"))
    const postsDir = path.join(tempRoot, "posts")
    const imagesDir = path.join(tempRoot, "images")
    const outsideSecret = path.join(tempRoot, "secret.txt")
    fs.mkdirSync(postsDir, { recursive: true })
    fs.mkdirSync(imagesDir, { recursive: true })
    fs.writeFileSync(outsideSecret, "do-not-upload", "utf8")
    fs.symlinkSync(outsideSecret, path.join(imagesDir, "link.png"))
    fs.writeFileSync(path.join(imagesDir, "real.png"), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
    fs.writeFileSync(
      path.join(postsDir, "103-name-col.md"),
      `---\n${JSON.stringify({ id: "103", legacyId: 103, slug: "name-col-post", title: "Custom Title Prop", thumbnail: "/post-images/real.png" }, null, 2)}\n---\n\nBody\n`,
      "utf8"
    )

    try {
      await expect(
        uploadLocalThumbnail(
          { fileUploads: { create: async () => ({ id: "x" }), send: async () => ({ id: "x", status: "uploaded" }) } },
          "/post-images/link.png",
          { publicImagesDir: imagesDir }
        )
      ).rejects.toThrow(/regular file/i)

      const createdPayloads: Array<Record<string, any>> = []
      const res = await seedNotionFromSnapshot({
        dryRun: false,
        token: "test-token",
        databaseId: "db-edge",
        dataSourceId: "ds-edge",
        postsDir,
        publicImagesDir: imagesDir,
        fetchImpl: async (url: string, init?: RequestInit) => {
          const target = String(url)
          const method = String(init?.method || "GET").toUpperCase()
          if (method === "GET" && target.endsWith("/v1/data_sources/ds-edge")) {
            return new Response(
              JSON.stringify({
                object: "data_source",
                id: "ds-edge",
                properties: {
                  Name: { type: "title" },
                  Status: { type: "status" },
                  Category: { type: "multi_select" },
                  Thumbnail: { type: "files" },
                },
              }),
              { status: 200 }
            )
          }
          if (method === "POST" && target.endsWith("/v1/data_sources/ds-edge/query")) {
            return new Response(JSON.stringify({ results: [], has_more: false, next_cursor: null }), { status: 200 })
          }
          if (method === "POST" && target.endsWith("/v1/file_uploads")) {
            return new Response(JSON.stringify({ id: "fu-fail", status: "pending" }), { status: 200 })
          }
          if (method === "POST" && target.endsWith("/v1/file_uploads/fu-fail/send")) {
            return new Response(JSON.stringify({ id: "fu-fail", status: "failed" }), { status: 200 })
          }
          if (method === "POST" && target.endsWith("/v1/pages")) {
            createdPayloads.push(JSON.parse(String(init?.body || "{}")))
            return new Response(JSON.stringify({ id: "page-edge-1" }), { status: 200 })
          }
          return new Response(JSON.stringify({ code: "object_not_found" }), { status: 404 })
        },
      })

      expect(res).toEqual({ created: 1, skipped: 0 })
      expect(createdPayloads).toHaveLength(1)
      expect(createdPayloads[0]!.properties?.Name?.title?.[0]?.text?.content).toBe("Custom Title Prop")
      expect(createdPayloads[0]!.properties?.Title).toBeUndefined()
      expect(createdPayloads[0]!.properties?.Status).toEqual({ status: { name: "Published" } })
      // Failed upload must fail closed and fall back to external URL instead of attaching broken file_upload ID
      expect(createdPayloads[0]!.properties?.Thumbnail?.files?.[0]?.type).toBe("external")
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })
})

test.describe("Notion sync SSRF, Fail-Closed budget, and end-to-end sync", () => {
  test("blocks private IPv4, bracketed IPv6/NAT64/IPv4-mapped, SSRF redirects, streaming overflow, non-images, and path traversal", async () => {
    const {
      isPublicExternalHostname,
      isSafeStaticPostImagePath,
      downloadImageToStaticDir,
    } = await importMjs<{
      isPublicExternalHostname: (host: string) => boolean
      isSafeStaticPostImagePath: (p: string, dir?: string) => boolean
      downloadImageToStaticDir: (url: string, opts?: Record<string, any>) => Promise<any>
    }>("scripts/notion/sync-posts.mjs")

    for (const blocked of [
      "localhost",
      "sub.localhost",
      "metadata.internal",
      "127.0.0.1",
      "169.254.169.254",
      "10.0.0.1",
      "172.16.0.1",
      "192.168.1.1",
      "100.64.0.1",
      "[::1]",
      "[fe80::1]",
      "[fc00::1]",
      "[fd12:3456::1]",
      "[::ffff:127.0.0.1]",
      "[64:ff9b::127.0.0.1]",
      "2130706433",
      "0x7f000001",
    ]) {
      expect(isPublicExternalHostname(blocked), `expected blocked: ${blocked}`).toBe(false)
    }
    expect(isPublicExternalHostname("prod-files-secure.s3.us-west-2.amazonaws.com")).toBe(true)

    expect(isSafeStaticPostImagePath("/post-images/valid.png")).toBe(true)
    expect(isSafeStaticPostImagePath("/post-images/../etc/passwd")).toBe(false)
    expect(isSafeStaticPostImagePath("/post-images/nested/file.png")).toBe(false)
    expect(isSafeStaticPostImagePath("/post-images/bad\x00.png")).toBe(false)

    const tempImagesDir = fs.mkdtempSync(path.join(os.tmpdir(), "sync-ssrf-test-"))
    const publicDns = async () => [{ address: "93.184.216.34", family: 4 }]
    try {
      // 1. Direct bracketed IPv6 link-local blocked before fetch
      await expect(
        downloadImageToStaticDir("http://[fe80::1]/secret.png", {
          publicImagesDir: tempImagesDir,
          dnsLookup: publicDns,
        })
      ).rejects.toThrow(/forbidden host/i)

      // 2. DNS resolving to RFC1918 private IP blocked
      await expect(
        downloadImageToStaticDir("https://rebind.example.com/pic.png", {
          publicImagesDir: tempImagesDir,
          dnsLookup: async () => [{ address: "10.0.0.42", family: 4 }],
        })
      ).rejects.toThrow(/private resolved IP/i)

      // 3. 302 redirect to loopback blocked
      await expect(
        downloadImageToStaticDir("https://cdn.example.com/start.png", {
          publicImagesDir: tempImagesDir,
          dnsLookup: publicDns,
          fetchImpl: async () =>
            new Response(null, {
              status: 302,
              headers: { location: "http://127.0.0.1/admin" },
            }),
        })
      ).rejects.toThrow(/forbidden host/i)

      // 4. Streaming response exceeding byte cap without Content-Length aborts Fail-Closed
      await expect(
        downloadImageToStaticDir("https://cdn.example.com/huge.png", {
          publicImagesDir: tempImagesDir,
          dnsLookup: publicDns,
          maxBytes: 64,
          fetchImpl: async () =>
            new Response(
              new ReadableStream({
                start(controller) {
                  controller.enqueue(new Uint8Array(40))
                  controller.enqueue(new Uint8Array(40))
                  controller.close()
                },
              }),
              { status: 200, headers: { "content-type": "image/png" } }
            ),
        })
      ).rejects.toThrow(/byte budget/i)

      // 5. Non-image HTML payload rejected BEFORE writing to disk
      await expect(
        downloadImageToStaticDir("https://cdn.example.com/fake.png", {
          publicImagesDir: tempImagesDir,
          dnsLookup: publicDns,
          fetchImpl: async () =>
            new Response("<html>not an image</html>", {
              status: 200,
              headers: { "content-type": "image/png" },
            }),
        })
      ).rejects.toThrow(/invalid or oversized image/i)
      expect(fs.readdirSync(tempImagesDir)).toEqual([])
    } finally {
      fs.rmSync(tempImagesDir, { recursive: true, force: true })
    }
  })

  test("syncNotionPosts uses cleanroom Notion REST client data source resolution, status fallback, pagination, real PNG download, and WebP LQIP metadata", async () => {
    const {
      syncNotionPosts,
      DEFAULT_NOTION_DATABASE_ID,
      DEFAULT_NOTION_DATA_SOURCE_ID,
      DEFAULT_NOTION_PROFILE_PAGE_ID,
    } = await importMjs<{
      syncNotionPosts: (opts: Record<string, any>) => Promise<{ synced: number; skipped: boolean }>
      DEFAULT_NOTION_DATABASE_ID: string
      DEFAULT_NOTION_DATA_SOURCE_ID: string
      DEFAULT_NOTION_PROFILE_PAGE_ID: string
    }>("scripts/notion/sync-posts.mjs")

    // Verify central site.config.js notion defaults are wired through.
    // eslint-disable-next-line @typescript-eslint/no-var-requires
    const { CONFIG } = require("../../site.config.js")
    expect(DEFAULT_NOTION_DATABASE_ID).toBe(CONFIG.notion.databaseId)
    expect(DEFAULT_NOTION_DATA_SOURCE_ID).toBe(CONFIG.notion.dataSourceId)
    expect(DEFAULT_NOTION_PROFILE_PAGE_ID).toBe(CONFIG.notion.profilePageId)
    expect(CONFIG.notion.databaseId).toBe("42ededd9-d0ff-8124-b408-c3dc5700cbd4")
    expect(CONFIG.notion.dataSourceId).toBe("42ededd9-d0ff-8190-aa02-000bf4eaab45")
    expect(typeof CONFIG.notion.profilePageId).toBe("string")

    // Valid grayscale 4x4 PNG generated via sharp (also verifies sRGB conversion for b-w images)
    const sharpMod = await import("sharp")
    const sharp = sharpMod.default
    const tinyPng = await sharp({
      create: { width: 4, height: 4, channels: 3, background: { r: 64, g: 128, b: 192 } },
    })
      .grayscale()
      .png()
      .toBuffer()
    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sync-e2e-test-"))
    const postsDir = path.join(tempRoot, "posts")
    const imagesDir = path.join(tempRoot, "images")
    let queryCalls = 0
    let dbRetrieveCalls = 0
    let observedNotionVersion = ""

    try {
      const result = await syncNotionPosts({
        token: "test-token",
        databaseId: "db-123",
        postsDir,
        publicImagesDir: imagesDir,
        dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
        fetchImpl: async (url: string, init?: RequestInit) => {
          const target = String(url)
          const headers = (init?.headers || {}) as Record<string, string>
          if (headers["Notion-Version"]) {
            observedNotionVersion = headers["Notion-Version"]
          }
          if (target.endsWith("/v1/databases/db-123")) {
            dbRetrieveCalls += 1
            return new Response(
              JSON.stringify({
                object: "database",
                id: "db-123",
                data_sources: [{ id: "ds-123", name: "Posts" }],
              }),
              { status: 200 }
            )
          }
          if (target.endsWith("/v1/data_sources/ds-123/query")) {
            queryCalls += 1
            const body = JSON.parse(String(init?.body || "{}"))
            if (body.filter?.select) {
              return new Response(
                JSON.stringify({
                  object: "error",
                  status: 400,
                  code: "validation_error",
                  message: "Property Status is a status property",
                }),
                { status: 400 }
              )
            }
            if (!body.start_cursor) {
              return new Response(
                JSON.stringify({
                  results: [
                    {
                      id: "page-1",
                      created_time: "2026-04-01T00:00:00.000Z",
                      last_edited_time: "2026-04-02T00:00:00.000Z",
                      properties: {
                        Title: { type: "title", title: [{ plain_text: "Synced Post 1" }] },
                        LegacyId: { type: "number", number: 901 },
                        Slug: { type: "rich_text", rich_text: [{ plain_text: "synced-post-1" }] },
                        Listed: { type: "checkbox", checkbox: true },
                        Category: { type: "select", select: { name: "Backend" } },
                        Tags: { type: "multi_select", multi_select: [{ name: "SSG" }] },
                        Summary: { type: "rich_text", rich_text: [{ plain_text: "요약" }] },
                        Thumbnail: {
                          type: "files",
                          files: [{ type: "external", external: { url: "https://cdn.example.com/thumb.png" } }],
                        },
                      },
                    },
                  ],
                  has_more: true,
                  next_cursor: "cursor-2",
                }),
                { status: 200 }
              )
            }
            return new Response(
              JSON.stringify({
                results: [
                  {
                    id: "page-2",
                    created_time: "2026-04-03T00:00:00.000Z",
                    last_edited_time: "2026-04-03T00:00:00.000Z",
                    properties: {
                      Title: { type: "title", title: [{ plain_text: "Synced Post 2" }] },
                      Slug: { type: "rich_text", rich_text: [{ plain_text: "synced-post-2" }] },
                    },
                  },
                ],
                has_more: false,
                next_cursor: null,
              }),
              { status: 200 }
            )
          }
          if (target.includes("/blocks/page-1/children")) {
            return new Response(
              JSON.stringify({
                results: [
                  {
                    id: "b1",
                    type: "paragraph",
                    has_children: false,
                    paragraph: { rich_text: [{ plain_text: "첫 번째 본문" }] },
                  },
                ],
                has_more: false,
              }),
              { status: 200 }
            )
          }
          if (target.includes("/blocks/page-2/children")) {
            return new Response(
              JSON.stringify({
                results: [
                  {
                    id: "b2",
                    type: "paragraph",
                    has_children: false,
                    paragraph: { rich_text: [{ plain_text: "두 번째 본문" }] },
                  },
                ],
                has_more: false,
              }),
              { status: 200 }
            )
          }
          if (target === "https://cdn.example.com/thumb.png") {
            return new Response(tinyPng, {
              status: 200,
              headers: { "content-type": "image/png" },
            })
          }
          return new Response("not found", { status: 404 })
        },
      })

      expect(result).toEqual({ synced: 2, skipped: false })
      expect(observedNotionVersion).toBe("2025-09-03")
      expect(dbRetrieveCalls).toBe(1)
      expect(queryCalls).toBe(3) // 1 failed select + 2 paginated status queries
      const writtenMd = fs.readdirSync(postsDir).sort()
      expect(writtenMd).toEqual(["901-synced-post-1.md", "synced-post-2.md"])
      const post1Raw = fs.readFileSync(path.join(postsDir, "901-synced-post-1.md"), "utf8")
      expect(post1Raw).toContain('"thumbnail": "/post-images/notion-')
      expect(post1Raw).toContain('"blurDataUrl": "data:image/webp;base64,')
      expect(post1Raw).toContain("첫 번째 본문")
      expect(fs.readdirSync(imagesDir)).toHaveLength(1)
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })

  test("syncNotionPosts handles NOTION_DATABASE_ID env override discovery, Name title fallback, non-page rows, and skips child_page/child_database recursion", async () => {
    const { spawnSync } = await import("node:child_process")
    // Verify site.config.js clears canonical dataSourceId/profilePageId when NOTION_DATABASE_ID is overridden via env
    const envProbe = spawnSync(
      process.execPath,
      [
        "-e",
        'const { CONFIG } = require("./site.config.js"); process.stdout.write(JSON.stringify(CONFIG.notion))',
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NOTION_DATABASE_ID: "custom-env-db-1",
          NOTION_DATA_SOURCE_ID: "",
          NOTION_PROFILE_PAGE_ID: "",
        },
        encoding: "utf8",
      }
    )
    expect(envProbe.status).toBe(0)
    expect(JSON.parse(envProbe.stdout)).toEqual({
      databaseId: "custom-env-db-1",
      dataSourceId: "",
      profilePageId: "",
    })

    const profileEnvProbe = spawnSync(
      process.execPath,
      [
        "-e",
        'const { CONFIG } = require("./site.config.js"); process.stdout.write(JSON.stringify(CONFIG.notion))',
      ],
      {
        cwd: process.cwd(),
        env: {
          ...process.env,
          NOTION_DATABASE_ID: "custom-env-db-1",
          NOTION_DATA_SOURCE_ID: "",
          NOTION_PROFILE_PAGE_ID: "custom-profile-page-1",
        },
        encoding: "utf8",
      }
    )
    expect(profileEnvProbe.status).toBe(0)
    expect(JSON.parse(profileEnvProbe.stdout)).toEqual({
      databaseId: "custom-env-db-1",
      dataSourceId: "",
      profilePageId: "custom-profile-page-1",
    })

    const { syncNotionPosts, normalizeNotionId } = await importMjs<{
      syncNotionPosts: (opts: Record<string, any>) => Promise<{ synced: number; skipped: boolean }>
      normalizeNotionId: (raw: string) => string
    }>("scripts/notion/sync-posts.mjs")

    expect(normalizeNotionId("42ededd9d0ff8124b408c3dc5700cbd4")).toBe("42ededd9-d0ff-8124-b408-c3dc5700cbd4")

    const tempRoot = fs.mkdtempSync(path.join(os.tmpdir(), "sync-edge-test-"))
    const postsDir = path.join(tempRoot, "posts")
    const imagesDir = path.join(tempRoot, "images")
    const fetchedBlockIds: string[] = []

    try {
      const result = await syncNotionPosts({
        token: "test-token",
        databaseId: "db-edge",
        dataSourceId: "ds-edge",
        postsDir,
        publicImagesDir: imagesDir,
        fetchImpl: async (url: string, init?: RequestInit) => {
          const target = String(url)
          if (target.endsWith("/v1/data_sources/ds-edge/query")) {
            const body = JSON.parse(String(init?.body || "{}"))
            expect(body.result_type).toBe("page")
            return new Response(
              JSON.stringify({
                results: [
                  { object: "data_source", id: "child-ds-ignored", properties: {} },
                  {
                    object: "page",
                    id: "page-name-col",
                    created_time: "2026-05-01T00:00:00.000Z",
                    last_edited_time: "2026-05-01T00:00:00.000Z",
                    properties: {
                      Name: { type: "title", title: [{ plain_text: "Name Column Title" }] },
                      Slug: { type: "rich_text", rich_text: [{ plain_text: "name-col-synced" }] },
                    },
                  },
                ],
                has_more: false,
                next_cursor: null,
              }),
              { status: 200 }
            )
          }
          const blockMatch = target.match(/\/blocks\/([^/]+)\/children/)
          if (blockMatch) {
            fetchedBlockIds.push(blockMatch[1]!)
            if (blockMatch[1] === "page-name-col") {
              return new Response(
                JSON.stringify({
                  results: [
                    { id: "cp-1", type: "child_page", has_children: true, child_page: { title: "Sub" } },
                    { id: "cd-1", type: "child_database", has_children: true, child_database: { title: "SubDB" } },
                    { id: "p-1", type: "paragraph", has_children: false, paragraph: { rich_text: [{ plain_text: "본문 유지" }] } },
                  ],
                  has_more: false,
                }),
                { status: 200 }
              )
            }
          }
          return new Response(JSON.stringify({ code: "object_not_found" }), { status: 404 })
        },
      })

      expect(result).toEqual({ synced: 1, skipped: false })
      expect(fetchedBlockIds).toEqual(["page-name-col"])
      const raw = fs.readFileSync(path.join(postsDir, "name-col-synced.md"), "utf8")
      expect(raw).toContain('"title": "Name Column Title"')
      expect(raw).toContain("본문 유지")
    } finally {
      fs.rmSync(tempRoot, { recursive: true, force: true })
    }
  })
})

test.describe("Static content loader & URL compatibility", () => {
  test("loads all 11 migrated snapshot posts and profile with /post-images/ paths", () => {
    const profile = loadStaticAdminProfile()
    expect(profile.nickname).toBe("aquila")
    expect(profile.profileImageUrl).toMatch(/^\/post-images\//)
    expect(profile.aboutProjects?.length).toBeGreaterThanOrEqual(4)

    const allPosts = loadAllStaticPosts()
    expect(allPosts).toHaveLength(11)

    const snapshot = buildStaticFeedSnapshot()
    expect(snapshot.totalCount).toBe(11)
    expect(Object.keys(snapshot.tagCounts).length).toBeGreaterThan(10)
    for (const post of snapshot.posts) {
      expect(post.thumbnail).toMatch(/^\/post-images\//)
    }
  })

  test("generates canonical slug, legacy numeric ID, and id-slug static route segments", () => {
    const segments = collectStaticPostRouteSegments()
    expect(segments).toContain("stateless란-무엇인가")
    expect(segments).toContain("507")
    expect(segments).toContain("507-stateless란-무엇인가")
    expect(segments).toContain("466")
    expect(segments).toContain("457")
    expect(segments.length).toBe(33)

    const byId = findStaticPostByRouteSegment("507")
    const byIdSlug = findStaticPostByRouteSegment("507-stateless란-무엇인가")
    const bySlug = findStaticPostByRouteSegment("stateless란-무엇인가")
    expect(byId?.summary.id).toBe("507")
    expect(byIdSlug?.summary.id).toBe("507")
    expect(bySlug?.summary.id).toBe("507")
    expect(findStaticPostByRouteSegment("nonexistent-post")).toBeNull()
  })

  test("resolves post detail bundle with WebP LQIP, adjacent posts, and related posts", () => {
    const bundle = resolveStaticPostDetailBundle("507")
    expect(bundle).not.toBeNull()
    expect(bundle!.post.title).toContain("Stateless")
    expect(bundle!.adjacentPosts.previousPost).not.toBeNull()
    expect(bundle!.relatedByAuthorPosts.length).toBeGreaterThan(0)
    const metaValues = Object.values(bundle!.renderedImageMetadata)
    expect(metaValues.length).toBeGreaterThan(0)
    expect(metaValues[0]!.width).toBeGreaterThan(0)
    expect(metaValues[0]!.height).toBeGreaterThan(0)
    expect(metaValues[0]!.blurDataUrl).toMatch(/^data:image\/webp;base64,/)
  })
})

test.describe("Static client search engine", () => {
  test("searches by title, tag, summary, and body snippet with AND semantics and facets", () => {
    const snapshot = buildStaticFeedSnapshot()

    const titleHit = executeStaticPostSearch(snapshot.searchIndex, { kw: "Stateless JWT" })
    expect(titleHit.totalCount).toBeGreaterThanOrEqual(1)
    expect(titleHit.posts[0]!.id).toBe("507")

    const tagFacet = executeStaticPostSearch(snapshot.searchIndex, { tag: "JWT" })
    expect(tagFacet.totalCount).toBeGreaterThanOrEqual(2)
    expect(tagFacet.posts.every((p) => p.tags?.includes("JWT"))).toBe(true)

    const bodyHit = executeStaticPostSearch(snapshot.searchIndex, { kw: "Refresh Token" })
    expect(bodyHit.totalCount).toBeGreaterThanOrEqual(1)

    // Deep body term near the end (~20,000 chars) of Post 466 must not be truncated
    const deepBodyHit = executeStaticPostSearch(snapshot.searchIndex, {
      kw: "실패 시나리오는 완성되지 않은",
    })
    expect(deepBodyHit.totalCount).toBe(1)
    expect(deepBodyHit.posts[0]!.id).toBe("466")
    expect(deepBodyHit.posts[0]!.matchedSnippet).toContain("실패 시나리오는 완성되지 않은")

    const miss = executeStaticPostSearch(snapshot.searchIndex, { kw: "없는단어xyz12345" })
    expect(miss.totalCount).toBe(0)
    expect(miss.posts).toEqual([])
  })

  test("supports latest, oldest, and title static sort modes without likes or views", () => {
    expect(FEED_SORT_OPTIONS.map((o) => o.value)).toEqual(["latest", "oldest", "title"])
    const snapshot = buildStaticFeedSnapshot()

    const latest = executeStaticPostSearch(snapshot.searchIndex, { sortMode: "latest", pageSize: 20 })
    const oldest = executeStaticPostSearch(snapshot.searchIndex, { sortMode: "oldest", pageSize: 20 })
    const byTitle = executeStaticPostSearch(snapshot.searchIndex, { sortMode: "title", pageSize: 20 })

    expect(latest.posts[0]!.id).toBe("507")
    expect(oldest.posts[0]!.id).toBe("457")
    expect(byTitle.posts.length).toBe(11)
    expect(tokenizeStaticSearchQuery("  JWT   jwt  Stateless ")).toEqual(["jwt", "stateless"])
  })
})

test.describe("WebP LQIP, image URL policy, and static artifact generator", () => {
  test("encodes sharp 16x12 WebP LQIP data URL and fails closed on invalid buffers", async () => {
    const { computeStaticImageMetadataFromBuffer } = await importMjs<{
      computeStaticImageMetadataFromBuffer: (
        buf: Buffer | Uint8Array
      ) => Promise<{ width: number; height: number; blurDataUrl: string | null } | null>
    }>("scripts/notion/image-lqip.mjs")
    const sharpMod = await import("sharp")
    const sharp = sharpMod.default
    const samplePng = await sharp({
      create: { width: 64, height: 48, channels: 4, background: { r: 40, g: 120, b: 200, alpha: 1 } },
    })
      .png()
      .toBuffer()
    const meta = await computeStaticImageMetadataFromBuffer(samplePng)
    expect(meta).not.toBeNull()
    expect(meta!.width).toBe(64)
    expect(meta!.height).toBe(48)
    expect(meta!.blurDataUrl).toMatch(/^data:image\/webp;base64,/)
    expect(isSafeBlurDataUrl(meta!.blurDataUrl)).toBe(true)
    expect(isSafeBlurDataUrl("javascript:alert(1)")).toBe(false)
    expect(isSafeBlurDataUrl("data:image/svg+xml;base64,PHN2Zz4=")).toBe(false)
    expect(await computeStaticImageMetadataFromBuffer(Buffer.alloc(0))).toBeNull()
    expect(await computeStaticImageMetadataFromBuffer(Buffer.from("not-an-image"))).toBeNull()
  })

  test("validates /post-images/ URLs and rejects unsafe schemes and traversal", () => {
    expect(normalizePublicPostImageUrl("/post-images/abc.jpg#::aqfx=50::aqfy=60::aqfz=1")).toBe(
      "/post-images/abc.jpg#::aqfx=50::aqfy=60::aqfz=1"
    )
    expect(normalizePublicPostImageUrl("/post-images/../etc/passwd")).toBe("")
    expect(normalizePublicPostImageUrl("javascript:alert(1)")).toBe("")
    expect(normalizePublicPostImageUrl("//evil.example/img.png")).toBe("")
    expect(normalizePublicPostImageUrl("/post-images/bad\u0000.png")).toBe("")
  })

  test("generates sitemap.xml, robots.txt, rss.xml, feed.json, llms.txt, and search-index.json", async () => {
    const { buildStaticArtifacts } = await importMjs<{
      buildStaticArtifacts: (opts: { publicDir: string; siteUrl: string }) => { postCount: number }
    }>("scripts/notion/build-static-artifacts.mjs")
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "static-artifacts-test-"))
    try {
      const result = buildStaticArtifacts({ publicDir: tempDir, siteUrl: "https://www.aquilaxk.site" })
      expect(result.postCount).toBe(11)

      const sitemap = fs.readFileSync(path.join(tempDir, "sitemap.xml"), "utf8")
      expect(sitemap).toContain("https://www.aquilaxk.site/posts/stateless%EB%9E%80-%EB%AC%B4%EC%97%87%EC%9D%B8%EA%B0%80")
      expect(sitemap).toContain("https://www.aquilaxk.site/projects")
      expect(sitemap).toContain("https://www.aquilaxk.site/easysubway")
      expect(sitemap).toContain("https://www.aquilaxk.site/about")

      const robots = fs.readFileSync(path.join(tempDir, "robots.txt"), "utf8")
      expect(robots).toContain("Sitemap: https://www.aquilaxk.site/sitemap.xml")

      const rss = fs.readFileSync(path.join(tempDir, "rss.xml"), "utf8")
      expect(rss).toContain("<rss version=\"2.0\"")
      expect(rss).toContain("Stateless란 무엇인가?")

      const feedJson = JSON.parse(fs.readFileSync(path.join(tempDir, "feed.json"), "utf8"))
      expect(feedJson.items).toHaveLength(11)

      const searchIndex = JSON.parse(fs.readFileSync(path.join(tempDir, "search-index.json"), "utf8"))
      expect(searchIndex.totalCount).toBe(11)
      expect(searchIndex.posts[0].bodyText.length).toBeGreaterThan(50)
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }
  })

  test("uses newer profile.modifiedAt for /about lastmod, hardens feed enclosures/images, and handles nested/unclosed mermaid fences", async () => {
    const { buildStaticArtifacts, markdownToFeedHtml } = await importMjs<{
      buildStaticArtifacts: (opts: {
        postsDir?: string
        profilePath?: string
        publicDir: string
        siteUrl: string
      }) => { postCount: number }
      markdownToFeedHtml: (md: string, siteUrl: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")
    const { extractMermaidBlocksFromMarkdown } = await importMjs<{
      extractMermaidBlocksFromMarkdown: (md: string) => string[]
    }>("scripts/notion/prerender-mermaid.mjs")

    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), "static-artifacts-about-lastmod-"))
    const tempPostsDir = path.join(tempDir, "posts")
    const tempProfilePath = path.join(tempDir, "profile.json")
    const tempPublicDir = path.join(tempDir, "public")
    try {
      fs.mkdirSync(tempPostsDir, { recursive: true })
      fs.writeFileSync(
        path.join(tempPostsDir, "traversal-thumb.md"),
        [
          "---",
          JSON.stringify(
            {
              id: "901",
              slug: "traversal-thumb",
              title: "Traversal Thumb",
              status: "Published",
              listed: true,
              publishedAt: "2026-10-01T00:00:00.000Z",
              thumbnail: "/../package.json",
            },
            null,
            2
          ),
          "---",
          "",
          "Hello [[stateless란-무엇인가|Stateless Guide]]",
          "",
          "##### Deep Heading",
          "",
          "~~~ts",
          "const ok = true",
          "~~~",
        ].join("\n"),
        "utf8"
      )
      fs.writeFileSync(
        path.join(tempPostsDir, "js-thumb.md"),
        [
          "---",
          JSON.stringify(
            {
              id: "902",
              slug: "js-thumb",
              title: "JS Thumb",
              status: "Published",
              listed: true,
              publishedAt: "2026-10-02T00:00:00.000Z",
              thumbnail: "javascript:alert(1)",
            },
            null,
            2
          ),
          "---",
          "",
          "Body text",
        ].join("\n"),
        "utf8"
      )
      fs.writeFileSync(
        tempProfilePath,
        JSON.stringify({
          username: "aquila",
          name: "aquila",
          nickname: "aquila",
          modifiedAt: "2027-01-15T09:30:00.000Z",
          blogTitle: "AquilaLog",
        }),
        "utf8"
      )
      buildStaticArtifacts({
        postsDir: tempPostsDir,
        profilePath: tempProfilePath,
        publicDir: tempPublicDir,
        siteUrl: "https://www.aquilaxk.site",
      })
      const sitemap = fs.readFileSync(path.join(tempPublicDir, "sitemap.xml"), "utf8")
      expect(sitemap).toContain(
        "<url><loc>https://www.aquilaxk.site/about</loc><lastmod>2027-01-15T09:30:00.000Z</lastmod>"
      )
      const rss = fs.readFileSync(path.join(tempPublicDir, "rss.xml"), "utf8")
      expect(rss).not.toContain("package.json")
      expect(rss).not.toContain("javascript:")
      expect(rss).not.toContain("<enclosure ")
      expect(rss).toContain("<h5>Deep Heading</h5>")
      expect(rss).toContain('<pre><code class="language-ts">const ok = true</code></pre>')
      expect(rss).toContain(
        '<a href="https://www.aquilaxk.site/posts/stateless%EB%9E%80-%EB%AC%B4%EC%97%87%EC%9D%B8%EA%B0%80">Stateless Guide</a>'
      )

      const feedJson = JSON.parse(fs.readFileSync(path.join(tempPublicDir, "feed.json"), "utf8")) as {
        items: Array<{ image?: string }>
      }
      for (const item of feedJson.items) {
        expect(item.image).toBeUndefined()
      }
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true })
    }

    const unclosedFeedHtml = markdownToFeedHtml("```js\nconsole.log(1)", "https://www.aquilaxk.site")
    expect(unclosedFeedHtml).toContain('<pre><code class="language-js">console.log(1)</code></pre>')

    const mdWithNestedAndEofFence = [
      "````markdown",
      "```mermaid",
      "graph TD; Fake-->Ignored;",
      "```",
      "````",
      "",
      "```mermaid",
      "graph TD; Real-->Rendered;",
      "```",
      "",
      "```mermaid",
      "graph LR; Eof-->Flushed;",
    ].join("\n")
    expect(extractMermaidBlocksFromMarkdown(mdWithNestedAndEofFence)).toEqual([
      "graph TD; Real-->Rendered;",
      "graph LR; Eof-->Flushed;",
    ])
  })
})
