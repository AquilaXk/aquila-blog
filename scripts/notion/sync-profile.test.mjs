import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import net from "node:net"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import sharp from "sharp"
import {
  formatBookmarkMetadataComment,
  parseHtmlBookmarkMetadata,
  stripHtmlCommentEnders,
} from "./bookmark-unfurl.mjs"
import { readBoundedRegularFileBuffer } from "./image-lqip.mjs"
import { escapeTableCell, notionBlocksToMarkdown } from "./notion-blocks-to-markdown.mjs"
import { normalizeLinkIcon } from "./profile-link-policy.mjs"
import { uploadLocalThumbnail } from "./seed-from-snapshot.mjs"
import { parseNotionProfilePage, syncNotionProfile } from "./sync-profile.mjs"
import {
  downloadImageToStaticDir,
  downloadMediaToStaticDir,
  syncNotionPosts,
} from "./sync-posts.mjs"

const REPO_ROOT = path.resolve(import.meta.dirname, "../..")

const rt = (text, href = null) => [
  {
    type: "text",
    plain_text: text,
    href,
    text: { content: text, link: href ? { url: href } : null },
  },
]

const h2 = (text) => ({ id: `h2-${text}`, type: "heading_2", has_children: false, heading_2: { rich_text: rt(text) } })
const h3 = (text) => ({ id: `h3-${text}`, type: "heading_3", has_children: false, heading_3: { rich_text: rt(text) } })
const p = (text, href = null) => ({
  id: `p-${text.slice(0, 8)}`,
  type: "paragraph",
  has_children: false,
  paragraph: { rich_text: rt(text, href) },
})
const bullet = (text, href = null) => ({
  id: `b-${text.slice(0, 8)}`,
  type: "bulleted_list_item",
  has_children: false,
  bulleted_list_item: { rich_text: rt(text, href) },
})
const callout = (text) => ({
  id: "callout-note",
  type: "callout",
  has_children: false,
  callout: { rich_text: rt(text), icon: { type: "emoji", emoji: "💡" } },
})
const divider = () => ({ id: "div", type: "divider", has_children: false, divider: {} })
const imageBlock = (url, kind = "external") => ({
  id: "img-block",
  type: "image",
  has_children: false,
  image: kind === "file" ? { type: "file", file: { url } } : { type: "external", external: { url } },
})
const table = (rows) => ({
  id: "tbl",
  type: "table",
  has_children: true,
  table: { table_width: rows[0]?.length || 2, has_column_header: true, has_row_header: false },
  children: rows.map((cells, idx) => ({
    id: `row-${idx}`,
    type: "table_row",
    has_children: false,
    table_row: {
      cells: cells.map((cell) => (Array.isArray(cell) ? cell : rt(String(cell ?? "")))),
    },
  })),
})

const buildCanonicalNotionProfileBlocks = (profile) => [
  callout("이 페이지를 수정하면 배포 시 content/profile.json으로 자동 반영됩니다."),
  h2("프로필 이미지"),
  callout("이 섹션에 이미지를 올리거나 페이지 아이콘을 설정하면 프로필 사진으로 반영됩니다."),
  h2("기본 정보"),
  table([
    ["항목", "값"],
    ["사용자명", profile.username],
    ["이름", profile.name],
    ["닉네임", profile.nickname],
    ["프로필 직무", profile.profileRole],
    ["소개 직무", profile.aboutRole],
    ["소개 헤드라인", profile.aboutHeadline],
    ["블로그 제목", profile.blogTitle],
    ["홈 소개 제목", profile.homeIntroTitle],
    ["홈 소개 설명", profile.homeIntroDescription],
    ["프로젝트 섹션 제목", profile.aboutProjectSectionTitle],
    ["프로필 이미지", profile.profileImageUrl],
  ]),
  h2("프로필 소개"),
  ...profile.profileBio.split("\n").map((line) => p(line)),
  h2("소개 본문"),
  ...profile.aboutBio.split("\n").map((line) => p(line)),
  h2("이력"),
  ...profile.aboutSections[0].items.map((item) => bullet(item)),
  h2("프로젝트"),
  table([
    ["이름", "역할", "요약", "링크", "링크 라벨"],
    ...profile.aboutProjects.map((proj) => [
      proj.name,
      proj.role,
      proj.summary,
      proj.href ? rt(proj.href, proj.href) : rt(""),
      proj.linkLabel,
    ]),
  ]),
  h2("서비스 링크"),
  table([
    ["아이콘", "이름", "URL"],
    ...profile.serviceLinks.map((link) => [link.icon, link.label, rt(link.href, link.href)]),
  ]),
  h2("연락처 링크"),
  table([
    ["아이콘", "이름", "URL"],
    ...profile.contactLinks.map((link) => [link.icon, link.label, rt(link.href, link.href)]),
  ]),
]

