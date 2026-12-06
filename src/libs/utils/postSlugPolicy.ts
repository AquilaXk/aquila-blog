// 참조 구현: TryGhost/Ghost (MIT) — 정규화 슬러그·예약어/숫자/확장자 검증 정책 (백엔드 PostSlugPolicy와 동일 규약)
// 근거·제약 고정 값: 백엔드 V20261202_04 post.slug / post_slug_history.slug VARCHAR(160) 상한과 일치한다.
export const POST_SLUG_MAX_LENGTH = 160

const RESERVED_POST_SLUGS: ReadonlySet<string> = new Set([
  "slug",
  "feed",
  "explore",
  "search",
  "tags",
  "series",
  "sitemap",
  "bootstrap",
  "wikilink-catalog",
  "related",
  "mine",
  "temp",
  "images",
  "files",
  "new",
  "edit",
  "admin",
  "api",
  "member",
  "post",
  "system",
  "session",
  "actuator",
])

const PUBLIC_POST_ID_PATTERN = /^[1-9]\d{0,18}$/

export const isValidPublicPostId = (rawId: string | string[] | undefined): rawId is `${number}` =>
  typeof rawId === "string" && PUBLIC_POST_ID_PATTERN.test(rawId)

const isAsciiLower = (code: number): boolean => code >= 97 && code <= 122
const isAsciiUpper = (code: number): boolean => code >= 65 && code <= 90
const isAsciiDigit = (code: number): boolean => code >= 48 && code <= 57
const isHangulSyllable = (code: number): boolean => code >= 0xac00 && code <= 0xd7a3

export const isPureDigitSlug = (value: string): boolean => {
  if (!value) return false
  for (let i = 0; i < value.length; i += 1) {
    if (!isAsciiDigit(value.charCodeAt(i))) return false
  }
  return true
}

export const isReservedPostSlug = (slug: string): boolean => RESERVED_POST_SLUGS.has(slug)

export const normalizePostSlugInput = (raw: string): string => {
  if (!raw) return ""
  const nfc = raw.normalize("NFC")
  let out = ""
  let pendingHyphen = false

  for (let i = 0; i < nfc.length; i += 1) {
    const code = nfc.charCodeAt(i)
    if (isAsciiUpper(code)) {
      if (pendingHyphen) {
        if (out.length + 1 >= POST_SLUG_MAX_LENGTH) break
        out += "-"
        pendingHyphen = false
      }
      if (out.length >= POST_SLUG_MAX_LENGTH) break
      out += String.fromCharCode(code + 32)
      continue
    }

    if (isAsciiLower(code) || isAsciiDigit(code) || isHangulSyllable(code)) {
      if (pendingHyphen) {
        if (out.length + 1 >= POST_SLUG_MAX_LENGTH) break
        out += "-"
        pendingHyphen = false
      }
      if (out.length >= POST_SLUG_MAX_LENGTH) break
      out += nfc[i]!
      continue
    }

    if (out.length > 0) {
      pendingHyphen = true
    }
  }

  return out
}

export const isValidCanonicalPostSlug = (raw: string): boolean => {
  if (!raw || raw.length > POST_SLUG_MAX_LENGTH) return false
  if (raw !== raw.normalize("NFC")) return false

  let prevHyphen = false
  for (let i = 0; i < raw.length; i += 1) {
    const code = raw.charCodeAt(i)
    if (code === 45) {
      if (i === 0 || i === raw.length - 1 || prevHyphen) return false
      prevHyphen = true
    } else if (isAsciiLower(code) || isAsciiDigit(code) || isHangulSyllable(code)) {
      prevHyphen = false
    } else {
      return false
    }
  }

  return !isPureDigitSlug(raw) && !isReservedPostSlug(raw)
}

export type CustomSlugValidationResult =
  | { kind: "empty" }
  | { kind: "valid"; normalized: string }
  | { kind: "invalid"; reason: "dot_md" | "too_long" | "digits" | "reserved" | "format" }

export const validateCustomPostSlugInput = (raw: string): CustomSlugValidationResult => {
  const trimmed = raw.trim()
  if (!trimmed) return { kind: "empty" }
  if (trimmed.length > POST_SLUG_MAX_LENGTH) {
    return { kind: "invalid", reason: "too_long" }
  }
  if (trimmed.toLowerCase().endsWith(".md")) {
    return { kind: "invalid", reason: "dot_md" }
  }
  const normalized = normalizePostSlugInput(trimmed)
  if (!normalized) {
    return { kind: "invalid", reason: "format" }
  }
  if (isPureDigitSlug(normalized)) {
    return { kind: "invalid", reason: "digits" }
  }
  if (isReservedPostSlug(normalized)) {
    return { kind: "invalid", reason: "reserved" }
  }
  return { kind: "valid", normalized }
}
