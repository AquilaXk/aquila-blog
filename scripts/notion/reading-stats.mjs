/**
 * Unified mixed Korean/CJK character + Latin word reading time calculator.
 * Canonical implementation lives in `packages/shared-utils/src/readingStats.js`.
 */
export {
  CJK_CHARS_PER_MINUTE,
  LATIN_WORDS_PER_MINUTE,
  estimateReadingStats,
  isCjkCodePoint,
  stripMarkdownForReadingStats,
} from "../../packages/shared-utils/src/index.mjs"
