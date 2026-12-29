import {
  type FC,
  type RefObject,
  memo,
  useCallback,
  useEffect,
  useId,
  useLayoutEffect,
  useRef,
  useState,
} from "react"
import dynamic from "next/dynamic"
import styled from "@emotion/styled"
import { srOnlyClassStyles } from "src/design-system/srOnly"
import { boxShadowColor } from "src/design-system/tokens"
import { copyTextToClipboard } from "src/libs/clipboard"
import { useLanguage, type SiteLanguage, type TranslationKey } from "src/libs/language"
import useInlineColorEffect from "src/libs/markdown/hooks/useInlineColorEffect"
import useMermaidEffect from "src/libs/markdown/hooks/useMermaidEffect"
import useResponsiveTableEffect from "src/libs/markdown/hooks/useResponsiveTableEffect"
import { openImageLightboxOverlay } from "src/libs/markdown/imageLightboxOverlay"
import { syncInlineMermaidHudLabels } from "src/libs/markdown/mermaidInlinePanZoom"
import { resolveOverlayTranslations } from "src/libs/markdown/mermaidOverlayControls"
import { useTrustedHtmlCodeBlocksEffect } from "src/libs/markdown/useTrustedHtmlCodeBlocksEffect"
import type { InternalLinkPreviewItem } from "src/libs/markdown/internalWikilinkResolver"
import { zIndexes } from "src/styles/zIndexes"

const DynamicKatexStylesheet = dynamic(() =>
  import("src/libs/markdown/KatexStylesheet").then((mod) => mod.KatexStylesheet)
)

export type StaticPostHtmlClientEnhancerProps = {
  rootRef: RefObject<HTMLDivElement | null>
  renderKey: string
  hasMath: boolean
  forceScheme: "light" | "dark"
  disableMermaid: boolean
  internalLinkPreviews?: Readonly<Record<string, InternalLinkPreviewItem>>
}

type ActiveLinkPopover = {
  preview: InternalLinkPreviewItem
  top: number
  left: number
  anchorTop: number
  anchorBottom: number
}

const normalizeInternalHrefKey = (rawHref: string): string => {
  const pathOnly = rawHref.split("#", 1)[0]?.split("?", 1)[0] ?? ""
  if (!pathOnly.startsWith("/posts/")) return ""
  try {
    return `/posts/${encodeURIComponent(decodeURIComponent(pathOnly.slice("/posts/".length)).normalize("NFC"))}`
  } catch {
    return pathOnly
  }
}

const resolveImageCaption = (img: HTMLImageElement): string =>
  img.closest("figure")?.querySelector("figcaption")?.textContent?.trim() || ""

const isCoarsePointerDevice = (): boolean =>
  typeof window !== "undefined" &&
  window.matchMedia?.("(pointer: coarse)")?.matches === true

const DIRECT_TEXT_I18N_KEYS = new Set<string>([
  "markdownFootnotesHeading",
  "markdownToggleLabel",
  "markdownBookmarkLabel",
  "markdownEmbedLabel",
  "markdownEmbedOpenSource",
  "markdownEmbedFallback",
  "markdownAttachmentLabel",
  "calloutTitleSummary",
  "calloutTitleInfo",
  "calloutTitleTip",
  "calloutTitleWarning",
  "calloutTitleDanger",
  "calloutTitleExample",
  "calloutTitleOutline",
  "calloutTitleImportant",
  "calloutTitleSuccess",
  "calloutTitleQuestion",
  "calloutTitleQuote",
])

