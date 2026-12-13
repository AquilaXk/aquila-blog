/**
 * Korean Hangul choseong (initial consonant) and jamo decomposition helpers
 * for static client search. Canonical implementation lives in `@shared/utils`.
 */
export {
  decomposeHangulJamo,
  extractHangulChoseong,
  findHangulAwareMatchIndex,
  hasAnyHangul,
  hasHangulJamoToken,
  isChoseongOnlyToken,
  matchesHangulAwareToken,
  normalizeHangulJamoToCompat,
} from "@shared/utils"
