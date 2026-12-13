// Asset license: Lucide Icons (`lucide-icons/lucide`, `icons/{wrap-text,copy,check}.svg`, ISC License, Copyright (c) Lucide Contributors)
import { copyTextToClipboard } from "src/libs/clipboard"
import type { SiteLanguage } from "src/libs/language"

export { copyTextToClipboard }

const CODE_BLOCK_EXTRA_LABELS = {
  ko: {
    copyFailed: "복사 실패",
    copyFailedButton: "복사 실패",
    copyFailedAria: "코드 복사에 실패했습니다",
    wrapLabel: "자동 줄바꿈",
    wrapAria: "긴 줄 자동 줄바꿈 전환",
  },
  en: {
    copyFailed: "Copy failed",
    copyFailedButton: "COPY FAILED",
    copyFailedAria: "Failed to copy code",
    wrapLabel: "Toggle word wrap",
    wrapAria: "Toggle word wrap",
  },
} as const

export const getCodeBlockExtraLabels = (language: SiteLanguage) =>
  CODE_BLOCK_EXTRA_LABELS[language]

export const COLLAPSIBLE_CODE_LINE_THRESHOLD = 35

export type CodeBlockCopyState = "idle" | "copied" | "failed"

export type CodeBlockUiState = {
  isCollapsed: boolean
  copyState: CodeBlockCopyState
  isWrapped: boolean
  isScrollable: boolean
}

export const CODE_WORD_WRAP_ICON_SVG =
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="aq-code-icon">' +
  '<line x1="3" x2="21" y1="6" y2="6"/>' +
  '<path d="M3 12h15a3 3 0 1 1 0 6h-4"/>' +
  '<polyline points="16 16 14 18 16 20"/>' +
  '<line x1="3" x2="10" y1="18" y2="18"/>' +
  "</svg>"

export const CODE_COPY_STACK_ICONS_HTML =
  '<span class="aq-code-copy-icons" aria-hidden="true">' +
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="aq-code-copy-icon">' +
  '<rect width="14" height="14" x="8" y="8" rx="2" ry="2"/>' +
  '<path d="M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2"/>' +
  "</svg>" +
  '<svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" class="aq-code-copy-success-icon">' +
  '<path d="M20 6 9 17l-5-5"/>' +
  "</svg>" +
  "</span>"

export const isCodeShellHorizontallyScrollable = (
  shell: Pick<HTMLElement, "scrollWidth" | "clientWidth"> | null
): boolean => Boolean(shell && shell.scrollWidth > shell.clientWidth + 1)

export const createCodeBlockUiState = (
  isCollapsed: boolean,
  copyState: CodeBlockCopyState = "idle",
  isWrapped = false,
  isScrollable = false
): CodeBlockUiState => ({
  isCollapsed,
  copyState,
  isWrapped,
  isScrollable,
})

export const resolveCodeGutterWidth = (lineCount: number): string => {
  const digits = Math.max(2, String(Math.max(1, lineCount)).length)
  return `calc(${digits}ch + 0.9rem)`
}

export const countRawCodeLines = (rawCode: string): number => {
  if (!rawCode) return 0
  let count = 1
  let offset = 0
  while (true) {
    const nextBreak = rawCode.indexOf("\n", offset)
    if (nextBreak === -1) break
    count += 1
    offset = nextBreak + 1
  }
  return count
}
