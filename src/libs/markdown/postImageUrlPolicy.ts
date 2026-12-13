import { CONFIG } from "site.config"

const ALLOWED_RELATIVE_IMAGE_PREFIXES = [
  "/post-images/",
  "/images/",
  "/post/api/v1/images/",
] as const

type PostImageUrlPolicyOptions = {
  publicApiOrigin?: string
  allowRelative?: boolean
}

const toOrigin = (value: string): string => {
  try {
    const parsed = new URL(value)
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) return ""
    return parsed.origin
  } catch {
    return ""
  }
}

const resolvePublicSiteOrigin = () => toOrigin(CONFIG.link)

const matchesAllowedImagePrefix = (pathname: string): string => {
  for (const prefix of ALLOWED_RELATIVE_IMAGE_PREFIXES) {
    if (pathname.startsWith(prefix) && pathname.slice(prefix.length).length > 0) {
      return prefix
    }
  }
  return ""
}

const normalizeRelativePostImageUrl = (value: string) => {
  if (!matchesAllowedImagePrefix(value)) return ""

  try {
    const parsed = new URL(value, "https://post-image-policy.invalid")
    if (!matchesAllowedImagePrefix(parsed.pathname)) return ""
    if (parsed.pathname.includes("..")) return ""
    return `${parsed.pathname}${parsed.search}${parsed.hash}`
  } catch {
    return ""
  }
}

export const normalizePostImageUrl = (
  raw: string,
  options: PostImageUrlPolicyOptions = {}
): string => {
  const value = raw.trim()
  if (!value || hasControlChars(value) || value.startsWith("//") || value.startsWith("/\\")) return ""

  if (value.startsWith("/")) {
    return options.allowRelative ? normalizeRelativePostImageUrl(value) : ""
  }

  const allowedOrigin = options.publicApiOrigin
    ? toOrigin(options.publicApiOrigin)
    : resolvePublicSiteOrigin()
  if (!allowedOrigin) return ""

  try {
    const parsed = new URL(value)
    if ((parsed.protocol !== "http:" && parsed.protocol !== "https:") || parsed.username || parsed.password) return ""
    if (parsed.origin !== allowedOrigin || !matchesAllowedImagePrefix(parsed.pathname)) return ""
    return parsed.toString()
  } catch {
    return ""
  }
}

export const normalizePublicPostImageUrl = (
  raw: string,
  options: Omit<PostImageUrlPolicyOptions, "allowRelative"> = {}
) => normalizePostImageUrl(raw, { ...options, allowRelative: true })

// 임의·조정 가능 값: 16x12 WebP/PNG LQIP data URI의 최대 허용 문자열 길이(비정상 페이로드 차단).
const MAX_BLUR_DATA_URL_CHARS = 2048
const SAFE_BLUR_DATA_URL_PATTERN = /^data:image\/(?:webp|png);base64,[A-Za-z0-9+/]+={0,2}$/

export const isSafeBlurDataUrl = (value: unknown): value is string =>
  typeof value === "string" &&
  value.length > 0 &&
  value.length <= MAX_BLUR_DATA_URL_CHARS &&
  SAFE_BLUR_DATA_URL_PATTERN.test(value)

export function hasControlChars(value: string): boolean {
  for (let index = 0; index < value.length; index += 1) {
    const code = value.codePointAt(index) ?? 0
    if (code <= 0x1f || code === 0x7f) return true
  }
  return false
}
