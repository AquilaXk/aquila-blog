import {
  createMarkdownDocumentInsights,
  type MarkdownDocumentHeading,
} from "../../../libs/markdown/markdownDocumentInsights"
import type { TocItem } from "./PostDetailTocModel"

export const buildInitialTocFromMarkdown = (
  markdown: string,
  precomputedHeadings?: readonly MarkdownDocumentHeading[]
): TocItem[] => {
  if (!markdown.trim()) return []
  const headings = precomputedHeadings ?? createMarkdownDocumentInsights(markdown).headings
  const items: TocItem[] = []
  for (const heading of headings) {
    if (heading.level >= 2 && heading.level <= 4) {
      items.push({
        id: heading.id || heading.slug,
        text: heading.label,
        level: heading.level as 2 | 3 | 4,
      })
    }
  }
  return items
}
