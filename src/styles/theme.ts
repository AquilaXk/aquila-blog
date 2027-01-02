import { Theme } from "@emotion/react"
import { Colors, colors } from "./colors"
import { variables } from "./variables"
import { zIndexes } from "./zIndexes"
import type { BlogDesignType, SchemeType } from "src/types"

export const THEME_COLOR_LIGHT = "#faf9fe"

export type PublicDesignTokens = {
  pageBackgroundColor: string
  pageBackgroundImage: string
  surface: string
  surfaceElevated: string
  readableSurface: string
  operationSurface: string
  operationSurfaceElevated: string
  border: string
  borderStrong: string
  accent: string
  accentHover: string
  accentLink: string
  accentMuted: string
  accentEdge: string
  focusHalo: string
  elev1: string
  elev2: string
  inlineCodeBg: string
  inlineCodeBorder: string
  shadow: string
}

declare module "@emotion/react" {
  export interface Theme {
    scheme: SchemeType
    blogDesign: BlogDesignType
    publicDesign: PublicDesignTokens
    colors: Colors
    zIndexes: typeof zIndexes
    variables: typeof variables
  }
}

type Options = {
  scheme: SchemeType
  blogDesign?: BlogDesignType
}

export const createPublicDesignTokens = (_scheme: SchemeType = "light"): PublicDesignTokens => {
  const schemeColors = colors.light

  return {
    pageBackgroundColor: THEME_COLOR_LIGHT,
    pageBackgroundImage: "none",
    surface: schemeColors.gray1,
    surfaceElevated: schemeColors.gray3,
    readableSurface: schemeColors.gray1,
    operationSurface: schemeColors.gray1,
    operationSurfaceElevated: schemeColors.gray3,
    border: schemeColors.gray5,
    borderStrong: "#6a6386",
    accent: schemeColors.accentControl,
    accentHover: schemeColors.accentControlHover,
    accentLink: schemeColors.accentLink,
    accentMuted: schemeColors.accentSurfaceSubtle,
    accentEdge: "#d6c9fc",
    focusHalo: "rgba(102, 68, 214, 0.38)",
    elev1: variables.ui.card.shadow,
    elev2: variables.ui.card.shadowFloating,
    inlineCodeBg: "#f4f2fb",
    inlineCodeBorder: "#e7e3f4",
    shadow: variables.ui.card.shadow,
  }
}

export const createTheme = (options: Options): Theme => ({
  scheme: options.scheme,
  blogDesign: options.blogDesign ?? "legacy",
  publicDesign: createPublicDesignTokens(options.scheme),
  colors: colors[options.scheme],
  variables: variables,
  zIndexes: zIndexes,
})
