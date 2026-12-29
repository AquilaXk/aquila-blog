import { forwardRef, type CSSProperties, type HTMLAttributes } from "react"
import { boxShadowColor, tableChromeTokens } from "src/design-system/tokens"
import { colors } from "src/styles/colors"
import { createPublicDesignTokens } from "src/styles/theme"
import styles from "./MarkdownRendererRoot.module.css"
import codeStyles from "./MarkdownRendererRootCode.module.css"

const lightColors = colors.light
const lightDesign = createPublicDesignTokens("light")

const MARKDOWN_ROOT_CSS_VARS = {
  "--aq-md-gray2": lightColors.gray2,
  "--aq-md-gray3": lightColors.gray3,
  "--aq-md-gray5": lightColors.gray5,
  "--aq-md-gray6": lightColors.gray6,
  "--aq-md-gray7": lightColors.gray7,
  "--aq-md-gray8": lightColors.gray8,
  "--aq-md-gray9": lightColors.gray9,
  "--aq-md-gray10": lightColors.gray10,
  "--aq-md-gray11": lightColors.gray11,
  "--aq-md-gray12": lightColors.gray12,
  "--aq-md-surface": lightDesign.readableSurface,
  "--aq-md-surface-elevated": lightDesign.surfaceElevated,
  "--aq-md-border-strong": lightDesign.borderStrong,
  "--aq-md-accent": lightDesign.accent,
  "--aq-md-accent-hover": lightDesign.accentHover,
  "--aq-md-inline-code-bg": lightDesign.inlineCodeBg,
  "--aq-md-inline-code-border": lightDesign.inlineCodeBorder,
  "--aq-md-accent-surface-subtle": lightColors.accentSurfaceSubtle,
  "--aq-md-accent-surface-strong": lightColors.accentSurfaceStrong,
  "--aq-md-accent-border": lightColors.accentBorder,
  "--aq-md-status-danger-border": lightColors.statusDangerBorder,
  "--aq-md-blue2": lightColors.blue2,
  "--aq-md-blue3": lightColors.blue3,
  "--aq-md-blue6": lightColors.blue6,
  "--aq-md-blue7": lightColors.blue7,
  "--aq-md-blue10": lightColors.blue10,
  "--aq-md-blue11": lightColors.blue11,
  "--aq-md-green2": lightColors.green2,
  "--aq-md-green6": lightColors.green6,
  "--aq-md-green10": lightColors.green10,
  "--aq-md-green11": lightColors.green11,
  "--aq-md-orange2": lightColors.orange2,
  "--aq-md-orange4": lightColors.orange4,
  "--aq-md-orange6": lightColors.orange6,
  "--aq-md-orange10": lightColors.orange10,
  "--aq-md-orange11": lightColors.orange11,
  "--aq-md-red2": lightColors.red2,
  "--aq-md-red6": lightColors.red6,
  "--aq-md-red10": lightColors.red10,
  "--aq-md-red11": lightColors.red11,
  "--aq-md-indigo2": lightColors.indigo2,
  "--aq-md-indigo6": lightColors.indigo6,
  "--aq-md-indigo10": lightColors.indigo10,
  "--aq-md-indigo11": lightColors.indigo11,
  "--aq-md-shadow-card-subtle": boxShadowColor.cardSubtle,
  "--aq-md-shadow-card-hover": boxShadowColor.cardHover,
  "--aq-md-table-bg": tableChromeTokens.lightBackground,
  "--aq-md-table-header-rule": tableChromeTokens.lightHeaderRule,
} as CSSProperties

const MarkdownRendererRoot = forwardRef<HTMLDivElement, HTMLAttributes<HTMLDivElement>>(
  ({ className, style, ...rest }, ref) => (
    <div
      ref={ref}
      className={[styles.root, codeStyles.codeRoot, className].filter(Boolean).join(" ")}
      style={style ? { ...MARKDOWN_ROOT_CSS_VARS, ...style } : MARKDOWN_ROOT_CSS_VARS}
      {...rest}
    />
  )
)

MarkdownRendererRoot.displayName = "MarkdownRendererRoot"

export default MarkdownRendererRoot
