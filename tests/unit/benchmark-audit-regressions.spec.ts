import { expect, test } from "@playwright/test"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { renderStaticPostMarkdownToHtml } from "../../src/libs/markdown/staticMarkdownRenderer.server"
import { renderCodeBlockWithShiki } from "../../src/libs/markdown/staticMarkdownShiki.server"
import { parseStandaloneMarkdownImageLine } from "../../src/libs/markdown/renderingImageModel"
import { parseMarkdownSegments } from "../../src/libs/markdown/renderingSegmentModel"
import { createMarkdownDocumentInsights } from "../../src/libs/markdown/markdownDocumentInsights"
import { resolveInlineColorValue } from "../../src/libs/markdown/inlineColor"
import { estimateMixedReadingStats } from "../../src/libs/markdown/readingTimeModel"
import { extractFirstPostContentImageUrl } from "../../src/libs/markdown/extractFirstContentImageUrl"
import { inferLinkProvider, resolveEmbedPreviewUrl } from "../../src/libs/unfurl/extractMeta"
import { buildHomePageJsonLd } from "../../src/libs/seoJsonLd"
import { isPublicBlogRoutePath } from "../../src/layouts/RootLayout"

const importMjs = async <T = Record<string, any>>(relPath: string): Promise<T> => {
  const fullPath = path.resolve(process.cwd(), relPath)
  return (await Function("u", "return import(u)")(pathToFileURL(fullPath).href)) as T
}

