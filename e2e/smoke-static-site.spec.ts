import { expect, test } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"

interface SearchIndexPost {
  id: string
  slug: string
  title: string
  summary?: string
  tags?: string[]
  publishedAt?: string
  bodyText?: string
}

interface SearchIndexSnapshot {
  totalCount: number
  tagCounts: Record<string, number>
  posts: SearchIndexPost[]
}

interface ParsedContentPost {
  id: string
  legacyId?: number
  slug: string
  title: string
  body: string
  hasMermaid: boolean
  hasNonMermaidCode: boolean
}

const REPO_ROOT = process.cwd()
const SITE_URL = "https://www.aquilaxk.site"
const INITIAL_FEED_PAGE_SIZE = 8

const COMPAT_CHOSEONG = [
  "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ",
  "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
]

const toCompatChoseong = (text: string): string => {
  let out = ""
  for (const ch of text.normalize("NFC")) {
    const code = ch.charCodeAt(0)
    if (code >= 0xac00 && code <= 0xd7a3) {
      out += COMPAT_CHOSEONG[Math.floor((code - 0xac00) / 588)] ?? ch
    } else if (/\s/.test(ch)) {
      out += " "
    }
  }
  return out.replace(/\s+/g, " ").trim()
}

const toConjoiningChoseong = (compat: string): string => {
  let out = ""
  for (const ch of compat) {
    const idx = COMPAT_CHOSEONG.indexOf(ch)
    out += idx >= 0 ? String.fromCharCode(0x1100 + idx) : ch
  }
  return out
}