test("parseNotionProfilePage losslessly reproduces every field of committed content/profile.json", () => {
  const committed = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "content", "profile.json"), "utf8"))
  const blocks = buildCanonicalNotionProfileBlocks(committed)
  const page = {
    id: "11111111-1111-1111-1111-111111111111",
    last_edited_time: committed.modifiedAt,
    icon: { type: "emoji", emoji: "👤" },
    cover: null,
  }

  const { profile, explicitImageUrl, recognizedSectionCount } = parseNotionProfilePage({
    page,
    blocks,
    existingProfile: { ...committed, aboutHeadline: "should-be-cleared" },
  })

  assert.equal(recognizedSectionCount, 8)
  assert.equal(explicitImageUrl, committed.profileImageUrl)
  assert.equal(profile.username, committed.username)
  assert.equal(profile.name, committed.name)
  assert.equal(profile.nickname, committed.nickname)
  assert.equal(profile.modifiedAt, committed.modifiedAt)
  assert.equal(profile.profileImageUrl, committed.profileImageUrl)
  assert.equal(profile.profileRole, committed.profileRole)
  assert.equal(profile.profileBio, committed.profileBio)
  assert.equal(profile.aboutHeadline, "")
  assert.equal(profile.aboutRole, committed.aboutRole)
  assert.equal(
    profile.aboutBio,
    committed.aboutBio
      .split("\n")
      .map((line) => line.trim())
      .join("\n")
  )
  assert.equal(profile.aboutSections.length, 1)
  assert.equal(profile.aboutSections[0].title, "이력")
  assert.deepEqual(profile.aboutSections[0].items, committed.aboutSections[0].items)
  assert.equal(profile.aboutSections[0].dividerBefore, false)
  assert.equal(profile.aboutProjectSectionTitle, committed.aboutProjectSectionTitle)
  assert.deepEqual(profile.aboutProjects, committed.aboutProjects)
  assert.equal(profile.blogTitle, committed.blogTitle)
  assert.equal(profile.homeIntroTitle, committed.homeIntroTitle)
  assert.equal(profile.homeIntroDescription, committed.homeIntroDescription)
  assert.equal(profile.blogDesign, "legacy")
  assert.equal(profile.legacyBlogScheme, "light")
  assert.deepEqual(profile.serviceLinks, committed.serviceLinks)
  assert.deepEqual(profile.contactLinks, committed.contactLinks)
})

test("parseNotionProfilePage respects image precedence, dividerBefore, heading_3 projects, and blocks unsafe link protocols", () => {
  const blocks = [
    h2("프로필 이미지"),
    imageBlock("https://cdn.example.com/body-avatar.png", "external"),
    h2("기본 정보"),
    bullet("닉네임: aquila-next"),
    bullet("프로필 이미지: /post-images/basic.jpg"),
    h2("이력"),
    bullet("SQLD [2026.03.27]"),
    divider(),
    h2("활동"),
    bullet("오픈소스 기여"),
    h2("프로젝트"),
    h3("safe-project"),
    bullet("역할: Backend"),
    bullet("요약: 안전한 프로젝트"),
    bullet("링크: https://github.com/AquilaXk/safe"),
    h3("xss-project"),
    bullet("역할: Security"),
    bullet("링크: javascript:alert(1)"),
    h2("서비스 링크"),
    bullet("service | 정상 | https://example.com/app"),
    bullet("service | 악성 | javascript:alert(1)"),
    h2("연락처 링크"),
    bullet("Email: aquila@aquilaxk.site"),
    bullet("전화: +82 10-1234-5678"),
    bullet("악성: data:text/html,<script>alert(1)</script>"),
  ]

  const { profile, explicitImageUrl } = parseNotionProfilePage({
    page: {
      last_edited_time: "2026-12-07T00:00:00.000Z",
      icon: { type: "external", external: { url: "https://cdn.example.com/icon.png" } },
      cover: { type: "external", external: { url: "https://cdn.example.com/cover.png" } },
    },
    blocks,
  })

  // Body image block takes precedence over icon, cover, and basic info.
  assert.equal(explicitImageUrl, "https://cdn.example.com/body-avatar.png")
  assert.equal(profile.nickname, "aquila-next")
  assert.equal(profile.aboutSections.length, 2)
  assert.equal(profile.aboutSections[0].dividerBefore, false)
  assert.equal(profile.aboutSections[1].title, "활동")
  assert.equal(profile.aboutSections[1].dividerBefore, true)
  assert.equal(profile.aboutProjects.length, 2)
  assert.equal(profile.aboutProjects[0].href, "https://github.com/AquilaXk/safe")
  assert.equal(profile.aboutProjects[0].linkLabel, "링크 보기")
  assert.equal(profile.aboutProjects[1].href, "")
  assert.equal(profile.aboutProjects[1].linkLabel, "")
  assert.deepEqual(profile.serviceLinks, [
    { icon: "service", label: "정상", href: "https://example.com/app" },
  ])
  assert.deepEqual(profile.contactLinks, [
    { icon: "mail", label: "Email", href: "mailto:aquila@aquilaxk.site" },
    { icon: "phone", label: "전화", href: "tel:+8210-1234-5678" },
  ])

  // Without body image block, page.icon (file/external) wins over page.cover.
  const iconFallback = parseNotionProfilePage({
    page: {
      icon: { type: "file", file: { url: "https://cdn.example.com/icon-file.png" } },
      cover: { type: "external", external: { url: "https://cdn.example.com/cover.png" } },
    },
    blocks: [h2("기본 정보"), bullet("닉네임: aquila")],
  })
  assert.equal(iconFallback.explicitImageUrl, "https://cdn.example.com/icon-file.png")

  // With emoji icon, page.cover wins over basic info.
  const coverFallback = parseNotionProfilePage({
    page: {
      icon: { type: "emoji", emoji: "👤" },
      cover: { type: "external", external: { url: "https://cdn.example.com/cover.png" } },
    },
    blocks: [h2("기본 정보"), bullet("프로필 이미지: /post-images/basic.jpg")],
  })
  assert.equal(coverFallback.explicitImageUrl, "https://cdn.example.com/cover.png")
})

