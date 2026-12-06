import fs from "node:fs"
import path from "node:path"
import { expect, test } from "@playwright/test"
import { parseSvgViewBoxNumbers } from "../../src/libs/markdown/mermaidRuntimeOverlay"
import { normalizeSoftBreakChildren } from "../../src/libs/markdown/MarkdownRendererInline"
import { syncResponsiveTables } from "../../src/libs/markdown/hooks/useResponsiveTableEffect"
import { selectUniqueRelatedPosts } from "../../src/routes/Detail/PostDetail/PostDetailRelatedSection"
import { INITIAL_RAIL_UI_STATE } from "../../src/routes/Detail/PostDetail"
import {
  INITIAL_TAG_EXPAND_STATE,
  toggleTagExpandTarget,
} from "../../src/routes/Feed/TagList"
import type { TPost } from "../../src/types"

const repoRoot = process.cwd()
const readRepoFile = (relativePath: string) =>
  fs.readFileSync(path.join(repoRoot, relativePath), "utf8")

const makePost = (id: string, slug = `post-${id}`): TPost => ({
  id,
  slug,
  title: `Title ${id}`,
  summary: `Summary ${id}`,
  date: { start_date: "2026-10-25" },
  status: ["Public"],
  type: ["Post"],
  tags: ["perf"],
  category: ["Tech"],
  author: [{ id: "1", name: "Author" }],
  createdTime: "2026-10-25T00:00:00.000Z",
  fullWidth: false,
})