test.describe("Benchmark audit P0-P2 regression suite", () => {
  test("P0: footnotes emit data-footnote-ref, multiple backrefs, and <h2> heading; standalone images use .aq-image-frame, custom width, and title-only figcaption", async () => {
    const md = [
      "첫 참조[^a]와 두 번째 참조[^a].",
      "",
      '![대체 텍스트](/post-images/demo.webp "캡션 문구 width=600") {align=center}',
      "",
      "![캡션 없는 이미지](/post-images/nocap.webp)",
      "",
      '<!-- aq-table {"headerRow":false,"headerColumn":true} -->',
      "| A | B |",
      "| --- | --- |",
      "| 키 | 값 |",
      "",
      "[^a]: 각주 설명입니다.",
    ].join("\n")

    const parsed = parseStandaloneMarkdownImageLine(
      '![대체 텍스트](/post-images/demo.webp "캡션 문구 width=600") {align=center}'
    )
    expect(parsed?.title).toBe("캡션 문구")
    expect(parsed?.widthPx).toBe(600)

    const html = await renderStaticPostMarkdownToHtml({ content: md })
    expect(html).toContain('data-footnote-ref="true"')
    expect(html).toContain('data-footnote-backref="true"')
    expect(html).toContain('href="#aq-footnote-ref-1-1"')
    expect(html).toContain('href="#aq-footnote-ref-1-2"')
    expect(html).toContain('<h2 id="aq-footnotes-heading" data-i18n-key="markdownFootnotesHeading">각주</h2>')

    expect(html).toContain('class="aq-image-frame aq-image-figure" data-align="center" data-width-mode="custom" style="--aq-image-width:600px"')
    expect(html).toContain("<figcaption>캡션 문구</figcaption>")
    expect(html).not.toContain("<figcaption>캡션 없는 이미지</figcaption>")

    expect(html).toContain('<div class="aq-table-shell"><div class="aq-table-scroll"')
    expect(html).toContain('data-header-row="false"')
    expect(html).toContain('data-header-column="true"')
    expect(html).toContain('data-header-col-cell="true"')
  })

  test("P0: unified feed HTML renders tables, ordered lists, <hr>, strikethrough, highlights, directives, and strips multi-line comments", async () => {
    const { markdownToFeedHtml } = await importMjs<{
      markdownToFeedHtml: (md: string, siteUrl: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")

    const md = [
      "<!-- multi-line",
      "comment -->",
      "",
      "| 열1 | 열2 |",
      "| --- | --- |",
      "| 값1 | 값2 |",
      "",
      "1. 첫째",
      "2. 둘째",
      "",
      "---",
      "",
      "~~취소~~ ==강조== _기울임_ <u>밑줄</u> <kbd>Cmd</kbd>",
      "",
      ':::toggle title="토글 제목"',
      "토글 본문",
      ":::",
      "",
      ':::bookmark https://example.com title="예제 사이트"',
      ":::",
    ].join("\n")

    const html = markdownToFeedHtml(md, "https://www.aquilaxk.site")
    expect(html).toContain("<table>")
    expect(html).toContain("<ol>")
    expect(html).toContain("<hr>")
    expect(html).not.toContain("<p>---</p>")
    expect(html).toContain("<del>취소</del>")
    expect(html).toContain("<mark>강조</mark>")
    expect(html).toContain("<em>기울임</em>")
    expect(html).toContain("<u>밑줄</u>")
    expect(html).toContain("<kbd>Cmd</kbd>")
    expect(html).toContain("<details><summary>토글 제목</summary>")
    expect(html).toContain('<a href="https://example.com">예제 사이트</a>')
    expect(html).not.toContain("multi-line")
  })

  test("P1: callout aliases, untitled list preservation, inline markdown titles, safe inline tags, soft breaks, and ghost TOC exclusion", async () => {
    const md = [
      "<!--",
      "## 주석 속 유령 헤딩",
      "-->",
      "",
      ":::callout tip",
      "### 콜아웃 승격 헤딩",
      "본문",
      ":::",
      "",
      ":::example",
      "- **첫 목록 항목**",
      "- 둘째 목록 항목",
      ":::",
      "",
      ":::callout info title=\"`useEffect` **핵심**\"",
      "<u>밑줄</u>과 <kbd>Ctrl</kbd>과 H<sub>2</sub>O와 2<sup>10</sup>",
      ":::",
      "",
      "**첫 줄**",
      "**둘째 줄**",
      "",
      "## 실제 본문 헤딩",
    ].join("\n")

    const insights = createMarkdownDocumentInsights(md)
    expect(insights.headings.map((h) => h.label)).toEqual(["실제 본문 헤딩"])

    const segments = parseMarkdownSegments(md)
    const exampleSeg = segments.find((s) => s.type === "callout" && s.kind === "example")
    expect(exampleSeg).toEqual(
      expect.objectContaining({
        type: "callout",
        kind: "example",
        title: "",
      })
    )

    const html = await renderStaticPostMarkdownToHtml({ content: md })
    expect(html).toContain('aria-label="useEffect 핵심"')
    expect(html).toContain("<code>useEffect</code> <strong>핵심</strong>")
    expect(html).toContain("<u>밑줄</u>")
    expect(html).toContain("<kbd>Ctrl</kbd>")
    expect(html).toContain("<sub>2</sub>")
    expect(html).toContain("<sup>10</sup>")
    expect(html).toContain("<li><strong>첫 목록 항목</strong></li>")
    expect(html).toMatch(/<strong>첫 줄<\/strong><br>\s*<strong>둘째 줄<\/strong>/)
  })

  test("P1: Notion converter maps background highlights, handles list-nested blocks, 10+ ordered list indents, parens in URLs, and table metadata comments", async () => {
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[]) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")

    const blocks = [
      {
        id: "p1",
        type: "paragraph",
        paragraph: {
          rich_text: [
            {
              plain_text: "하이라이트",
              annotations: { color: "yellow_background" },
            },
            { plain_text: " " },
            {
              plain_text: "위키 링크",
              href: "https://en.wikipedia.org/wiki/Rust_(programming_language)",
              annotations: {},
            },
          ],
        },
      },
      ...Array.from({ length: 10 }, (_, idx) => ({
        id: `num-${idx + 1}`,
        type: "numbered_list_item",
        numbered_list_item: { rich_text: [{ plain_text: `항목 ${idx + 1}` }] },
        ...(idx === 9
          ? {
              children: [
                {
                  id: "child-p",
                  type: "paragraph",
                  paragraph: { rich_text: [{ plain_text: "열 번째 하위 문단" }] },
                },
                {
                  id: "child-bm",
                  type: "bookmark",
                  bookmark: { url: "https://example.com/nested", caption: [{ plain_text: "중첩 링크" }] },
                },
              ],
            }
          : {}),
      })),
      {
        id: "tbl-nh",
        type: "table",
        table: { has_column_header: false, has_row_header: true },
        children: [
          {
            id: "r1",
            type: "table_row",
            table_row: { cells: [[{ plain_text: "항목" }], [{ plain_text: "값" }]] },
          },
        ],
      },
    ]

    const md = await notionBlocksToMarkdown(blocks)
    expect(md).toContain("==하이라이트==")
    expect(md).toContain("[위키 링크](<https://en.wikipedia.org/wiki/Rust_(programming_language)>)")
    expect(md).toContain("10. 항목 10\n    열 번째 하위 문단")
    expect(md).toContain("    [중첩 링크](https://example.com/nested)")
    expect(md).not.toContain("    :::bookmark")
    expect(md).toContain('<!-- aq-table {"headerRow":false,"headerColumn":true} -->')
  })

  test("P1/P2: inline colors meet WCAG AA contrast, /tags is public blog route, SearchAction uses ?q=, bookmark thumbnails excluded from OG", () => {
    const hexLum = (hex: string) => {
      const h = hex.replace("#", "")
      const [r, g, b] = [0, 2, 4]
        .map((i) => Number.parseInt(h.slice(i, i + 2), 16) / 255)
        .map((c) => (c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
      return 0.2126 * r! + 0.7152 * g! + 0.0722 * b!
    }
    const contrast = (a: string, b: string) => {
      const la = hexLum(a)
      const lb = hexLum(b)
      return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05)
    }

    for (const token of ["blue", "red", "purple", "pink", "gray", "brown", "teal", "cyan", "amber"]) {
      const resolved = resolveInlineColorValue(token)
      expect(resolved).toBeTruthy()
      expect(contrast(resolved!, "#faf9fe")).toBeGreaterThanOrEqual(4.5)
      expect(contrast(resolved!, "#f4f2fb")).toBeGreaterThanOrEqual(4.5)
    }

    expect(isPublicBlogRoutePath("/tags")).toBe(true)
    expect(isPublicBlogRoutePath("/tags/[tag]")).toBe(true)

    const homeLd = buildHomePageJsonLd({
      siteUrl: "https://www.aquilaxk.site",
      title: "AquilaLog",
      description: "desc",
      language: "ko",
    }) as any
    expect(homeLd.potentialAction.target.urlTemplate).toBe(
      "https://www.aquilaxk.site/?q={search_term_string}"
    )

    const htmlWithCardOnly =
      '<div class="aq-bookmark-card"><div class="aq-link-card-thumb"><img src="https://evil.example/og.png" /></div></div>'
    expect(extractFirstPostContentImageUrl("", htmlWithCardOnly)).toBe("")
  })

  test("P2: reading stats parity strips math/tilde/4-colon fences, Shiki supports dynamic languages + fontStyle without data-raw-code, Mermaid extracts indented/quoted blocks, YouTube supports shorts/live/nocookie", async () => {
    const { stripMarkdownForReadingStats } = await importMjs<{
      stripMarkdownForReadingStats: (md: string) => string
    }>("scripts/notion/reading-stats.mjs")
    const { extractMermaidBlocksFromMarkdown } = await importMjs<{
      extractMermaidBlocksFromMarkdown: (md: string) => string[]
    }>("scripts/notion/prerender-mermaid.mjs")

    const sampleStatsMd = [
      "~~~~ts",
      "const ignoredCode = 12345",
      "~~~~",
      "",
      "::::callout tip",
      "$$\\sum_{i=1}^{n} x_i$$",
      "본문 $E = mc^2$ [[target|표시라벨]]",
      "::::",
    ].join("\n")

    const strippedScript = stripMarkdownForReadingStats(sampleStatsMd)
    expect(strippedScript).not.toContain("ignoredCode")
    expect(strippedScript).not.toContain("sum_")
    expect(strippedScript).toContain("표시라벨")
    const stats = estimateMixedReadingStats(sampleStatsMd)
    expect(stats.latinWordCount).toBe(0)

    const swiftHtml = await renderCodeBlockWithShiki({
      rawSource: "// comment\nlet x: Int = 42",
      rawLanguage: "swift",
    })
    expect(swiftHtml).toContain("style=\"color:")
    expect(swiftHtml).not.toContain("data-raw-code=")

    const mermaidMd = [
      "> ```mermaid",
      "> graph TD",
      ">   A --> B",
      "> ```",
      "",
      "    ```mermaid",
      "    sequenceDiagram",
      "      C->>D: Hi",
      "    ```",
    ].join("\n")
    const extractedMermaid = extractMermaidBlocksFromMarkdown(mermaidMd)
    expect(extractedMermaid).toHaveLength(2)
    expect(extractedMermaid[0]).toContain("A --> B")
    expect(extractedMermaid[1]).toContain("C->>D: Hi")

    expect(inferLinkProvider("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe("YouTube")
    expect(resolveEmbedPreviewUrl("https://m.youtube.com/shorts/dQw4w9WgXcQ")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ"
    )
    expect(resolveEmbedPreviewUrl("https://www.youtube-nocookie.com/live/dQw4w9WgXcQ")).toBe(
      "https://www.youtube.com/embed/dQw4w9WgXcQ"
    )

    const embedHtml = await renderStaticPostMarkdownToHtml({
      content: ":::embed https://www.youtube.com/shorts/dQw4w9WgXcQ\n:::",
    })
    expect(embedHtml).toContain('referrerpolicy="strict-origin-when-cross-origin"')
    expect(embedHtml).not.toContain("allow-scripts allow-same-origin")
  })

  test("Review fixes: valid code line min-height CSS, heading aria-label without button pollution, empty headerRow thead omission, feed color/highlight/aq-quote/inline-code/bookmark-meta handling, indented/mid-line ghost TOC, and underscore inline titles", async () => {
    const fs = await import("node:fs")
    const codeStylesSrc = fs.readFileSync(
      path.resolve(process.cwd(), "src/libs/markdown/components/MarkdownRendererRootCode.module.css"),
      "utf8"
    )
    expect(codeStylesSrc).not.toContain("codeLineHeight}em")
    expect(codeStylesSrc).toContain("min-height: 1.5rem;")

    // Heading aria-label isolates heading accessible name from child copy button
    const headingAndTableHtml = await renderStaticPostMarkdownToHtml({
      content: [
        "## 시작하며",
        "",
        '<!-- aq-table {"headerRow":false,"headerColumn":true} -->',
        "|  |  |",
        "| --- | --- |",
        "| 항목 | 값 |",
        "",
        ':::callout info title="_기울임_ 및 __굵게__ snake_case_id"',
        "본문",
        ":::",
      ].join("\n"),
    })
    expect(headingAndTableHtml).toContain('<h2 id="시작하며" aria-label="시작하며">시작하며<button')
    expect(headingAndTableHtml).not.toContain("<thead>")
    expect(headingAndTableHtml).toContain('<td data-header-col-cell="true">항목</td>')
    expect(headingAndTableHtml).toContain("<em>기울임</em> 및 <strong>굵게</strong> snake_case_id")
    expect(headingAndTableHtml).toContain('aria-label="기울임 및 굵게 snake_case_id"')

    // Feed HTML: nested bold inside {{color:...}} & ==...==, preserved <!-- aq-quote -->,
    // inline code with <!--, and Notion JSON metadata comments inside :::bookmark
    const { markdownToFeedHtml, markdownToPlainText } = await importMjs<{
      markdownToFeedHtml: (md: string, siteUrl: string) => string
      markdownToPlainText: (md: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")

    const feedMd = [
      '요청은 {{color:#c2410c|**"Stateful"**}} 와 ==**강조**== 입니다.',
      "",
      "인라인 코드 `<!-- keep-me` 이후 본문이 유지됩니다.",
      "",
      "<!-- aq-quote -->",
      "> [!QUOTE]",
      "> 명시적 인용문 본문",
      "",
      ":::bookmark https://example.com/ref",
      '<!-- aq-bookmark {"url":"https://example.com/ref","title":"메타 제목","description":"메타 설명"} -->',
      ":::",
    ].join("\n")

    const feedHtml = markdownToFeedHtml(feedMd, "https://www.aquilaxk.site")
    expect(feedHtml).not.toContain("{{color:")
    expect(feedHtml).toContain('<strong>"Stateful"</strong>')
    expect(feedHtml).toContain("<mark><strong>강조</strong></mark>")
    expect(feedHtml).toContain("<code>&#x3C;!-- keep-me</code>")
    expect(feedHtml).toContain("이후 본문이 유지됩니다.")
    expect(feedHtml).toContain("<blockquote>")
    expect(feedHtml).not.toContain('data-callout="quote"')
    expect(feedHtml).toContain('<a href="https://example.com/ref">메타 제목</a> — 메타 설명')

    // Plaintext parity: 4-tilde fence & non-code ==highlight== stripped while code == preserved
    const plain = markdownToPlainText(
      "~~~~js\nif (a == b) ok()\n~~~~\n\n본문 ==핵심== 테스트"
    )
    expect(plain).toContain("a == b")
    expect(plain).toContain("본문 핵심 테스트")
    expect(plain).not.toContain("==핵심==")

    // Ghost TOC: indented callout & mid-line multi-line HTML comment excluded
    const insights = createMarkdownDocumentInsights(
      [
        "서두 <!--",
        "## 주석 내부 유령 헤딩",
        "-->",
        "",
        "  :::note",
        "  ### 들여쓴 콜아웃 승격 헤딩",
        "  본문",
        "  :::",
        "",
        "## 정상 헤딩",
      ].join("\n")
    )
    expect(insights.headings.map((h) => h.label)).toEqual(["정상 헤딩"])
  })
})
