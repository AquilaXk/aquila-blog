export type Colors = typeof lightColors

// Violet-Iris brand scale tuned to FileFairy Policy 560 (WCAG 2.2 AA).
const indigo = {
  indigo1: "#fcfbff",
  indigo2: "#f7f4ff",
  indigo3: "#f3efff",
  indigo4: "#e8dffe",
  indigo5: "#d6c9fc",
  indigo6: "#c4b2fa",
  indigo7: "#ab91f6",
  indigo8: "#8c6bd5",
  indigo9: "#6644d6",
  indigo10: "#5937c7",
  indigo11: "#5433c2",
  indigo12: "#26165c",
} as const

const blue = {
  blue1: "#fbfdff",
  blue2: "#f5faff",
  blue3: "#edf6ff",
  blue4: "#e1f0ff",
  blue5: "#cee7fe",
  blue6: "#b7d9f8",
  blue7: "#96c7f2",
  blue8: "#5eb0ef",
  blue9: "#0091ff",
  blue10: "#0081f1",
  blue11: "#006adc",
  blue12: "#00254d",
} as const

const red = {
  red1: "#fffcfc",
  red2: "#fff8f8",
  red3: "#fef2f2",
  red4: "#fee2e2",
  red5: "#fdd8d8",
  red6: "#fecaca",
  red7: "#fecaca",
  red8: "#f87171",
  red9: "#dc2626",
  red10: "#c81e1e",
  red11: "#b91c1c",
  red12: "#450a0a",
} as const

const green = {
  green1: "#fbfefc",
  green2: "#f5fef7",
  green3: "#f0fdf4",
  green4: "#dcfce7",
  green5: "#ccebd7",
  green6: "#bbf7d0",
  green7: "#bbf7d0",
  green8: "#4ade80",
  green9: "#16a34a",
  green10: "#15803d",
  green11: "#137a3a",
  green12: "#052e16",
} as const

const orange = {
  orange1: "#fefdfb",
  orange2: "#fffdf5",
  orange3: "#fffbeb",
  orange4: "#fef3c7",
  orange5: "#fde68a",
  orange6: "#fde68a",
  orange7: "#fde68a",
  orange8: "#f59e0b",
  orange9: "#d97706",
  orange10: "#b45309",
  orange11: "#a84b08",
  orange12: "#451a03",
} as const

// Alabaster-Lavender violet-tinted neutral scale (FileFairy light mode).
const balancedLightGray = {
  gray1: "#ffffff",
  gray2: "#faf9fe",
  gray3: "#f4f2fb",
  gray4: "#efecf8",
  gray5: "#e7e3f4",
  gray6: "#d8d2ea",
  gray7: "#bfb7d6",
  gray8: "#988fb3",
  gray9: "#625c7c",
  gray10: "#625c7c",
  gray11: "#3d3756",
  gray12: "#18132a",
} as const

const semanticLight = {
  accentLink: indigo.indigo10,
  accentControl: indigo.indigo9,
  accentControlHover: indigo.indigo11,
  accentControlText: "#ffffff",
  accentSurfaceSubtle: indigo.indigo3,
  accentSurfaceStrong: indigo.indigo4,
  accentBorder: indigo.indigo5,
  focusRing: indigo.indigo9,
  statusSuccessSurface: green.green3,
  statusSuccessBorder: green.green7,
  statusSuccessText: green.green11,
  statusWarningSurface: orange.orange3,
  statusWarningBorder: orange.orange7,
  statusWarningText: orange.orange11,
  statusDangerSurface: red.red3,
  statusDangerBorder: red.red7,
  statusDangerText: red.red11,
  statusInfoSurface: indigo.indigo3,
  statusInfoBorder: indigo.indigo5,
  statusInfoText: indigo.indigo10,
} as const

const lightColors = {
  ...indigo,
  ...balancedLightGray,
  ...blue,
  ...red,
  ...green,
  ...orange,
  ...semanticLight,
}

// Intentional light-only shell: keep colors.dark type-compatible with lightColors.
export const colors = {
  light: lightColors,
  dark: lightColors,
}