test("syncNotionProfile preserves existing content/profile.json when token, profilePageId, page state, or content is missing", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "profile-preserve-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const profilePath = path.join(tmp, "profile.json")
  const original = `${JSON.stringify({ username: "aquila", nickname: "keep-me", profileImageUrl: "/avatar.png" }, null, 2)}\n`
  fs.writeFileSync(profilePath, original, "utf8")

  const noPageId = await syncNotionProfile({ token: "secret", profilePageId: "", profilePath })
  assert.deepEqual(noPageId, { synced: false, skipped: true, reason: "no_profile_page_id" })

  const noToken = await syncNotionProfile({ token: "", profilePageId: "11111111-1111-1111-1111-111111111111", profilePath })
  assert.deepEqual(noToken, { synced: false, skipped: true, reason: "no_token" })

  const archived = await syncNotionProfile({
    profilePageId: "11111111-1111-1111-1111-111111111111",
    profilePath,
    notionClient: {
      pages: { retrieve: async () => ({ id: "11111111-1111-1111-1111-111111111111", archived: true }) },
    },
  })
  assert.deepEqual(archived, { synced: false, skipped: true, reason: "archived" })

  const empty = await syncNotionProfile({
    profilePageId: "11111111-1111-1111-1111-111111111111",
    profilePath,
    cachePath: path.join(tmp, "cache.json"),
    notionClient: {
      pages: {
        retrieve: async () => ({
          id: "11111111-1111-1111-1111-111111111111",
          last_edited_time: "2026-12-07T00:00:00.000Z",
          archived: false,
        }),
      },
    },
    fetchBlocks: async () => [callout("편집 가이드만 존재")],
  })
  assert.deepEqual(empty, { synced: false, skipped: true, reason: "empty" })
  assert.equal(fs.readFileSync(profilePath, "utf8"), original)
})

