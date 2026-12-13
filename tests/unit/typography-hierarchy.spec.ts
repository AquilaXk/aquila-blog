import { expect, test } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import * as tokens from "../../src/design-system/tokens"
import { fontSize, fontWeight, typeScale } from "../../src/design-system/tokens"
import {
  articleTypographyScale,
  markdownContentTypography,
} from "../../src/libs/markdown/contentTypography"

const ROOT_DIR = path.resolve(__dirname, "../..")
const ALLOWED_TAILWIND_REMS = new Set([
  "0.75rem",
  "0.875rem",
  "1rem",
  "1.125rem",
  "1.25rem",
  "1.5rem",
  "1.875rem",
  "2.25rem",
  "3rem",
  "3.75rem",
  "6rem",
])
const ALLOWED_FONT_WEIGHTS = new Set(["400", "500", "600", "700", "800", "inherit", "normal", "bold"])

const parseRem = (value: string): number => {
  const match = value.match(/^(\d+(?:\.\d+)?)rem$/)
  if (!match) {
    throw new Error(`Expected rem value, received: ${value}`)
  }
  return Number.parseFloat(match[1])
}

const walkSourceFiles = (dir: string): string[] => {
  const results: string[] = []
  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const fullPath = path.join(dir, entry.name)
    if (entry.isDirectory()) {
      results.push(...walkSourceFiles(fullPath))
    } else if (/\.(ts|tsx)$/.test(entry.name)) {
      results.push(fullPath)
    }
  }
  return results
}

