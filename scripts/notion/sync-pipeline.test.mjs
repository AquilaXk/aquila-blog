import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import sharp from "sharp"
import { unfurlBookmarkMetadata } from "./bookmark-unfurl.mjs"
import { renderPlainMarkdownChunkToFeedHtml } from "./feed-html-ast.mjs"
import { createConcurrencyLimiter } from "./network-safety.mjs"
import { computeNotionRetryBackoffMs, createNotionRestClient } from "./notion-rest-client.mjs"
import { downloadImageToStaticDir } from "./sync-assets.mjs"
import { loadLocalEnvFiles, NOTION_SYNC_CONVERTER_VERSION } from "./sync-cache-and-props.mjs"
import { syncNotionPosts } from "./sync-posts.mjs"
import { syncNotionProfile } from "./sync-profile.mjs"

const REPO_ROOT = path.resolve(import.meta.dirname, "../..")

const rt = (text) => [{ type: "text", plain_text: text, text: { content: text } }]
const h2 = (text) => ({
  id: `h2-${text}`,
  type: "heading_2",
  has_children: false,
  heading_2: { rich_text: rt(text) },
})
const bullet = (text) => ({
  id: `b-${text}`,
  type: "bulleted_list_item",
  has_children: false,
  bulleted_list_item: { rich_text: rt(text) },
})
const paragraph = (text) => ({
  id: `p-${text}`,
  type: "paragraph",
  has_children: false,
  paragraph: { rich_text: rt(text) },
})

