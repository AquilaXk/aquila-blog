import { normalizeHangulJamoToCompat } from "./hangul.mjs"

export const INVERTED_FIELDS = /*#__PURE__*/ Object.freeze([
  "title",
  "tagsText",
  "categoryText",
  "seriesName",
  "summary",
  "titleChoseong",
  "tagsChoseong",
  "bodyText",
])

// 임의·조정 가능 값: 역색인 단일 토큰 최대 길이 상한.
const MAX_INVERTED_TOKEN_LENGTH = 64

// 제어/포맷 문자(ZWSP, ZWNJ, ZWJ, BOM 등)와 변형 선택자(VS15/VS16)만 제거한다(\p{Mn} 제외).
const FORMAT_AND_VARIATION_RE = /[\p{Cf}\uFE0E\uFE0F]/gu
const TOKEN_SPLIT_RE = /[\s\p{P}\p{S}]+/u

export const tokenizeInvertedText = (raw) => {
  const input = String(raw || "")
  if (!input) return []
  const cleaned = normalizeHangulJamoToCompat(input.normalize("NFC"))
    .replace(FORMAT_AND_VARIATION_RE, "")
    .trim()
    .toLowerCase()
  if (!cleaned) return []
  const out = []
  for (const part of cleaned.split(TOKEN_SPLIT_RE)) {
    if (!part) continue
    out.push(
      part.length > MAX_INVERTED_TOKEN_LENGTH
        ? part.slice(0, MAX_INVERTED_TOKEN_LENGTH)
        : part
    )
  }
  return out
}
