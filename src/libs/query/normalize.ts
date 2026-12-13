import { normalizeHangulJamoToCompat } from "src/libs/staticContent/hangulSearch"

const NON_ASCII_PATTERN = /[^\u0000-\u007f]/
const COLLAPSIBLE_WHITESPACE_PATTERN = / {2}|[^\S ]/
const HANGUL_COMPAT_JAMO_START = 0x3131
const HANGUL_COMPAT_JAMO_END = 0x318e

const isPureAscii = (value: string): boolean => !NON_ASCII_PATTERN.test(value)

const isHangulCompatJamoCode = (code: number): boolean =>
  code >= HANGUL_COMPAT_JAMO_START && code <= HANGUL_COMPAT_JAMO_END

/**
 * Normalizes Unicode text with NFKC while preserving Hangul Compatibility Jamo
 * (U+3131..U+318E) verbatim and mapping standalone conjoining Jamo (U+1100..U+11FF)
 * back to Compatibility Jamo for consistent URLs and choseong search.
 */
export const normalizeUnicode = (value: string) => {
  if (!value || isPureAscii(value)) return value
  if (typeof value.normalize !== "function") return value

  let hasCompatJamo = false
  for (let i = 0; i < value.length; i += 1) {
    if (isHangulCompatJamoCode(value.charCodeAt(i))) {
      hasCompatJamo = true
      break
    }
  }

  if (!hasCompatJamo) {
    return normalizeHangulJamoToCompat(value.normalize("NFKC"))
  }

  let out = ""
  let segmentStart = 0
  for (let i = 0; i < value.length; i += 1) {
    if (isHangulCompatJamoCode(value.charCodeAt(i))) {
      if (i > segmentStart) {
        out += normalizeHangulJamoToCompat(value.slice(segmentStart, i).normalize("NFKC"))
      }
      out += value[i]
      segmentStart = i + 1
    }
  }
  if (segmentStart < value.length) {
    out += normalizeHangulJamoToCompat(value.slice(segmentStart).normalize("NFKC"))
  }
  return out
}

const hasCollapsibleWhitespace = (value: string): boolean =>
  COLLAPSIBLE_WHITESPACE_PATTERN.test(value)

const collapseWhitespace = (value: string) =>
  hasCollapsibleWhitespace(value) ? value.replace(/\s+/g, " ") : value

const normalizeQueryText = (value: string) => collapseWhitespace(normalizeUnicode(value).trim())

const SPACED_QUERY_KEYS = new Set(["kw", "tag", "q"])

export const normalizeKeywordQuery = (value: string) => normalizeQueryText(value)

export const normalizeTagQuery = (value: string | null | undefined) =>
  normalizeQueryText(typeof value === "string" ? value : "")

export const normalizeOptionalTagQuery = (value: string | null | undefined) => {
  const normalized = normalizeTagQuery(value)
  return normalized || undefined
}

export const normalizeShallowRouteValue = (key: string, value: string) => {
  if (SPACED_QUERY_KEYS.has(key)) return normalizeQueryText(value)
  return normalizeUnicode(value).trim()
}