export const syncStaticPostHtmlI18n = (
  root: HTMLElement,
  language: SiteLanguage,
  t: (key: TranslationKey) => string
): void => {
  const overlayT = resolveOverlayTranslations({
    documentElement: { lang: language },
  } as unknown as Document)

  for (const el of root.querySelectorAll<HTMLElement>("[data-i18n-key]")) {
    const key = el.getAttribute("data-i18n-key") || ""
    const arg = el.getAttribute("data-i18n-arg") || ""
    if (!key) continue

    if (key === "markdownFootnoteBackrefAria") {
      const base = t("markdownFootnoteBackrefAria")
      el.setAttribute("aria-label", arg ? `${base} (${arg})` : base)
      continue
    }
    if (key === "markdownFootnoteRefPrefix") {
      const base = t("markdownFootnoteRefPrefix")
      el.setAttribute("aria-label", arg ? `${base} ${arg}` : base)
      continue
    }
    if (key === "markdownTableScrollAria") {
      el.setAttribute("aria-label", t("markdownTableScrollAria"))
      continue
    }
    if (key === "headingCopyAnchorAria") {
      const label = t("headingCopyAnchorAria")
      el.setAttribute("aria-label", label)
      el.setAttribute("title", label)
      continue
    }
    if (key === "markdownBlockedImage") {
      const label = t("markdownBlockedImage")
      el.setAttribute("aria-label", label)
      el.textContent = label
      continue
    }
    if (key === "mermaidToolbarAria") {
      el.setAttribute("aria-label", overlayT.mermaidToolbarAria)
      continue
    }
    if (key === "mermaidDownloadSvgAria") {
      el.setAttribute("aria-label", overlayT.mermaidDownloadSvgAria)
      el.setAttribute("title", overlayT.mermaidDownloadSvgAria)
      continue
    }
    if (key === "mermaidCopyCodeAria") {
      el.setAttribute("aria-label", overlayT.mermaidCopyCodeAria)
      el.setAttribute("title", overlayT.mermaidCopyCode)
      continue
    }
    if (key === "mermaidExpandAria") {
      el.setAttribute("aria-label", overlayT.mermaidExpandAria)
      el.setAttribute("title", overlayT.mermaidExpandAria)
      continue
    }
    if (key === "mermaidStageHint") {
      const stageAria = arg
        ? language === "en"
          ? `Expand ${arg} diagram`
          : `${arg} 다이어그램 크게 보기`
        : overlayT.mermaidExpandAria
      el.setAttribute("aria-label", stageAria)
      el.setAttribute("title", overlayT.mermaidStageHint)
      continue
    }
    if (DIRECT_TEXT_I18N_KEYS.has(key)) {
      const translated = t(key as TranslationKey)
      if (el.tagName === "ASIDE") {
        el.setAttribute("aria-label", translated)
      } else {
        el.textContent = translated
      }
    }
  }

  for (const diagram of root.querySelectorAll<HTMLElement>(
    '.aq-mermaid[data-mermaid-prerendered="true"]'
  )) {
    syncInlineMermaidHudLabels(diagram, overlayT)
  }
}

