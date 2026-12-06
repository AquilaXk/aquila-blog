import type { Theme } from "@emotion/react"

export const space = {
  0: 0,
  1: 4,
  2: 8,
  3: 12,
  4: 16,
  5: 20,
  6: 24,
  8: 32,
  10: 40,
  12: 48,
  16: 64,
} as const

export const radius = {
  none: 0,
  xs: 4,
  sm: 6,
  md: 8,
  lg: 12,
  xl: 16,
  pill: 999,
} as const

export const fontWeight = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extraBold: 800,
} as const

export const typeScale = {
  h1: { size: "2.5rem", line: 1.15, weight: fontWeight.extraBold },
  h2: { size: "1.75rem", line: 1.25, weight: fontWeight.bold },
  h3: { size: "1.25rem", line: 1.35, weight: fontWeight.bold },
  body: { size: "1rem", line: 1.7, weight: fontWeight.regular },
  small: { size: "0.875rem", line: 1.5, weight: fontWeight.medium },
  caption: { size: "0.75rem", line: 1.4, weight: fontWeight.semibold },
} as const

export const control = {
  sm: 36,
  md: 40,
  lg: 44,
} as const

export const editorialLabel = {
  fontFamily: "var(--aq-font-mono)",
  fontSize: "11px",
  fontWeight: 700,
  letterSpacing: "0.08em",
  textTransform: "uppercase",
} as const

export const breakpoint = {
  sm: 640,
  md: 768,
  lg: 1024,
  xl: 1280,
  xxl: 1440,
} as const

export const layoutBreakpoint = {
  editorCompact: 720,
  navCompact: 820,
  adminCompact: 1100,
  feedChipRail: 1200,
  feedSidebar: 1441,
} as const

export const semanticColors = (theme: Theme) => ({
  canvas: theme.publicDesign.pageBackgroundColor,
  surface: theme.publicDesign.surface,
  surfaceRaised: theme.publicDesign.surfaceElevated,
  surfaceMuted: theme.colors.gray2,
  textPrimary: theme.colors.gray12,
  textSecondary: theme.colors.gray11,
  textMuted: theme.colors.gray10,
  border: theme.publicDesign.border,
  borderStrong: theme.publicDesign.borderStrong,
  hairline: theme.publicDesign.border,
  accent: theme.colors.accentControl,
  accentHover: theme.colors.accentControlHover,
  accentText: theme.colors.accentControlText,
  accentLink: theme.colors.accentLink,
  accentSurface: theme.colors.accentSurfaceSubtle,
  danger: theme.colors.statusDangerText,
  dangerSurface: theme.colors.statusDangerSurface,
  success: theme.colors.statusSuccessText,
  successSurface: theme.colors.statusSuccessSurface,
  dotNeutral: theme.colors.gray9,
  dotAccent: theme.colors.accentLink,
  dotSuccess: theme.colors.statusSuccessText,
  dotDanger: theme.colors.statusDangerText,
})

export const overlayScrim = {
  lightbox: "rgba(15, 23, 42, 0.48)",
  diagram: "rgba(15, 23, 36, 0.56)",
  modal: "rgba(0, 0, 0, 0.42)",
  mobileNavBackdrop: "rgba(0, 0, 0, 0.25)",
  sheet: "rgba(10, 12, 16, 0.42)",
  adminDetail: "rgba(0, 0, 0, 0.36)",
  adminPreview: "rgba(0, 0, 0, 0.32)",
  adminStrong: "rgba(6, 10, 16, 0.76)",
} as const

export const boxShadowColor = {
  subtleHover: "rgba(15, 23, 42, 0.06)",
  cardSubtle: "rgba(15, 23, 42, 0.05)",
  cardHover: "rgba(15, 23, 42, 0.1)",
  cardFloating: "rgba(0, 0, 0, 0.14)",
  menuMedium: "rgba(0, 0, 0, 0.16)",
  drawer: "rgba(0, 0, 0, 0.18)",
  modalElevated: "rgba(0, 0, 0, 0.2)",
  popover: "rgba(0, 0, 0, 0.24)",
  drawerStrong: "rgba(0, 0, 0, 0.28)",
  modalStrong: "rgba(0, 0, 0, 0.34)",
  bottomSheet: "rgba(15, 23, 42, 0.22)",
  swatchBorder: "rgba(15, 23, 42, 0.16)",
} as const

export const tableChromeTokens = {
  lightBackground: "rgba(255, 255, 255, 0.94)",
  lightShadow: "0 1px 2px rgba(15, 23, 42, 0.04)",
  hoverBorder: "rgba(59, 130, 246, 0.18)",
  hoverRing: "0 0 0 1px rgba(59, 130, 246, 0.08)",
  lightHeaderRule: "rgba(0, 0, 0, 0.16)",
} as const

export const designTokens = {
  space,
  radius,
  fontWeight,
  typeScale,
  control,
  breakpoint,
  layoutBreakpoint,
  editorialLabel,
  semanticColors,
  overlayScrim,
  boxShadowColor,
  tableChromeTokens,
} as const