const stripMarkdownSyntax = (line: string): string =>
  line
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
    .replace(/==([^=]+)==/g, "$1")
    .replace(/\[\[([^\]|]+)(?:\|([^\]]+))?\]\]/g, (_, target, label) => label || target)
    .replace(/!\[[^\]]*\]\([^)]*\)/g, " ")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`~>#]/g, " ")
    .replace(/\s+/g, " ")
    .trim()

const loadDynamicFixtures = () => {
  const searchIndexPath = path.join(REPO_ROOT, "public", "search-index.json")
  const searchIndex = JSON.parse(fs.readFileSync(searchIndexPath, "utf8")) as SearchIndexSnapshot
  const profile = JSON.parse(
    fs.readFileSync(path.join(REPO_ROOT, "content", "profile.json"), "utf8")
  ) as { nickname?: string; name?: string; aboutRole?: string }

  const postsDir = path.join(REPO_ROOT, "content", "posts")
  const contentPostsBySlug = new Map<string, ParsedContentPost>()
  for (const filename of fs.readdirSync(postsDir).filter((name) => name.endsWith(".md"))) {
    const raw = fs.readFileSync(path.join(postsDir, filename), "utf8")
    const match = raw.match(/^---\n([\s\S]*?)\n---\n([\s\S]*)$/)
    if (!match) continue
    const fm = JSON.parse(match[1]!) as { id?: string; legacyId?: number; slug?: string; title?: string }
    const body = match[2] ?? ""
    if (!fm.slug) continue
    const hasMermaid = /```mermaid\b/.test(body)
    const hasNonMermaidCode = /```(?!mermaid\b)[a-zA-Z0-9_-]+/.test(body)
    contentPostsBySlug.set(fm.slug, {
      id: String(fm.id || fm.slug),
      legacyId: typeof fm.legacyId === "number" ? fm.legacyId : undefined,
      slug: fm.slug,
      title: String(fm.title || ""),
      body,
      hasMermaid,
      hasNonMermaidCode,
    })
  }

  const posts = searchIndex.posts
  const latestPost = posts[0]!
  const oldestPost = posts[posts.length - 1]!
  const latestContent = contentPostsBySlug.get(latestPost.slug)

  // Pick a distinctive title keyword from the latest post for single-token and multi-token search.
  const latestTitleTokens = latestPost.title
    .split(/[^A-Za-z0-9가-힣]+/)
    .map((token) => token.trim())
    .filter((token) => token.length >= 3)
  const primarySearchToken = latestTitleTokens[0] || latestPost.title.slice(0, 6)
  const secondaryTagToken = (latestPost.tags || [])
    .flatMap((tag) => tag.split(/\s+/))
    .find((tok) => tok.length >= 3 && tok.toLowerCase() !== primarySearchToken.toLowerCase())
  const multiTokenQuery = secondaryTagToken
    ? `${primarySearchToken} ${secondaryTagToken}`
    : `${primarySearchToken} ${latestTitleTokens[1] || ""}`.trim()

  // Pick a tag with multiple posts (<= initial page size so count assertion does not depend on scroll).
  const tagEntries = Object.entries(searchIndex.tagCounts).filter(
    ([, count]) => count >= 1 && count <= INITIAL_FEED_PAGE_SIZE
  )
  const chosenTagEntry =
    tagEntries.find(([, count]) => count >= 2) || tagEntries[0] || ["JWT", 1]
  const chosenTag = chosenTagEntry[0]
  const chosenTagCount = chosenTagEntry[1]

  // Pick a deep body phrase near the end of the longest post to verify full-body search without truncation.
  const allContentPosts = Array.from(contentPostsBySlug.values())
  const longestContent = [...allContentPosts].sort((a, b) => b.body.length - a.body.length)[0]!
  const tailSlice = longestContent.body.slice(Math.floor(longestContent.body.length * 0.7))
  let deepBodyPhrase = ""
  let inFence = false
  for (const rawLine of tailSlice.split("\n")) {
    const trimmed = rawLine.trim()
    if (/^(```|~~~)/.test(trimmed)) {
      inFence = !inFence
      continue
    }
    if (inFence || !trimmed || trimmed.startsWith("|") || trimmed.startsWith(":::") || trimmed.startsWith("#")) {
      continue
    }
    const clean = stripMarkdownSyntax(trimmed)
    const words = clean.split(/\s+/).filter((word) => /^[가-힣A-Za-z0-9]{2,}$/.test(word))
    if (words.length >= 4) {
      const candidate = words.slice(0, 4).join(" ")
      const matchingPosts = allContentPosts.filter((post) => post.body.includes(candidate))
      if (matchingPosts.length === 1) {
        deepBodyPhrase = candidate
        break
      }
    }
  }

  // Pick a Korean two-word phrase from any post title for Hangul choseong search.
  let choseongPhrase = ""
  let choseongQuery = ""
  for (const post of posts) {
    const match = post.title.match(/([가-힣]{2,}\s+[가-힣]{2,})/)
    if (match?.[1]) {
      choseongPhrase = match[1]
      choseongQuery = toCompatChoseong(match[1])
      break
    }
  }

  // Pick a 2-syllable Hangul token from the latest post's title first (so title boost ranks it first)
  // with body fallback for compat vs conjoining jamo URL normalization checks.
  const latestBodyClean = stripMarkdownSyntax(latestContent?.body || latestPost.title)
  const twoCharHangulMatch =
    latestPost.title.match(/[가-힣]{2}/) || latestBodyClean.match(/[가-힣]{2}/)
  const compatJamo2 = toCompatChoseong(twoCharHangulMatch?.[0] || "시작")
  const conjoiningJamo2 = toConjoiningChoseong(compatJamo2)

  // Pick a post with both prerendered Mermaid diagrams and Shiki code blocks.
  const mermaidPost =
    posts.find((post) => {
      const parsed = contentPostsBySlug.get(post.slug)
      return parsed?.hasMermaid && parsed?.hasNonMermaidCode
    }) ||
    posts.find((post) => contentPostsBySlug.get(post.slug)?.hasMermaid) ||
    latestPost

  const legacyPost =
    posts.find((post) => typeof contentPostsBySlug.get(post.slug)?.legacyId === "number") || latestPost
  const legacyPostContent = contentPostsBySlug.get(legacyPost.slug)

  // Pick a quick-search query token from a non-latest post title (fallback to latest).
  const quickSearchPost = posts.find((post) => /[A-Za-z]{4,}/.test(post.title)) || latestPost
  const quickSearchToken =
    quickSearchPost.title.match(/[A-Za-z]{4,}/)?.[0] || primarySearchToken

  // Extract a short lead heading/text from legacyPost to assert body rendering.
  const legacyLeadLine =
    (legacyPostContent?.body || "")
      .split("\n")
      .map((line) => stripMarkdownSyntax(line))
      .find((line) => line.length >= 3 && !line.startsWith("http")) || legacyPost.title

  return {
    totalCount: searchIndex.totalCount,
    initialVisibleCount: Math.min(INITIAL_FEED_PAGE_SIZE, searchIndex.totalCount),
    profile,
    latestPost,
    oldestPost,
    primarySearchToken,
    multiTokenQuery,
    chosenTag,
    chosenTagCount,
    longestContent,
    deepBodyPhrase,
    choseongPhrase,
    choseongQuery,
    compatJamo2,
    conjoiningJamo2,
    mermaidPost,
    legacyPost,
    legacyId: legacyPostContent?.legacyId,
    legacyLeadLine,
    quickSearchPost,
    quickSearchToken,
  }
}

