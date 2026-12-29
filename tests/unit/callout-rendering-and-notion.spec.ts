import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { expect, test } from "@playwright/test"
import { parseMarkdownSegments } from "../../src/libs/markdown/renderingSegmentModel"
import { renderStaticPostMarkdownToHtml } from "../../src/libs/markdown/staticMarkdownRenderer.server"

const ROOT_DIR = path.resolve(__dirname, "../..")

const importMjs = async <T = Record<string, unknown>>(relPath: string): Promise<T> => {
  const absUrl = pathToFileURL(path.join(ROOT_DIR, relPath)).href
  return (await import(absUrl)) as T
}

test.describe("Callout rendering, nesting, Notion round-trip, and feed parity", () => {
  test("renders semantic <aside> callouts (not <blockquote>) for standard, bold-wrapped, untitled, foldable, nested, and list-indented callouts", async () => {
    const md = [
      "> **[!TIP] 굵은 마커 팁**",
      "> 본문 설명입니다.",
      "",
      "> **[!WARNING]** 마커만 굵게",
      "> 주의해야 할 내용입니다.",
      "",
      "> [!INFO]",
      "> 제목 없는 배경 메모입니다.",
      "",
      "> [!DANGER]- 접힌 경고",
      "> 펼쳐야 보이는 내용입니다.",
      "",
      "::::toggle title=\"바깥 토글\"",
      ":::callout tip",
      "토글 안쪽 콜아웃 내용",
      ":::",
      "::::",
      "",
      "- 체크 항목",
      "  > [!WARNING] 리스트 안 주의",
      "  > 들여쓴 콜아웃 본문",
      "",
      "> 일반 인용문입니다.",
      "",
      "> `[!TIP]` 인라인 코드로 시작하는 인용문",
      "",
      "> [!TIP]붙여쓴토큰",
      "> 공백 없는 토큰은 일반 인용문 유지",
    ].join("\n")

    const html = await renderStaticPostMarkdownToHtml({ content: md })

    // Standard, bold-wrapped, untitled, nested, and list-indented callouts render as semantic <aside>/<details>, never <blockquote>.
    expect(html).toContain('<aside class="aq-callout aq-callout-box aq-admonition aq-admonition-tip" data-callout="tip" data-has-title="true" aria-label="굵은 마커 팁">')
    expect(html).toContain('<strong class="aq-callout-title">굵은 마커 팁</strong>')
    expect(html).toContain('<aside class="aq-callout aq-callout-box aq-admonition aq-admonition-warning" data-callout="warning" data-has-title="true" aria-label="마커만 굵게">')
    expect(html).toContain('<aside class="aq-callout aq-callout-box aq-admonition aq-admonition-info" data-callout="info" data-has-title="true" data-i18n-key="calloutTitleInfo" aria-label="배경 메모">')
    expect(html).toContain('<strong class="aq-callout-title" data-i18n-key="calloutTitleInfo">배경 메모</strong>')
    expect(html).toContain('<details class="aq-callout aq-callout-box aq-admonition aq-admonition-danger" data-callout="danger" data-callout-foldable="true">')
    expect(html).not.toContain('data-callout="danger" data-callout-foldable="true" open')

    // Nested callout inside toggle renders as real <aside> instead of literal `:::callout` text.
    expect(html).toContain('<details class="aq-toggle">')
    expect(html).toContain("토글 안쪽 콜아웃 내용")
    expect(html).not.toContain(":::callout tip")

    // List-indented callout renders as <aside> inside <li> instead of <blockquote><p>[!WARNING]...</p></blockquote>.
    expect(html).toContain("<li>")
    expect(html).toContain('aria-label="리스트 안 주의"')
    expect(html).toContain("들여쓴 콜아웃 본문")
    expect(html).not.toContain("[!WARNING]")

    // Ordinary blockquote, inline-code blockquote, and malformed no-space token stay <blockquote>.
    const blockquotes = html.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []
    expect(blockquotes).toHaveLength(3)
    expect(blockquotes[0]).toContain("일반 인용문입니다.")
    expect(blockquotes[1]).toContain("<code>[!TIP]</code>")
    expect(blockquotes[2]).toContain("[!TIP]붙여쓴토큰")

    // No blockquote-like left rail wrapper remains.
    expect(html).not.toContain("aq-callout-rail")
  })

  test("caps deeply nested directive recursion safely without crashing", async () => {
    const deepMd = [
      "::::::::toggle title=\"L1\"",
      ":::::::callout info",
      "::::::toggle title=\"L3\"",
      ":::::callout tip",
      "::::toggle title=\"L5\"",
      ":::callout warning",
      "가장 깊은 본문",
      ":::",
      "::::",
      ":::::",
      "::::::",
      ":::::::",
      "::::::::",
    ].join("\n")

    const html = await renderStaticPostMarkdownToHtml({ content: deepMd })
    expect(html).toContain("가장 깊은 본문")
    expect(html).toContain('data-callout="info"')
    expect(html).toContain('data-callout="tip"')
  })

  test("Notion seed & sync round-trips blockquote and directive callouts as Notion callout blocks instead of quotes", async () => {
    const { markdownToNotionBlocks } = await importMjs<{
      markdownToNotionBlocks: (md: string) => Array<Record<string, any>>
    }>("scripts/notion/seed-from-snapshot.mjs")
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[]) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")

    const snapshotMd = [
      "> [!TIP] 핵심 원칙",
      "> 작게 바꾸고 자주 검증합니다.",
      "",
      ":::callout warning title=\"코드 포함 주의\"",
      "예시:",
      "```md",
      ":::",
      "```",
      ":::",
      "",
      "> **요약:** 일반 인용문은 그대로 quote 블록을 유지합니다.",
      "",
      "> [!INFO]- 접힌 메모",
      "> 접기 모디파이어는 보존됩니다.",
    ].join("\n")

    const blocks = markdownToNotionBlocks(snapshotMd)
    expect(blocks).toHaveLength(4)

    // 1. > [!TIP] -> Notion callout block (green_background + 💡)
    expect(blocks[0]!.type).toBe("callout")
    expect(blocks[0]!.callout.icon).toEqual({ type: "emoji", emoji: "💡" })
    expect(blocks[0]!.callout.color).toBe("green_background")

    // 2. :::callout warning with embedded code fence containing ::: -> Notion callout block
    expect(blocks[1]!.type).toBe("callout")
    expect(blocks[1]!.callout.icon).toEqual({ type: "emoji", emoji: "⚠️" })
    expect(blocks[1]!.callout.color).toBe("yellow_background")
    expect(blocks[1]!.callout.rich_text.map((r: any) => r.text.content).join("")).toContain("```md\n:::\n```")

    // 3. Ordinary blockquote stays Notion quote block
    expect(blocks[2]!.type).toBe("quote")

    // 4. Foldable callout stays quote block so `-` modifier survives round-trip
    expect(blocks[3]!.type).toBe("quote")

    // Round-trip Notion callout block back to Markdown -> segments -> HTML
    const syncedMd = await notionBlocksToMarkdown(blocks)
    expect(syncedMd).toContain(":::callout tip")
    expect(syncedMd).toContain("**핵심 원칙**")
    expect(syncedMd).toContain("작게 바꾸고 자주 검증합니다.")

    const segments = parseMarkdownSegments(syncedMd)
    const firstCallout = segments.find((s) => s.type === "callout")
    expect(firstCallout).toEqual(
      expect.objectContaining({
        type: "callout",
        kind: "tip",
        title: "핵심 원칙",
        content: "작게 바꾸고 자주 검증합니다.",
      })
    )

    // Legacy Notion quote block storing `[!WARNING]` is upgraded to `:::callout warning` on sync.
    const legacyNotionQuote = [
      {
        id: "legacy-q1",
        type: "quote",
        quote: {
          rich_text: [{ plain_text: "[!WARNING] 운영 주의\n실서비스에서는 허용 도메인을 제한합니다." }],
        },
      },
      {
        id: "plain-q2",
        type: "quote",
        quote: {
          rich_text: [{ plain_text: "단순 인용 문장" }],
        },
      },
    ]
    const upgradedMd = await notionBlocksToMarkdown(legacyNotionQuote)
    expect(upgradedMd).toContain(':::callout warning title="운영 주의"\n실서비스에서는 허용 도메인을 제한합니다.\n:::')
    expect(upgradedMd).toContain("> 단순 인용 문장")
  })

  test("RSS/JSON feed HTML and search plaintext render callouts cleanly without blockquote leaks", async () => {
    const { markdownToFeedHtml, markdownToPlainText } = await importMjs<{
      markdownToFeedHtml: (md: string, siteUrl: string) => string
      markdownToPlainText: (md: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")

    const sample = [
      "> [!TIP] 실전 요약",
      "> 첫 문장입니다.",
      ">",
      "> - 항목 1",
      "> - 항목 2",
      "",
      ":::callout warning title=\"주의\"",
      "코드 예시:",
      "```txt",
      ":::",
      "```",
      ":::",
      "",
      "> 인용 첫 줄",
      "> 인용 둘째 줄",
    ].join("\n")

    const feedHtml = markdownToFeedHtml(sample, "https://www.aquilaxk.site")
    expect(feedHtml).toContain('<aside data-callout="tip"><p><strong>실전 요약</strong></p>')
    expect(feedHtml).toContain("<li>항목 1</li><li>항목 2</li>")
    expect(feedHtml).toContain('<aside data-callout="warning"><p><strong>주의</strong></p>')
    expect(feedHtml).toContain('<pre><code class="language-txt">:::</code></pre>')
    expect(feedHtml).not.toContain("[!TIP]")

    // Multi-line ordinary blockquote is grouped into a single <blockquote> instead of one per line.
    const bqs = feedHtml.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []
    expect(bqs).toHaveLength(1)
    expect(bqs[0]).toContain("인용 첫 줄 인용 둘째 줄")

    // Search plaintext strips [!TIP] tokens while keeping title & body searchable.
    const plain = markdownToPlainText(sample)
    expect(plain).not.toContain("[!TIP]")
    expect(plain).toContain("실전 요약")
    expect(plain).toContain("첫 문장입니다.")
  })

  test("all repository posts render zero leaked [!KIND] markers inside <blockquote> in static HTML and feed HTML", async () => {
    const { markdownToFeedHtml } = await importMjs<{
      markdownToFeedHtml: (md: string, siteUrl: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")
    const { parseJsonFrontmatter } = await importMjs<{
      parseJsonFrontmatter: (raw: string) => { data: Record<string, unknown>; body: string }
    }>("scripts/notion/frontmatter.mjs")

    const postsDir = path.join(ROOT_DIR, "content", "posts")
    const files = fs.readdirSync(postsDir).filter((name) => name.endsWith(".md")).sort()
    expect(files.length).toBeGreaterThanOrEqual(11)

    let totalStaticCallouts = 0
    let totalFeedCallouts = 0

    for (const file of files) {
      const raw = fs.readFileSync(path.join(postsDir, file), "utf8")
      const { body } = parseJsonFrontmatter(raw)

      const staticHtml = await renderStaticPostMarkdownToHtml({ content: body })
      const staticBqs = staticHtml.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []
      for (const bq of staticBqs) {
        expect(bq, `static HTML leaked callout token in ${file}`).not.toMatch(/\[!(?:TIP|INFO|NOTE|WARNING|CAUTION|DANGER|OUTLINE|EXAMPLE|SUMMARY|IMPORTANT)\]/i)
      }
      totalStaticCallouts += (staticHtml.match(/<aside class="aq-callout/g) ?? []).length

      const feedHtml = markdownToFeedHtml(body, "https://www.aquilaxk.site")
      const feedBqs = feedHtml.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []
      for (const bq of feedBqs) {
        expect(bq, `feed HTML leaked callout token in ${file}`).not.toMatch(/\[!(?:TIP|INFO|NOTE|WARNING|CAUTION|DANGER|OUTLINE|EXAMPLE|SUMMARY|IMPORTANT)\]/i)
      }
      totalFeedCallouts += (feedHtml.match(/<aside data-callout=/g) ?? []).length
    }

    expect(totalStaticCallouts).toBeGreaterThanOrEqual(40)
    expect(totalFeedCallouts).toBe(totalStaticCallouts)
  })

  test("preserves escaped \\[!TIP], unclosed multiline bold, and promotes titles inside list-indented and Notion list callouts", async () => {
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[]) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")
    const { markdownToNotionBlocks } = await importMjs<{
      markdownToNotionBlocks: (md: string) => Array<Record<string, any>>
    }>("scripts/notion/seed-from-snapshot.mjs")

    // 1. Escaped \[!TIP] stays <blockquote> both top-level and inside lists,
    //    unclosed multiline bold stays <blockquote>, and **[!TIP]** **제목** unwraps cleanly.
    const edgeMd = [
      "> \\[!TIP] 이스케이프 인용",
      "> 본문",
      "",
      "- 항목",
      "  > \\[!TIP] 리스트 이스케이프",
      "  > 리스트 본문",
      "",
      "- 항목2",
      "  > **[!TIP] 첫줄",
      "  > 둘째줄**",
      "",
      "- 항목3",
      "  > [!TIP]",
      "  > **리스트 승격 제목**",
      "  > 승격 본문입니다.",
      "",
      "- 항목4",
      "  > [!INFO]",
      "  > ### 헤딩 승격 제목",
      "  > 헤딩 본문입니다.",
      "",
      "> **[!TIP]** **분리된 굵은 제목**",
      "> 분리 본문",
    ].join("\n")

    const html = await renderStaticPostMarkdownToHtml({ content: edgeMd })
    const bqs = html.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []
    expect(bqs).toHaveLength(3)
    expect(bqs[0]).toContain("[!TIP] 이스케이프 인용")
    expect(bqs[1]).toContain("[!TIP] 리스트 이스케이프")
    expect(bqs[2]).toContain("<strong>[!TIP] 첫줄<br>둘째줄</strong>")

    expect(html).toContain('aria-label="리스트 승격 제목"')
    expect(html).toContain('<strong class="aq-callout-title">리스트 승격 제목</strong>')
    expect(html).toContain("<p>승격 본문입니다.</p>")
    expect(html).toContain('aria-label="헤딩 승격 제목"')
    expect(html).toContain('<strong class="aq-callout-title">헤딩 승격 제목</strong>')
    expect(html).not.toContain('aria-label="헤딩 승격 제목#"')
    expect(html).toContain('<strong class="aq-callout-title">분리된 굵은 제목</strong>')
    expect(html).not.toContain("**분리된 굵은 제목**")

    // 2. Notion list item containing a child callout block syncs as indented `> [!TIP]`
    //    and renders as <aside> inside <li> without leaking `:::callout`.
    const notionListWithCallout = [
      {
        id: "li-callout-1",
        type: "bulleted_list_item",
        bulleted_list_item: { rich_text: [{ plain_text: "체크 항목" }] },
        children: [
          {
            id: "child-callout-1",
            type: "callout",
            callout: {
              icon: { type: "emoji", emoji: "💡" },
              color: "green_background",
              rich_text: [
                { plain_text: "노션 리스트 콜아웃", annotations: { bold: true } },
                { plain_text: "\n리스트 내부 설명" },
              ],
            },
          },
        ],
      },
    ]
    const syncedListMd = await notionBlocksToMarkdown(notionListWithCallout)
    expect(syncedListMd).toContain("  > [!TIP]")
    expect(syncedListMd).not.toContain(":::callout")
    const renderedListHtml = await renderStaticPostMarkdownToHtml({ content: syncedListMd })
    expect(renderedListHtml).toContain("<li>체크 항목")
    expect(renderedListHtml).toContain('aria-label="노션 리스트 콜아웃"')
    expect(renderedListHtml).toContain("리스트 내부 설명")
    expect(renderedListHtml).not.toContain(":::callout")

    // 3. seed-from-snapshot recognizes no-space `>[!TIP]` and avoids double-bolding `**title**`.
    const seeded = markdownToNotionBlocks(
      ">[!TIP] 공백 없는 인용\n>본문\n\n> [!WARNING] **이미 굵은 제목**\n> 경고 본문"
    )
    expect(seeded).toHaveLength(2)
    expect(seeded[0]!.type).toBe("callout")
    expect(seeded[1]!.type).toBe("callout")
    const roundTrip = await notionBlocksToMarkdown(seeded)
    expect(roundTrip).toContain("**공백 없는 인용**")
    expect(roundTrip).toContain("**이미 굵은 제목**")
    expect(roundTrip).not.toContain("****")
  })

  test("feed HTML promotes bold callout titles, handles unclosed directives, and preserves directive titles in search plaintext", async () => {
    const { markdownToFeedHtml, markdownToPlainText } = await importMjs<{
      markdownToFeedHtml: (md: string, siteUrl: string) => string
      markdownToPlainText: (md: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")

    // Promoted bold title inside Notion-synced :::callout
    const syncedCallout = ":::callout tip\n**핵심 원칙**\n작게 바꾸고 자주 검증합니다.\n:::"
    const syncedFeed = markdownToFeedHtml(syncedCallout, "https://www.aquilaxk.site")
    expect(syncedFeed).toBe(
      '<aside data-callout="tip"><p><strong>핵심 원칙</strong></p>\n<p>작게 바꾸고 자주 검증합니다.</p></aside>'
    )

    // Unclosed :::callout does not swallow a subsequent valid :::callout
    const unclosedThenValid = [
      ":::callout warning",
      "닫히지 않은 블록",
      "",
      ":::callout tip title=\"정상\"",
      "정상 본문",
      ":::",
    ].join("\n")
    const recoveredFeed = markdownToFeedHtml(unclosedThenValid, "https://www.aquilaxk.site")
    expect(recoveredFeed).toContain('<aside data-callout="tip"><p><strong>정상</strong></p>\n<p>정상 본문</p></aside>')
    expect(recoveredFeed).not.toContain('data-callout="warning"')

    // Search plaintext keeps directive titles, drops 4-colon fences without stray `:`, and keeps unknown [!UNKNOWN]
    const searchInput = [
      "::::callout tip title=\"운영 주의\"",
      ":::callout warning",
      "중첩 내용",
      ":::",
      "::::",
      "",
      "> [!UNKNOWN] 알려지지 않은 토큰",
    ].join("\n")
    const plain = markdownToPlainText(searchInput)
    expect(plain).toBe("운영 주의 중첩 내용 [!UNKNOWN] 알려지지 않은 토큰")
  })

  test("callout CSS scopes open chevron rotation to direct child and keeps mobile foldable summary specificity intact", () => {
    const cssSource = fs.readFileSync(
      path.join(ROOT_DIR, "src/libs/markdown/components/MarkdownRendererRoot.module.css"),
      "utf8"
    )
    expect(cssSource).toContain(
      '.aq-callout.aq-admonition[data-callout-foldable="true"][open] > summary.aq-callout-head > .aq-callout-fold-chevron'
    )
    expect(cssSource).not.toContain(
      '.aq-callout.aq-admonition[data-callout-foldable="true"][open] .aq-callout-fold-chevron'
    )
    const mobileBlock = cssSource.slice(cssSource.indexOf("@media (max-width: 820px)"))
    expect(mobileBlock).toContain(
      '.aq-callout.aq-admonition[data-callout-foldable="true"] > summary.aq-callout-head'
    )
  })

  test("never misclassifies ordinary or single-line emoji Notion quote blocks as callouts while normalizing native callouts", async () => {
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[]) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")
    const { markdownToNotionBlocks } = await importMjs<{
      markdownToNotionBlocks: (md: string) => Array<Record<string, any>>
    }>("scripts/notion/seed-from-snapshot.mjs")
    const { markdownToFeedHtml } = await importMjs<{
      markdownToFeedHtml: (md: string, siteUrl: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")

    // 1. Ordinary Notion quote blocks (including summary, 👉, ❓, plain text, and single-line callout emojis)
    //    must stay quote markdown and render as <blockquote> in both static HTML and feed HTML.
    const ordinaryNotionQuotes = [
      {
        id: "nq-summary",
        type: "quote",
        quote: {
          rich_text: [
            { plain_text: "요약:", annotations: { bold: true } },
            { plain_text: " 핵심 내용을 정리합니다." },
          ],
        },
      },
      {
        id: "nq-arrow",
        type: "quote",
        quote: {
          rich_text: [{ plain_text: "👉 서버가 상태를 기억하기 때문입니다." }],
        },
      },
      {
        id: "nq-question",
        type: "quote",
        quote: {
          rich_text: [{ plain_text: "❓ 서버가 기억하지 않으려면?" }],
        },
      },
      {
        id: "nq-bulb-quote",
        type: "quote",
        quote: {
          rich_text: [{ plain_text: "💡 결국 중요한 건 단순함이다" }],
        },
      },
      {
        id: "nq-pin-quote",
        type: "quote",
        quote: {
          rich_text: [{ plain_text: "📌 핵심 문장 한 줄 인용" }],
        },
      },
      {
        id: "nq-check-quote",
        type: "quote",
        quote: {
          rich_text: [{ plain_text: "✅ 테스트 통과가 기준이다" }],
        },
      },
      {
        id: "nq-list-emoji-quote",
        type: "bulleted_list_item",
        bulleted_list_item: { rich_text: [{ plain_text: "리스트 항목" }] },
        children: [
          {
            id: "nq-list-child-quote",
            type: "quote",
            quote: { rich_text: [{ plain_text: "💡 리스트 안 한 줄 인용" }] },
          },
        ],
      },
    ]

    const quotesMd = await notionBlocksToMarkdown(ordinaryNotionQuotes)
    expect(quotesMd).not.toContain(":::callout")
    expect(quotesMd).toContain("> **요약:** 핵심 내용을 정리합니다.")
    expect(quotesMd).toContain("> 👉 서버가 상태를 기억하기 때문입니다.")
    expect(quotesMd).toContain("> ❓ 서버가 기억하지 않으려면?")
    expect(quotesMd).toContain("> 💡 결국 중요한 건 단순함이다")
    expect(quotesMd).toContain("> 📌 핵심 문장 한 줄 인용")
    expect(quotesMd).toContain("> ✅ 테스트 통과가 기준이다")
    expect(quotesMd).toContain("  > 💡 리스트 안 한 줄 인용")

    const quotesStaticHtml = await renderStaticPostMarkdownToHtml({ content: quotesMd })
    expect(quotesStaticHtml).not.toContain("aq-callout")
    expect(quotesStaticHtml.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []).toHaveLength(7)

    const quotesFeedHtml = markdownToFeedHtml(quotesMd, "https://www.aquilaxk.site")
    expect(quotesFeedHtml).not.toContain("data-callout=")
    expect(quotesFeedHtml.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []).toHaveLength(7)

    // Seed script also keeps single-line emoji blockquotes as Notion quote blocks, not callout blocks.
    const seededQuotes = markdownToNotionBlocks(
      "> 💡 한 줄 인용\n\n> 📌 한 줄 핀 인용\n\n> 👉 화살표 인용\n\n> **요약:** 요약 인용"
    )
    expect(seededQuotes.map((b) => b.type)).toEqual(["quote", "quote", "quote", "quote"])

    // 2. Native Notion callout block that still has a legacy `[!WARNING]` token (e.g. "Turn into -> Callout")
    //    uses the explicit token kind/title and never leaks `[!WARNING]` into the rendered body.
    const convertedNotionCallouts = [
      {
        id: "nc-converted-warning",
        type: "callout",
        callout: {
          icon: { type: "emoji", emoji: "💡" },
          color: "gray_background",
          rich_text: [{ plain_text: "[!WARNING] 운영 주의\n실서비스에서는 허용 도메인을 제한합니다." }],
        },
      },
      {
        id: "nc-foldable",
        type: "callout",
        callout: {
          icon: { type: "emoji", emoji: "ℹ️" },
          color: "blue_background",
          rich_text: [{ plain_text: "[!INFO]- 접힌 메모\n펼쳐야 보이는 내용입니다." }],
        },
      },
      {
        id: "nc-stripped-vs16",
        type: "callout",
        callout: {
          icon: { type: "emoji", emoji: "✔" },
          color: "purple_background",
          rich_text: [{ plain_text: "예시 본문" }],
        },
      },
    ]

    const calloutsMd = await notionBlocksToMarkdown(convertedNotionCallouts)
    expect(calloutsMd).toContain(':::callout warning title="운영 주의"\n실서비스에서는 허용 도메인을 제한합니다.\n:::')
    expect(calloutsMd).toContain("> [!INFO]- 접힌 메모\n> 펼쳐야 보이는 내용입니다.")
    expect(calloutsMd).toContain(":::callout example\n예시 본문\n:::")

    const calloutsHtml = await renderStaticPostMarkdownToHtml({ content: calloutsMd })
    expect(calloutsHtml).toContain('data-callout="warning"')
    expect(calloutsHtml).toContain('<strong class="aq-callout-title">운영 주의</strong>')
    expect(calloutsHtml).not.toContain("[!WARNING]")
    expect(calloutsHtml).toContain('<details class="aq-callout aq-callout-box aq-admonition aq-admonition-info" data-callout="info" data-callout-foldable="true">')
    expect(calloutsHtml).toContain('data-callout="example"')
  })

  test("preserves multi-line Notion emoji quotes, nested quote callouts, bold titles, <br> headers, and code-indented blockquotes", async () => {
    const { notionBlocksToMarkdown } = await importMjs<{
      notionBlocksToMarkdown: (blocks: unknown[]) => Promise<string>
    }>("scripts/notion/notion-blocks-to-markdown.mjs")
    const { markdownToNotionBlocks } = await importMjs<{
      markdownToNotionBlocks: (md: string) => Array<Record<string, any>>
    }>("scripts/notion/seed-from-snapshot.mjs")
    const { markdownToFeedHtml, markdownToPlainText } = await importMjs<{
      markdownToFeedHtml: (md: string, siteUrl: string) => string
      markdownToPlainText: (md: string) => string
    }>("scripts/notion/build-static-artifacts.mjs")

    // 1. Multi-line Notion quote blocks starting with callout emojis (top-level & inside list)
    //    stay <blockquote> in static HTML & feed HTML and round-trip cleanly as Notion quote blocks.
    const multiLineNotionEmojiQuotes = [
      {
        id: "ml-q1",
        type: "quote",
        quote: {
          rich_text: [{ plain_text: "💡 단순함이 핵심이다\n복잡한 추상화는 나중에 넣어도 늦지 않다." }],
        },
      },
      {
        id: "ml-list",
        type: "bulleted_list_item",
        bulleted_list_item: { rich_text: [{ plain_text: "인용 항목" }] },
        children: [
          {
            id: "ml-q2",
            type: "quote",
            quote: {
              rich_text: [{ plain_text: "📌 리스트 안 두 줄 인용\n둘째 줄 설명" }],
            },
          },
        ],
      },
    ]

    const mlQuoteMd = await notionBlocksToMarkdown(multiLineNotionEmojiQuotes)
    expect(mlQuoteMd).not.toContain(":::callout")

    const mlStaticHtml = await renderStaticPostMarkdownToHtml({ content: mlQuoteMd })
    expect(mlStaticHtml).not.toContain("aq-callout")
    expect(mlStaticHtml).not.toContain("aq-quote")
    const mlBqs = mlStaticHtml.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []
    expect(mlBqs).toHaveLength(2)
    expect(mlBqs[0]).toContain("💡 단순함이 핵심이다")
    expect(mlBqs[0]).toContain("복잡한 추상화는 나중에 넣어도 늦지 않다.")
    expect(mlBqs[1]).toContain("📌 리스트 안 두 줄 인용")

    const mlFeedHtml = markdownToFeedHtml(mlQuoteMd, "https://www.aquilaxk.site")
    expect(mlFeedHtml).not.toContain("data-callout=")
    expect(mlFeedHtml).not.toContain("aq-quote")
    expect(mlFeedHtml.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []).toHaveLength(2)
    expect(markdownToPlainText(mlQuoteMd)).not.toContain("aq-quote")

    const reseededMl = markdownToNotionBlocks(
      await notionBlocksToMarkdown([multiLineNotionEmojiQuotes[0]!])
    )
    expect(reseededMl).toHaveLength(1)
    expect(reseededMl[0]!.type).toBe("quote")
    expect(reseededMl[0]!.quote.rich_text.map((r: any) => r.text.content).join("")).toBe(
      "💡 단순함이 핵심이다\n복잡한 추상화는 나중에 넣어도 늦지 않다."
    )

    // 2. Notion quote containing a child callout renders nested <aside> inside <blockquote> without leaking `:::callout`.
    const quoteWithChildCallout = [
      {
        id: "q-parent",
        type: "quote",
        quote: { rich_text: [{ plain_text: "상위 인용" }] },
        children: [
          {
            id: "c-child",
            type: "callout",
            callout: {
              icon: { type: "emoji", emoji: "💡" },
              color: "green_background",
              rich_text: [{ plain_text: "자식 콜아웃 본문" }],
            },
          },
        ],
      },
    ]
    const nestedQuoteMd = await notionBlocksToMarkdown(quoteWithChildCallout)
    expect(nestedQuoteMd).not.toContain(":::callout")
    const nestedQuoteHtml = await renderStaticPostMarkdownToHtml({ content: nestedQuoteMd })
    expect(nestedQuoteHtml).toContain("<blockquote>")
    expect(nestedQuoteHtml).toContain('data-callout="tip"')
    expect(nestedQuoteHtml).toContain("자식 콜아웃 본문")
    expect(nestedQuoteHtml).not.toContain(":::callout")

    // 3. Bold title after plain token, multi-bold span guard, list-indented `<br>`, code-indented blockquote,
    //    purple iconless callout, and single bold run spanning newline in Notion callout.
    const trickyMd = [
      "> [!WARNING] **운영 주의**",
      "> 경고 본문입니다.",
      "",
      "> **[!TIP] 첫째** 그리고 **둘째**",
      "> 본문",
      "",
      "- 항목",
      "  > [!TIP] 제목<br>본문",
      "",
      ">     [!TIP] 코드 블록 인용",
      ">     둘째 줄",
    ].join("\n")

    const trickyStaticHtml = await renderStaticPostMarkdownToHtml({ content: trickyMd })
    expect(trickyStaticHtml).toContain('<strong class="aq-callout-title">운영 주의</strong>')
    expect(trickyStaticHtml).not.toContain("**운영 주의**")
    expect(trickyStaticHtml).not.toContain("첫째** 그리고 **둘째")
    expect(trickyStaticHtml).toContain('<strong class="aq-callout-title">제목</strong>')
    expect(trickyStaticHtml).not.toContain("제목&lt;br&gt;본문")
    const trickyBqs = trickyStaticHtml.match(/<blockquote[\s\S]*?<\/blockquote>/g) ?? []
    expect(trickyBqs).toHaveLength(2)
    expect(trickyBqs[1]).toContain("[!TIP] 코드 블록 인용")

    const codeIndentMd = ">     [!TIP] 코드 블록 인용\n>     둘째 줄"
    expect(markdownToFeedHtml(codeIndentMd, "https://www.aquilaxk.site")).toContain("<blockquote>")
    expect(markdownToFeedHtml(codeIndentMd, "https://www.aquilaxk.site")).not.toContain("data-callout=")
    expect(markdownToNotionBlocks(codeIndentMd).map((b) => b.type)).toEqual(["quote"])

    const notionSpecialCallouts = [
      {
        id: "nc-purple-no-icon",
        type: "callout",
        callout: {
          icon: null,
          color: "purple_background",
          rich_text: [{ plain_text: "보라색 예시" }],
        },
      },
      {
        id: "nc-bold-multiline-token",
        type: "callout",
        callout: {
          icon: { type: "emoji", emoji: "💡" },
          color: "gray_background",
          rich_text: [{ plain_text: "[!WARNING] 굵은 주의\n굵은 본문", annotations: { bold: true } }],
        },
      },
      {
        id: "nc-plain-token-bold-title",
        type: "callout",
        callout: {
          icon: { type: "emoji", emoji: "💡" },
          color: "gray_background",
          rich_text: [
            { plain_text: "[!WARNING] " },
            { plain_text: "부분 굵은 제목", annotations: { bold: true } },
            { plain_text: "\n설명 본문" },
          ],
        },
      },
    ]
    const specialMd = await notionBlocksToMarkdown(notionSpecialCallouts)
    expect(specialMd).toContain(":::callout example\n보라색 예시\n:::")
    expect(specialMd).toContain(':::callout warning title="굵은 주의"\n**굵은 본문**\n:::')
    expect(specialMd).toContain(':::callout warning title="부분 굵은 제목"\n설명 본문\n:::')
    expect(specialMd).not.toContain("[!WARNING]")
  })
})