test.describe("Typography hierarchy and canonical Tailwind scale", () => {
  test("articleTypographyScale defines monotonic h1-h6 on desktop and mobile without dead postTitle keys", () => {
    expect("postTitleFontSize" in articleTypographyScale).toBe(false)
    expect("postTitleLineHeight" in articleTypographyScale).toBe(false)

    const desktopHeadings = [
      parseRem(articleTypographyScale.h1FontSize),
      parseRem(articleTypographyScale.h2FontSize),
      parseRem(articleTypographyScale.h3FontSize),
      parseRem(articleTypographyScale.h4FontSize),
      parseRem(articleTypographyScale.h5FontSize),
      parseRem(articleTypographyScale.h6FontSize),
    ]
    for (let i = 1; i < desktopHeadings.length; i += 1) {
      expect(desktopHeadings[i - 1]).toBeGreaterThan(desktopHeadings[i])
    }

    const mobileHeadings = [
      parseRem(articleTypographyScale.h1FontSizeMobile),
      parseRem(articleTypographyScale.h2FontSizeMobile),
      parseRem(articleTypographyScale.h3FontSizeMobile),
      parseRem(articleTypographyScale.h4FontSizeMobile),
      parseRem(articleTypographyScale.h5FontSizeMobile),
      parseRem(articleTypographyScale.h6FontSizeMobile),
    ]
    for (let i = 1; i < mobileHeadings.length; i += 1) {
      expect(mobileHeadings[i - 1]).toBeGreaterThanOrEqual(mobileHeadings[i])
    }

    const serialized = markdownContentTypography(".aq-markdown", {
      colors: {
        gray5: "#e5e5e5",
        gray6: "#d4d4d4",
        gray7: "#a3a3a3",
        gray11: "#525252",
        gray12: "#171717",
      },
      publicDesign: {
        accent: "#2563eb",
        accentHover: "#1d4ed8",
        inlineCodeBg: "#f5f5f5",
        inlineCodeBorder: "#e5e5e5",
      },
    }).styles

    expect(serialized).toContain(".aq-markdown h5")
    expect(serialized).toContain(".aq-markdown h6")
    expect(serialized).toMatch(/\.aq-markdown h1\s*\{[^}]*font-weight:\s*700/)
    expect(serialized).toMatch(/\.aq-markdown h2\s*\{[^}]*font-weight:\s*700/)
    expect(serialized).toMatch(/\.aq-markdown h3\s*\{[^}]*font-weight:\s*600/)
  })

  test("canonical design tokens stay monotonic across page, card, section, sub, body, and small roles", () => {
    expect(parseRem(typeScale.pageTitle.sizeSm)).toBeGreaterThan(parseRem(typeScale.cardTitle.size))
    expect(parseRem(typeScale.cardTitle.size)).toBeGreaterThan(parseRem(typeScale.sectionTitle.size))
    expect(parseRem(typeScale.sectionTitle.size)).toBeGreaterThan(parseRem(typeScale.subTitle.size))
    expect(parseRem(typeScale.subTitle.size)).toBeGreaterThan(parseRem(typeScale.body.size))
    expect(parseRem(typeScale.body.size)).toBeGreaterThan(parseRem(typeScale.small.size))
    expect(parseRem(typeScale.small.size)).toBeGreaterThan(parseRem(typeScale.caption.size))
    expect(fontWeight.extraBold).toBe(800)
    expect(fontWeight.bold).toBe(700)
    expect(fontWeight.semibold).toBe(600)
    expect(fontSize.base).toBe("1rem")
    expect("designTokens" in tokens).toBe(false)
  })

  test("all CSS font-size, font shorthand, and font-weight declarations in src use standard Tailwind steps", () => {
    const violations: string[] = []
    const srcRoot = path.join(ROOT_DIR, "src")

    for (const file of walkSourceFiles(srcRoot)) {
      const rel = path.relative(ROOT_DIR, file).split(path.sep).join("/")
      if (rel === "src/libs/markdown/mermaidRuntimeConfig.ts") continue
      const lines = fs.readFileSync(file, "utf8").split("\n")
      lines.forEach((line, index) => {
        const hasFontSize = /font-size:|fontSize\s*[:=]|^\s*font:\s*/.test(line)
        if (hasFontSize) {
          const rems = line.match(/\d+(?:\.\d+)?rem/g) ?? []
          for (const rem of rems) {
            if (!ALLOWED_TAILWIND_REMS.has(rem)) {
              violations.push(`${rel}:${index + 1}: non-standard rem ${rem}`)
            }
          }
          const pxs = line.match(/\d+(?:\.\d+)?px/g) ?? []
          for (const px of pxs) {
            violations.push(`${rel}:${index + 1}: raw px ${px}`)
          }
        }
        const weightMatch = line.match(/font-weight\s*:\s*([^;}\n]+)|fontWeight\s*[:=]\s*([^,}\n;]+)/)
        if (weightMatch && rel !== "src/design-system/tokens.ts") {
          const rawWeight = (weightMatch[1] ?? weightMatch[2] ?? "").trim().replace(/["']/g, "")
          if (
            rawWeight &&
            !rawWeight.startsWith("${") &&
            !rawWeight.includes("fontWeight.") &&
            !rawWeight.includes("typeScale.") &&
            !rawWeight.includes("editorialLabel.") &&
            !ALLOWED_FONT_WEIGHTS.has(rawWeight)
          ) {
            violations.push(`${rel}:${index + 1}: non-standard font-weight ${rawWeight}`)
          }
        }
      })
    }

    expect(violations).toEqual([])
  })

  test("editorial hierarchy inversions in TagsArchive, PinnedPosts/PostCard, RelatedSection, Footnotes, Tables, and PostList states stay fixed", () => {
    const tagsView = fs.readFileSync(
      path.join(ROOT_DIR, "src/routes/Tags/TagsArchivePageView.tsx"),
      "utf8"
    )
    expect(tagsView).not.toContain("archiveKicker")
    expect(tagsView).not.toContain("999px")
    expect(tagsView).toContain("typeScale.pageTitle.weight")
    expect(tagsView).toContain("typeScale.cardTitle.weight")
    expect(tagsView).toContain("typeScale.subTitle.weight")

    const postCard = fs.readFileSync(
      path.join(ROOT_DIR, "src/routes/Feed/PostList/PostCard.tsx"),
      "utf8"
    )
    expect(postCard).toContain('layout === "pinned"')
    expect(postCard).toContain("<h3>{renderHighlightedText(data.title, searchQuery)}</h3>")

    const relatedSection = fs.readFileSync(
      path.join(ROOT_DIR, "src/routes/Detail/PostDetail/PostDetailRelatedSection.tsx"),
      "utf8"
    )
    expect(relatedSection).toContain('<h2>{t("postRelatedHeading")}</h2>')
    expect(relatedSection).not.toContain('<h3>{t("postRelatedHeading")}</h3>')

    const baseStyles = fs.readFileSync(
      path.join(ROOT_DIR, "src/libs/markdown/components/MarkdownRendererRootBaseStyles.ts"),
      "utf8"
    )
    expect(baseStyles).toMatch(
      /\.aq-footnotes > h2\s*\{[^}]*border-bottom:\s*0;[^}]*font-size:\s*\$\{typeScale\.sectionTitle\.size\}/
    )

    const tableStyles = fs.readFileSync(
      path.join(ROOT_DIR, "src/libs/markdown/components/MarkdownRendererRootTableToggleStyles.ts"),
      "utf8"
    )
    expect(tableStyles).toContain("table tbody th,")
    expect(tableStyles).toContain(".aq-table tbody td {")

    const initialLoadError = fs.readFileSync(
      path.join(ROOT_DIR, "src/routes/Feed/PostList/InitialLoadErrorState.tsx"),
      "utf8"
    )
    expect(initialLoadError).toContain('<h2>{hasFilter ? t("initialErrorFilterTitle") : t("initialErrorTitle")}</h2>')
    expect(initialLoadError).not.toContain("<h3>")

    const postListStates = fs.readFileSync(
      path.join(ROOT_DIR, "src/routes/Feed/PostList/PostListStates.tsx"),
      "utf8"
    )
    expect(postListStates).toContain('<h2>{t("loadingTitle")}</h2>')
    expect(postListStates).not.toContain('<h3>{t("loadingTitle")}</h3>')
  })
})
