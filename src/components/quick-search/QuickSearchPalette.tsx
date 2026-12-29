/**
 * Asset license:
 * - lucide-icons/lucide (icons/search.svg, icons/arrow-right.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from "react"
import { createPortal } from "react-dom"
import { useRouter } from "next/router"
import { CONFIG } from "site.config"
import { useTagsQuery } from "src/hooks/useTagsQuery"
import { queryStaticExplorePage } from "src/libs/staticContent/staticSearchClient"
import type { StaticSearchPostRecord } from "src/libs/staticContent/types"
import { requestNativeDialogClose, useNativeModalDialog } from "src/design-system/useNativeModalDialog"
import { useLanguage } from "src/libs/language"
import { formatDate } from "src/libs/utils"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import type { TPost } from "src/types"
import { QuickSearchDialog } from "./QuickSearchPalette.styles"
import { tokenizeHighlightTerms } from "./quickSearchHighlight"
import {
  clearRecentQuickSearches,
  readRecentQuickSearches,
  removeRecentQuickSearch,
  saveRecentQuickSearch,
} from "./quickSearchRecent"
import { renderHighlightedText } from "./renderHighlightedText"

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
const QUICK_SEARCH_POPULAR_TAG_LIMIT = 8

type QuickSearchFetchState =
  | { kind: "idle" }
  | { kind: "loading" }
  | { kind: "ready"; results: StaticSearchPostRecord[] }
  | { kind: "error"; offline: boolean }

const EMPTY_SEARCH_RESULTS: StaticSearchPostRecord[] = []

export const isQuickSearchImeComposing = (event: {
  nativeEvent?: { isComposing?: boolean }
  keyCode?: number
}): boolean => Boolean(event.nativeEvent?.isComposing || event.keyCode === 229)

const QuickSearchPalette: React.FC<QuickSearchPaletteProps> = ({
  open,
  onClose,
  onOpenInFeed,
  returnFocusRef,
  focusSignal = 0,
}) => {
  const router = useRouter()
  const { t, language } = useLanguage()
  const { tagEntries } = useTagsQuery()
  const [query, setQuery] = useState("")
  const [isComposing, setIsComposing] = useState(false)
  const [searchState, setSearchState] = useState<QuickSearchFetchState>({ kind: "idle" })
  const [selectedIndex, setSelectedIndex] = useState(0)
  const [recentQueries, setRecentQueries] = useState<string[]>([])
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
  const popularTags = useMemo(
    () => tagEntries.slice(0, QUICK_SEARCH_POPULAR_TAG_LIMIT).map(([tag]) => tag),
    [tagEntries]
  )

  useEffect(() => {
    if (!open) return
    setRecentQueries(readRecentQuickSearches())
  }, [open])

  useEffect(() => {
    if (!open || !focusSignal) return
    const raf = window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
    return () => window.cancelAnimationFrame(raf)
  }, [focusSignal, open])

  useEffect(() => {
    if (!open) {
      setQuery("")
      setSearchState({ kind: "idle" })
      setSelectedIndex(0)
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
          const offline = typeof navigator !== "undefined" && navigator.onLine === false
          setSearchState({ kind: "error", offline })
        }
      },
      trimmed ? QUICK_SEARCH_DEBOUNCE_MS : 0
    )

    return () => {
      window.clearTimeout(timer)
      controller.abort()
    }
  }, [isComposing, open, query])

  const applyQuickQuery = useCallback((nextQuery: string) => {
    setQuery(nextQuery)
    window.requestAnimationFrame(() => {
      inputRef.current?.focus({ preventScroll: true })
    })
  }, [])

  const navigateToPost = useCallback(
    (post: TPost) => {
      const trimmed = query.trim()
      if (trimmed) {
        setRecentQueries(saveRecentQuickSearch(trimmed))
      }
      const targetPath = toCanonicalPostPath(post.id, post.slug)
      onClose()
      void router.push(targetPath)
    },
    [onClose, query, router]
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
  const errorMessage =
    searchState.kind === "error"
      ? searchState.offline
        ? t("quickSearchOfflineError")
        : t("quickSearchError")
      : ""

  const renderStatus = (text: string) => (
    <p data-slot="command-empty" className="qsStatus">{text}</p>
  )

  const renderRecentAndTagChips = (showRecent: boolean, showTags: boolean) => (
    <>
      {showRecent && recentQueries.length > 0 ? (
        <div className="qsChipsSection" data-ui="quick-search-recent">
          <div className="qsChipsHeader">
            <span className="qsChipsTitle">{t("quickSearchRecentQueries")}</span>
            <button
              type="button"
              className="qsChipsClearBtn"
              onClick={() => setRecentQueries(clearRecentQuickSearches())}
            >
              {t("quickSearchClearRecent")}
            </button>
          </div>
          <div className="qsChipRow">
            {recentQueries.map((item) => (
              <span key={item} className="qsRecentChip">
                <button
                  type="button"
                  className="qsChipBtn"
                  onClick={() => applyQuickQuery(item)}
                >
                  {item}
                </button>
                <button
                  type="button"
                  className="qsChipRemoveBtn"
                  aria-label={`${item} ${t("quickSearchRemoveRecentAria")}`}
                  onClick={() => setRecentQueries(removeRecentQuickSearch(item))}
                >
                  ×
                </button>
              </span>
            ))}
          </div>
        </div>
      ) : null}
      {showTags && popularTags.length > 0 ? (
        <div className="qsChipsSection" data-ui="quick-search-popular-tags">
          <div className="qsChipsHeader">
            <span className="qsChipsTitle">{t("quickSearchPopularTags")}</span>
          </div>
          <div className="qsChipRow">
            {popularTags.map((tag) => (
              <button
                key={tag}
                type="button"
                className="qsChipBtn qsTagChipBtn"
                onClick={() => applyQuickQuery(tag)}
              >
                {`#${tag}`}
              </button>
            ))}
          </div>
        </div>
      ) : null}
    </>
  )

  const renderBodyContent = () => {
    const emptyText = trimmedQuery ? t("quickSearchEmptyResults") : t("quickSearchEmptyIdle")
    switch (searchState.kind) {
      case "loading":
        return renderStatus(t("loadingTitle"))
      case "error":
        return renderStatus(errorMessage)
      case "idle":
        return (
          <>
            {renderRecentAndTagChips(!trimmedQuery, !trimmedQuery)}
            {renderStatus(emptyText)}
          </>
        )
      case "ready":
        if (searchState.results.length === 0) {
          return (
            <>
              {renderStatus(emptyText)}
              {renderRecentAndTagChips(false, true)}
            </>
          )
        }
        return (
          <>
            {!trimmedQuery ? renderRecentAndTagChips(true, true) : null}
            <div data-slot="command-group" className="qsGroup">
              <div className="qsGroupHeading">
                {trimmedQuery ? t("quickSearchGroupResults") : t("quickSearchGroupRecent")}
              </div>
              <ul id={listboxId} className="qsList" role="listbox" aria-label={t("quickSearchAria")}>
                {searchState.results.map((post, index) => {
                  const rawDate = post.publishedAt || post.createdAt || post.date?.start_date || post.createdTime || ""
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
                          {dateLabel ? (
                            <time className="qsItemDate" dateTime={rawDate}>
                              {dateLabel}
                            </time>
                          ) : null}
                        </span>
                        {post.matchedSnippet || post.summary ? (
                          <span className="qsItemSummary">
                            {renderHighlightedText(
                              post.matchedSnippet || post.summary || "",
                              tokens,
                              `qs-s-${post.id}`
                            )}
                          </span>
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
          </>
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
      aria-label={t("quickSearchAria")}
      data-ui="quick-search-dialog"
      {...({ closedby: "any" } as Record<string, string>)}
      onKeyDown={handlePaletteKeyDown}
    >
      <div className="srOnly">
        <h2>{t("quickSearchAria")}</h2>
        <p>{t("quickSearchPlaceholder")}</p>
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
            placeholder={t("quickSearchPlaceholder")}
            aria-label={t("quickSearchAria")}
          />
          <button
            type="button"
            data-slot="command-shortcut"
            className="qsCloseBtn"
            onClick={() => requestNativeDialogClose(dialogRef.current, onClose)}
            aria-label={t("quickSearchClose")}
          >
            ESC
          </button>
        </div>

        <div className="srOnly" role="status" aria-live="polite" aria-atomic="true">
          {searchState.kind === "ready"
            ? searchState.results.length > 0
              ? language === "en"
                ? `${searchState.results.length} results available`
                : `${searchState.results.length}개의 검색 결과`
              : trimmedQuery
                ? t("quickSearchEmptyResults")
                : ""
            : searchState.kind === "error"
              ? errorMessage
              : ""}
        </div>

        <div data-slot="command-list" className="qsBody" role="region" aria-label={t("quickSearchGroupResults")}>
          {!trimmedQuery ? <p className="qsChoseongHint">{t("quickSearchChoseongHint")}</p> : null}
          {renderBodyContent()}
        </div>

        <div data-slot="command-separator" className="qsSeparator" />

        <div className="qsFooter">
          <div className="qsHints" aria-hidden="true">
            <span>
              <kbd>↑</kbd>
              <kbd>↓</kbd>
              {t("quickSearchHintNavigate")}
            </span>
            <span>
              <kbd>Enter</kbd>
              {t("quickSearchHintOpen")}
            </span>
            <span>
              <kbd>Esc</kbd>
              {t("quickSearchHintClose")}
            </span>
          </div>
          {onOpenInFeed ? (
            <button
              type="button"
              className="qsFeedLink"
              onClick={() => {
                const current = query.trim()
                if (current) {
                  setRecentQueries(saveRecentQuickSearch(current))
                }
                onClose()
                onOpenInFeed(current)
              }}
            >
              <span>{t("quickSearchFilterInFeed")}</span>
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
