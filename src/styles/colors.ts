export type Colors = typeof lightColors

const indigo = {
  indigo1: "#fdfdfe",
  indigo2: "#f8faff",
  indigo3: "#f0f4ff",
  indigo4: "#e6edfe",
  indigo5: "#d9e2fc",
  indigo6: "#c6d4f9",
  indigo7: "#aec0f5",
  indigo8: "#8da4ef",
  indigo9: "#3e63dd",
  indigo10: "#3a5ccc",
  indigo11: "#3451b2",
  indigo12: "#101d46",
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
  red3: "#ffefef",
  red4: "#ffe5e5",
  red5: "#fdd8d8",
  red6: "#f9c6c6",
  red7: "#f3aeaf",
  red8: "#eb9091",
  red9: "#e5484d",
  red10: "#dc3d43",
  red11: "#cd2b31",
  red12: "#381316",
} as const

const green = {
  green1: "#fbfefc",
  green2: "#f2fcf5",
  green3: "#e9f9ee",
  green4: "#ddf3e4",
  green5: "#ccebd7",
  green6: "#b4dfc4",
  green7: "#92ceac",
  green8: "#5bb98c",
  green9: "#30a46c",
  green10: "#299764",
  green11: "#18794e",
  green12: "#153226",
} as const

const orange = {
  orange1: "#fefcfb",
  orange2: "#fef8f4",
  orange3: "#fff1e7",
  orange4: "#ffe8d7",
  orange5: "#ffdcc3",
  orange6: "#ffcca7",
  orange7: "#ffb381",
  orange8: "#fa934e",
  orange9: "#f76808",
  orange10: "#ed5f00",
  orange11: "#bd4b00",
  orange12: "#451e11",
} as const

const balancedLightGray = {
  gray1: "#ffffff",
  gray2: "#fcfdff",
  gray3: "#f4f7fb",
  gray4: "#e7edf4",
  gray5: "#d7e0ea",
  gray6: "#c8d2de",
  gray7: "#b5c1ce",
  gray8: "#9ca8b7",
  gray9: "#5c6470",
  gray10: "#566273",
  gray11: "#36414f",
  gray12: "#0f1724",
} as const

const semanticLight = {
  accentLink: "#155eef",
  accentControl: "#155eef",
  accentControlHover: blue.blue10,
  accentControlText: "#ffffff",
  accentSurfaceSubtle: blue.blue3,
  accentSurfaceStrong: blue.blue4,
  accentBorder: blue.blue8,
  focusRing: indigo.indigo10,
  statusSuccessSurface: green.green3,
  statusSuccessBorder: green.green7,
  statusSuccessText: green.green11,
  statusDangerSurface: red.red3,
  statusDangerBorder: red.red7,
  statusDangerText: red.red11,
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