test("syncNotionProfile downloads, resizes <=800px WebP, strips EXIF, caches hits, and fails closed on SSRF or path traversal", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "profile-img-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const profilePath = path.join(tmp, "profile.json")
  const imagesDir = path.join(tmp, "post-images")
  const cachePath = path.join(tmp, ".cache", "notion-sync", "cache.json")

  // 1200x1200 PNG with synthetic EXIF tag to verify resizing <=800px, WebP conversion, and EXIF stripping.
  const largeExifJpg = await sharp({
    create: { width: 1200, height: 1200, channels: 3, background: { r: 30, g: 90, b: 180 } },
  })
    .withMetadata({ exif: { IFD0: { Make: "SecretCamera" } } })
    .jpeg()
    .toBuffer()

  let blockFetches = 0
  const pageId = "22222222-2222-2222-2222-222222222222"
  const mockNotion = {
    pages: {
      retrieve: async () => ({
        id: pageId,
        last_edited_time: "2026-12-07T01:00:00.000Z",
        icon: { type: "file", file: { url: "https://cdn.example.com/avatar.jpg" } },
      }),
    },
  }

  const r1 = await syncNotionProfile({
    profilePageId: pageId,
    profilePath,
    publicImagesDir: imagesDir,
    cachePath,
    notionClient: mockNotion,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async (url) => {
      assert.equal(String(url), "https://cdn.example.com/avatar.jpg")
      return new Response(largeExifJpg, { status: 200, headers: { "content-type": "image/jpeg" } })
    },
    fetchBlocks: async () => {
      blockFetches += 1
      return [h2("기본 정보"), table([["항목", "값"], ["닉네임", "aquila-v2"]])]
    },
  })

  assert.equal(r1.synced, true)
  assert.equal(r1.cacheHit, false)
  assert.equal(blockFetches, 1)
  assert.match(r1.profile.profileImageUrl, /^\/post-images\/notion-[a-f0-9]{16}\.webp$/)

  const savedFile = path.join(imagesDir, r1.profile.profileImageUrl.slice("/post-images/".length))
  const savedMeta = await sharp(savedFile).metadata()
  assert.equal(savedMeta.format, "webp")
  assert.equal(savedMeta.width, 800)
  assert.equal(savedMeta.height, 800)
  assert.equal(savedMeta.exif, undefined)

  // Second run with same last_edited_time hits incremental cache and avoids block fetches.
  const r2 = await syncNotionProfile({
    profilePageId: pageId,
    profilePath,
    publicImagesDir: imagesDir,
    cachePath,
    notionClient: mockNotion,
    fetchBlocks: async () => {
      blockFetches += 1
      return []
    },
  })
  assert.equal(r2.synced, true)
  assert.equal(r2.cacheHit, true)
  assert.equal(blockFetches, 1)

  // Deleting profile.json and re-running restores it atomically from cache with zero leftover temp files.
  fs.unlinkSync(profilePath)
  const r3 = await syncNotionProfile({
    profilePageId: pageId,
    profilePath,
    publicImagesDir: imagesDir,
    cachePath,
    notionClient: mockNotion,
    fetchBlocks: async () => {
      blockFetches += 1
      return []
    },
  })
  assert.equal(r3.synced, true)
  assert.equal(r3.cacheHit, true)
  assert.equal(blockFetches, 1)
  assert.equal(JSON.parse(fs.readFileSync(profilePath, "utf8")).nickname, "aquila-v2")
  assert.deepEqual(
    fs.readdirSync(path.dirname(profilePath)).filter((name) => name.endsWith(".tmp")),
    []
  )

  // Fail-Closed: SSRF private IP blocked.
  await assert.rejects(
    syncNotionProfile({
      profilePageId: "33333333-3333-3333-3333-333333333333",
      profilePath,
      publicImagesDir: imagesDir,
      cachePath: "",
      notionClient: {
        pages: {
          retrieve: async () => ({
            id: "33333333-3333-3333-3333-333333333333",
            last_edited_time: "2026-12-07T02:00:00.000Z",
            icon: { type: "external", external: { url: "http://127.0.0.1/secret.png" } },
          }),
        },
      },
      fetchBlocks: async () => [h2("기본 정보"), bullet("닉네임: evil")],
    }),
    /Refused to download image from forbidden host/i
  )

  // Fail-Closed: DNS rebinding to private IPv4 (10.0.0.1) blocked.
  await assert.rejects(
    syncNotionProfile({
      profilePageId: "33333333-3333-3333-3333-333333333334",
      profilePath,
      publicImagesDir: imagesDir,
      cachePath: "",
      dnsLookup: async () => [{ address: "10.0.0.1", family: 4 }],
      notionClient: {
        pages: {
          retrieve: async () => ({
            id: "33333333-3333-3333-3333-333333333334",
            last_edited_time: "2026-12-07T02:00:00.000Z",
            icon: { type: "external", external: { url: "https://evil.example.com/rebind.png" } },
          }),
        },
      },
      fetchBlocks: async () => [h2("기본 정보"), bullet("닉네임: evil")],
    }),
    /private resolved IP/i
  )

  // Fail-Closed: corrupt/non-image payload rejected by sharp before disk write.
  const filesBeforeCorrupt = fs.readdirSync(imagesDir).sort()
  await assert.rejects(
    syncNotionProfile({
      profilePageId: "33333333-3333-3333-3333-333333333335",
      profilePath,
      publicImagesDir: imagesDir,
      cachePath: "",
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchImpl: async () =>
        new Response(Buffer.from("not-an-image-payload"), {
          status: 200,
          headers: { "content-type": "image/png" },
        }),
      notionClient: {
        pages: {
          retrieve: async () => ({
            id: "33333333-3333-3333-3333-333333333335",
            last_edited_time: "2026-12-07T02:00:00.000Z",
            icon: { type: "external", external: { url: "https://cdn.example.com/corrupt.png" } },
          }),
        },
      },
      fetchBlocks: async () => [h2("기본 정보"), bullet("닉네임: evil")],
    }),
    /invalid or oversized image/i
  )
  assert.deepEqual(fs.readdirSync(imagesDir).sort(), filesBeforeCorrupt)

  // Fail-Closed: local path traversal blocked.
  await assert.rejects(
    syncNotionProfile({
      profilePageId: "44444444-4444-4444-4444-444444444444",
      profilePath,
      publicImagesDir: imagesDir,
      cachePath: "",
      notionClient: {
        pages: {
          retrieve: async () => ({
            id: "44444444-4444-4444-4444-444444444444",
            last_edited_time: "2026-12-07T02:00:00.000Z",
          }),
        },
      },
      fetchBlocks: async () => [h2("기본 정보"), bullet("프로필 이미지: /post-images/../../etc/passwd")],
    }),
    /Refused unsafe local static profile image path/i
  )

  // Fail-Closed: missing local /post-images/ file blocked.
  await assert.rejects(
    syncNotionProfile({
      profilePageId: "55555555-5555-5555-5555-555555555555",
      profilePath,
      publicImagesDir: imagesDir,
      cachePath: "",
      notionClient: {
        pages: {
          retrieve: async () => ({
            id: "55555555-5555-5555-5555-555555555555",
            last_edited_time: "2026-12-07T02:00:00.000Z",
          }),
        },
      },
      fetchBlocks: async () => [h2("기본 정보"), bullet("프로필 이미지: /post-images/missing-file.jpg")],
    }),
    /Refused missing local profile image/i
  )
})

