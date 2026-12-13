// 근거·제약 고정 값: 한국어·CJK 분당 500자, 영문·라틴 분당 220단어 혼합 읽기 속도 기준.
export const CJK_CHARS_PER_MINUTE = 500
export const LATIN_WORDS_PER_MINUTE = 220

export const isCjkCodePoint = (cp) =>
  ((cp - 0xac00) >>> 0) <= 0x2ba3 ||
  ((cp - 0x1100) >>> 0) <= 0xff ||
  ((cp - 0x3130) >>> 0) <= 0x5f ||
  ((cp - 0x4e00) >>> 0) <= 0x51ff ||
  ((cp - 0x3400) >>> 0) <= 0x19bf ||
  ((cp - 0x3040) >>> 0) <= 0xbf

const isLatinWordChar = (cp) =>
  ((cp - 0x30) >>> 0) <= 9 ||
  ((cp - 0x41) >>> 0) <= 25 ||
  ((cp - 0x61) >>> 0) <= 25 ||
  ((cp - 0xc0) >>> 0) <= 0x18f

const isWhitespaceCodePoint = (cp) =>
  cp === 0x20 || ((cp - 0x09) >>> 0) <= 4 || cp === 0xa0 || cp === 0x3000 || cp === 0xfeff

export const stripMarkdownForReadingStats = (markdown) =>
  String(markdown || "")
    .replace(/\r\n/g, "\n")
    .replace(/(^[ \t]*)(`{3,}|~{3,})[^\n]*\n[\s\S]*?\n[ \t]*\2[ \t]*(?=\n|$)/gm, " ")
    .replace(/(?:`{3,}|~{3,})[\s\S]*?(?:`{3,}|~{3,})/g, " ")
    .replace(/`[^`]+`/g, " ")
    .replace(/\$\$[\s\S]*?\$\$/g, " ")
    .replace(/(^|[^\\$])\$(?!\s)([^$\n]*?[^\s\\$])\$(?!\d)/g, "$1 ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
    .replace(/^[ \t]*:{3,}[a-zA-Z0-9_-]+[^\n]*/gm, " ")
    .replace(/:{3,}/g, " ")
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/<\/?[a-zA-Z][^>]*>/g, " ")

export const estimateReadingStats = (markdown) => {
  const source = String(markdown || "")
  const trimmed = source.trim()
  if (!trimmed) {
    return { wordCount: 0, cjkCharCount: 0, latinWordCount: 0, readingMinutes: 0 }
  }

  const plain = stripMarkdownForReadingStats(source)
  let cjkCharCount = 0
  let latinWordCount = 0
  let whitespaceWords = 0
  let inLatinWord = false
  let inWhitespaceWord = false

  for (let i = 0; i < plain.length; i += 1) {
    const cp = plain.codePointAt(i) ?? 0
    if (cp > 0xffff) i += 1

    if (isWhitespaceCodePoint(cp)) {
      inLatinWord = false
      inWhitespaceWord = false
      continue
    }

    if (!inWhitespaceWord) {
      inWhitespaceWord = true
      whitespaceWords += 1
    }

    if (isCjkCodePoint(cp)) {
      cjkCharCount += 1
      inLatinWord = false
    } else if (isLatinWordChar(cp)) {
      if (!inLatinWord) {
        inLatinWord = true
        latinWordCount += 1
      }
    } else {
      inLatinWord = false
    }
  }

  const rawMinutes =
    cjkCharCount / CJK_CHARS_PER_MINUTE + latinWordCount / LATIN_WORDS_PER_MINUTE
  const readingMinutes = rawMinutes > 0 ? Math.max(1, Math.ceil(rawMinutes)) : 1

  return {
    wordCount: whitespaceWords,
    cjkCharCount,
    latinWordCount,
    readingMinutes,
  }
}
