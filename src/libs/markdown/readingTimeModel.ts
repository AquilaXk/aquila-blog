/**
 * Unified mixed Korean/CJK character + Latin word reading time calculator.
 * Canonical implementation lives in `@shared/utils`.
 */
import {
  CJK_CHARS_PER_MINUTE,
  LATIN_WORDS_PER_MINUTE,
  estimateReadingStats,
  isCjkCodePoint,
  stripMarkdownForReadingStats,
} from "@shared/utils"

export {
  CJK_CHARS_PER_MINUTE,
  LATIN_WORDS_PER_MINUTE,
  isCjkCodePoint,
  stripMarkdownForReadingStats,
}

export type ReadingStats = {
  wordCount: number
  cjkCharCount: number
  latinWordCount: number
  readingMinutes: number
}

export const estimateMixedReadingStats = (markdown: string): ReadingStats =>
  estimateReadingStats(markdown)
