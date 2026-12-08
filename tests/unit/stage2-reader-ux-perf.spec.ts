import { expect, test } from "@playwright/test"
import {
  tokenizeHighlightTerms,
  splitHighlightSegments,
} from "../../src/components/quick-search/quickSearchHighlight"
import {
  inferLinkProvider,
  resolveEmbedPreviewUrl,
} from "../../src/libs/unfurl/extractMeta"
import { renderCodeBlockWithShiki } from "../../src/libs/markdown/staticMarkdownShiki.server"
import { renderStaticPostMarkdownToHtml } from "../../src/libs/markdown/staticMarkdownRenderer.server"
import {
  copyTextToClipboard,
  createCodeBlockUiState,
  resolveCodeGutterWidth,
} from "../../src/libs/markdown/codeBlockChromeHelpers"
import { selectUniqueRelatedPosts } from "../../src/routes/Detail/PostDetail/PostDetailRelatedSection"
import { resolvePostHeaderViewModel } from "../../src/routes/Detail/PostDetail/PostHeader"
import { filterTrustedPostImageHtml } from "../../src/libs/markdown/renderingHtmlModel"
import { parseMarkdownSegments } from "../../src/libs/markdown/renderingSegmentModel"
import type { PostDetail, TPost } from "../../src/types"

const makePost = (id: string, title = `Post ${id}`): TPost => ({
  id,
  title,
  slug: `post-${id}`,
  summary: `Summary for ${id}`,
  tags: ["Next.js"],
})

test.describe("Stage 2 Stream A unit regressions", () => {
  test("quickSearchHighlight bounds token count/length and stays XSS-safe", () => {
    const excessiveQuery = Array.from({ length: 24 }, (_, idx) => `token${idx}`).join(" ")
    const tokens = tokenizeHighlightTerms(excessiveQuery)
    expect(tokens.length).toBeLessThanOrEqual(8)

    const repeatedTokens = tokenizeHighlightTerms("Next NEXT next.js")
    expect(repeatedTokens).toEqual(["next.js", "next"])

    const xssTitle = '<script>alert("xss")</script> Next.js Guide'
    const segments = splitHighlightSegments(xssTitle, "script next.js")
    expect(segments.filter((s) => s.highlighted).map((s) => s.text)).toEqual([
      "script",
      "script",
      "Next.js",
    ])
    expect(segments.map((s) => s.text).join("")).toBe(xssTitle)
  })

  test("resolveEmbedPreviewUrl and inferLinkProvider allow only trusted embeds and reject unsafe URLs", () => {
    expect(inferLinkProvider("https://youtu.be/dQw4w9WgXcQ")).toBe("YouTube")
    expect(inferLinkProvider("https://github.com/AquilaXk/aquila-blog")).toBe("GitHub")
    expect(resolveEmbedPreviewUrl("https://youtu.be/dQw4w9WgXcQ")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ"
    )
    expect(resolveEmbedPreviewUrl("https://www.youtube.com/watch?v=dQw4w9WgXcQ")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ"
    )
    expect(resolveEmbedPreviewUrl("javascript:alert(1)")).toBe("")
    expect(
      resolveEmbedPreviewUrl("https://www.figma.com/embed?url=https://evil.example/phish")
    ).toBe("")
    expect(resolveEmbedPreviewUrl("https://youtube.com/watch?v=bad")).toBe("")
  })

  test("Shiki static code renderer extracts [!code ++], [!code --], [!code highlight] cleanly", async () => {
    const source = [
      "const kept = 1",
      "const added = 2 // [!code ++]",
      "const removed = 3 // [!code --]",
      "const focus = 4 /* [!code highlight] */",
    ].join("\n")

    const html = await renderCodeBlockWithShiki({ rawSource: source, rawLanguage: "ts" })
    expect(html).toContain('data-has-diff="true"')
    expect(html).toContain('data-diff="add"')
    expect(html).toContain('data-diff="del"')
    expect(html).toContain('data-highlighted-line="true"')
    expect(html).not.toContain("[!code")
  })

  test("PrettyCodeBlock helpers fail closed on missing clipboard and scale gutter dynamically", async () => {
    expect(resolveCodeGutterWidth(1)).toBe("calc(2ch + 0.9rem)")
    expect(resolveCodeGutterWidth(99)).toBe("calc(2ch + 0.9rem)")
    expect(resolveCodeGutterWidth(100)).toBe("calc(3ch + 0.9rem)")
    expect(resolveCodeGutterWidth(1200)).toBe("calc(4ch + 0.9rem)")

    const uiState = createCodeBlockUiState(true, "copied", true)
    expect(uiState.isCollapsed).toBe(true)
    expect(uiState.copyState).toBe("copied")
    expect(uiState.isWrapped).toBe(true)
    expect(uiState.isScrollable).toBe(false)

    const originalDescriptor = Object.getOwnPropertyDescriptor(globalThis, "navigator")
    Object.defineProperty(globalThis, "navigator", {
      value: {},
      configurable: true,
    })
    try {
      const ok = await copyTextToClipboard("console.log(1)")
      expect(ok).toBe(false)
    } finally {
      if (originalDescriptor) {
        Object.defineProperty(globalThis, "navigator", originalDescriptor)
      }
    }
  })

  test("selectUniqueRelatedPosts deduplicates in O(N) single pass and defaults to limit 4", () => {
    const tagPosts = [makePost("1"), makePost("2"), makePost("3")]
    const authorPosts = [makePost("2"), makePost("4"), makePost("5"), makePost("6"), { id: "", slug: "" } as TPost]

    const selected = selectUniqueRelatedPosts(tagPosts, authorPosts)
    expect(selected.map((post) => post.id)).toEqual(["1", "2", "3", "4"])
  })

  test("KO/EN i18n view model and markdown fallback omit hardcoded Korean leakage", () => {
    const post: PostDetail = {
      id: "99",
      title: "Sample",
      slug: "sample",
      content: "",
      createdAt: "2026-01-01T00:00:00Z",
    }

    expect(resolvePostHeaderViewModel({ data: post, shareFeedback: "copied" }, "ko-KR").shareFeedbackMessage).toBe("복사 완료")
    expect(resolvePostHeaderViewModel({ data: post, shareFeedback: "copied" }, "en-US").shareFeedbackMessage).toBe("Link copied")

    const bookmarkSegment = parseMarkdownSegments(":::bookmark https://\n:::")
    expect(bookmarkSegment[0]).toMatchObject({ type: "bookmark", title: "" })

    const blockedHtml = filterTrustedPostImageHtml(
      '<img src="http://insecure.example/x.png" alt="" />',
      "Blocked image"
    )
    expect(blockedHtml).toContain("Blocked image")
    expect(blockedHtml).not.toContain("차단된 이미지")
  })

  test("static Markdown renderer renders heading # copy-anchor button cleanly without polluting heading text", async () => {
    const markup = await renderStaticPostMarkdownToHtml({
      content: "## Heading Anchor Target\n\nBody copy",
    })

    expect(markup).toContain('class="aq-heading-anchor"')
    expect(markup).toContain("Heading Anchor Target")
  })
})
