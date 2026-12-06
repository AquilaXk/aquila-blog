/**
 * 참조 구현:
 * - shadcn-ui/ui (apps/v4/registry/new-york-v4/ui/command.tsx, MIT License)
 * - pacocoursey/cmdk (MIT License)
 * - lucide-icons/lucide (icons/search.svg, icons/arrow-right.svg, ISC License, Copyright (c) Lucide Contributors)
 * - jackyzha0/quartz (quartz/components/scripts/search.inline.ts, MIT License)
 * - leeoniya/uFuzzy (MIT License)
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/router"
import { CONFIG } from "site.config"
import { queryStaticExplorePage } from "src/libs/staticContent/staticSearchClient"
import type { StaticSearchPostRecord } from "src/libs/staticContent/types"
import { requestNativeDialogClose, useNativeModalDialog } from "src/design-system/useNativeModalDialog"
import { useLanguage } from "src/libs/language"
import { formatDate } from "src/libs/utils"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import type { TPost } from "src/types"
import { QuickSearchDialog } from "./QuickSearchPalette.styles"
import {
  splitHighlightSegments,
  tokenizeHighlightTerms,
} from "./quickSearchHighlight"

export type QuickSearchPaletteProps = {
  open: boolean
  onClose: () => void
  onOpenInFeed?: (query: string) => void
  returnFocusRef?: React.RefObject<HTMLElement | null>
  focusSignal?: number
}

// 임의·조정 가능 값: 빠른 검색 입력 디바운스(160ms)와 팔레트 노출 건수로 실측 근거 없이 체감 반응성 균형으로 정했다.
const QUICK_SEARCH_DEBOUNCE_MS = 160
const QUICK_SEARCH_PAGE_SIZE = 8
const QUICK_SEARCH_RECENT_SIZE = 5

type QuickSearchFetchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; results: StaticSearchPostRecord[] }
  | { kind: "error" }

const EMPTY_SEARCH_RESULTS: StaticSearchPostRecord[] = []

export const isQuickSearchImeComposing = (event: {
  nativeEvent?: { isComposing?: boolean }
  keyCode?: number
}): boolean => Boolean(event.nativeEvent?.isComposing || event.keyCode === 229)

const QUICK_SEARCH_LABELS = {
  ko: {
    aria: "빠른 글 검색",
    placeholder: "제목, 요약, 태그로 빠르게 검색",
    close: "닫기",
    groupRecent: "최근 글",
    groupResults: "검색 결과",
    emptyIdle: "검색어를 입력해 원하는 글을 찾아보세요.",
    emptyResults: "일치하는 글이 없습니다.",
    error: "검색 결과를 불러오지 못했습니다.",
    filterInFeed: "피드에서 자세히 보기",
    hintNavigate: "이동",
    hintOpen: "열기",
    hintClose: "닫기",
  },
  en: {
    aria: "Quick post search",
    placeholder: "Search posts by title, summary, or tag...",
    close: "Close",
    groupRecent: "Recent Posts",
    groupResults: "Search Results",
    emptyIdle: "Type to search posts across the blog.",
    emptyResults: "No matching posts found.",
    error: "Failed to load search results.",
    filterInFeed: "Open in Feed",
    hintNavigate: "Navigate",
    hintOpen: "Open",
    hintClose: "Close",
  },
} as const

const renderHighlightedText = (
  text: string,
  tokens: readonly string[],
  keyPrefix: string
) => {
  if (!text || tokens.length === 0) return text
  const segments = splitHighlightSegments(text, tokens)
  if (segments.length === 1 && !segments[0].highlighted) return text

  return segments.map((segment, index) =>
    segment.highlighted ? (
      <mark key={`${keyPrefix}-m-${index}`}>{segment.text}</mark>
    ) : (
      <React.Fragment key={`${keyPrefix}-t-${index}`}>{segment.text}</React.Fragment>
    )
  )
}

const QuickSearchPalette: React.FC<QuickSearchPaletteProps> = ({
  open,
  onClose,
  onOpenInFeed,
  returnFocusRef,
  focusSignal = 0,
}) => {
  const router = useRouter()
  const { t, language } = useLanguage()
  const [query, setQuery] = useState("")
  const [isComposing, setIsComposing] = useState(false)
  const [searchState, setSearchState] = useState<QuickSearchFetchState>({ kind: "idle" })
  const [selectedIndex, setSelectedIndex] = useState(0)
  const results = searchState.kind === "ready" ? searchState.results : EMPTY_SEARCH_RESULTS

  const paletteId = useId().replace(/:/g, "")
  const listboxId = `${paletteId}-listbox`
  const dialogRef = useRef<HTMLDialogElement | null>(null)
  const inputRef = useRef<HTMLInputElement | null>(null)
  const itemRefs = useRef<Array<HTMLButtonElement | null>>([])

  useNativeModalDialog({
    open,
    dialogRef,
    onClose,
    returnFocusRef,
  })

  const tokens = useMemo(() => tokenizeHighlightTerms(query), [query])
  const currentLang = language === "en" ? "en-US" : CONFIG.lang || "ko-KR"
  const copy = QUICK_SEARCH_LABELS[language]

  useEffect(() => {
    if (!open || !focusSignal) return
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [focusSignal, open])

  useEffect(() => {
    if (!open) return
    setSelectedIndex(0)
  }, [open, results.length])

  useEffect(() => {
    if (!open) {
      setQuery("")
      setSearchState({ kind: "idle" })
      return
    }
    if (isComposing) return

    const trimmed = query.trim()
    const controller = new AbortController()
    const timer = window.setTimeout(
      async () => {
        setSearchState({ kind: "loading" })
        try {
          const page = await queryStaticExplorePage({
            kw: trimmed,
            sortMode: "latest",
            page: 1,
            pageSize: trimmed ? QUICK_SEARCH_PAGE_SIZE : QUICK_SEARCH_RECENT_SIZE,
            signal: controller.signal,
          })
          if (controller.signal.aborted) return
          setSearchState({ kind: "ready", results: page.posts })
          setSelectedIndex(0)
        } catch (error) {
          if (controller.signal.aborted) return
          if ((error as { name?: string })?.name === "AbortError") return
          setSearchState({ kind: "error" })
        }
      },
      trimmed ? QUICK_SEARCH_DEBOUNCE_MS : 0
    )

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [isComposing, open, query])

  const navigateToPost = useCallback(
    (post: TPost) => {
      const targetPath = toCanonicalPostPath(post.id, post.slug)
      onClose()
      void router.push(targetPath)
    },
    [onClose, router]
  )

  const handlePaletteKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLDialogElement>) => {
      if (isQuickSearchImeComposing(event)) return

      if (event.key === "ArrowDown" && results.length > 0) {
        event.preventDefault()
        setSelectedIndex((prev) => {
          const next = (prev + 1) % results.length
          itemRefs.current[next]?.scrollIntoView?.({ block: "nearest" })
          return next
        })
        return
      }

      if (event.key === "ArrowUp" && results.length > 0) {
        event.preventDefault()
        setSelectedIndex((prev) => {
          const next = (prev - 1 + results.length) % results.length
          itemRefs.current[next]?.scrollIntoView?.({ block: "nearest" })
          return next
        })
        return
      }

      if (event.key === "Enter" && results.length > 0) {
        const activePost = results[selectedIndex] ?? results[0]
        if (activePost) {
          event.preventDefault()
          navigateToPost(activePost)
        }
      }
    },
    [navigateToPost, results, selectedIndex]
  )

  if (!open || typeof document === "undefined") return null

  const trimmedQuery = query.trim()
  const hasListbox = searchState.kind === "ready" && searchState.results.length > 0
  const activeOptionId = hasListbox ? `${paletteId}-option-${selectedIndex}` : undefined

  const renderStatus = (text: string) => (
    <p data-slot="command-empty" className="qsStatus">{text}</p>
  )

  const renderBodyContent = () => {
    const emptyText = trimmedQuery ? copy.emptyResults : copy.emptyIdle
    switch (searchState.kind) {
      case "loading":
        return renderStatus(t("loadingTitle"))
      case "error":
        return renderStatus(copy.error)
      case "idle":
        return renderStatus(emptyText)
      case "ready":
        if (searchState.results.length === 0) {
          return renderStatus(emptyText)
        }
        return (
          <div data-slot="command-group" className="qsGroup">
            <div className="qsGroupHeading">
              {trimmedQuery ? copy.groupResults : copy.groupRecent}
            </div>
            <ul id={listboxId} className="qsList" role="listbox" aria-label={copy.aria}>
              {searchState.results.map((post, index) => {
                const rawDate = post.createdAt || post.date?.start_date || post.createdTime || ""
                const dateLabel = rawDate ? formatDate(rawDate, currentLang) : ""
                const selected = index === selectedIndex
                const optionId = `${paletteId}-option-${index}`
                const itemTags = post.tags?.slice(0, 3) ?? []
                return (
                  <li key={post.id} role="none">
                    <button
                      id={optionId}
                      ref={(node) => {
                        itemRefs.current[index] = node
                      }}
                      type="button"
                      role="option"
                      aria-selected={selected}
                      tabIndex={-1}
                      data-slot="command-item"
                      className={selected ? "qsItemButton active" : "qsItemButton"}
                      data-selected={selected}
                      onMouseEnter={() => setSelectedIndex(index)}
                      onClick={() => navigateToPost(post)}
                    >
                      <span className="qsItemTitleRow">
                        <span className="qsItemTitle">
                          {renderHighlightedText(post.title, tokens, `qs-t-${post.id}`)}
                        </span>
                        {dateLabel ? <span className="qsItemDate">{dateLabel}</span> : null}
                      </span>
                      {post.matchedSnippet || post.summary ? (
                        <p className="qsItemSummary">
                          {renderHighlightedText(
                            post.matchedSnippet || post.summary || "",
                            tokens,
                            `qs-s-${post.id}`
                          )}
                        </p>
                      ) : null}
                      {itemTags.length > 0 ? (
                        <span className="qsItemTags">
                          {itemTags.map((tag) => (
                            <span key={`${post.id}-tag-${tag}`} className="qsItemTag">
                              {renderHighlightedText(tag, tokens, `qs-tag-${post.id}-${tag}`)}
                            </span>
                          ))}
                        </span>
                      ) : null}
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )
      default: {
        const _exhaustive: never = searchState
        return _exhaustive
      }
    }
  }

  return createPortal(
    <QuickSearchDialog
      ref={dialogRef}
      aria-label={copy.aria}
      data-ui="quick-search-dialog"
      {...({ closedby: "any" } as Record<string, string>)}
      onKeyDown={handlePaletteKeyDown}
    >
      <div className="srOnly">
        <h2>{copy.aria}</h2>
        <p>{copy.placeholder}</p>
      </div>

      <div data-slot="command" className="cmdRoot">
        <div data-slot="command-input-wrapper" className="qsHeader">
          <span className="qsSearchIcon" aria-hidden="true">
            <svg
              viewBox="0 0 24 24"
              width="16"
              height="16"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              strokeLinecap="round"
              strokeLinejoin="round"
              aria-hidden="true"
              focusable="false"
            >
              <path d="m21 21-4.34-4.34" />
              <circle cx="11" cy="11" r="8" />
            </svg>
          </span>
          <input
            ref={inputRef}
            autoFocus
            data-slot="command-input"
            className="qsInput"
            type="search"
            role="combobox"
            aria-autocomplete="list"
            aria-haspopup="listbox"
            aria-expanded={hasListbox}
            aria-controls={hasListbox ? listboxId : undefined}
            aria-activedescendant={activeOptionId}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            onCompositionStart={() => setIsComposing(true)}
            onCompositionEnd={(event) => {
              setIsComposing(false)
              setQuery(event.currentTarget.value)
            }}
            placeholder={copy.placeholder}
            aria-label={copy.aria}
          />
          <button
            type="button"
            data-slot="command-shortcut"
            className="qsCloseBtn"
            onClick={() => requestNativeDialogClose(dialogRef.current, onClose)}
            aria-label={copy.close}
          >
            ESC
          </button>
        </div>

        <div data-slot="command-list" className="qsBody" role="region" aria-live="polite">
          {renderBodyContent()}
        </div>

        <div data-slot="command-separator" className="qsSeparator" />

        <div className="qsFooter">
          <div className="qsHints" aria-hidden="true">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd>
              {copy.hintNavigate}
            </span>
            <span>
              <kbd>Enter</kbd>
              {copy.hintOpen}
            </span>
            <span>
              <kbd>Esc</kbd>
              {copy.hintClose}
            </span>
          </div>
          {onOpenInFeed ? (
            <button
              type="button"
              className="qsFeedLink"
              onClick={() => {
                const current = query.trim()
                onClose()
                onOpenInFeed(current)
              }}
            >
              <span>{copy.filterInFeed}</span>
              <svg
                viewBox="0 0 24 24"
                width="14"
                height="14"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
                strokeLinecap="round"
                strokeLinejoin="round"
                aria-hidden="true"
                focusable="false"
              >
                <path d="M5 12h14" />
                <path d="m12 5 7 7-7 7" />
              </svg>
            </button>
          ) : null}
        </div>
      </div>
    </QuickSearchDialog>,
    document.body
  )
}

export default QuickSearchPalette
