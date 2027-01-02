/**
 * 마케팅 표면(프로젝트 쇼케이스 · 다운로드 · EasySubway 제품 랜딩) 전용 시그니처 팔레트.
 *
 * ## 정본(provenance)
 * - FileFairy Policy 560 (Alabaster-Lavender + Violet-Iris, WCAG 2.2 AA 라이트 전용 패밀리 룩)
 * - AquilaLog 전역 디자인 시스템(`src/styles/colors.ts`, `ThemeProvider.tsx`)과 1:1 동일한
 *   면·경계·잉크·브랜드 보라·시맨틱 상태 토큰을 공유하되, 마케팅 모듈 AST 격리를 유지하기 위해
 *   이 단일 허용 파일에서 내보낸다.
 *
 * ## 왜 토큰 모듈인가
 * `scripts/check-design-colors.mjs`가 guarded UI 경로의 새 hex/rgb 리터럴을 막는다. 이 파일이
 * 마케팅 표면에서 허용된 유일한 색 정의 지점이고, 표면 스타일은 여기서 내보낸 토큰만 참조한다.
 */

/**
 * Violet-Iris 브랜드 스케일(FileFairy Policy 560 기반).
 */
export const brand = {
  50: "#FAF9FE",
  100: "#F3EFFF",
  200: "#E7E3F4",
  300: "#D6C9FC",
  400: "#BDA4FC",
  500: "#8B6BE8",
  600: "#6644D6",
  700: "#5937C7",
  800: "#5433C2",
  900: "#43289E",
  950: "#18132A",
} as const

/** Alabaster-Lavender 중립 면 및 경계선. */
export const brandNeutral = {
  white: "#FFFFFF",
  scaffold: "#FAF9FE",
  subtle: "#F4F2FB",
  border: "#E7E3F4",
  borderStrong: "#6A6386",
} as const

/** Violet-tinted 중립 잉크 계층. `inkPrimary`는 `brand[950]`(#18132A). */
export const brandInk = {
  secondary: "#3D3756",
  muted: "#625C7C",
} as const

/** 다크 쇼케이스·터미널·클로징 카드용 Deep Violet-Obsidian 면(FileFairy dark 기준). */
export const brandField = {
  deep: "#13121A",
  base: brand[950],
  raised: "#1F1D2A",
} as const

/**
 * 라이트 마케팅 표면의 시맨틱 토큰(FileFairy Policy 560 — WCAG 2.2 AA).
 *
 * 대비 기준:
 * - `onAccent`(#FFFFFF) / `accent`(#6644D6) = 6.24:1
 * - `onAccent`(#FFFFFF) / `accentPressed`(#5433C2) = 7.99:1
 * - `accentText`(#5937C7) / `surfaceScaffold`(#FAF9FE) = 7.17:1, / `surface`(#FFFFFF) = 7.51:1
 * - `onSignature`(#5937C7) / `surfaceBrand`(#F3EFFF) = 6.65:1
 * - `inkPrimary`(#18132A) / `surfaceScaffold`(#FAF9FE) = 17.20:1
 * - `inkSecondary`(#3D3756) / `surfaceScaffold`(#FAF9FE) = 10.67:1
 * - `inkMuted`(#625C7C) / `surfaceScaffold`(#FAF9FE) = 6.00:1, / `surfaceSubtle`(#F4F2FB) = 5.67:1
 */