test.describe("wave-5 public UX, responsive layout, and hot-path optimizations", () => {
  test("parseSvgViewBoxNumbers parses 4-number SVG viewBoxes in a single pass without regex splitting", () => {
    expect(parseSvgViewBoxNumbers("0 0 840 420")).toEqual([0, 0, 840, 420])
    expect(parseSvgViewBoxNumbers("  -12.5, 8.25 , 640.5 , 320.75  ")).toEqual([
      -12.5, 8.25, 640.5, 320.75,
    ])
    expect(parseSvgViewBoxNumbers("0\t0\n100\r200")).toEqual([0, 0, 100, 200])
    expect(parseSvgViewBoxNumbers("")).toBeNull()
    expect(parseSvgViewBoxNumbers("0 0 100")).toBeNull()
    expect(parseSvgViewBoxNumbers("0 0 100 200 300")).toBeNull()
    expect(parseSvgViewBoxNumbers("0 0 NaN 200")).toBeNull()
  })

  test("selectUniqueRelatedPosts deduplicates primary and fallback posts in a single pass with early exit", () => {
    const p1 = makePost("1")
    const p2 = makePost("2")
    const p3 = makePost("3")
    const p4 = makePost("4")
    const invalidPost = makePost("", "post-5")
    const sluglessValidPost = makePost("6", "")

    expect(
      selectUniqueRelatedPosts([p1, p2, p1, invalidPost], [p2, p3, p4], 3)
    ).toEqual([p1, p2, p3])
    expect(selectUniqueRelatedPosts([p1, sluglessValidPost], [p3], 3)).toEqual([
      p1,
      sluglessValidPost,
      p3,
    ])
    expect(selectUniqueRelatedPosts([p1, p2, p3], [p4], 2)).toEqual([p1, p2])
    expect(selectUniqueRelatedPosts([], [p3, p4], 1)).toEqual([p3])
    expect(selectUniqueRelatedPosts([p1], [p2], 0)).toEqual([])
  })

  test("normalizeSoftBreakChildren preserves strings without newlines and splits newline strings via indexOf", () => {
    const singlePlain = "plain text without line break"
    expect(normalizeSoftBreakChildren(singlePlain)).toBe(singlePlain)

    const converted = normalizeSoftBreakChildren(["line one\nline two", "no break"]) as unknown[]
    expect(Array.isArray(converted)).toBe(true)
    expect(converted[0]).toBe("line one")
    expect((converted[1] as { type?: string })?.type).toBe("br")
    expect(converted[2]).toBe("line two")
    expect(converted[3]).toBe("no break")
  })

  test("syncResponsiveTables short-circuits when root contains no table element", () => {
    let querySelectorAllCalls = 0
    const rootWithoutTable = {
      querySelector: () => null,
      querySelectorAll: () => {
        querySelectorAllCalls += 1
        return []
      },
    } as unknown as HTMLElement

    syncResponsiveTables(rootWithoutTable)
    expect(querySelectorAllCalls).toBe(0)
  })

  test("explicit UI state models for PostDetail rail UI and TagList expand state toggle independently", () => {
    expect(INITIAL_RAIL_UI_STATE).toEqual({
      showDetailedToc: false,
      rightHybridRailActive: false,
    })

    expect(INITIAL_TAG_EXPAND_STATE).toEqual({
      desktop: false,
      chip: false,
    })
    const desktopExpanded = toggleTagExpandTarget(INITIAL_TAG_EXPAND_STATE, "desktop")
    expect(desktopExpanded).toEqual({ desktop: true, chip: false })
    const bothExpanded = toggleTagExpandTarget(desktopExpanded, "chip")
    expect(bothExpanded).toEqual({ desktop: true, chip: true })
    expect(toggleTagExpandTarget(bothExpanded, "desktop")).toEqual({ desktop: false, chip: true })
  })

  test("enforces Wave-5 public UX, responsive touch targets, hover guards, and hot-path contracts", () => {
    const postCard = readRepoFile("src/routes/Feed/PostList/PostCard.tsx")
    expect(postCard).not.toContain("&:last-of-type {\n    border-bottom: 0;\n  }")
    expect(postCard).not.toContain("999px")

    const postList = readRepoFile("src/routes/Feed/PostList/index.tsx")
    expect(postList).toContain(".deferredPostCardWrap:last-child")
    expect(postList).toContain("checkTriggerViewport")

    const codeStyles = readRepoFile(
      "src/libs/markdown/components/MarkdownRendererRootCodeStyles.ts"
    )
    expect(codeStyles).toContain("touch-action: pan-x;")
    expect(codeStyles).toContain(".aq-code-copy.is-failed")

    const tableStyles = readRepoFile(
      "src/libs/markdown/components/MarkdownRendererRootTableToggleStyles.ts"
    )
    expect(tableStyles).toContain("touch-action: pan-x pan-y;")

    const postDetailIndex = readRepoFile("src/routes/Detail/PostDetail/index.tsx")
    expect(postDetailIndex).toContain("tocScrollLockRef")
    expect(postDetailIndex).toContain("railUiState")

    const postDetailMobileToc = readRepoFile(
      "src/routes/Detail/PostDetail/PostDetailMobileToc.tsx"
    )
    expect(postDetailMobileToc).toContain("mobileTocDepthToggle")
    expect(postDetailMobileToc).toContain(
      'querySelector<HTMLElement>("summary")?.focus({ preventScroll: true })'
    )

    const engagementActions = readRepoFile(
      "src/routes/Detail/PostDetail/usePostDetailEngagementActions.ts"
    )
    expect(engagementActions).toContain("if (promptResult !== null)")

    const mermaidRender =
      readRepoFile("src/libs/markdown/mermaidRuntimeRender.ts") +
      readRepoFile("src/libs/markdown/mermaidRuntimeGeometry.ts")
    expect(mermaidRender).toContain("mermaidRenderedWidth")
    expect(mermaidRender).toContain("clearBlockCache")

    const lightboxOverlay = readRepoFile("src/libs/markdown/imageLightboxOverlay.ts")
    expect(lightboxOverlay).toContain("image.draggable = false")
    expect(lightboxOverlay).toContain('stageImg.style.transformOrigin = "center center"')
    expect(lightboxOverlay).toContain("LIGHTBOX_SCROLL_CLOSE_DELTA_PX = 24")

    const navBar = readRepoFile("src/layouts/RootLayout/Header/NavBar.tsx")
    expect(navBar).toContain("router.asPath.split(\"#\")[1]")
    expect(navBar).toContain("min-width: ${control.lg}px;")

    const feedExplorer = readRepoFile("src/routes/Feed/FeedExplorer.tsx")
    expect(feedExplorer).toContain("data-selected={sortMode === option.value}")
    expect(feedExplorer).toContain("onBlur={(event) => {")

    const modalFocusTrap = readRepoFile("src/design-system/useModalFocusTrap.ts")
    expect(modalFocusTrap).toContain("!container.contains(activeElement)")

    const aboutPage = readRepoFile("src/pages/about.tsx")
    expect(aboutPage).toContain('adminProfile.aboutProjectSectionTitle?.trim() || "Projects"')

    const heroParticles = readRepoFile("src/routes/Company/CompanyHeroParticles.tsx")
    expect(heroParticles).toContain("const syncRect = () => {")
    expect(heroParticles).toContain('window.addEventListener("scroll", markRectDirty, { passive: true })')
  })
})
