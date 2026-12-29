import { css } from "@emotion/react"

export const fixedBottomSafeArea = (base = "1.2rem") => css`
  bottom: max(${base}, env(safe-area-inset-bottom, 0px));
`

export const fixedHorizontalSafeArea = (base = "0.85rem") => css`
  left: max(${base}, env(safe-area-inset-left, 0px));
  right: max(${base}, env(safe-area-inset-right, 0px));
`