export const marketingLight = {
  surface: brandNeutral.white,
  surfaceScaffold: brandNeutral.scaffold,
  surfaceSubtle: brandNeutral.subtle,
  surfaceBrandChrome: brand[50],
  surfaceBrand: brand[100],
  surfaceBrandStrong: brand[200],
  /** 소프트 브랜드 면. 그 위 텍스트·아이콘은 항상 `onSignature`(`#5937C7`)를 쓴다. */
  signature: brand[100],
  onSignature: brand[700],
  border: brandNeutral.border,
  borderBrand: brand[300],
  borderStrong: brandNeutral.borderStrong,
  inkPrimary: brand[950],
  inkSecondary: brandInk.secondary,
  inkMuted: brandInk.muted,
  /** 플랫 솔리드 CTA·활성 표시. */
  accent: brand[600],
  accentPressed: brand[800],
  onAccent: brandNeutral.white,
  /** 반전 잉크 CTA 호버 상태. */
  invertedHover: "rgba(24, 19, 42, 0.9)",
  /** 링크·활성 칩·아이콘 타일 스트로크. */
  accentText: brand[700],
  focus: brand[600],
  /** 장식 그래픽·스트로크 전용. */
  graphic: brand[500],
  /** 프로스티드 화이트 스티키 헤더 및 1px 헤어라인 토큰. */
  surfaceGlass: "rgba(255, 255, 255, 0.8)",
  surfaceGlassElevated: "rgba(255, 255, 255, 0.92)",
  surfaceHoverTint: "rgba(244, 242, 251, 0.65)",
  borderHairline: "rgba(24, 19, 42, 0.08)",
  /** 바이올렛 확산 그림자(FileFairy `--elev-1`, `--elev-2`). */
  elev1: "0 12px 34px rgba(47, 30, 105, 0.06)",
  elev2: "0 24px 70px rgba(47, 30, 105, 0.11)",
  phoneShadow: "0 24px 70px rgba(47, 30, 105, 0.11)",
  particleColors: ["#6644D6", "#8B6BE8", "#5937C7", "#137A3A", "#3D3756"] as const,
  particleFilamentStroke: "#6644D6",
  particleAuraFill: "rgba(102, 68, 214, 0.10)",
  particleAuraTransparent: "rgba(102, 68, 214, 0)",
  cardSpotlightBg:
    "radial-gradient(360px circle at var(--mouse-x, 50%) var(--mouse-y, 50%), rgba(102, 68, 214, 0.08), rgba(214, 201, 252, 0.06) 42%, transparent 72%)",
  stageSpotlightBg:
    "radial-gradient(460px circle at var(--mouse-x, 50%) var(--mouse-y, 50%), rgba(102, 68, 214, 0.11), rgba(214, 201, 252, 0.07) 46%, transparent 74%)",
  /** 마케팅·쇼케이스 표면 시맨틱 토큰. */
  gridBorder: brandNeutral.border,
  gridPaperBg:
    "linear-gradient(to right, rgba(24, 19, 42, 0.045) 1px, transparent 1px), linear-gradient(to bottom, rgba(24, 19, 42, 0.045) 1px, transparent 1px)",
  heroWashBg:
    "linear-gradient(90deg, rgba(102, 68, 214, 0.10), rgba(201, 152, 242, 0.12), rgba(89, 55, 199, 0.09))",
  bentoShadow: "0 12px 34px rgba(47, 30, 105, 0.06)",
  bentoHoverTint: "rgba(102, 68, 214, 0.04)",
  cardShadowSm: "0 1px 2px rgba(47, 30, 105, 0.05)",
  cardShadowXl: "0 24px 70px rgba(47, 30, 105, 0.11)",
  hoverRing: "0 0 0 3px rgba(102, 68, 214, 0.14)",
  violetBorder: brand[300],
  violetRing: "0 0 0 4px rgba(102, 68, 214, 0.14)",
  violetTint: brand[100],
  violetText: brand[700],
  violetAccent: brand[600],
  indigoAccent: brand[700],
  emerald: "#137A3A",
  successSoft: "#F0FDF4",
  successEdge: "#BBF7D0",
  amber: "#A84B08",
  warningSoft: "#FFFBEB",
  warningEdge: "#FDE68A",
  rose: "#B91C1C",
  dangerSoft: "#FEF2F2",
  dangerEdge: "#FECACA",
  skySurface: brand[100],
  skyText: brand[700],
  tsDotColor: brand[700],
  tableStickyShadow: "4px 0 8px -4px rgba(47, 30, 105, 0.09)",
  phoneBezel: brand[950],
  deviceOuterFill: brandNeutral.border,
  deviceInnerFill: brandNeutral.white,
  deviceCameraOuter: brandNeutral.white,
  deviceCameraInner: brand[300],
  terminalBg: "#13121A",
  terminalBorder: "#282438",
  terminalHeaderBorder: "#363248",
  terminalDot: "rgba(206, 201, 224, 0.24)",
  terminalBright: "#EDEBF6",
  terminalText: "#CEC9E0",
  terminalMuted: "#9E97B6",
  terminalEmerald: "#4ADE80",
  terminalRose: "#F87171",
  orbShadow: "0 1px 2px rgba(47, 30, 105, 0.05), 0 12px 34px rgba(47, 30, 105, 0.06)",
  stageAmbientWarm:
    "radial-gradient(circle at 18% 20%, rgba(102, 68, 214, 0.10), transparent 56%), radial-gradient(circle at 84% 80%, rgba(201, 152, 242, 0.14), transparent 56%), #F4F2FB",
  stageAmbientCool:
    "radial-gradient(circle at 82% 18%, rgba(89, 55, 199, 0.10), transparent 54%), radial-gradient(circle at 18% 82%, rgba(214, 201, 252, 0.18), transparent 56%), #F4F2FB",
  stageDarkTech:
    "radial-gradient(circle at 76% 18%, rgba(102, 68, 214, 0.28), transparent 54%), radial-gradient(circle at 20% 84%, rgba(189, 164, 252, 0.16), transparent 56%), #13121A",
  closingDarkBg:
    "radial-gradient(circle at 84% 18%, rgba(102, 68, 214, 0.30), transparent 50%), radial-gradient(circle at 14% 86%, rgba(189, 164, 252, 0.16), transparent 52%), #13121A",
  darkCardSurface: "rgba(31, 29, 42, 0.86)",
  darkCardBorder: "#363248",
  darkPillHover: "rgba(189, 164, 252, 0.12)",
  wordmarkFadeMask: "linear-gradient(to bottom, rgba(24, 19, 42, 0.20) 0%, transparent 96%)",
} as const

/**
 * 다크 쇼케이스·클로징 카드용 시맨틱 토큰(FileFairy Deep Violet-Obsidian 기준).
 */
export const marketingDark = {
  fieldDeep: brandField.deep,
  field: brandField.base,
  fieldRaised: brandField.raised,
  hairline: "#282438",
  borderStrong: "#363248",
  textPrimary: "#EDEBF6",
  textSecondary: "#CEC9E0",
  textMuted: "#9E97B6",
  accent: brand[600],
  accentPressed: "#7856E6",
  onAccent: brandNeutral.white,
  signature: "#271E42",
  onSignature: brand[400],
  lineArt: "#271E42",
  lineArtAccent: brand[600],
  graphic: brand[500],
  phoneShadow: "0 24px 70px rgba(8, 6, 18, 0.45)",
  surfaceGlass: "rgba(19, 18, 26, 0.86)",
  surfaceGlassScrolled: "rgba(19, 18, 26, 0.95)",
  particleColors: ["#BDA4FC", "#7856E6", "#6644D6", "#9E97B6"] as const,
} as const
