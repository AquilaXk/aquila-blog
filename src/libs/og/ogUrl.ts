// 참조 구현: timlrx/tailwind-nextjs-starter-blog (MIT) & satnaing/astro-paper (MIT) — 빌드 타임 정적 1200x630 OG PNG 경로 상수

// 근거·제약 고정 값: Open Graph 표준 공유 카드 해상도 1.91:1 규격(재검증 없이 변경 금지)
export const OG_IMAGE_WIDTH = 1200
export const OG_IMAGE_HEIGHT = 630

export const STATIC_DEFAULT_OG_IMAGE_PATH = "/og/site-default.png"

export const buildPostOgImagePath = (params: {
  slug?: string | null
  title?: string | null
  category?: readonly string[] | string | null
  tags?: readonly string[] | null
} = {}): string => {
  const slug = typeof params.slug === "string" ? params.slug.trim().normalize("NFC") : ""
  if (!slug || slug.includes("/") || slug.includes("..") || slug.includes("\\")) {
    return STATIC_DEFAULT_OG_IMAGE_PATH
  }
  return `/og/${encodeURIComponent(slug)}.png`
}
