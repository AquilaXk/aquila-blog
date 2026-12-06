// 참조 구현: timlrx/tailwind-nextjs-starter-blog (MIT) — 정적 포스트 OG 이미지 경로 및 규격 상수

// 근거·제약 고정 값: Open Graph 표준 공유 카드 해상도 1.91:1 규격(재검증 없이 변경 금지)
export const OG_IMAGE_WIDTH = 1200
export const OG_IMAGE_HEIGHT = 630

export const STATIC_DEFAULT_OG_IMAGE_PATH = "/brand-mascot.d43c0dc3.png"

export const buildPostOgImagePath = (_params: {
  title?: string | null
  category?: readonly string[] | string | null
  tags?: readonly string[] | null
} = {}): string => STATIC_DEFAULT_OG_IMAGE_PATH
