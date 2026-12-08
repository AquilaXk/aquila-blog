import { expect, test } from "@playwright/test"
import { createDocumentFootnoteModel } from "../../src/libs/markdown/renderingFootnoteModel"
import { parseMarkdownSegments } from "../../src/libs/markdown/renderingSegmentModel"

const createModel = (source: string) =>
  createDocumentFootnoteModel({ source, segments: parseMarkdownSegments(source) })

const getTransformedMarkdown = (model: ReturnType<typeof createModel>) =>
  model.segments.flatMap((segment) => ("content" in segment ? [segment.content] : [])).join("\n")

test("creates one document-wide footnote registry across ordinary and toggle segments", () => {
  const source = [
    "[^orphan]: 참조되지 않는 정의",
    "",
    "정책은 문서 전체에서 참조한다.[^policy]",
    "",
    ":::toggle 근거",
    "[^policy]: 첫 번째 정책 근거",
    ":::",
    "",
    "[^backward]: 먼저 정의된 근거",
    "",
    "[^policy]: 중복 정의는 표시하지 않는다.",
    "",
    "뒤쪽에서도 같은 근거를 다시 참조한다.[^policy]",
    "",
    "정의보다 뒤에 오는 backward reference.[^backward]",
    "",
    "정의되지 않은 참조는 그대로 남긴다.[^missing]",
  ].join("\n")
  const model = createModel(source)
  const transformedMarkdown = getTransformedMarkdown(model)

  expect(model.footnotes.map(({ identifier, number, targetId }) => ({ identifier, number, targetId }))).toEqual([
    { identifier: "policy", number: 1, targetId: "aq-footnote-1" },
    { identifier: "backward", number: 2, targetId: "aq-footnote-2" },
  ])
  expect(model.footnotes[0]).toEqual(expect.objectContaining({
    content: "첫 번째 정책 근거",
    referenceIds: ["aq-footnote-ref-1-1", "aq-footnote-ref-1-2"],
  }))
  expect(model.footnotes[1]).toEqual(expect.objectContaining({
    content: "먼저 정의된 근거",
    referenceIds: ["aq-footnote-ref-2-1"],
  }))
  expect(transformedMarkdown).toContain(`[1](#aq-footnote-1 "${model.marker}:aq-footnote-ref-1-1")`)
  expect(transformedMarkdown).toContain(`[1](#aq-footnote-1 "${model.marker}:aq-footnote-ref-1-2")`)
  expect(transformedMarkdown).not.toContain("중복 정의는 표시하지 않는다")
  expect(transformedMarkdown).not.toContain("참조되지 않는 정의")
  expect(transformedMarkdown).toContain("[^missing]")
  expect(model.marker).toMatch(new RegExp(`^aq-footnote:${source.length}:`))
  expect(model.marker).not.toBe("aq-footnote-ref-1-1")
})

test("keeps a footnote reference inside a definition literal and outside the registry", () => {
  const model = createModel([
    "본문 참조입니다.[^outer]",
    "",
    "[^outer]: 내부 참조는 literal로 남는다.[^inner]",
    "",
    "[^inner]: 내부 각주 정의",
  ].join("\n"))

  expect(model.footnotes).toHaveLength(1)
  expect(model.footnotes[0]).toEqual(expect.objectContaining({
    identifier: "outer",
    content: "내부 참조는 literal로 남는다.[^inner]",
  }))
  expect(getTransformedMarkdown(model)).not.toContain("aq-footnote-ref-2-1")
})

test("serializes multi-block definitions without converting their list into indented code", () => {
  const model = createModel([
    "본문 참조입니다.[^policy]",
    "",
    "[^policy]: 첫 문단",
    "",
    "    둘째 문단",
    "",
    "    - 목록 항목",
    "    - 다음 항목",
  ].join("\n"))

  expect(model.footnotes[0]?.content).toContain("둘째 문단")
  expect(model.footnotes[0]?.content).toMatch(/^[*-] 목록 항목/m)
  expect(model.footnotes[0]?.content).not.toMatch(/^    [*-] 목록 항목/m)
})

test("keeps a footnote-looking token inside inline math outside the registry", () => {
  const model = createModel([
    "수식 $x[^math]$ 는 원문으로 유지한다.",
    "",
    "[^math]: 수식 안에서는 참조가 아니다.",
  ].join("\n"))

  expect(model.footnotes).toEqual([])
  expect(getTransformedMarkdown(model)).toContain("$x[^math]$")
})

test("preserves an ordinary definition required by a footnote reference-style link", () => {
  const model = createModel([
    "본문 참조입니다.[^note]",
    "",
    "[^note]: [문서][guide]",
    "",
    "[guide]: /guide",
  ].join("\n"))

  expect(model.footnotes[0]?.content).toContain("[문서][guide]")
  expect(model.footnotes[0]?.content).toContain("[guide]: /guide")
})