test("syncNotionPosts syncs profile before posts and protects profile image from orphan pruning", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "profile-posts-orphan-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const postsDir = path.join(tmp, "posts")
  const imagesDir = path.join(tmp, "post-images")
  const mediaDir = path.join(tmp, "post-media")
  const cachePath = path.join(tmp, ".cache", "notion-sync", "cache.json")
  const profilePath = path.join(tmp, "profile.json")
  fs.mkdirSync(imagesDir, { recursive: true })

  // Seed a real orphan image that MUST be pruned, plus a cached post that does NOT reference the new avatar.
  fs.writeFileSync(path.join(imagesDir, "stale-orphan.webp"), "orphan")
  const avatarPng = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 10, g: 120, b: 90 } },
  })
    .png()
    .toBuffer()

  const profilePageId = "66666666-6666-6666-6666-666666666666"
  const postPageId = "77777777-7777-7777-7777-777777777777"

  const mockNotion = {
    pages: {
      retrieve: async ({ page_id }) => {
        assert.equal(page_id, profilePageId)
        return {
          id: profilePageId,
          last_edited_time: "2026-12-07T03:00:00.000Z",
          icon: { type: "file", file: { url: "https://cdn.example.com/new-avatar.png" } },
        }
      },
    },
    dataSources: {
      query: async () => ({
        results: [
          {
            object: "page",
            id: postPageId,
            created_time: "2026-12-01T00:00:00.000Z",
            last_edited_time: "2026-12-01T00:00:00.000Z",
            properties: {
              Title: { type: "title", title: rt("Profile Integrated Post") },
              Slug: { type: "rich_text", rich_text: rt("profile-integrated-post") },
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
              results: [
                h2("기본 정보"),
                bullet("닉네임: aquila-synced"),
                bullet("블로그 제목: AquilaLog"),
              ],
              has_more: false,
              next_cursor: null,
            }
          }
          return {
            results: [p("Post body")],
            has_more: false,
            next_cursor: null,
          }
        },
      },
    },
  }

  const r1 = await syncNotionPosts({
    notionClient: mockNotion,
    dataSourceId: "ds-profile-test",
    profilePageId,
    postsDir,
    profilePath,
    publicImagesDir: imagesDir,
    publicMediaDir: mediaDir,
    cachePath,
    minIntervalMs: 0,
    unfurlBookmarks: false,
    pruneOrphanImages: true,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response(avatarPng, { status: 200, headers: { "content-type": "image/png" } }),
  })

  assert.equal(r1.synced, 1)
  assert.equal(r1.profileSynced, true)
  const syncedProfile = JSON.parse(fs.readFileSync(profilePath, "utf8"))
  assert.equal(syncedProfile.nickname, "aquila-synced")
  assert.match(syncedProfile.profileImageUrl, /^\/post-images\/notion-[a-f0-9]{16}\.webp$/)

  const avatarFilename = syncedProfile.profileImageUrl.slice("/post-images/".length)
  assert.equal(fs.existsSync(path.join(imagesDir, avatarFilename)), true)
  assert.equal(fs.existsSync(path.join(imagesDir, "stale-orphan.webp")), false)

  // Post frontmatter picked up the freshly synced author name & profile image.
  const postRaw = fs.readFileSync(path.join(postsDir, "profile-integrated-post.md"), "utf8")
  assert.match(postRaw, /"authorName": "aquila-synced"/)
  assert.ok(postRaw.includes(`"authorProfileImgUrl": "${syncedProfile.profileImageUrl}"`))

  // When profile avatar and nickname change while post stays cache-hit,
  // cached post frontmatter updates in memory (zero extra post block fetches),
  // orphan pruning keeps the new v2 avatar and removes the superseded v1 avatar.
  const avatarPng2 = await sharp({
    create: { width: 16, height: 16, channels: 3, background: { r: 220, g: 50, b: 40 } },
  })
    .png()
    .toBuffer()

  mockNotion.pages.retrieve = async () => ({
    id: profilePageId,
    last_edited_time: "2026-12-07T04:00:00.000Z",
    icon: { type: "file", file: { url: "https://cdn.example.com/new-avatar-v2.png" } },
  })
  const origList = mockNotion.blocks.children.list
  let postBlockFetchesOnRun2 = 0
  mockNotion.blocks.children.list = async ({ block_id }) => {
    if (block_id === profilePageId) {
      return {
        results: [
          h2("기본 정보"),
          bullet("닉네임: aquila-synced-v2"),
          bullet("블로그 제목: AquilaLog"),
        ],
        has_more: false,
        next_cursor: null,
      }
    }
    postBlockFetchesOnRun2 += 1
    return origList({ block_id })
  }

  const r2 = await syncNotionPosts({
    notionClient: mockNotion,
    dataSourceId: "ds-profile-test",
    profilePageId,
    postsDir,
    profilePath,
    publicImagesDir: imagesDir,
    publicMediaDir: mediaDir,
    cachePath,
    minIntervalMs: 0,
    unfurlBookmarks: false,
    pruneOrphanImages: true,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response(avatarPng2, { status: 200, headers: { "content-type": "image/png" } }),
  })

  assert.equal(r2.synced, 1)
  assert.equal(r2.cacheHits, 1)
  assert.equal(r2.profileSynced, true)
  assert.equal(postBlockFetchesOnRun2, 0)
  const syncedProfile2 = JSON.parse(fs.readFileSync(profilePath, "utf8"))
  assert.equal(syncedProfile2.nickname, "aquila-synced-v2")
  assert.notEqual(syncedProfile2.profileImageUrl, syncedProfile.profileImageUrl)
  const avatarFilename2 = syncedProfile2.profileImageUrl.slice("/post-images/".length)
  assert.equal(fs.existsSync(path.join(imagesDir, avatarFilename2)), true)
  assert.equal(fs.existsSync(path.join(imagesDir, avatarFilename)), false)

  const postRaw2 = fs.readFileSync(path.join(postsDir, "profile-integrated-post.md"), "utf8")
  assert.match(postRaw2, /"authorName": "aquila-synced-v2"/)
  assert.ok(postRaw2.includes(`"authorProfileImgUrl": "${syncedProfile2.profileImageUrl}"`))
})

