import styled from "@emotion/styled"
import { control } from "src/design-system/tokens"
import { useModalFocusTrap } from "src/design-system/useModalFocusTrap"
import dynamic from "next/dynamic"
import Link from "next/link"
import { useRouter } from "next/router"
import { useCallback, useEffect, useRef, useState } from "react"
import {
  waitForFeedSearchInputFocus,
} from "src/libs/navigation/feedFocus"
import { useLanguage } from "src/libs/language"
import { normalizeKeywordQuery } from "src/libs/query/normalize"
import { prefetchStaticSearchAssets } from "src/libs/staticContent/staticSearchClient"
import { NavBarMobileMenu } from "./NavBarMobileMenu"
import {
  isTypingTarget,
  MenuIcon,
  primaryLinks,
  reportFocusFeedSearchFailure,
  SearchIcon,
  waitForFeedSearchRoute,
  waitForFocusTrapRestore,
} from "./NavBarSearchModel"

const LazyQuickSearchPalette = dynamic(
  () => import("src/components/quick-search/QuickSearchPalette"),
  { ssr: false }
)

const MOBILE_NAV_MAX_WIDTH_PX = 639

const NavBar = () => {
  const router = useRouter()
  const { language, toggleLanguage, t } = useLanguage()
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false)
  const [quickSearchLoaded, setQuickSearchLoaded] = useState(false)
  const [quickSearchOpen, setQuickSearchOpen] = useState(false)
  const [quickSearchFocusSignal, setQuickSearchFocusSignal] = useState(0)
  const quickSearchOpenRef = useRef(false)
  quickSearchOpenRef.current = quickSearchOpen
  const mobileMenuButtonRef = useRef<HTMLButtonElement>(null)
  const mobileMenuPanelRef = useRef<HTMLDivElement>(null)
  const searchTriggerRef = useRef<HTMLButtonElement>(null)
  const quickSearchReturnFocusRef = useRef<HTMLElement | null>(null)
  const [activeHash, setActiveHash] = useState<string | null>(null)
  const focusFeedSearchInFlightRef = useRef<Promise<void> | null>(null)

  const closeMobileMenu = useCallback(() => setMobileMenuOpen(false), [])
  const closeQuickSearch = useCallback(() => setQuickSearchOpen(false), [])

  const { handleKeyDown: handleMobileMenuKeyDown } = useModalFocusTrap({
    open: mobileMenuOpen,
    onClose: closeMobileMenu,
    containerRef: mobileMenuPanelRef,
    returnFocusRef: mobileMenuButtonRef,
    paused: quickSearchOpen,
    lockScroll: true,
  })

  useEffect(() => {
    const readLocationHash = () => window.location.hash.replace(/^#/, "").split("?")[0] || ""
    const syncHash = () => setActiveHash(readLocationHash())
    const routeHash = router.asPath.split("#")[1]?.split("?")[0] || ""
    setActiveHash(readLocationHash() || routeHash)
    window.addEventListener("hashchange", syncHash)
    return () => window.removeEventListener("hashchange", syncHash)
  }, [router.asPath])

  const isNavLinkActive = (id: string) =>
    (id === "notes" && router.pathname === "/" && activeHash !== "topics") ||
    (id === "series" && router.pathname === "/series") ||
    (id === "topics" &&
      ((router.pathname === "/" && activeHash === "topics") ||
        router.pathname === "/tags" ||
        router.pathname === "/tags/[tag]")) ||
    (id === "projects" &&
      (router.pathname === "/projects" ||
        router.pathname === "/company" ||
        router.pathname === "/easysubway" ||
        router.pathname === "/download")) ||
    (id === "about" && router.pathname === "/about")

  useEffect(() => {
    if (!mobileMenuOpen) return
    const media = window.matchMedia(`(max-width: ${MOBILE_NAV_MAX_WIDTH_PX}px)`)
    const closeWhenDesktop = () => {
      if (!media.matches) setMobileMenuOpen(false)
    }
    closeWhenDesktop()
    media.addEventListener("change", closeWhenDesktop)
    return () => media.removeEventListener("change", closeWhenDesktop)
  }, [mobileMenuOpen])

  const focusFeedSearch = useCallback(
    (feedQuery?: string) => {
      if (focusFeedSearchInFlightRef.current) {
        return focusFeedSearchInFlightRef.current
      }

      const trimmedQuery = normalizeKeywordQuery(feedQuery || "")
      const run = (async () => {
        if (trimmedQuery) {
          await router.push({ pathname: "/", query: { q: trimmedQuery } })
        } else if (router.pathname !== "/") {
          await waitForFeedSearchRoute(router)
        }

        const focused = await waitForFeedSearchInputFocus()
        if (!focused) {
          throw new Error("Failed to focus feed search input")
        }
      })()

      const clearInFlightFocus = () => {
        if (focusFeedSearchInFlightRef.current === run) {
          focusFeedSearchInFlightRef.current = null
        }
      }
      focusFeedSearchInFlightRef.current = run
      void run.then(clearInFlightFocus, clearInFlightFocus)
      return run
    },
    [router]
  )

  const handleOpenInFeed = useCallback(
    (feedQuery?: string) => {
      const wasMenuOpen = mobileMenuOpen
      setMobileMenuOpen(false)
      void (async () => {
        if (wasMenuOpen) await waitForFocusTrapRestore()
        await focusFeedSearch(feedQuery)
      })().catch(reportFocusFeedSearchFailure)
    },
    [focusFeedSearch, mobileMenuOpen]
  )

  const openQuickSearch = useCallback(
    (triggerElement?: HTMLElement | null) => {
      const wasMenuOpen = mobileMenuOpen
      if (!quickSearchOpenRef.current) {
        quickSearchReturnFocusRef.current = wasMenuOpen
          ? mobileMenuButtonRef.current
          : triggerElement ??
            (typeof document !== "undefined" && document.activeElement instanceof HTMLElement
              ? document.activeElement
              : null)
      }
      setMobileMenuOpen(false)
      void prefetchStaticSearchAssets()
      const activateSearch = () => {
        setQuickSearchLoaded(true)
        setQuickSearchOpen(true)
        setQuickSearchFocusSignal((value) => value + 1)
      }
      if (!wasMenuOpen) {
        activateSearch()
        return
      }
      void waitForFocusTrapRestore().then(activateSearch)
    },
    [mobileMenuOpen]
  )

  useEffect(() => {
    if (typeof window === "undefined") return

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.defaultPrevented || isTypingTarget(event.target)) return
      const isCmdOrCtrlK =
        (event.metaKey || event.ctrlKey) &&
        !event.altKey &&
        (event.key.toLowerCase() === "k" || event.code === "KeyK")
      const isSlashShortcut =
        !event.metaKey &&
        !event.ctrlKey &&
        !event.altKey &&
        !event.shiftKey &&
        event.key === "/"
      if (!isCmdOrCtrlK && !isSlashShortcut) return

      event.preventDefault()
      openQuickSearch()
    }

    const handleOpenQuickSearchEvent = (event: Event) => {
      event.preventDefault()
      openQuickSearch()
    }

    window.addEventListener("keydown", handleKeyDown)
    window.addEventListener("aq:open-quick-search", handleOpenQuickSearchEvent)
    return () => {
      window.removeEventListener("keydown", handleKeyDown)
      window.removeEventListener("aq:open-quick-search", handleOpenQuickSearchEvent)
    }
  }, [openQuickSearch])

  return (
    <NavBarStyledWrapper>
      <nav className="desktopLinks" aria-label={t("navMenu")}>
        {primaryLinks.map(([id, , to, labelKey]) => {
          const label = t(labelKey)
          const isActive = isNavLinkActive(id)
          return (
            <Link
              key={id}
              href={to}
              data-nav-id={id}
              aria-label={label}
              aria-current={isActive ? "page" : undefined}
              data-ui="nav-control"
              data-active={isActive ? "true" : "false"}
            >
              {label}
            </Link>
          )
        })}
      </nav>

      <button
        ref={searchTriggerRef}
        type="button"
        className="searchButton"
        aria-label={router.pathname === "/" ? t("navSearch") : t("navSearchTriggerAria")}
        aria-keyshortcuts="Meta+K Control+K"
        onMouseEnter={() => {
          void prefetchStaticSearchAssets()
        }}
        onFocus={() => {
          void prefetchStaticSearchAssets()
        }}
        onClick={() => openQuickSearch(searchTriggerRef.current)}
      >
        <SearchIcon />
        <span className="searchPillLabel">{t("navSearch")}</span>
        <kbd className="searchPillKbd" aria-hidden="true">⌘K</kbd>
      </button>

      <button
        type="button"
        className="langToggleBtn"
        aria-label={t("langToggleLabel")}
        title={t("langToggleLabel")}
        onClick={toggleLanguage}
        data-language={language}
      >
        <span>{language === "ko" ? "EN" : "KO"}</span>
      </button>

      <button
        ref={mobileMenuButtonRef}
        type="button"
        className="mobileMenuButton"
        aria-label={t("navMenu")}
        aria-expanded={mobileMenuOpen}
        aria-haspopup="dialog"
        onClick={() => setMobileMenuOpen((value) => !value)}
      >
        <MenuIcon />
      </button>

      <NavBarMobileMenu
        open={mobileMenuOpen}
        language={language}
        panelRef={mobileMenuPanelRef}
        triggerButtonRef={mobileMenuButtonRef}
        t={t}
        isNavLinkActive={isNavLinkActive}
        onClose={closeMobileMenu}
        onKeyDown={handleMobileMenuKeyDown}
        onOpenSearch={openQuickSearch}
        onToggleLanguage={toggleLanguage}
      />
      {quickSearchLoaded ? (
        <LazyQuickSearchPalette
          open={quickSearchOpen}
          onClose={closeQuickSearch}
          onOpenInFeed={handleOpenInFeed}
          returnFocusRef={quickSearchReturnFocusRef}
          focusSignal={quickSearchFocusSignal}
        />
      ) : null}
    </NavBarStyledWrapper>
  )
}