test("short-circuits without modifying segments when source contains no footnote markers or no definitions", () => {
  const plainSource = ["# 제목", "", "일반 본문과 [링크](/archive) 문단입니다."].join("\n")
  const plainModel = createModel(plainSource)
  expect(plainModel.footnotes).toEqual([])
  expect(getTransformedMarkdown(plainModel)).toBe(plainSource)

  const undefinedRefSource = ["정의 없는 참조[^missing]만 있는 문서입니다."].join("\n")
  const undefinedRefModel = createModel(undefinedRefSource)
  expect(undefinedRefModel.footnotes).toEqual([])
  expect(getTransformedMarkdown(undefinedRefModel)).toBe(undefinedRefSource)
})

test("dedents continuation lines using CommonMark 4-column tab stops", () => {
  const model = createModel([
    "본문 참조[^tabs].",
    "",
    "[^tabs]: 첫 줄",
    "  \t둘째 줄 (2 spaces + tab = 4 cols)",
    " \t셋째 줄 (1 space + tab = 4 cols)",
    "   \t넷째 줄 (3 spaces + tab = 4 cols)",
    "",
    "\t\tindentedCodeLine()",
  ].join("\n"))

  expect(model.footnotes).toHaveLength(1)
  expect(model.footnotes[0]?.content).toBe([
    "첫 줄",
    "둘째 줄 (2 spaces + tab = 4 cols)",
    "셋째 줄 (1 space + tab = 4 cols)",
    "넷째 줄 (3 spaces + tab = 4 cols)",
    "",
    "\tindentedCodeLine()",
  ].join("\n"))
})

test("strips ancestor blockquote prefixes from footnote definitions while preserving inner blockquotes", () => {
  const model = createModel([
    "본문 참조[^quoted] 및 중첩[^nested].",
    "",
    "> [^quoted]: 인용 안 각주 첫 줄",
    ">",
    ">     둘째 문단",
    ">",
    ">     > 내부 인용문",
    "",
    "> > [^nested]: 이중 인용 각주",
    "> >",
    "> >     이중 인용 둘째 문단",
  ].join("\n"))

  expect(model.footnotes).toHaveLength(2)
  expect(model.footnotes[0]?.content).toBe([
    "인용 안 각주 첫 줄",
    "",
    "둘째 문단",
    "",
    "> 내부 인용문",
  ].join("\n"))
  expect(model.footnotes[1]?.content).toBe([
    "이중 인용 각주",
    "",
    "이중 인용 둘째 문단",
  ].join("\n"))
})

test("preserves leading indentation on the first non-blank line of a footnote definition", () => {
  const model = createModel([
    "코드 각주[^code] 및 인용 내 코드[^qcode].",
    "",
    "[^code]:",
    "        const x = 1",
    "        const y = 2",
    "",
    "> [^qcode]:",
    ">         const z = 3",
  ].join("\n"))

  expect(model.footnotes).toHaveLength(2)
  expect(model.footnotes[0]?.content).toBe("    const x = 1\n    const y = 2")
  expect(model.footnotes[1]?.content).toBe("    const z = 3")
})

test("tracks CommonMark tab-stop columns across stripped ancestor blockquote prefixes", () => {
  const model = createModel([
    "인용 탭[^bqtab], 바로 탭[^bqdirect], 이중 인용 탭[^bq2tab].",
    "",
    "> [^bqtab]: first",
    ">",
    "> \t\tparagraphText",
    "",
    "> [^bqdirect]: first",
    ">",
    ">\t\tparagraphDirect",
    "",
    "> > [^bq2tab]: first",
    "> >",
    "> > \t\tindentedCode",
  ].join("\n"))

  expect(model.footnotes).toHaveLength(3)
  expect(model.footnotes[0]?.content).toBe("first\n\n  paragraphText")
  expect(model.footnotes[1]?.content).toBe("first\n\n  paragraphDirect")
  expect(model.footnotes[2]?.content).toBe("first\n\n\tindentedCode")
})

test("resolves cross-segment ordinary link definitions referenced by blockquoted footnotes even when both segments contain footnotes", () => {
  const model = createModel([
    "본문 참조[^quoted].",
    "",
    "> [^quoted]: [문서][guide] 및 [참고][ext]",
    "",
    ":::toggle 보조",
    "보조 본문[^other]",
    "",
    "[^other]: 보조 각주",
    "",
    "> [guide]: /guide",
    "> \"Guide Title\"",
    ":::",
    "",
    ":::callout 메모",
    "[ext]: /ext",
    ":::",
  ].join("\n"))

  expect(model.footnotes[0]?.identifier).toBe("quoted")
  expect(model.footnotes[0]?.content).toContain("[문서][guide] 및 [참고][ext]")
  expect(model.footnotes[0]?.content).toContain('[guide]: /guide\n"Guide Title"')
  expect(model.footnotes[0]?.content).toContain("[ext]: /ext")
})