test("parseNotionProfilePage handles toggleable headings, columns, synced_blocks, auto-linked bullets, bare URLs, empty cells, and Shift+Enter bios", () => {
  const blocks = [
    {
      id: "col-list",
      type: "column_list",
      has_children: true,
      children: [
        {
          id: "col-1",
          type: "column",
          has_children: true,
          children: [imageBlock("https://cdn.example.com/col-avatar.png", "external")],
        },
        {
          id: "col-2",
          type: "column",
          has_children: true,
          children: [
            {
              id: "h2-basic-toggle",
              type: "heading_2",
              has_children: true,
              heading_2: { is_toggleable: true, rich_text: rt("기본 정보") },
              children: [
                table([
                  ["항목", "값"],
                  ["닉네임", "aquila-column"],
                  ["소개 헤드라인", []],
                  ["프로젝트 섹션 제목", []],
                ]),
              ],
            },
          ],
        },
      ],
    },
    h2("프로필 소개"),
    p("첫째 줄\n둘째 줄"),
    h2("프로젝트"),
    table([
      ["이름", "링크", "링크 라벨"],
      [
        "slash-norm",
        [{ type: "text", plain_text: "https://example.com", href: "https://example.com/" }],
        [],
      ],
    ]),
    {
      id: "sync-links",
      type: "synced_block",
      has_children: true,
      children: [
        h2("연락처 링크"),
        {
          id: "b-autolink",
          type: "bulleted_list_item",
          has_children: false,
          bulleted_list_item: {
            rich_text: [
              { type: "text", plain_text: "GitHub: ", href: null, text: { content: "GitHub: ", link: null } },
              {
                type: "text",
                plain_text: "https://github.com/AquilaXk",
                href: "https://github.com/AquilaXk",
                text: { content: "https://github.com/AquilaXk", link: { url: "https://github.com/AquilaXk" } },
              },
            ],
          },
        },
        bullet("https://github.com/AquilaXk"),
        bullet("mailto:aquila@aquilaxk.site"),
      ],
    },
  ]

  const { profile, explicitImageUrl } = parseNotionProfilePage({
    page: { last_edited_time: "2026-12-07T05:00:00.000Z" },
    blocks,
    existingProfile: { aboutHeadline: "old-headline" },
  })

  assert.equal(explicitImageUrl, "https://cdn.example.com/col-avatar.png")
  assert.equal(profile.nickname, "aquila-column")
  assert.equal(profile.aboutHeadline, "")
  assert.equal(profile.aboutProjectSectionTitle, "프로젝트")
  assert.equal(profile.profileBio, "첫째 줄\n둘째 줄")
  assert.deepEqual(profile.aboutProjects, [
    {
      id: "project-1",
      name: "slash-norm",
      summary: "",
      role: "",
      href: "https://example.com/",
      linkLabel: "링크 보기",
    },
  ])
  assert.deepEqual(profile.contactLinks, [
    { icon: "github", label: "GitHub", href: "https://github.com/AquilaXk" },
  ])
})

test("syncNotionProfile fails closed on local symlinks, directories, and corrupt non-image files under /post-images/", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "profile-local-failclosed-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const imagesDir = path.join(tmp, "post-images")
  const profilePath = path.join(tmp, "profile.json")
  fs.mkdirSync(imagesDir, { recursive: true })
  fs.mkdirSync(path.join(imagesDir, "nested-dir"))
  const outsideSecret = path.join(tmp, "secret.txt")
  fs.writeFileSync(outsideSecret, "TOP_SECRET", "utf8")
  fs.symlinkSync(outsideSecret, path.join(imagesDir, "symlink.jpg"))
  fs.writeFileSync(path.join(imagesDir, "corrupt.jpg"), "<html>not an image</html>", "utf8")
  const original = `${JSON.stringify({ username: "aquila", profileImageUrl: "/avatar.png" }, null, 2)}\n`
  fs.writeFileSync(profilePath, original, "utf8")

  const makeOpts = (localUrl) => ({
    profilePageId: "88888888-8888-8888-8888-888888888888",
    profilePath,
    publicImagesDir: imagesDir,
    cachePath: "",
    notionClient: {
      pages: {
        retrieve: async () => ({
          id: "88888888-8888-8888-8888-888888888888",
          last_edited_time: "2026-12-07T06:00:00.000Z",
        }),
      },
    },
    fetchBlocks: async () => [h2("기본 정보"), bullet(`프로필 이미지: ${localUrl}`)],
  })

  await assert.rejects(syncNotionProfile(makeOpts("/post-images/symlink.jpg")), /non-regular local profile image/i)
  await assert.rejects(syncNotionProfile(makeOpts("/post-images/nested-dir")), /non-regular local profile image/i)
  await assert.rejects(syncNotionProfile(makeOpts("/post-images/corrupt.jpg")), /invalid or oversized local profile image/i)
  assert.equal(fs.readFileSync(profilePath, "utf8"), original)
})

test("parseNotionProfilePage inherits aboutRole from profileRole when unset and resets subPendingDivider on content", () => {
  const { profile: inherited } = parseNotionProfilePage({
    page: { last_edited_time: "2026-12-07T07:00:00.000Z" },
    blocks: [
      h2("기본 정보"),
      bullet("직무: Staff Backend Engineer"),
      h2("소개 섹션"),
      divider(),
      p("섹션 안내 문구"),
      h3("이력"),
      divider(),
      bullet("첫 항목"),
      h3("자격"),
      bullet("둘째 항목"),
    ],
    existingProfile: {
      profileRole: "Backend Developer",
      aboutRole: "Backend Developer",
    },
  })
  assert.equal(inherited.profileRole, "Staff Backend Engineer")
  assert.equal(inherited.aboutRole, "Staff Backend Engineer")
  assert.equal(inherited.aboutSections.length, 2)
  assert.equal(inherited.aboutSections[0].dividerBefore, false)
  assert.equal(inherited.aboutSections[1].dividerBefore, false)

  const { profile: preservedCustom } = parseNotionProfilePage({
    page: { last_edited_time: "2026-12-07T07:00:00.000Z" },
    blocks: [h2("기본 정보"), bullet("직무: Backend Lead")],
    existingProfile: {
      profileRole: "Backend Developer",
      aboutRole: "Distributed Systems Architect",
    },
  })
  assert.equal(preservedCustom.profileRole, "Backend Lead")
  assert.equal(preservedCustom.aboutRole, "Distributed Systems Architect")
})