const fixtures = loadDynamicFixtures()

test.describe("Static GitHub Pages export smoke suite", () => {
  test("home feed renders all indexed posts, supports static client search, tag filter, sort, quick search, and KO/EN toggle", async ({
    page,
  }) => {
    const failedResponses: string[] = []
    const pageErrors: string[] = []
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("favicon")) {
        failedResponses.push(`${res.status()} ${res.url()}`)
      }
    })
    page.on("pageerror", (err) => pageErrors.push(err.message))

    await page.goto("/")

    const cards = page.locator('[data-ui="feed-post-card"]')
    await expect(page.locator(".allPostsButton .allCount")).toContainText(`(${fixtures.totalCount})`)
    await expect(cards).toHaveCount(fixtures.initialVisibleCount)
    if (fixtures.totalCount > fixtures.initialVisibleCount) {
      await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
      await expect(cards).toHaveCount(fixtures.totalCount)
    }
    await expect(page.getByText(fixtures.latestPost.title)).toBeVisible()

    // Light-only scheme invariant
    await expect(page.locator("html")).toHaveAttribute("data-aquila-scheme", "light")

    // Static client search filters live (title match ranks above body match)
    const searchInput = page.locator('input[type="search"]').first()
    await searchInput.fill(fixtures.primarySearchToken)
    await expect(cards.first()).toContainText(fixtures.latestPost.title)

    // Multi-token AND search narrows to matching post
    await searchInput.fill(fixtures.multiTokenQuery)
    await expect(cards.first()).toContainText(fixtures.latestPost.title)

    // Deep body search near the end of the longest post works without truncation
    if (fixtures.deepBodyPhrase) {
      await searchInput.fill(fixtures.deepBodyPhrase)
      await expect(cards).toHaveCount(1)
      await expect(cards.first()).toContainText(fixtures.longestContent.title)
      await expect(cards.first()).toContainText(fixtures.deepBodyPhrase)
    }

    // Reset filter restores feed cards
    await searchInput.fill("")
    await expect(cards).toHaveCount(fixtures.initialVisibleCount)
    if (fixtures.totalCount > fixtures.initialVisibleCount) {
      await page.locator(".postFeedList > li").last().scrollIntoViewIfNeeded()
      await expect(cards).toHaveCount(fixtures.totalCount)
    }
    await expect(page.locator('footer a[href="/rss.xml"]')).toBeVisible()

    // Tag facet click filters feed and clears back cleanly
    await page.locator(".tagLink", { hasText: fixtures.chosenTag }).first().click()
    await expect(page).toHaveURL(new RegExp(`\\?tag=${encodeURIComponent(fixtures.chosenTag).replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`))
    await expect(cards).toHaveCount(fixtures.chosenTagCount)
    await page.locator(".resetButton").click()
    await expect(cards).toHaveCount(fixtures.initialVisibleCount)

    // Client-side Next.js <Link> navigation from home feed to canonical post detail
    await cards.first().locator("a.postTitleLink").click()
    await expect(page).toHaveURL(new RegExp(`/posts/${encodeURIComponent(fixtures.latestPost.slug).slice(0, 12)}`))
    await expect(page.locator("h1.title")).toContainText(fixtures.latestPost.title)
    await page.goto("/")

    // Static sort dropdown exposes latest/oldest/title only (no views/likes)
    const sortTrigger = page.locator(".sortTrigger")
    await sortTrigger.click()
    const listbox = page.locator("#feed-sort-listbox")
    await expect(listbox).toBeVisible()
    await expect(listbox).toContainText("최신순")
    await expect(listbox).toContainText("오래된순")
    await expect(listbox).toContainText("제목순")
    await expect(listbox).not.toContainText("조회순")
    await expect(listbox).not.toContainText("좋아요순")
    await listbox.getByRole("option", { name: "오래된순" }).click()
    await expect(cards.first()).toContainText(fixtures.oldestPost.title)

    // Quick search palette opens via search button and queries static /search-index.json
    await page.locator(".searchButton").click()
    const dialog = page.locator('[data-ui="quick-search-dialog"]')
    await expect(dialog).toBeVisible()
    const qsInput = dialog.locator('[data-slot="command-input"]')
    await qsInput.fill(fixtures.quickSearchToken)
    await expect(dialog.locator('[data-slot="command-item"]').first()).toContainText(
      fixtures.quickSearchToken
    )
    await dialog.locator(".qsCloseBtn").click()
    await expect(dialog).toBeHidden()

    // Language toggle KO -> EN also updates Projects tab label
    const projectsTab = page.locator('.desktopLinks a[data-nav-id="projects"]')
    await expect(projectsTab).toHaveText("프로젝트들")
    await page.locator(".langToggleBtn").click()
    await expect(page.locator(".feedHeading")).toContainText("Recent Posts")
    await expect(projectsTab).toHaveText("Projects")

    // Clicking Projects tab opens /projects with active nav tab and internal EasySubway link
    await projectsTab.click()
    await expect(page).toHaveURL(/\/projects$/)
    await expect(page.locator('.desktopLinks a[data-nav-id="projects"]')).toHaveAttribute(
      "aria-current",
      "page"
    )
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${SITE_URL}/projects`
    )
    const subprojects = page.locator('[data-ui="company-subprojects-consorsoffice"]')
    await expect(subprojects).toBeVisible()
    for (const engine of ["hwp2x", "docx4", "xlsx6", "pptx5", "pgx2"]) {
      await expect(subprojects).toContainText(engine)
    }
    await expect(page.locator('a[href="/easysubway"]').first()).toBeVisible()
    await page.locator('a[href="/easysubway"]').first().click()
    await expect(page).toHaveURL(/\/easysubway$/)
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${SITE_URL}/easysubway`
    )
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      `${SITE_URL}/easysubway/og-image.png`
    )

    expect(pageErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test("post detail supports canonical slug, legacy numeric ID, and id-slug with no likes or views", async ({
    page,
  }) => {
    const encodedSlug = encodeURIComponent(fixtures.legacyPost.slug)
    const expectedCanonical = `${SITE_URL}/posts/${encodedSlug}`
    const routes = [`/posts/${fixtures.legacyPost.slug}`]
    if (typeof fixtures.legacyId === "number") {
      routes.push(`/posts/${fixtures.legacyId}`, `/posts/${fixtures.legacyId}-${fixtures.legacyPost.slug}`)
    }

    for (const route of routes) {
      const response = await page.goto(route)
      expect(response?.status()).toBe(200)
      await expect(page.locator("h1.title")).toContainText(fixtures.legacyPost.title)
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", expectedCanonical)

      // Markdown content renders cleanly
      await expect(page.locator("article")).toContainText(fixtures.legacyLeadLine.slice(0, 12))

      // No like button or view count metadata in header/sidebar
      await expect(page.locator(".likeButton")).toHaveCount(0)
      await expect(page.locator(".mobileLikeStat")).toHaveCount(0)
      await expect(page.locator(".detailHero")).not.toContainText("조회")
      await expect(page.locator(".postSidebar")).not.toContainText("조회")
    }
  })

  test("about, series, projects, company, easysubway, static export files work and removed admin/api routes return 404", async ({
    page,
    request,
  }) => {
    await page.goto("/about")
    const profileHeading = fixtures.profile.nickname || fixtures.profile.name || "aquila"
    await expect(page.getByRole("heading", { name: profileHeading, exact: true })).toBeVisible()
    if (fixtures.profile.aboutRole) {
      await expect(page.getByText(fixtures.profile.aboutRole)).toBeVisible()
    }
    const avatarLoaded = await page
      .locator('[data-ui="about-avatar"] img')
      .evaluate((img: HTMLImageElement) => img.complete && img.naturalWidth > 0)
    expect(avatarLoaded).toBe(true)

    for (const surface of ["/series", "/projects", "/company", "/easysubway", "/download"]) {
      const res = await page.goto(surface)
      expect(res?.status()).toBe(200)
    }

    // Legacy /company stays compatible and highlights Projects tab
    await page.goto("/company")
    await expect(page.locator('.desktopLinks a[data-nav-id="projects"]')).toHaveAttribute(
      "aria-current",
      "page"
    )
    await expect(page.locator('link[rel="canonical"]')).toHaveAttribute(
      "href",
      `${SITE_URL}/projects`
    )

    // /download footer resolves fragment anchors against /projects instead of dead local hashes
    await page.goto("/download")
    const downloadFooterHrefs = await page
      .locator("footer a")
      .evaluateAll((anchors) => anchors.map((anchor) => anchor.getAttribute("href")))
    expect(downloadFooterHrefs).toContain("/projects#work")
    expect(downloadFooterHrefs).toContain("/projects#capabilities")
    expect(downloadFooterHrefs).toContain("/projects#approach")
    expect(downloadFooterHrefs).not.toContain("#work")

    // Desktop nav breakpoint (640px) keeps all 5 primary tabs unclipped in both KO and EN
    await page.setViewportSize({ width: 640, height: 800 })
    await page.goto("/", { waitUntil: "networkidle" })
    const measureDesktopNav = () =>
      page.evaluate(() => {
        const container = document.querySelector<HTMLElement>(".desktopLinks")
        if (!container) return { overflow: -1, clipped: ["missing"] }
        const containerRect = container.getBoundingClientRect()
        const clipped = Array.from(container.querySelectorAll<HTMLAnchorElement>("a"))
          .filter((anchor) => anchor.getBoundingClientRect().right > containerRect.right + 1)
          .map((anchor) => anchor.getAttribute("data-nav-id"))
        return {
          overflow: container.scrollWidth - container.clientWidth,
          clipped,
        }
      })
    expect(await measureDesktopNav()).toEqual({ overflow: 0, clipped: [] })
    await page.locator(".langToggleBtn").click()
    await expect(page.locator('.desktopLinks a[data-nav-id="projects"]')).toHaveText("Projects")
    expect(await measureDesktopNav()).toEqual({ overflow: 0, clipped: [] })
    await page.setViewportSize({ width: 1280, height: 720 })

    // Removed routes return 404
    for (const removed of ["/admin", "/admin/cloud", "/api/backend/ping"]) {
      const res = await request.get(removed)
      expect(res.status()).toBe(404)
    }

    // Required static export artifacts
    const cname = await request.get("/CNAME")
    expect(cname.status()).toBe(200)
    expect((await cname.text()).trim()).toBe("www.aquilaxk.site")

    const sitemap = await request.get("/sitemap.xml")
    expect(sitemap.status()).toBe(200)
    const sitemapBody = await sitemap.text()
    expect(sitemapBody).toContain(`${SITE_URL}/posts/${encodeURIComponent(fixtures.latestPost.slug)}`)
    expect(sitemapBody).toContain(`${SITE_URL}/projects`)
    expect(sitemapBody).toContain(`${SITE_URL}/easysubway`)

    const robots = await request.get("/robots.txt")
    expect(robots.status()).toBe(200)
    expect(await robots.text()).toContain(`Sitemap: ${SITE_URL}/sitemap.xml`)

    const rss = await request.get("/rss.xml")
    expect(rss.status()).toBe(200)
    expect(await rss.text()).toContain('<rss version="2.0"')

    const searchIndex = await request.get("/search-index.json")
    expect(searchIndex.status()).toBe(200)
    const parsedIndex = (await searchIndex.json()) as SearchIndexSnapshot
    expect(parsedIndex.totalCount).toBe(fixtures.totalCount)
  })

  test("mobile viewport (390x844) has no horizontal overflow on home, projects, about, and post detail and opens Projects from mobile menu", async ({
    page,
  }) => {
    await page.setViewportSize({ width: 390, height: 844 })
    await page.goto("/", { waitUntil: "networkidle" })
    await page.locator(".mobileMenuButton").click()
    const mobileMenu = page.locator('[data-ui="mobile-nav-menu"]')
    await expect(mobileMenu).toBeVisible()
    const mobileProjectsLink = mobileMenu.locator('a[data-nav-id="projects"]')
    await expect(mobileProjectsLink).toHaveText("프로젝트들")
    await mobileProjectsLink.click()
    await expect(page).toHaveURL(/\/projects$/)
    await expect(page.locator("h1").first()).toBeVisible()

    for (const [route, readySelector] of [
      ["/", ".feedHeading"],
      ["/projects", "h1"],
      ["/about", "main"],
      [`/posts/${encodeURIComponent(fixtures.latestPost.slug)}`, "h1.title"],
    ] as const) {
      await page.goto(route, { waitUntil: "networkidle" })
      await expect(page.locator(readySelector).first()).toBeVisible()
      await expect
        .poll(
          async () => {
            try {
              return await page.evaluate(() => {
                return document.documentElement.scrollWidth - window.innerWidth
              })
            } catch {
              return Number.POSITIVE_INFINITY
            }
          },
          { message: `horizontal overflow on ${route}` }
        )
        .toBeLessThanOrEqual(1)
    }
  })

  test("serves build-time Shiki & prerendered Mermaid SVGs, Hangul choseong search, /tags archive + tag RSS, llms-full.txt, raw .md, and 1200x630 OG card", async ({
    page,
    request,
  }) => {
    // 1. Korean choseong search on home feed uses chunked inverted index + Hangul choseong
    await page.goto("/")
    const searchInput = page.locator('input[type="search"]').first()
    if (fixtures.choseongQuery && fixtures.choseongPhrase) {
      await searchInput.fill(fixtures.choseongQuery)
      const cards = page.locator('[data-ui="feed-post-card"]')
      await expect(cards.first()).toContainText(fixtures.choseongPhrase)
      await searchInput.fill("")
    }

    // 2. Post detail serves build-time pre-rendered Shiki code blocks and pre-rendered Mermaid SVGs
    await page.goto(`/posts/${encodeURIComponent(fixtures.mermaidPost.slug)}`)
    const firstMermaid = page.locator('[data-mermaid-prerendered="true"]').first()
    await expect(firstMermaid.locator(".aq-mermaid-stage > svg")).toBeVisible()
    await expect(firstMermaid.locator(".aq-mermaid-badge")).toBeVisible()
    await expect(firstMermaid.locator(".aq-mermaid-controls")).toBeVisible()
    await expect(firstMermaid.locator(".aq-mermaid-copy-btn")).toBeVisible()
    await expect(firstMermaid.locator(".aq-mermaid-download-btn")).toBeVisible()
    await expect(firstMermaid.locator(".aq-mermaid-expand-btn")).toBeVisible()
    await expect(firstMermaid.locator(".aq-mermaid-inline-zoom")).toBeVisible()
    await expect(firstMermaid.locator(".aq-mermaid-inline-pan")).toBeVisible()
    await expect(page.locator('[data-shiki-highlighted="true"]').first()).toBeVisible()

    // Inline card direct zoom & pan controls work in-place without opening the modal
    const inlineReadout = firstMermaid.locator(".aq-mermaid-inline-zoom-readout")
    await expect(inlineReadout).toHaveText("100%")
    await firstMermaid.locator(".aq-mermaid-inline-zoom-in").click()
    await expect(inlineReadout).toHaveText("125%")
    await expect(firstMermaid).toHaveAttribute("data-mermaid-inline-transformed", "true")
    await expect(page.locator('[data-aq-mermaid-overlay="true"]')).toHaveCount(0)
    await firstMermaid.locator(".aq-mermaid-inline-pan-right").click()
    const inlineSvgTransform = await firstMermaid
      .locator(".aq-mermaid-stage > svg")
      .evaluate((el) => (el as unknown as HTMLElement).style.transform)
    expect(inlineSvgTransform).toContain("scale(1.25)")
    await firstMermaid.locator(".aq-mermaid-inline-reset").click()
    await expect(inlineReadout).toHaveText("100%")

    // Clicking a pre-rendered Mermaid diagram opens the interactive pan/zoom modal without client mermaid bundle
    await firstMermaid.locator(".aq-mermaid-stage").click()
    const overlay = page.locator('[data-aq-mermaid-overlay="true"]')
    await expect(overlay).toBeVisible()
    await expect(overlay.locator(".aq-mermaid-zoom-hud")).toBeVisible()
    await expect(overlay.locator(".aq-mermaid-pan-pad")).toBeVisible()
    await expect(overlay.locator(".aq-mermaid-minimap")).toBeVisible()
    await expect(overlay.locator(".aq-mermaid-copy-png-btn")).toBeVisible()

    const canvas = overlay.locator(".aq-mermaid-modal-canvas")
    const modalSvg = canvas.locator("> svg")
    await expect(modalSvg).toBeVisible()
    const modalSvgBox = await modalSvg.boundingBox()
    expect(modalSvgBox?.width ?? 0).toBeGreaterThan(150)
    expect(modalSvgBox?.height ?? 0).toBeGreaterThan(100)
    const beforePanTransform = await canvas.evaluate((el) => el.style.transform)
    await overlay.locator(".aq-mermaid-pan-right").click()
    const afterPanTransform = await canvas.evaluate((el) => el.style.transform)
    expect(afterPanTransform).not.toBe(beforePanTransform)

    // Interactive minimap click navigates canvas and 'm' toggles minimap visibility
    const minimapBox = await overlay.locator(".aq-mermaid-minimap-canvas").boundingBox()
    expect(minimapBox?.width ?? 0).toBeGreaterThan(80)
    const beforeMinimapTransform = await canvas.evaluate((el) => el.style.transform)
    await page.mouse.click(
      minimapBox!.x + minimapBox!.width * 0.25,
      minimapBox!.y + minimapBox!.height * 0.25
    )
    const afterMinimapTransform = await canvas.evaluate((el) => el.style.transform)
    expect(afterMinimapTransform).not.toBe(beforeMinimapTransform)
    await page.keyboard.press("m")
    await expect(overlay.locator(".aq-mermaid-minimap")).toBeHidden()
    await page.keyboard.press("m")
    await expect(overlay.locator(".aq-mermaid-minimap")).toBeVisible()

    // Space+drag pan mode activates cleanly on modal stage
    const stageBox = await overlay.locator(".aq-mermaid-modal-stage").boundingBox()
    await page.mouse.move(stageBox!.x + stageBox!.width * 0.5, stageBox!.y + stageBox!.height * 0.5)
    await page.keyboard.down("Space")
    await expect(overlay.locator(".aq-mermaid-modal-stage")).toHaveAttribute("data-space-pan", "true")
    const beforeSpacePan = await canvas.evaluate((el) => el.style.transform)
    await page.mouse.down()
    await page.mouse.move(
      stageBox!.x + stageBox!.width * 0.5 + 48,
      stageBox!.y + stageBox!.height * 0.5 + 24
    )
    await page.mouse.up()
    await page.keyboard.up("Space")
    const afterSpacePan = await canvas.evaluate((el) => el.style.transform)
    expect(afterSpacePan).not.toBe(beforeSpacePan)

    const beforeZoomText = await overlay.locator(".aq-mermaid-zoom-readout").textContent()
    await overlay
      .locator('.aq-mermaid-zoom-hud button[aria-label*="확대"], .aq-mermaid-zoom-hud button[aria-label*="Zoom in"]')
      .click()
    const afterZoomText = await overlay.locator(".aq-mermaid-zoom-readout").textContent()
    expect(afterZoomText).not.toBe(beforeZoomText)

    // Code tab renders syntax-highlighted Mermaid tokens and word-wrap toggle
    await overlay.locator('[data-mermaid-mode="code"]').click()
    await expect(overlay.locator(".aq-mermaid-source-view")).toBeVisible()
    await expect(overlay.locator(".aq-mermaid-source-line").first()).toBeVisible()
    await expect(overlay.locator(".aq-mmd-tok-keyword").first()).toBeVisible()
    await overlay.locator(".aq-mermaid-source-wrap-btn").click()
    await expect(overlay.locator(".aq-mermaid-source-pre")).toHaveAttribute("data-wrap", "true")
    await overlay.locator('[data-mermaid-mode="diagram"]').click()
    await expect(overlay.locator(".aq-mermaid-modal-stage")).toBeVisible()

    await page.keyboard.press("Escape")
    await expect(overlay).toHaveCount(0)

    // Clicking the inline expand button also opens the modal and backdrop click dismisses it
    await firstMermaid.locator(".aq-mermaid-expand-btn").click()
    await expect(overlay).toBeVisible()
    await page.mouse.click(4, 4)
    await expect(overlay).toHaveCount(0)

    // 3. Static tag archive routes (/tags and /tags/<chosenTag>) render cleanly with active Tags tab and tag RSS link
    const encodedTag = encodeURIComponent(fixtures.chosenTag)
    await page.goto("/tags")
    await expect(page.locator('[data-ui="tags-archive-page"]')).toBeVisible()
    await expect(page.locator('.desktopLinks a[data-nav-id="topics"]')).toHaveAttribute(
      "aria-current",
      "page"
    )
    await page.locator(`a[href="/tags/${encodedTag}"]`).first().click()
    await expect(page).toHaveURL(new RegExp(`/tags/${encodedTag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}$`))
    await expect(page.locator('.desktopLinks a[data-nav-id="topics"]')).toHaveAttribute(
      "aria-current",
      "page"
    )
    await expect(page.locator('[data-ui="tag-detail-page"] h1')).toHaveText(`#${fixtures.chosenTag}`)
    await expect(page.locator(`a[href="/tags/${encodedTag}/rss.xml"]`)).toBeVisible()

    // 4. Static SEO/feed/LLM/OG artifacts
    const tagRss = await request.get(`/tags/${encodedTag}/rss.xml`)
    expect(tagRss.status()).toBe(200)
    expect(await tagRss.text()).toContain("<content:encoded><![CDATA[")

    const rssXsl = await request.get("/rss.xsl")
    expect(rssXsl.status()).toBe(200)
    expect(await rssXsl.text()).toContain("<xsl:stylesheet")

    const llmsFull = await request.get("/llms-full.txt")
    expect(llmsFull.status()).toBe(200)
    expect(await llmsFull.text()).toContain(fixtures.latestPost.title)

    const rawMd = await request.get(`/posts/${encodeURIComponent(fixtures.latestPost.slug)}.md`)
    expect(rawMd.status()).toBe(200)
    expect(await rawMd.text()).toContain(`# ${fixtures.latestPost.title}`)

    const defaultOg = await request.get("/og/site-default.png")
    expect(defaultOg.status()).toBe(200)
    expect((await defaultOg.body()).byteLength).toBeGreaterThan(5000)

    const invertedIndexChunk = await request.get("/search-chunks/inverted-index.json")
    expect(invertedIndexChunk.status()).toBe(200)
  })

  test("preserves direct /?q=... entry, keeps Hangul compatibility jamo URLs, and strips HTML comments from search snippets", async ({
    page,
  }) => {
    const failedResponses: string[] = []
    const pageErrors: string[] = []
    page.on("response", (res) => {
      if (res.status() >= 400 && !res.url().includes("favicon")) {
        failedResponses.push(`${res.status()} ${res.url()}`)
      }
    })
    page.on("pageerror", (err) => pageErrors.push(err.message))

    const encodedCompat = encodeURIComponent(fixtures.compatJamo2)
    const encodedConjoining = encodeURIComponent(fixtures.conjoiningJamo2)
    const compatUrlRe = new RegExp(`\\?q=${encodedCompat.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}`)

    // 1. Direct entry to /?q=<compat> keeps query in URL & input and renders clean snippets without HTML comments
    await page.goto(`/?q=${encodedCompat}`)
    const searchInput = page.locator('input[type="search"]').first()
    await expect(searchInput).toHaveValue(fixtures.compatJamo2)
    await expect(page).toHaveURL(compatUrlRe)
    await expect(page.locator(".filterSummary")).toContainText(`검색 "${fixtures.compatJamo2}"`)

    const cards = page.locator('[data-ui="feed-post-card"]')
    const matchedCard = cards.filter({ hasText: fixtures.latestPost.title }).first()
    await expect(matchedCard).toBeVisible()
    await expect(matchedCard).not.toContainText("<!--")
    await expect(matchedCard).not.toContainText("aq-table")
    await expect(matchedCard).not.toContainText("---")

    // 2. Typing compatibility jamo from / writes compat jamo (not conjoining),
    //    survives reload, and survives post navigation + browser Back (session restore)
    await page.goto("/")
    await searchInput.fill(fixtures.compatJamo2)
    await expect(page).toHaveURL(compatUrlRe)
    expect(page.url()).not.toContain(encodedConjoining)
    await expect(matchedCard).toBeVisible()
    await expect(matchedCard).not.toContainText("<!--")
    await expect(matchedCard).not.toContainText("aq-table")
    await expect(matchedCard).not.toContainText("---")

    await page.reload()
    await expect(searchInput).toHaveValue(fixtures.compatJamo2)
    await expect(page).toHaveURL(compatUrlRe)
    await expect(matchedCard).toBeVisible()

    await matchedCard.locator("a").first().click()
    await expect(page).toHaveURL(/\/posts\//)
    await page.goBack()
    await expect(searchInput).toHaveValue(fixtures.compatJamo2)
    await expect(page).toHaveURL(compatUrlRe)
    await expect(matchedCard).toBeVisible()

    // 3. Legacy conjoining jamo URL restores compat jamo input & canonicalizes URL to compat jamo
    await page.goto(`/?q=${encodedConjoining}`)
    await expect(searchInput).toHaveValue(fixtures.compatJamo2)
    await expect(page).toHaveURL(compatUrlRe)
    expect(page.url()).not.toContain(encodedConjoining)
    await expect(matchedCard).toBeVisible()

    // 4. Redundant empty query (/?q=) canonicalizes cleanly to /
    await page.goto("/?q=")
    await expect(searchInput).toHaveValue("")
    await expect(page).toHaveURL(/\/$/)

    // 5. Direct entry to unresolved wikilink fallback URL (/?q=Unknown%20Topic) keeps query without wiping to /
    await page.goto("/?q=Unknown%20Topic")
    await expect(searchInput).toHaveValue("Unknown Topic")
    await expect(page).toHaveURL(/\?q=Unknown(%20|\+)Topic/)
    await expect(page.locator(".filterSummary")).toContainText('검색 "Unknown Topic"')

    expect(pageErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })
})
