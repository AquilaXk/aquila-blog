import { expect, test } from "@playwright/test"

test.describe("Static GitHub Pages export smoke suite", () => {
  test("home feed renders all 11 posts, supports static client search, tag filter, sort, quick search, and KO/EN toggle", async ({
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
    await expect(page.locator(".allPostsButton .allCount")).toContainText("(11)")
    await expect(cards).toHaveCount(8)
    await page.evaluate(() => window.scrollTo(0, document.body.scrollHeight))
    await expect(cards).toHaveCount(11)
    await expect(page.getByText("Stateless란 무엇인가?")).toBeVisible()

    // Light-only scheme invariant
    await expect(page.locator("html")).toHaveAttribute("data-aquila-scheme", "light")

    // Static client search filters live (title match ranks above body match)
    const searchInput = page.locator('input[type="search"]').first()
    await searchInput.fill("Stateless")
    await expect(cards).toHaveCount(2)
    await expect(cards.first()).toContainText("Stateless란 무엇인가?")

    // Multi-token AND search narrows to single post
    await searchInput.fill("Stateless Refresh")
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toContainText("Stateless란 무엇인가?")

    // Deep body search near the end (~20,000 chars) of Post 466 works without truncation
    await searchInput.fill("실패 시나리오는 완성되지 않은")
    await expect(cards).toHaveCount(1)
    await expect(cards.first()).toContainText("SSE")
    await expect(cards.first()).toContainText("실패 시나리오는 완성되지 않은")

    // Reset filter restores feed cards
    await searchInput.fill("")
    await expect(cards).toHaveCount(8)
    await page.locator(".postFeedList > li").last().scrollIntoViewIfNeeded()
    await expect(cards).toHaveCount(11)
    await expect(page.locator('footer a[href="/rss.xml"]')).toBeVisible()

    // Tag facet click filters feed and clears back cleanly
    await page.locator('.tagLink', { hasText: "JWT" }).first().click()
    await expect(page).toHaveURL(/\?tag=JWT/)
    await expect(cards).toHaveCount(2)
    await page.locator(".resetButton").click()
    await expect(cards).toHaveCount(8)

    // Client-side Next.js <Link> navigation from home feed to Korean-slug post detail
    await cards.first().locator("a.postTitleLink").click()
    await expect(page).toHaveURL(/\/posts\/stateless/)
    await expect(page.locator("h1.title")).toContainText("Stateless란 무엇인가?")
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
    await expect(cards.first()).toContainText("좋은 기술 선택은 어떻게 남는가")

    // Quick search palette opens via search button and queries static /search-index.json
    await page.locator(".searchButton").click()
    const dialog = page.locator('[data-ui="quick-search-dialog"]')
    await expect(dialog).toBeVisible()
    const qsInput = dialog.locator('[data-slot="command-input"]')
    await qsInput.fill("WebSocket")
    await expect(dialog.locator('[data-slot="command-item"]').first()).toContainText("WebSocket")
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
      "https://www.aquilaxk.site/projects"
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
      "https://www.aquilaxk.site/easysubway"
    )
    await expect(page.locator('meta[property="og:image"]')).toHaveAttribute(
      "content",
      "https://www.aquilaxk.site/easysubway/og-image.png"
    )

    expect(pageErrors).toEqual([])
    expect(failedResponses).toEqual([])
  })

  test("post detail supports canonical slug, legacy numeric ID (/posts/507), and id-slug (/posts/507-<slug>) with no likes or views", async ({
    page,
  }) => {
    const expectedCanonical =
      "https://www.aquilaxk.site/posts/stateless%EB%9E%80-%EB%AC%B4%EC%97%87%EC%9D%B8%EA%B0%80"

    for (const route of [
      "/posts/stateless란-무엇인가",
      "/posts/507",
      "/posts/507-stateless란-무엇인가",
    ]) {
      const response = await page.goto(route)
      expect(response?.status()).toBe(200)
      await expect(page.locator("h1.title")).toContainText("Stateless란 무엇인가?")
      await expect(page.locator('link[rel="canonical"]')).toHaveAttribute("href", expectedCanonical)

      // Markdown content & inline color render cleanly
      await expect(page.locator("article")).toContainText("시작하며")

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
    await expect(page.getByRole("heading", { name: "aquila", exact: true })).toBeVisible()
    await expect(page.getByText("Backend Developer")).toBeVisible()
    await expect(page.getByText("고구마마켓")).toBeVisible()
    const avatarLoaded = await page.locator('[data-ui="about-avatar"] img').evaluate((img: HTMLImageElement) => {
      return img.complete && img.naturalWidth > 0
    })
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
      "https://www.aquilaxk.site/projects"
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
    expect(sitemapBody).toContain("https://www.aquilaxk.site/posts/stateless%EB%9E%80-%EB%AC%B4%EC%97%87%EC%9D%B8%EA%B0%80")
    expect(sitemapBody).toContain("https://www.aquilaxk.site/projects")
    expect(sitemapBody).toContain("https://www.aquilaxk.site/easysubway")

    const robots = await request.get("/robots.txt")
    expect(robots.status()).toBe(200)
    expect(await robots.text()).toContain("Sitemap: https://www.aquilaxk.site/sitemap.xml")

    const rss = await request.get("/rss.xml")
    expect(rss.status()).toBe(200)
    expect(await rss.text()).toContain("<rss version=\"2.0\"")

    const searchIndex = await request.get("/search-index.json")
    expect(searchIndex.status()).toBe(200)
    const parsedIndex = await searchIndex.json()
    expect(parsedIndex.totalCount).toBe(11)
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
      ["/posts/507", "h1.title"],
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
    // 1. Korean choseong search on home feed uses chunked MiniSearch + Hangul choseong
    await page.goto("/")
    const searchInput = page.locator('input[type="search"]').first()
    await searchInput.fill("ㅂㅎ ㅌㅅㅌ")
    const cards = page.locator('[data-ui="feed-post-card"]')
    await expect(cards.first()).toContainText("부하 테스트")
    await searchInput.fill("")

    // 2. Post detail serves build-time pre-rendered Shiki code blocks and pre-rendered Mermaid SVGs
    await page.goto("/posts/507")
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

    // Clicking a pre-rendered Mermaid diagram opens the interactive OSS pan/zoom modal without client mermaid bundle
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
    await overlay.locator('.aq-mermaid-zoom-hud button[aria-label*="확대"], .aq-mermaid-zoom-hud button[aria-label*="Zoom in"]').click()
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

    // 3. Static tag archive routes (/tags and /tags/JWT) render cleanly with active Tags tab and tag RSS link
    await page.goto("/tags")
    await expect(page.locator('[data-ui="tags-archive-page"]')).toBeVisible()
    await expect(page.locator('.desktopLinks a[data-nav-id="topics"]')).toHaveAttribute(
      "aria-current",
      "page"
    )
    await page.locator('a[href="/tags/JWT"]').first().click()
    await expect(page).toHaveURL(/\/tags\/JWT$/)
    await expect(page.locator('.desktopLinks a[data-nav-id="topics"]')).toHaveAttribute(
      "aria-current",
      "page"
    )
    await expect(page.locator('[data-ui="tag-detail-page"] h1')).toHaveText("#JWT")
    await expect(page.locator('a[href="/tags/JWT/rss.xml"]')).toBeVisible()

    // 4. Static SEO/feed/LLM/OG artifacts
    const tagRss = await request.get("/tags/JWT/rss.xml")
    expect(tagRss.status()).toBe(200)
    expect(await tagRss.text()).toContain("<content:encoded><![CDATA[")

    const rssXsl = await request.get("/rss.xsl")
    expect(rssXsl.status()).toBe(200)
    expect(await rssXsl.text()).toContain("<xsl:stylesheet")

    const llmsFull = await request.get("/llms-full.txt")
    expect(llmsFull.status()).toBe(200)
    expect(await llmsFull.text()).toContain("Stateless란 무엇인가?")

    const rawMd = await request.get("/posts/stateless%EB%9E%80-%EB%AC%B4%EC%97%87%EC%9D%B8%EA%B0%80.md")
    expect(rawMd.status()).toBe(200)
    expect(await rawMd.text()).toContain("# Stateless란 무엇인가?")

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

    // 1. Direct entry to /?q=ㅅㅍ keeps query in URL & input and renders clean snippets without HTML comments
    await page.goto("/?q=%E3%85%85%E3%85%8D")
    const searchInput = page.locator('input[type="search"]').first()
    await expect(searchInput).toHaveValue("ㅅㅍ")
    await expect(page).toHaveURL(/\?q=%E3%85%85%E3%85%8D/)
    await expect(page.locator(".filterSummary")).toContainText('검색 "ㅅㅍ"')

    const cards = page.locator('[data-ui="feed-post-card"]')
    const statelessCard = cards.filter({ hasText: "Stateless란 무엇인가?" }).first()
    await expect(statelessCard).toBeVisible()
    await expect(statelessCard).not.toContainText("<!--")
    await expect(statelessCard).not.toContainText("aq-table")
    await expect(statelessCard).not.toContainText("---")

    // 2. Typing compatibility jamo ㅅㅍ from / writes compat jamo (%E3%85%85%E3%85%8D), not conjoining (%E1%84%89%E1%84%91),
    //    survives reload, and survives post navigation + browser Back (session restore)
    await page.goto("/")
    await searchInput.fill("ㅅㅍ")
    await expect(page).toHaveURL(/\?q=%E3%85%85%E3%85%8D/)
    expect(page.url()).not.toContain("%E1%84%89%E1%84%91")
    await expect(statelessCard).toBeVisible()
    await expect(statelessCard).not.toContainText("<!--")
    await expect(statelessCard).not.toContainText("aq-table")
    await expect(statelessCard).not.toContainText("---")

    await page.reload()
    await expect(searchInput).toHaveValue("ㅅㅍ")
    await expect(page).toHaveURL(/\?q=%E3%85%85%E3%85%8D/)
    await expect(statelessCard).toBeVisible()

    await statelessCard.locator("a").first().click()
    await expect(page).toHaveURL(/\/posts\//)
    await page.goBack()
    await expect(searchInput).toHaveValue("ㅅㅍ")
    await expect(page).toHaveURL(/\?q=%E3%85%85%E3%85%8D/)
    await expect(statelessCard).toBeVisible()

    // 3. Legacy conjoining jamo URL (?q=%E1%84%89%E1%84%91) restores compat jamo input & canonicalizes URL to %E3%85%85%E3%85%8D
    await page.goto("/?q=%E1%84%89%E1%84%91")
    await expect(searchInput).toHaveValue("ㅅㅍ")
    await expect(page).toHaveURL(/\?q=%E3%85%85%E3%85%8D/)
    expect(page.url()).not.toContain("%E1%84%89%E1%84%91")
    await expect(statelessCard).toBeVisible()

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