test("deploy-pages.yml wires NOTION_PROFILE_PAGE_ID and ci.yml executes sync-profile.test.mjs via yarn test:scripts", () => {
  const deployWorkflow = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/deploy-pages.yml"), "utf8")
  assert.match(deployWorkflow, /NOTION_PROFILE_PAGE_ID:\s*\$\{\{\s*vars\.NOTION_PROFILE_PAGE_ID\s*\}\}/)
  const ciWorkflow = fs.readFileSync(path.join(REPO_ROOT, ".github/workflows/ci.yml"), "utf8")
  assert.match(ciWorkflow, /\byarn test:scripts\b/)
  const pkg = JSON.parse(fs.readFileSync(path.join(REPO_ROOT, "package.json"), "utf8"))
  assert.match(pkg.scripts["test:scripts"], /scripts\/notion\/sync-profile\.test\.mjs/)
})

test("normalizeLinkIcon checks exact domain suffixes instead of arbitrary URL substrings", () => {
  assert.equal(normalizeLinkIcon("", "contact", "Code", "https://github.com/AquilaXk"), "github")
  assert.equal(normalizeLinkIcon("", "contact", "FQDN", "https://github.com./AquilaXk"), "github")
  assert.equal(normalizeLinkIcon("", "contact", "Gist", "https://gist.github.com/AquilaXk"), "github")
  assert.equal(normalizeLinkIcon("", "contact", "Profile", "https://www.linkedin.com/in/aquila"), "linkedin")
  assert.equal(normalizeLinkIcon("", "contact", "Photo", "https://instagram.com/aquila"), "instagram")
  assert.equal(normalizeLinkIcon("", "contact", "Contact", "mailto:a@example.com"), "mail")
  assert.equal(normalizeLinkIcon("", "contact", "Contact", "tel:+821012345678"), "phone")

  assert.equal(normalizeLinkIcon("", "contact", "Files", "ftp://github.com/archive.tgz"), "message")
  assert.equal(normalizeLinkIcon("", "contact", "Website", "https://evil.com/github.com"), "message")
  assert.equal(normalizeLinkIcon("", "contact", "Website", "https://evilgithub.com/profile"), "message")
  assert.equal(normalizeLinkIcon("", "contact", "Website", "https://evil.com/?next=linkedin.com"), "message")
  assert.equal(normalizeLinkIcon("", "contact", "Website", "https://evil.com/instagram.com"), "message")
})

test("readBoundedRegularFileBuffer enforces single-FD O_NOFOLLOW, non-blocking FIFO/socket rejection, and byte cap", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "bounded-read-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))

  const regular = path.join(tmp, "ok.bin")
  fs.writeFileSync(regular, Buffer.from("hello-world"))
  const ok = readBoundedRegularFileBuffer(regular, 64)
  assert.equal(ok.status, "ok")
  assert.equal(ok.buffer.toString("utf8"), "hello-world")

  assert.deepEqual(readBoundedRegularFileBuffer(path.join(tmp, "missing.bin"), 64), { status: "missing" })

  const empty = path.join(tmp, "empty.bin")
  fs.writeFileSync(empty, Buffer.alloc(0))
  assert.deepEqual(readBoundedRegularFileBuffer(empty, 64), { status: "invalid" })
  assert.deepEqual(readBoundedRegularFileBuffer(regular, 4), { status: "invalid" })
  assert.deepEqual(readBoundedRegularFileBuffer(regular, 0), { status: "invalid" })
  assert.deepEqual(readBoundedRegularFileBuffer(regular, -1), { status: "invalid" })
  assert.deepEqual(readBoundedRegularFileBuffer(regular, Number.NaN), { status: "invalid" })
  assert.deepEqual(readBoundedRegularFileBuffer(regular, Number.POSITIVE_INFINITY), { status: "invalid" })

  const symlink = path.join(tmp, "link.bin")
  fs.symlinkSync(regular, symlink)
  assert.deepEqual(readBoundedRegularFileBuffer(symlink, 64), { status: "not_regular" })

  const dir = path.join(tmp, "subdir")
  fs.mkdirSync(dir)
  assert.deepEqual(readBoundedRegularFileBuffer(dir, 64), { status: "not_regular" })

  const fifo = path.join(tmp, "pipe")
  if (spawnSync("mkfifo", [fifo]).status === 0) {
    assert.deepEqual(readBoundedRegularFileBuffer(fifo, 64), { status: "not_regular" })
  }

  const sockPath = path.join(tmp, "test.sock")
  const server = net.createServer()
  await new Promise((resolve) => server.listen(sockPath, resolve))
  try {
    assert.deepEqual(readBoundedRegularFileBuffer(sockPath, 64), { status: "not_regular" })
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
})

test("escapeTableCell prevents backslash-pipe cell breaks without corrupting KaTeX or code backslashes", () => {
  assert.equal(escapeTableCell("a | b"), "a \\| b")
  assert.equal(escapeTableCell("foo\\|bar"), "foo\\\\\\|bar")
  assert.equal(escapeTableCell("foo\\\\|bar"), "foo\\\\\\\\\\|bar")
  assert.equal(escapeTableCell("$a \\times b$"), "$a \\times b$")
  assert.equal(escapeTableCell("`C:\\Users\\demo`"), "`C:\\Users\\demo`")
  assert.equal(escapeTableCell("line1\r\nline2\nline3"), "line1<br />line2<br />line3")
})

