import fs from "node:fs"
import path from "node:path"
import { expect, test } from "@playwright/test"
import { colors } from "../../src/styles/colors"
import { semanticColors } from "../../src/design-system/tokens"
import { createTheme } from "../../src/styles/theme"
import { primaryLinks } from "../../src/layouts/RootLayout/Header/NavBarSearchModel"
import { resolveActiveTocIdFromOffsets } from "../../src/routes/Detail/PostDetail/PostDetailTocModel"
import {
  buildPostDetailMetadata,
  resolvePostRawMarkdownPath,
} from "../../src/routes/Detail/PostDetail/postDetailMetadataModel"
import { renderStaticPostMarkdownToHtml } from "../../src/libs/markdown/staticMarkdownRenderer.server"
import { splitHighlightSegments } from "../../src/components/quick-search/quickSearchHighlight"
import {
  QUICK_SEARCH_RECENT_MAX_ITEMS,
  QUICK_SEARCH_RECENT_STORAGE_KEY,
  clearRecentQuickSearches,
  readRecentQuickSearches,
  removeRecentQuickSearch,
  saveRecentQuickSearch,
} from "../../src/components/quick-search/quickSearchRecent"
import type { TPost } from "../../src/types"

const ROOT_DIR = process.cwd()
const readRepoFile = (relPath: string) => fs.readFileSync(path.join(ROOT_DIR, relPath), "utf8")