const StaticPostHtmlClientEnhancerComponent: FC<StaticPostHtmlClientEnhancerProps> = ({
  rootRef,
  renderKey,
  hasMath,
  forceScheme,
  disableMermaid,
  internalLinkPreviews,
}) => {
  const { t, language } = useLanguage()
  const [activePopover, setActivePopover] = useState<ActiveLinkPopover | null>(null)
  const [anchorAnnouncement, setAnchorAnnouncement] = useState("")
  const hidePopoverTimerRef = useRef<number | null>(null)
  const activeAnchorRef = useRef<HTMLAnchorElement | null>(null)
  const popoverRef = useRef<HTMLDivElement | null>(null)
  const popoverId = `aq-link-preview-${useId().replace(/:/g, "")}`

  useMermaidEffect(rootRef, renderKey, !disableMermaid, {
    observeMutations: false,
    forceScheme,
  })
  useResponsiveTableEffect(rootRef, renderKey)
  useInlineColorEffect(rootRef, renderKey, true)
  useTrustedHtmlCodeBlocksEffect(rootRef, true, renderKey, t, language)

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    syncStaticPostHtmlI18n(root, language, t)
  }, [language, renderKey, rootRef, t])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const zoomLabel = t("markdownZoomImageAria")
    const images = root.querySelectorAll<HTMLImageElement>("img")
    const loadCleanups: Array<() => void> = []

    for (const img of images) {
      if (img.style.backgroundImage && img.style.backgroundImage !== "none") {
        const clearLqip = () => {
          img.style.backgroundImage = "none"
        }
        if (img.complete && img.naturalWidth > 0) {
          clearLqip()
        } else {
          img.addEventListener("load", clearLqip, { once: true })
          loadCleanups.push(() => img.removeEventListener("load", clearLqip))
        }
      }

      if (img.closest("a, .aq-link-card-thumb, .aq-embed-thumb")) continue
      img.tabIndex = 0
      img.setAttribute("role", "button")
      img.setAttribute("data-zoomable", "true")
      img.setAttribute("aria-label", img.alt ? `${img.alt} — ${zoomLabel}` : zoomLabel)
    }

    return () => {
      for (const cleanup of loadCleanups) cleanup()
    }
  }, [language, renderKey, rootRef, t])

  useEffect(() => {
    const root = rootRef.current
    if (!root) return
    const copiedResetTimers = new Map<HTMLButtonElement, number>()
    let liveClearTimer: number | null = null

    const setAnchorIconSymbol = (btn: HTMLButtonElement, symbol: string) => {
      const iconSpan = btn.querySelector<HTMLElement>('span[aria-hidden="true"]')
      if (iconSpan) iconSpan.textContent = symbol
    }

    const onClick = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return

      const anchorBtn = target.closest<HTMLButtonElement>('button[data-heading-anchor="true"]')
      if (anchorBtn) {
        const headingId = anchorBtn.getAttribute("data-heading-id")
        if (headingId && typeof window !== "undefined") {
          const nextUrl = new URL(window.location.href)
          nextUrl.hash = headingId
          window.history?.replaceState?.(null, "", `#${headingId}`)
          void copyTextToClipboard(nextUrl.toString())
          anchorBtn.setAttribute("data-copied", "true")
          setAnchorIconSymbol(anchorBtn, "✓")
          setAnchorAnnouncement("")
          window.requestAnimationFrame(() => {
            setAnchorAnnouncement(t("headingCopiedToast"))
          })
          if (liveClearTimer !== null) {
            window.clearTimeout(liveClearTimer)
          }
          liveClearTimer = window.setTimeout(() => {
            liveClearTimer = null
            setAnchorAnnouncement("")
          }, 1600)
          const prevTimer = copiedResetTimers.get(anchorBtn)
          if (prevTimer !== undefined) {
            window.clearTimeout(prevTimer)
          }
          const timerId = window.setTimeout(() => {
            copiedResetTimers.delete(anchorBtn)
            anchorBtn.removeAttribute("data-copied")
            setAnchorIconSymbol(anchorBtn, "#")
          }, 1200)
          copiedResetTimers.set(anchorBtn, timerId)
        }
        return
      }

      const img = target.closest<HTMLImageElement>('img[data-zoomable="true"]')
      if (img && img.src && !img.closest("a")) {
        openImageLightboxOverlay({
          src: img.src,
          alt: img.alt || "",
          caption: resolveImageCaption(img),
          trigger: img,
        })
      }
    }

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter" && event.key !== " ") return
      const target = event.target
      if (!(target instanceof HTMLImageElement) || target.getAttribute("data-zoomable") !== "true") {
        return
      }
      event.preventDefault()
      if (target.src) {
        openImageLightboxOverlay({
          src: target.src,
          alt: target.alt || "",
          caption: resolveImageCaption(target),
          trigger: target,
        })
      }
    }

    root.addEventListener("click", onClick)
    root.addEventListener("keydown", onKeyDown)
    return () => {
      root.removeEventListener("click", onClick)
      root.removeEventListener("keydown", onKeyDown)
      if (liveClearTimer !== null) {
        window.clearTimeout(liveClearTimer)
      }
      for (const [btn, timerId] of copiedResetTimers.entries()) {
        window.clearTimeout(timerId)
        btn.removeAttribute("data-copied")
        setAnchorIconSymbol(btn, "#")
      }
      copiedResetTimers.clear()
    }
  }, [renderKey, rootRef, t])

  const clearHidePopoverTimer = useCallback(() => {
    if (hidePopoverTimerRef.current !== null) {
      window.clearTimeout(hidePopoverTimerRef.current)
      hidePopoverTimerRef.current = null
    }
  }, [])

  const clearActiveAnchorDescribedBy = useCallback(() => {
    const prevAnchor = activeAnchorRef.current
    if (prevAnchor && prevAnchor.getAttribute("aria-describedby") === popoverId) {
      prevAnchor.removeAttribute("aria-describedby")
    }
    activeAnchorRef.current = null
  }, [popoverId])

  const showPopoverForAnchor = useCallback(
    (anchor: HTMLAnchorElement) => {
      if (!internalLinkPreviews) return
      const href = anchor.getAttribute("href") || ""
      const key = normalizeInternalHrefKey(href)
      if (!key) return
      const preview = internalLinkPreviews[key] ?? internalLinkPreviews[href]
      if (!preview) return
      clearHidePopoverTimer()
      if (activeAnchorRef.current && activeAnchorRef.current !== anchor) {
        clearActiveAnchorDescribedBy()
      }
      anchor.setAttribute("aria-describedby", popoverId)
      activeAnchorRef.current = anchor
      const rect = anchor.getBoundingClientRect()
      const viewportW = typeof window !== "undefined" ? window.innerWidth : 1280
      const viewportH = typeof window !== "undefined" ? window.innerHeight : 800
      const estimatedPopoverHeight = 168
      const clampedLeft = Math.min(Math.max(16, rect.left), Math.max(16, viewportW - 336))
      const fitsBelow = rect.bottom + 8 + estimatedPopoverHeight <= viewportH - 12
      const top = fitsBelow
        ? rect.bottom + 8
        : Math.max(12, rect.top - estimatedPopoverHeight - 8)
      setActivePopover({
        preview,
        top,
        left: clampedLeft,
        anchorTop: rect.top,
        anchorBottom: rect.bottom,
      })
    },
    [clearActiveAnchorDescribedBy, clearHidePopoverTimer, internalLinkPreviews, popoverId]
  )

  useLayoutEffect(() => {
    const node = popoverRef.current
    if (!activePopover || !node || typeof window === "undefined") return
    const measuredHeight = node.getBoundingClientRect().height
    if (measuredHeight <= 0) return
    const viewportH = window.innerHeight
    const fitsBelow = activePopover.anchorBottom + 8 + measuredHeight <= viewportH - 12
    const adjustedTop = fitsBelow
      ? activePopover.anchorBottom + 8
      : Math.max(12, activePopover.anchorTop - measuredHeight - 8)
    node.style.top = `${adjustedTop}px`
  }, [activePopover])

  const scheduleHidePopover = useCallback(() => {
    clearHidePopoverTimer()
    hidePopoverTimerRef.current = window.setTimeout(() => {
      hidePopoverTimerRef.current = null
      clearActiveAnchorDescribedBy()
      setActivePopover(null)
    }, 160)
  }, [clearActiveAnchorDescribedBy, clearHidePopoverTimer])

  useEffect(() => {
    const root = rootRef.current
    if (!root || !internalLinkPreviews || Object.keys(internalLinkPreviews).length === 0) {
      return
    }
    const onPointerOver = (event: MouseEvent) => {
      if (isCoarsePointerDevice()) return
      const target = event.target
      if (!(target instanceof Element)) return
      const anchor = target.closest<HTMLAnchorElement>('a[href^="/posts/"]')
      if (!anchor || !root.contains(anchor)) return
      showPopoverForAnchor(anchor)
    }
    const onPointerOut = (event: MouseEvent) => {
      if (isCoarsePointerDevice()) return
      const target = event.target
      if (!(target instanceof Element)) return
      const anchor = target.closest<HTMLAnchorElement>('a[href^="/posts/"]')
      if (!anchor || !root.contains(anchor)) return
      scheduleHidePopover()
    }
    const onFocusIn = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const anchor = target.closest<HTMLAnchorElement>('a[href^="/posts/"]')
      if (!anchor || !root.contains(anchor)) return
      showPopoverForAnchor(anchor)
    }
    const onFocusOut = (event: FocusEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('a[href^="/posts/"]')) {
        scheduleHidePopover()
      }
    }
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        clearHidePopoverTimer()
        clearActiveAnchorDescribedBy()
        setActivePopover(null)
      }
    }
    const onScroll = () => {
      clearHidePopoverTimer()
      clearActiveAnchorDescribedBy()
      setActivePopover(null)
    }
    root.addEventListener("mouseover", onPointerOver)
    root.addEventListener("mouseout", onPointerOut)
    root.addEventListener("focusin", onFocusIn)
    root.addEventListener("focusout", onFocusOut)
    document.addEventListener("keydown", onKeyDown)
    window.addEventListener("scroll", onScroll, { passive: true })
    return () => {
      clearHidePopoverTimer()
      clearActiveAnchorDescribedBy()
      root.removeEventListener("mouseover", onPointerOver)
      root.removeEventListener("mouseout", onPointerOut)
      root.removeEventListener("focusin", onFocusIn)
      root.removeEventListener("focusout", onFocusOut)
      document.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("scroll", onScroll)
    }
  }, [
    clearActiveAnchorDescribedBy,
    clearHidePopoverTimer,
    internalLinkPreviews,
    renderKey,
    rootRef,
    scheduleHidePopover,
    showPopoverForAnchor,
  ])

  return (
    <>
      {hasMath ? <DynamicKatexStylesheet /> : null}
      <LiveRegionShell>
        <span className="srOnly" role="status" aria-live="polite" aria-atomic="true">
          {anchorAnnouncement}
        </span>
      </LiveRegionShell>
      {activePopover ? (
        <LinkPreviewPopover
          ref={popoverRef}
          id={popoverId}
          role="tooltip"
          data-ui="internal-link-popover"
          style={{ top: `${activePopover.top}px`, left: `${activePopover.left}px` }}
          onMouseEnter={clearHidePopoverTimer}
          onMouseLeave={scheduleHidePopover}
        >
          <span className="popoverKicker">{t("internalLinkPreviewLabel")}</span>
          <strong className="popoverTitle">{activePopover.preview.title}</strong>
          {activePopover.preview.summary ? (
            <p className="popoverSummary">{activePopover.preview.summary}</p>
          ) : null}
          <div className="popoverMeta">
            {activePopover.preview.publishedAt ? (
              <span>{activePopover.preview.publishedAt.slice(0, 10)}</span>
            ) : null}
            {activePopover.preview.readingMinutes ? (
              <span>
                {activePopover.preview.readingMinutes}
                {t("postReadingMinutes")}
              </span>
            ) : null}
          </div>
        </LinkPreviewPopover>
      ) : null}
    </>
  )
}