test("HTML comment metadata neutralizes both --> and --!> sequences", async () => {
  assert.doesNotMatch(stripHtmlCommentEnders("a --> b --!> c ----> d ---!>"), /--!?>/)

  const parsed = parseHtmlBookmarkMetadata(
    '<meta property="og:title" content="Evil --!> Title --> End" />',
    "https://example.com"
  )
  assert.doesNotMatch(parsed.title || "", /--!?>/)

  const singlePassDecoded = parseHtmlBookmarkMetadata(
    '<meta property="og:title" content="A &#38;lt; B &#x26;gt; C &#38;#x2d;&#38;#x2d;&#38;#x3e; D" />',
    "https://example.com"
  )
  assert.equal(singlePassDecoded.title, "A &lt; B &gt; C &#x2d;&#x2d;&#x3e; D")

  const bookmarkComment = formatBookmarkMetadataComment({
    url: "https://example.com",
    title: "Break --!> out --> now",
  })
  assert.ok(bookmarkComment.startsWith("<!-- aq-bookmark "))
  assert.ok(bookmarkComment.endsWith(" -->"))
  const bookmarkInner = bookmarkComment.slice(4, -3)
  assert.doesNotMatch(bookmarkInner, /--!?>/)

  const md = await notionBlocksToMarkdown([
    {
      id: "file-1",
      type: "file",
      has_children: false,
      file: {
        type: "external",
        name: "report --!> final -->.pdf",
        external: { url: "https://example.com/report.pdf" },
        caption: rt("notes --!> end"),
      },
    },
  ])
  const commentLine = md.split("\n").find((line) => line.startsWith("<!-- aq-file "))
  assert.ok(commentLine)
  assert.doesNotMatch(commentLine.slice(4, -3), /--!?>/)
})

test("atomic content-addressed downloads and uploadLocalThumbnail avoid TOCTOU races and symlink reads", async (t) => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "atomic-asset-"))
  t.after(() => fs.rmSync(tmp, { recursive: true, force: true }))
  const imagesDir = path.join(tmp, "post-images")
  const mediaDir = path.join(tmp, "post-media")

  const png = await sharp({
    create: { width: 8, height: 8, channels: 3, background: { r: 1, g: 2, b: 3 } },
  })
    .png()
    .toBuffer()

  const firstImg = await downloadImageToStaticDir("https://cdn.example.com/a.png", {
    publicImagesDir: imagesDir,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response(png, { status: 200, headers: { "content-type": "image/png" } }),
  })
  const secondImg = await downloadImageToStaticDir("https://cdn.example.com/a.png", {
    publicImagesDir: imagesDir,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response(png, { status: 200, headers: { "content-type": "image/png" } }),
  })
  assert.equal(secondImg.url, firstImg.url)

  const mediaBytes = Buffer.from("%PDF-1.4\nhello")
  const firstMedia = await downloadMediaToStaticDir("https://cdn.example.com/doc.pdf", {
    publicMediaDir: mediaDir,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response(mediaBytes, { status: 200, headers: { "content-type": "application/pdf" } }),
  })
  const mediaFilePath = path.join(mediaDir, firstMedia.url.slice("/post-media/".length))
  // Simulate an interrupted 0-byte file; atomic temp+rename must heal it cleanly with zero .tmp residue.
  fs.writeFileSync(mediaFilePath, Buffer.alloc(0))
  const secondMedia = await downloadMediaToStaticDir("https://cdn.example.com/doc.pdf", {
    publicMediaDir: mediaDir,
    dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
    fetchImpl: async () => new Response(mediaBytes, { status: 200, headers: { "content-type": "application/pdf" } }),
  })
  assert.equal(secondMedia.url, firstMedia.url)
  assert.deepEqual(fs.readFileSync(mediaFilePath), mediaBytes)
  assert.deepEqual(
    fs.readdirSync(mediaDir).filter((name) => name.endsWith(".tmp")),
    []
  )

  // If the destination path is unexpectedly a directory, atomic rename must fail closed.
  fs.unlinkSync(mediaFilePath)
  fs.mkdirSync(mediaFilePath)
  await assert.rejects(
    downloadMediaToStaticDir("https://cdn.example.com/doc.pdf", {
      publicMediaDir: mediaDir,
      dnsLookup: async () => [{ address: "93.184.216.34", family: 4 }],
      fetchImpl: async () => new Response(mediaBytes, { status: 200, headers: { "content-type": "application/pdf" } }),
    })
  )
  assert.deepEqual(
    fs.readdirSync(mediaDir).filter((name) => name.endsWith(".tmp")),
    []
  )

  const secret = path.join(tmp, "secret.png")
  fs.writeFileSync(secret, png)
  fs.symlinkSync(secret, path.join(imagesDir, "sym.png"))
  await assert.rejects(
    uploadLocalThumbnail({}, "/post-images/sym.png", { publicImagesDir: imagesDir }),
    /not a valid regular file/i
  )
  assert.equal(
    await uploadLocalThumbnail({}, "/post-images/does-not-exist.png", { publicImagesDir: imagesDir }),
    null
  )
})