test("A-3: sync-profile.mjs has no circular import of sync-posts.mjs", () => {
  const source = fs.readFileSync(path.join(REPO_ROOT, "scripts/notion/sync-profile.mjs"), "utf8")
  assert.doesNotMatch(source, /import\s*\(\s*["']\.\/sync-posts\.mjs["']\s*\)/)
  assert.doesNotMatch(source, /from\s+["']\.\/sync-posts\.mjs["']/)
})

test("SYNC-1: syncNotionPosts 2-phase atomic commit preserves existing snapshot and profile on partial failure", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-atomic-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const postsDir = path.join(tmp, "posts")
  const imagesDir = path.join(tmp, "post-images")
  const mediaDir = path.join(tmp, "post-media")
  const cachePath = path.join(tmp, ".cache", "notion-sync", "cache.json")
  const profilePath = path.join(tmp, "profile.json")
  fs.mkdirSync(postsDir, { recursive: true })
  fs.mkdirSync(path.dirname(cachePath), { recursive: true })

  const originalProfile = `${JSON.stringify({ username: "aquila", nickname: "before-failure", profileImageUrl: "/avatar.png" }, null, 2)}\n`
  const originalPost = `---\n${JSON.stringify({ id: "1", slug: "keep-me", title: "Keep Me" }, null, 2)}\n---\n\nOriginal body\n`
  const originalCache = `${JSON.stringify({ version: 1, entries: {} }, null, 2)}\n`
  fs.writeFileSync(profilePath, originalProfile, "utf8")
  fs.writeFileSync(path.join(postsDir, "keep-me.md"), originalPost, "utf8")
  fs.writeFileSync(cachePath, originalCache, "utf8")

  const profilePageId = "aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa"
  const mockNotion = {
    pages: {
      retrieve: async () => ({
        id: profilePageId,
        last_edited_time: "2026-12-10T00:00:00.000Z",
      }),
    },
    dataSources: {
      query: async () => ({
        results: [
          {
            object: "page",
            id: "11111111-1111-1111-1111-111111111111",
            created_time: "2026-12-01T00:00:00.000Z",
            last_edited_time: "2026-12-01T00:00:00.000Z",
            properties: {
              Title: { type: "title", title: rt("Page One") },
              Slug: { type: "rich_text", rich_text: rt("page-one") },
            },
          },
          {
            object: "page",
            id: "22222222-2222-2222-2222-222222222222",
            created_time: "2026-12-02T00:00:00.000Z",
            last_edited_time: "2026-12-02T00:00:00.000Z",
            properties: {
              Title: { type: "title", title: rt("Page Two Fails") },
              Slug: { type: "rich_text", rich_text: rt("page-two-fails") },
            },
          },
        ],
        has_more: false,
        next_cursor: null,
      }),
    },
    blocks: {
      children: {
        list: async ({ block_id }) => {
          if (block_id === profilePageId) {
            return {
              results: [h2("기본 정보"), bullet("닉네임: after-uncommitted")],
              has_more: false,
            }
          }
          if (block_id === "11111111-1111-1111-1111-111111111111") {
            return { results: [paragraph("ok")], has_more: false }
          }
          throw new Error("Simulated page-2 Notion failure")
        },
      },
    },
  }

  await assert.rejects(
    syncNotionPosts({
      notionClient: mockNotion,
      dataSourceId: "ds-atomic",
      profilePageId,
      postsDir,
      profilePath,
      publicImagesDir: imagesDir,
      publicMediaDir: mediaDir,
      cachePath,
      minIntervalMs: 0,
      unfurlBookmarks: false,
    }),
    /Simulated page-2 Notion failure/
  )

  assert.equal(fs.readFileSync(profilePath, "utf8"), originalProfile)
  assert.deepEqual(fs.readdirSync(postsDir), ["keep-me.md"])
  assert.equal(fs.readFileSync(path.join(postsDir, "keep-me.md"), "utf8"), originalPost)
  assert.equal(fs.readFileSync(cachePath, "utf8"), originalCache)
  assert.equal(
    fs.existsSync(path.join(path.dirname(cachePath), "profile-cache.json")),
    false
  )
})

test("SYNC-1: profile-cache validates NOTION_SYNC_CONVERTER_VERSION and post cache invalidates on pageLinkCatalogHash or synced_block", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-cache-inv-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const postsDir = path.join(tmp, "posts")
  const imagesDir = path.join(tmp, "post-images")
  const mediaDir = path.join(tmp, "post-media")
  const cachePath = path.join(tmp, ".cache", "notion-sync", "cache.json")
  const profileCachePath = path.join(path.dirname(cachePath), "profile-cache.json")
  const profilePath = path.join(tmp, "profile.json")
  fs.mkdirSync(path.dirname(cachePath), { recursive: true })

  // 1. profile-cache.json with stale converterVersion must miss cache and re-fetch blocks
  const profilePageId = "bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb"
  let profileBlockFetches = 0
  const profileNotion = {
    pages: {
      retrieve: async () => ({
        id: profilePageId,
        last_edited_time: "2026-12-10T01:00:00.000Z",
      }),
    },
  }
  const firstProfile = await syncNotionProfile({
    profilePageId,
    profilePath,
    publicImagesDir: imagesDir,
    cachePath,
    notionClient: profileNotion,
    fetchBlocks: async () => {
      profileBlockFetches += 1
      return [h2("기본 정보"), bullet("닉네임: v-check")]
    },
  })
  assert.equal(firstProfile.cacheHit, false)
  assert.equal(profileBlockFetches, 1)

  const storedProfileCache = JSON.parse(fs.readFileSync(profileCachePath, "utf8"))
  assert.equal(storedProfileCache.converterVersion, NOTION_SYNC_CONVERTER_VERSION)
  storedProfileCache.converterVersion = NOTION_SYNC_CONVERTER_VERSION - 1
  fs.writeFileSync(profileCachePath, `${JSON.stringify(storedProfileCache, null, 2)}\n`, "utf8")

  const secondProfile = await syncNotionProfile({
    profilePageId,
    profilePath,
    publicImagesDir: imagesDir,
    cachePath,
    notionClient: profileNotion,
    fetchBlocks: async () => {
      profileBlockFetches += 1
      return [h2("기본 정보"), bullet("닉네임: v-check-refetched")]
    },
  })
  assert.equal(secondProfile.cacheHit, false)
  assert.equal(profileBlockFetches, 2)

  // 2. Post cache invalidates when another page's slug changes (pageLinkCatalogHash) OR when a page has an external synced_block
  const pageAId = "11111111-1111-1111-1111-111111111111"
  const pageBId = "22222222-2222-2222-2222-222222222222"
  const pageCId = "33333333-3333-3333-3333-333333333333"
  let pageBSlug = "target-v1"
  let syncedSourceText = "synced-v1"
  const blockFetches = { a: 0, b: 0, c: 0 }

  const mockNotion = {
    dataSources: {
      query: async () => ({
        results: [
          {
            object: "page",
            id: pageAId,
            created_time: "2026-12-01T00:00:00.000Z",
            last_edited_time: "2026-12-01T00:00:00.000Z",
            properties: {
              Title: { type: "title", title: rt("Linker Post") },
              Slug: { type: "rich_text", rich_text: rt("linker-post") },
            },
          },
          {
            object: "page",
            id: pageBId,
            created_time: "2026-12-01T00:00:00.000Z",
            last_edited_time: "2026-12-01T00:00:00.000Z",
            properties: {
              Title: { type: "title", title: rt("Target Post") },
              Slug: { type: "rich_text", rich_text: rt(pageBSlug) },
            },
          },
          {
            object: "page",
            id: pageCId,
            created_time: "2026-12-01T00:00:00.000Z",
            last_edited_time: "2026-12-01T00:00:00.000Z",
            properties: {
              Title: { type: "title", title: rt("Synced Block Post") },
              Slug: { type: "rich_text", rich_text: rt("synced-block-post") },
            },
          },
        ],
        has_more: false,
        next_cursor: null,
      }),
    },
    blocks: {
      children: {
        list: async ({ block_id }) => {
          if (block_id === pageAId) {
            blockFetches.a += 1
            return {
              results: [
                {
                  id: "ltp-1",
                  type: "link_to_page",
                  has_children: false,
                  link_to_page: { type: "page_id", page_id: pageBId },
                },
              ],
              has_more: false,
            }
          }
          if (block_id === pageBId) {
            blockFetches.b += 1
            return { results: [paragraph("target body")], has_more: false }
          }
          if (block_id === pageCId) {
            blockFetches.c += 1
            return {
              results: [
                {
                  id: "sync-ref",
                  type: "synced_block",
                  has_children: false,
                  synced_block: {
                    synced_from: { block_id: "99999999-9999-9999-9999-999999999999" },
                  },
                },
              ],
              has_more: false,
            }
          }
          if (block_id === "99999999-9999-9999-9999-999999999999") {
            return { results: [paragraph(syncedSourceText)], has_more: false }
          }
          return { results: [], has_more: false }
        },
      },
    },
  }

  const runOpts = {
    notionClient: mockNotion,
    dataSourceId: "ds-cache-inv",
    profilePageId: "",
    postsDir,
    profilePath,
    publicImagesDir: imagesDir,
    publicMediaDir: mediaDir,
    cachePath,
    minIntervalMs: 0,
    unfurlBookmarks: false,
  }

  // Run 1: initial sync
  await syncNotionPosts(runOpts)
  assert.deepEqual(blockFetches, { a: 1, b: 1, c: 1 })
  assert.match(fs.readFileSync(path.join(postsDir, "linker-post.md"), "utf8"), /\[\[target-v1\|Target Post\]\]/)

  // Run 2: nothing changed except synced_block source text -> A & B hit cache, C re-fetches!
  syncedSourceText = "synced-v2"
  const r2 = await syncNotionPosts(runOpts)
  assert.equal(r2.cacheHits, 2)
  assert.deepEqual(blockFetches, { a: 1, b: 1, c: 2 })
  assert.match(fs.readFileSync(path.join(postsDir, "synced-block-post.md"), "utf8"), /synced-v2/)

  // Run 3: Page B's slug changes while Page A's last_edited_time is unchanged -> pageLinkCatalogHash invalidates Page A!
  pageBSlug = "target-v2"
  const r3 = await syncNotionPosts(runOpts)
  assert.equal(r3.cacheHits ?? 0, 0)
  assert.equal(blockFetches.a, 2)
  assert.match(fs.readFileSync(path.join(postsDir, "linker-post.md"), "utf8"), /\[\[target-v2\|Target Post\]\]/)
})

test("SYNC-1: notion-rest-client adds bounded jitter, releases limiter slot during backoff sleep, and limits queryPublishedPages", async () => {
  // Deterministic jitter bounds check
  assert.equal(computeNotionRetryBackoffMs(0, 100, 1000, () => 0), 100)
  assert.equal(computeNotionRetryBackoffMs(0, 100, 1000, () => 0.99), 124)
  assert.equal(computeNotionRetryBackoffMs(4, 100, 500, () => 0.99), 500)

  // Concurrency=1 limiter: Request B must finish while Request A is sleeping in retry backoff!
  const limiter = createConcurrencyLimiter({ concurrency: 1, minIntervalMs: 0 })
  const events = []
  let reqACalls = 0

  const client = createNotionRestClient("tok", {
    limiter,
    retry: { maxRetries: 1, initialRetryDelayMs: 60, maxRetryDelayMs: 60 },
    randomFn: () => 0,
    fetchImpl: async (url) => {
      if (String(url).includes("page-a")) {
        reqACalls += 1
        events.push(`a-attempt-${reqACalls}`)
        if (reqACalls === 1) {
          return new Response(JSON.stringify({ code: "rate_limited" }), { status: 429 })
        }
        return new Response(JSON.stringify({ id: "page-a" }), { status: 200 })
      }
      events.push("b-attempt-1")
      return new Response(JSON.stringify({ id: "page-b" }), { status: 200 })
    },
  })

  const [resA, resB] = await Promise.all([
    client.pages.retrieve({ page_id: "page-a" }),
    client.pages.retrieve({ page_id: "page-b" }),
  ])
  assert.equal(resA.id, "page-a")
  assert.equal(resB.id, "page-b")
  assert.deepEqual(events, ["a-attempt-1", "b-attempt-1", "a-attempt-2"])

  // queryPublishedPages respects minIntervalMs via limiter
  const queryTimestamps = []
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-query-limit-"))
  try {
    let pageNo = 0
    await syncNotionPosts({
      token: "tok",
      dataSourceId: "ds-limit",
      profilePageId: "",
      postsDir: path.join(tmp, "posts"),
      publicImagesDir: path.join(tmp, "images"),
      publicMediaDir: path.join(tmp, "media"),
      cachePath: path.join(tmp, "cache.json"),
      minIntervalMs: 25,
      unfurlBookmarks: false,
      fetchImpl: async (url) => {
        if (String(url).includes("/data_sources/ds-limit/query")) {
          queryTimestamps.push(Date.now())
          pageNo += 1
          return new Response(
            JSON.stringify({
              results: [
                {
                  object: "page",
                  id: `11111111-1111-1111-1111-11111111111${pageNo}`,
                  created_time: "2026-12-01T00:00:00.000Z",
                  last_edited_time: "2026-12-01T00:00:00.000Z",
                  properties: {
                    Title: { type: "title", title: rt(`Post ${pageNo}`) },
                    Slug: { type: "rich_text", rich_text: rt(`post-${pageNo}`) },
                  },
                },
              ],
              has_more: pageNo < 2,
              next_cursor: pageNo < 2 ? "c2" : null,
            }),
            { status: 200 }
          )
        }
        return new Response(JSON.stringify({ results: [], has_more: false }), { status: 200 })
      },
    })
    assert.equal(queryTimestamps.length, 2)
    assert.ok(queryTimestamps[1] - queryTimestamps[0] >= 20)
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("SYNC-1: unfurlBookmarkMetadata shares in-flight Promise for concurrent requests to the same URL", async () => {
  let fetchCalls = 0
  const sharedFetch = async () => {
    fetchCalls += 1
    await new Promise((resolve) => setTimeout(resolve, 25))
    return new Response(
      '<html><head><meta property="og:title" content="Shared Bookmark" /></head></html>',
      { status: 200, headers: { "content-type": "text/html; charset=utf-8" } }
    )
  }
  const publicDns = async () => [{ address: "93.184.216.34", family: 4 }]

  const results = await Promise.all([
    unfurlBookmarkMetadata("https://example.com/shared", { fetchImpl: sharedFetch, dnsLookup: publicDns }),
    unfurlBookmarkMetadata("https://example.com/shared", { fetchImpl: sharedFetch, dnsLookup: publicDns }),
    unfurlBookmarkMetadata("https://example.com/shared", { fetchImpl: sharedFetch, dnsLookup: publicDns }),
  ])

  assert.equal(fetchCalls, 1)
  assert.equal(results[0]?.title, "Shared Bookmark")
  assert.deepEqual(results[1], results[0])
  assert.deepEqual(results[2], results[0])
})

test("L5: downloadImageToStaticDir optimizes, strips EXIF, computes final dimensions and LQIP in a single pipeline", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-l5-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const imagesDir = path.join(tmp, "images")

  const png = await sharp({
    create: { width: 1200, height: 600, channels: 3, background: { r: 20, g: 120, b: 220 } },
  })
    .withMetadata({ exif: { IFD0: { Software: "TestCamera" } } })
    .png()
    .toBuffer()

  const result = await downloadImageToStaticDir("https://cdn.example.com/hero.png", {
    publicImagesDir: imagesDir,
    maxWidth: 800,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response(png, { status: 200, headers: { "content-type": "image/png" } }),
  })

  assert.match(result.url, /^\/post-images\/notion-[a-f0-9]{16}\.webp$/)
  assert.equal(result.meta?.width, 800)
  assert.equal(result.meta?.height, 400)
  assert.match(result.meta?.blurDataUrl || "", /^data:image\/webp;base64,/)
  const savedMeta = await sharp(path.join(imagesDir, result.url.slice("/post-images/".length))).metadata()
  assert.equal(savedMeta.format, "webp")
  assert.equal(savedMeta.exif, undefined)
})

test("L4: feed-html-ast frozen processor isolates per-call normalizedSite and prepared state", () => {
  const htmlA = renderPlainMarkdownChunkToFeedHtml(
    "> [!TIP] 팁\n> 본문 [[sample-slug|샘플]] [이동](/about) [차단](javascript:alert(1))",
    "https://alpha.example"
  )
  const htmlB = renderPlainMarkdownChunkToFeedHtml(
    "링크 [[other-slug|다른 글]] 및 [홈](/)",
    "https://beta.example"
  )

  assert.match(htmlA, /<aside data-callout="tip">/)
  assert.match(htmlA, /https:\/\/alpha\.example\/posts\/sample-slug/)
  assert.match(htmlA, /https:\/\/alpha\.example\/about/)
  assert.doesNotMatch(htmlA, /javascript:/)

  assert.match(htmlB, /https:\/\/beta\.example\/posts\/other-slug/)
  assert.match(htmlB, /https:\/\/beta\.example\//)
  assert.doesNotMatch(htmlB, /alpha\.example/)
})

test("DX-3: loadLocalEnvFiles applies .env.local > .env while preserving existing process.env", (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "env-load-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  fs.writeFileSync(
    path.join(tmp, ".env"),
    'NOTION_TOKEN=from-dotenv\nONLY_DOTENV="quoted value"\nexport EXPORTED_KEY=yes # comment\n',
    "utf8"
  )
  fs.writeFileSync(
    path.join(tmp, ".env.local"),
    "NOTION_TOKEN=from-local\nLOCAL_ONLY='single quoted'\n",
    "utf8"
  )

  /** @type {Record<string, string | undefined>} */
  const env = { NOTION_TOKEN: "from-shell" }
  const loaded = loadLocalEnvFiles(tmp, env)
  assert.equal(loaded.length, 2)
  assert.equal(env.NOTION_TOKEN, "from-shell")
  assert.equal(env.ONLY_DOTENV, "quoted value")
  assert.equal(env.LOCAL_ONLY, "single quoted")
  assert.equal(env.EXPORTED_KEY, "yes")

  /** @type {Record<string, string | undefined>} */
  const env2 = {}
  loadLocalEnvFiles(tmp, env2)
  assert.equal(env2.NOTION_TOKEN, "from-local")
})

test("SYNC-1: custom postsDir/profilePath without explicit cachePath does not write to default repo cache", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "sync-no-default-cache-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const postsDir = path.join(tmp, "posts")
  const imagesDir = path.join(tmp, "images")
  const mediaDir = path.join(tmp, "media")
  const profilePath = path.join(tmp, "profile.json")
  const defaultCachePath = path.join(REPO_ROOT, ".cache", "notion-sync", "cache.json")
  const existedBefore = fs.existsSync(defaultCachePath)
  const beforeContent = existedBefore ? fs.readFileSync(defaultCachePath, "utf8") : null

  const mockNotion = {
    dataSources: {
      query: async () => ({
        results: [
          {
            object: "page",
            id: "cccccccc-cccc-cccc-cccc-cccccccccccc",
            created_time: "2026-12-01T00:00:00.000Z",
            last_edited_time: "2026-12-01T00:00:00.000Z",
            properties: {
              Title: { type: "title", title: rt("Isolated Post") },
              Slug: { type: "rich_text", rich_text: rt("isolated-post") },
            },
          },
        ],
        has_more: false,
        next_cursor: null,
      }),
    },
    blocks: {
      children: {
        list: async () => ({ results: [paragraph("isolated")], has_more: false }),
      },
    },
  }

  const r1 = await syncNotionPosts({
    notionClient: mockNotion,
    dataSourceId: "ds-isolated",
    profilePageId: "",
    postsDir,
    profilePath,
    publicImagesDir: imagesDir,
    publicMediaDir: mediaDir,
    minIntervalMs: 0,
    unfurlBookmarks: false,
  })
  const r2 = await syncNotionPosts({
    notionClient: mockNotion,
    dataSourceId: "ds-isolated",
    profilePageId: "",
    postsDir,
    profilePath,
    publicImagesDir: imagesDir,
    publicMediaDir: mediaDir,
    minIntervalMs: 0,
    unfurlBookmarks: false,
  })

  assert.deepEqual(r1, { synced: 1, skipped: false })
  assert.deepEqual(r2, { synced: 1, skipped: false })
  assert.equal(fs.existsSync(defaultCachePath), existedBefore)
  if (existedBefore) {
    assert.equal(fs.readFileSync(defaultCachePath, "utf8"), beforeContent)
  }
})