StaticPostHtmlClientEnhancerComponent.displayName = "StaticPostHtmlClientEnhancer"

const StaticPostHtmlClientEnhancer = memo(StaticPostHtmlClientEnhancerComponent)

export default StaticPostHtmlClientEnhancer

const LiveRegionShell = styled.div`
  ${srOnlyClassStyles}
`

const LinkPreviewPopover = styled.div`
  position: fixed;
  z-index: ${zIndexes.hoverCard};
  width: min(320px, calc(100vw - 32px));
  padding: 0.85rem 0.95rem;
  border-radius: 10px;
  border: 1px solid ${({ theme }) => theme.colors.gray6};
  background: ${({ theme }) => theme.publicDesign.readableSurface};
  box-shadow: 0 12px 32px ${boxShadowColor.cardFloating};
  pointer-events: auto;

  .popoverKicker {
    display: block;
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: ${({ theme }) => theme.colors.gray10};
    margin-bottom: 0.25rem;
  }

  .popoverTitle {
    display: block;
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.5;
    color: ${({ theme }) => theme.colors.gray12};
    margin-bottom: 0.25rem;
  }

  .popoverSummary {
    margin: 0 0 0.5rem;
    font-size: 0.875rem;
    line-height: 1.5;
    color: ${({ theme }) => theme.colors.gray11};
    display: -webkit-box;
    -webkit-line-clamp: 3;
    -webkit-box-orient: vertical;
    overflow: hidden;
  }

  .popoverMeta {
    display: flex;
    align-items: center;
    gap: 0.65rem;
    font-size: 0.75rem;
    font-weight: 500;
    font-variant-numeric: tabular-nums;
    color: ${({ theme }) => theme.colors.gray10};
  }
`
