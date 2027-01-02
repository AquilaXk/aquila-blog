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
  xs: 2.4,
  sm: 6,
  md: 12,
  lg: 16,
  xl: 20,
  pill: 999,
} as const

export const fontSize = {
  xs: "0.75rem",
  sm: "0.875rem",
  base: "1rem",
  lg: "1.125rem",
  xl: "1.25rem",
  "2xl": "1.5rem",
  "3xl": "1.875rem",
  "4xl": "2.25rem",
  "5xl": "3rem",
  "6xl": "3.75rem",
} as const

export const fontWeight = {
  regular: 400,
  medium: 500,
  semibold: 600,
  bold: 700,
  extraBold: 800,
} as const

export const typeScale = {
  pageTitle: {
    size: fontSize["3xl"],
    sizeSm: fontSize["4xl"],
    line: "2.25rem",
    lineSm: "2.5rem",
    weight: fontWeight.extraBold,
  },
  cardTitle: { size: fontSize["2xl"], line: "2rem", weight: fontWeight.bold },
  sectionTitle: { size: fontSize.xl, line: "1.75rem", weight: fontWeight.bold },
  subTitle: { size: fontSize.lg, line: "1.75rem", weight: fontWeight.semibold },
  body: { size: fontSize.base, line: 1.74, weight: fontWeight.regular },
  small: { size: fontSize.sm, line: "1.25rem", weight: fontWeight.medium },
  caption: { size: fontSize.xs, line: "1rem", weight: fontWeight.semibold },
} as const

export const control = {
  sm: 36,
  md: 40,
  lg: 44,
} as const

export const editorialLabel = {
  fontFamily: "var(--aq-font-mono)",
  fontSize: fontSize.xs,
  fontWeight: fontWeight.semibold,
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
  surfaceMuted: theme.colors.gray3,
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
  accentEdge: theme.publicDesign.accentEdge,
  focusRing: theme.colors.focusRing,
  danger: theme.colors.statusDangerText,
  dangerSurface: theme.colors.statusDangerSurface,
  dangerBorder: theme.colors.statusDangerBorder,
  warning: theme.colors.statusWarningText,
  warningSurface: theme.colors.statusWarningSurface,
  warningBorder: theme.colors.statusWarningBorder,
  success: theme.colors.statusSuccessText,
  successSurface: theme.colors.statusSuccessSurface,
  successBorder: theme.colors.statusSuccessBorder,
  dotNeutral: theme.colors.gray9,
  dotAccent: theme.colors.accentLink,
  dotSuccess: theme.colors.statusSuccessText,
  dotDanger: theme.colors.statusDangerText,
})

export const overlayScrim = {
  lightbox: "rgba(24, 19, 42, 0.44)",
  diagram: "rgba(24, 19, 42, 0.52)",
  modal: "rgba(24, 19, 42, 0.38)",
  mobileNavBackdrop: "rgba(24, 19, 42, 0.28)",
  sheet: "rgba(24, 19, 42, 0.38)",
  adminDetail: "rgba(24, 19, 42, 0.36)",
  adminPreview: "rgba(24, 19, 42, 0.32)",
  adminStrong: "rgba(19, 18, 26, 0.76)",
} as const

export const boxShadowColor = {
  subtleHover: "rgba(47, 30, 105, 0.06)",
  cardSubtle: "rgba(47, 30, 105, 0.05)",
  cardHover: "rgba(47, 30, 105, 0.09)",
  cardFloating: "rgba(47, 30, 105, 0.11)",
  menuMedium: "rgba(47, 30, 105, 0.14)",
  drawer: "rgba(47, 30, 105, 0.16)",
  modalElevated: "rgba(47, 30, 105, 0.18)",
  popover: "rgba(47, 30, 105, 0.16)",
  drawerStrong: "rgba(24, 19, 42, 0.24)",
  modalStrong: "rgba(24, 19, 42, 0.32)",
  bottomSheet: "rgba(24, 19, 42, 0.22)",
  swatchBorder: "rgba(24, 19, 42, 0.16)",
} as const

export const tableChromeTokens = {
  lightBackground: "rgba(255, 255, 255, 0.94)",
  lightShadow: "0 1px 2px rgba(47, 30, 105, 0.05)",
  hoverBorder: "rgba(102, 68, 214, 0.24)",
  hoverRing: "0 0 0 1px rgba(102, 68, 214, 0.12)",
  lightHeaderRule: "rgba(24, 19, 42, 0.12)",
} as const