export default NavBar

const NavBarStyledWrapper = styled.div`
  display: flex;
  align-items: center;
  gap: 0.5rem;
  line-height: 1.25rem;
  min-width: 0;

  @media (min-width: 768px) {
    gap: 0.75rem;
  }

  .desktopLinks {
    display: none;
    align-items: center;
    gap: 0.25rem;
    overflow-x: auto;
    scrollbar-width: none;

    &::-webkit-scrollbar {
      display: none;
    }

    @media (min-width: 640px) {
      display: flex;
    }

    a {
      margin: 0;
      display: inline-flex;
      align-items: center;
      min-height: 36px;
      padding: 0.375rem 0.625rem;
      border: 1px solid transparent;
      border-radius: var(--aq-radius-xs);
      font-size: 0.875rem;
      font-weight: 500;
      color: var(--aq-text-secondary);
      text-decoration: none;
      white-space: nowrap;
      transition: color 0.15s ease, background-color 0.15s ease, border-color 0.15s ease;

      &:hover {
        color: var(--aq-text);
        background: var(--aq-surface-subtle);
      }

      &[aria-current="page"],
      &[data-active="true"] {
        color: var(--aq-accent-link);
        background: var(--aq-accent-muted);
        border-color: var(--aq-accent-edge);
        font-weight: 600;
      }

      &:focus-visible {
        outline: 1px solid var(--aq-focus-ring);
        outline-offset: 0;
        box-shadow: 0 0 0 4px var(--aq-focus-halo);
      }
    }
  }

  .searchButton {
    display: none;
    align-items: center;
    justify-content: center;
    gap: 0.45rem;
    min-width: 36px;
    min-height: 36px;
    padding: 0 0.625rem;
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-xs);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-size: 0.875rem;
    font-weight: 500;
    cursor: pointer;
    transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;

    @media (min-width: 640px) {
      display: inline-flex;
    }

    svg {
      width: 1rem;
      height: 1rem;
      flex-shrink: 0;
      color: var(--aq-muted);
    }

    .searchPillLabel,
    .searchPillKbd {
      display: none;

      @media (min-width: 768px) {
        display: inline-flex;
        align-items: center;
      }
    }

    .searchPillLabel {
      color: var(--aq-muted);
      white-space: nowrap;
    }

    .searchPillKbd {
      padding: 0.1rem 0.35rem;
      border-radius: var(--aq-radius-xs);
      border: 1px solid var(--aq-border);
      background: var(--aq-surface-subtle);
      color: var(--aq-text-secondary);
      font-family: var(--aq-font-mono);
      font-size: 0.75rem;
      font-weight: 600;
      line-height: 1.2;
    }

    &:hover {
      border-color: var(--aq-accent-edge);
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link);

      svg,
      .searchPillLabel {
        color: var(--aq-accent-link);
      }

      .searchPillKbd {
        border-color: var(--aq-accent-edge);
        background: var(--aq-surface);
        color: var(--aq-accent-link);
      }
    }

    &:focus-visible {
      border-color: var(--aq-accent);
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }
  }

  .langToggleBtn {
    display: none;
    align-items: center;
    justify-content: center;
    min-width: 36px;
    min-height: 36px;
    padding: 0 0.5rem;
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-xs);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    cursor: pointer;
    transition: border-color 0.15s ease, color 0.15s ease, background-color 0.15s ease;

    @media (min-width: 640px) {
      display: inline-flex;
    }

    &:hover {
      border-color: var(--aq-border-strong);
      background: var(--aq-surface-subtle);
      color: var(--aq-text);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }
  }

  .mobileMenuButton {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: ${control.lg}px;
    min-height: ${control.lg}px;
    padding: 0;
    border: 1px solid transparent;
    border-radius: var(--aq-radius-xs);
    background: transparent;
    color: var(--aq-text-secondary);
    cursor: pointer;
    transition: color 0.15s ease, background-color 0.15s ease;

    svg {
      width: 1.5rem;
      height: 1.5rem;
    }

    &:hover {
      color: var(--aq-text);
      background: var(--aq-surface-subtle);
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 0;
      box-shadow: 0 0 0 4px var(--aq-focus-halo);
    }

    @media (min-width: 640px) {
      display: none;
    }
  }

  @media (pointer: coarse) {
    .desktopLinks a,
    .searchButton,
    .langToggleBtn,
    .mobileMenuButton {
      min-height: ${control.lg}px;
      min-width: ${control.lg}px;
    }
  }
`
