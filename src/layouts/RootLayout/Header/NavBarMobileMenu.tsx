import Link from "next/link"
import type { KeyboardEvent, RefObject } from "react"
import { createPortal } from "react-dom"
import type { SiteLanguage, TranslationKey } from "src/libs/language"
import {
  MobileMenuBackdrop,
  MobileMenuLayer,
  MobileMenuPanel,
} from "./NavBarMobileMenu.styles"
import { focusTopicsRailElement } from "src/libs/navigation/feedFocus"
import {
  CloseGlyph,
  GlobeIcon,
  primaryLinks,
  SearchIcon,
} from "./NavBarSearchModel"

type NavBarMobileMenuProps = {
  open: boolean
  language: SiteLanguage
  panelRef: RefObject<HTMLDivElement | null>
  triggerButtonRef: RefObject<HTMLButtonElement | null>
  t: (key: TranslationKey) => string
  isNavLinkActive: (id: string) => boolean
  onClose: () => void
  onKeyDown: (event: KeyboardEvent<HTMLDivElement>) => void
  onSelectTopics: () => void
  onOpenSearch: (triggerElement?: HTMLElement | null) => void
  onToggleLanguage: () => void
}

export const NavBarMobileMenu = ({
  open,
  language,
  panelRef,
  triggerButtonRef,
  t,
  isNavLinkActive,
  onClose,
  onKeyDown,
  onSelectTopics,
  onOpenSearch,
  onToggleLanguage,
}: NavBarMobileMenuProps) => {
  if (typeof document === "undefined" || !open) return null

  return createPortal(
    <MobileMenuLayer data-ui="mobile-nav-menu">
      <MobileMenuBackdrop role="presentation" onClick={onClose} />
      <MobileMenuPanel
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={t("navMenu")}
        className="mobileMenuPanel"
        onKeyDown={onKeyDown}
      >
        <button
          type="button"
          className="mobileNavClose"
          aria-label={t("toastDismiss")}
          onClick={onClose}
        >
          <CloseGlyph />
        </button>
        <nav className="mobileNavList" aria-label={t("navMenu")}>
          {primaryLinks.map(([id, , to, labelKey]) => {
            const label = t(labelKey)
            const isActive = isNavLinkActive(id)
            return (
              <Link
                key={to}
                href={to}
                data-nav-id={id}
                aria-label={label}
                aria-current={isActive ? "page" : undefined}
                onClick={
                  id === "topics"
                    ? () => {
                        onClose()
                        onSelectTopics()
                        window.requestAnimationFrame(() => focusTopicsRailElement())
                      }
                    : onClose
                }
              >
                {label}
              </Link>
            )
          })}
          <div className="mobileNavDivider" aria-hidden="true" />
          <button
            type="button"
            data-ui="mobile-nav-search"
            aria-keyshortcuts="Meta+K Control+K"
            onClick={() => onOpenSearch(triggerButtonRef.current)}
          >
            <SearchIcon />
            <span>{t("navSearch")}</span>
          </button>
          <button
            type="button"
            className="mobileLangToggleBtn"
            aria-label={t("langToggleMobileLabel")}
            title={t("langToggleMobileLabel")}
            onClick={() => {
              onToggleLanguage()
              onClose()
            }}
            data-language={language}
          >
            <GlobeIcon />
            <span>{t("langToggleMobileLabel")}</span>
          </button>
        </nav>
      </MobileMenuPanel>
    </MobileMenuLayer>,
    document.body
  )
}