test.describe("Phase B UI/UX & Accessibility Polish (UX-1..UX-8)", () => {
  test("UX-1: focus ring and accentLink meet WCAG 2.2 AA contrast tokens and input controls use --aq-border-strong", () => {
    const theme = createTheme({ scheme: "light" })
    const semantic = semanticColors(theme)

    expect(colors.light.accentLink).toBe("#5937c7")
    expect(colors.light.focusRing).toBe("#6644d6")
    expect(semantic.accentLink).toBe("#5937c7")
    expect(semantic.focusRing).toBe("#6644d6")

    const themeProvider = readRepoFile("src/styles/ThemeProvider.tsx")
    expect(themeProvider).toContain("--aq-focus-ring: ${lightColors.focusRing};")
    expect(themeProvider).toContain("--article-readable-width: 44rem;")

    const searchInput = readRepoFile("src/routes/Feed/SearchInput.tsx")
    expect(searchInput).toContain("border: 1px solid var(--aq-border-strong);")

    const feedExplorerStyles = readRepoFile("src/routes/Feed/FeedExplorer.styles.ts")
    expect(feedExplorerStyles).toContain("border: 1px solid var(--aq-border-strong);")
  })

  test("UX-2 & UX-3: header Topics routes to /tags, desktop links use <nav>, PostHeader renders breadcrumb without duplicate header reading time, sidebar has unique aria-label", () => {
    const topicsEntry = primaryLinks.find(([id]) => id === "topics")
    expect(topicsEntry?.[2]).toBe("/tags")

    const navBar = readRepoFile("src/layouts/RootLayout/Header/NavBar.tsx")
    expect(navBar).toContain('<nav className="desktopLinks" aria-label={t("navMenu")}>')
    expect(navBar).toContain("prefetchStaticSearchAssets()")
    expect(navBar).toContain("searchPillKbd")

    const tagList = readRepoFile("src/routes/Feed/TagList.tsx")
    expect(tagList).toContain('href="/tags"')
    expect(tagList).toContain("padding: 0.25rem 0.75rem;")

    const postHeader = readRepoFile("src/routes/Detail/PostDetail/PostHeader.tsx")
    expect(postHeader).not.toContain('data-ui="header-reading-time"')
    expect(postHeader).toContain('className="headerBreadcrumb"')

    const postCard = readRepoFile("src/routes/Feed/PostList/PostCard.tsx")
    expect(postCard).not.toContain('className="readingTime"')

    const rails = readRepoFile("src/routes/Detail/PostDetail/PostDetailDesktopRails.tsx")
    expect(rails).toContain('className="postSidebar" aria-label={t("postSidebarAria")}')
    expect(rails).not.toContain("sidebarAdjacentGroup")
  })

  test("UX-4 & UX-6: TOC activates last heading near bottom, PostDetail binds --article-readable-width & zIndexes.header + 1, raw .md & feeds are wired", () => {
    const offsets = [
      { id: "intro", topDoc: 100 },
      { id: "details", topDoc: 800 },
      { id: "summary", topDoc: 1900 },
    ]
    expect(resolveActiveTocIdFromOffsets(offsets, 200, 100)).toBe("intro")
    expect(
      resolveActiveTocIdFromOffsets(offsets, 1200, 100, {
        innerHeight: 800,
        scrollHeight: 2004,
      })
    ).toBe("summary")

    const detailStyles = readRepoFile("src/routes/Detail/PostDetail/PostDetail.styles.ts")
    expect(detailStyles).toContain("max-width: var(--article-readable-width, 44rem);")
    expect(detailStyles).toContain("z-index: ${zIndexes.header + 1};")

    const listedPost: TPost = {
      id: "1",
      slug: "hello-world",
      title: "Hello World",
      summary: "Summary",
      type: ["Post"],
      status: ["Public"],
      published: true,
      listed: true,
      tags: ["Kotlin"],
      createdTime: "2026-01-01T00:00:00.000Z",
      date: { start_date: "2026-01-01" },
    }
    expect(resolvePostRawMarkdownPath(listedPost)).toBe("/posts/hello-world.md")
    expect(buildPostDetailMetadata(listedPost).alternateMarkdownUrl).toBe("/posts/hello-world.md")
    expect(resolvePostRawMarkdownPath({ ...listedPost, listed: false })).toBeUndefined()
    expect(resolvePostRawMarkdownPath({ ...listedPost, type: ["Paper"] })).toBeUndefined()

    const metaConfig = readRepoFile("src/components/MetaConfig/index.tsx")
    expect(metaConfig).toContain('rel="alternate" type="text/markdown"')

    const footer = readRepoFile("src/layouts/RootLayout/Footer.tsx")
    expect(footer).toContain('href="/rss.xml"')
    expect(footer).toContain('href="/feed.json"')
    expect(footer).toContain('href="/llms.txt"')

    const seriesCard = readRepoFile("src/routes/Detail/PostDetail/PostDetailSeriesCard.tsx")
    expect(seriesCard).toContain('data-ui="series-adjacent-nav"')
  })

  test("UX-5: static markdown marks data-i18n-key attributes and enhancer uses <div> popover, figcaption, LQIP cleanup, and live announcement", async () => {
    const html = await renderStaticPostMarkdownToHtml({
      content: [
        "## 제목 테스트",
        "",
        "본문 각주[^1]",
        "",
        "> [!TIP]",
        "> 기본 제목 콜아웃",
        "",
        "| A | B |",
        "| --- | --- |",
        "| 1 | 2 |",
        "",
        "[^1]: 설명",
      ].join("\n"),
    })
    expect(html).toContain('data-i18n-key="headingCopyAnchorAria"')
    expect(html).toContain('data-i18n-key="markdownFootnotesHeading"')
    expect(html).toContain('data-i18n-key="markdownFootnoteBackrefAria"')
    expect(html).toContain('data-i18n-key="markdownFootnoteRefPrefix"')
    expect(html).toContain('data-i18n-key="markdownTableScrollAria"')
    expect(html).toContain('data-i18n-key="calloutTitleTip"')

    const enhancer = readRepoFile("src/libs/markdown/StaticPostHtmlClientEnhancer.tsx")
    expect(enhancer).toContain("const LinkPreviewPopover = styled.div")
    expect(enhancer).not.toContain("const LinkPreviewPopover = styled.aside")
    expect(enhancer).toContain('img.closest("figure")?.querySelector("figcaption")')
    expect(enhancer).toContain('img.style.backgroundImage = "none"')
    expect(enhancer).toContain("(pointer: coarse)")
    expect(enhancer).toContain("useLayoutEffect")
    expect(enhancer).toContain('aria-live="polite"')
  })

  test("UX-7: quickSearchHighlight highlights Korean choseong spans and quickSearchRecent caps & removes entries safely", () => {
    const segments = splitHighlightSegments("스프링 데이터 JPA 튜닝", "ㅅㅍㄹ")
    expect(segments).toEqual([
      { text: "스프링", highlighted: true },
      { text: " 데이터 JPA 튜닝", highlighted: false },
    ])

    const mixedSegments = splitHighlightSegments("코틀린 코루틴과 ㅅㅍㄹ 가이드", "ㅋㅌㄹ")
    expect(mixedSegments).toEqual([
      { text: "코틀린", highlighted: true },
      { text: " 코루틴과 ㅅㅍㄹ 가이드", highlighted: false },
    ])

    const backing = new Map<string, string>()
    const mockStorage = {
      getItem: (key: string) => backing.get(key) ?? null,
      setItem: (key: string, value: string) => {
        backing.set(key, value)
      },
      removeItem: (key: string) => {
        backing.delete(key)
      },
      clear: () => backing.clear(),
      key: (idx: number) => Array.from(backing.keys())[idx] ?? null,
      get length() {
        return backing.size
      },
    }
    const prevWindow = (globalThis as { window?: unknown }).window
    ;(globalThis as { window?: unknown }).window = { localStorage: mockStorage }
    try {
      expect(readRecentQuickSearches()).toEqual([])
      for (let i = 1; i <= 7; i += 1) {
        saveRecentQuickSearch(`query-${i}`)
      }
      const saved = readRecentQuickSearches()
      expect(saved).toHaveLength(QUICK_SEARCH_RECENT_MAX_ITEMS)
      expect(saved[0]).toBe("query-7")
      expect(backing.has(QUICK_SEARCH_RECENT_STORAGE_KEY)).toBe(true)

      const afterRemove = removeRecentQuickSearch("query-6")
      expect(afterRemove).not.toContain("query-6")

      expect(clearRecentQuickSearches()).toEqual([])
      expect(backing.has(QUICK_SEARCH_RECENT_STORAGE_KEY)).toBe(false)
    } finally {
      ;(globalThis as { window?: unknown }).window = prevWindow
    }

    const palette = readRepoFile("src/components/quick-search/QuickSearchPalette.tsx")
    expect(palette).not.toContain("QUICK_SEARCH_LABELS")
    expect(palette).toContain("quickSearchOfflineError")

    const errorView = readRepoFile("src/routes/Error/index.tsx")
    expect(errorView).toContain('href="/series"')
    expect(errorView).toContain('href="/tags"')
    expect(errorView).toContain("aq:open-quick-search")
  })

  test("UX-8: /company uses lightweight canonical redirect, surfaces expose breadcrumbs & English notice, and KO_COLLATOR is unified", () => {
    const companyPage = readRepoFile("src/pages/company/index.tsx")
    expect(companyPage).toContain('rel="canonical"')
    expect(companyPage).toContain('httpEquiv="refresh"')
    expect(companyPage).toContain('content="0;url=/projects"')
    expect(companyPage).not.toContain("../projects")

    const downloadView = readRepoFile("src/routes/Company/CompanyDownloadPageView.tsx")
    expect(downloadView).toContain('data-ui="surface-breadcrumb"')
    expect(downloadView).toContain('data-ui="surface-language-notice"')

    const easySubwayView = readRepoFile("src/routes/EasySubway/EasySubwayPageView.tsx")
    expect(easySubwayView).toContain('data-ui="surface-breadcrumb"')
    expect(easySubwayView).toContain('data-ui="surface-language-notice"')

    const companyView = readRepoFile("src/routes/Company/CompanyPageView.tsx")
    expect(companyView).toContain('data-ui="surface-language-notice"')

    const mobileMenuStyles = readRepoFile("src/layouts/RootLayout/Header/NavBarMobileMenu.styles.ts")
    expect(mobileMenuStyles).toContain("env(safe-area-inset-top")

    for (const relPath of [
      "src/hooks/useTagsQuery.ts",
      "src/libs/utils/category.ts",
      "src/routes/Series/SeriesArchiveModel.ts",
    ]) {
      const source = readRepoFile(relPath)
      expect(source).toContain('import { KO_COLLATOR } from "@shared/utils"')
      expect(source).not.toContain('new Intl.Collator("ko")')
    }
  })
})
