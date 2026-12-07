/**
 * Lightweight static HTML renderer for pre-rendered SSG blog posts.
 * Intentionally avoids importing `react-markdown`, `remark-*`, `rehype-*`,
 * `prismRuntime.ts`, and `mermaid` so `/posts/[id]` stays lean.
 */
import {
  type FC,
  type KeyboardEvent as ReactKeyboardEvent,
  type MouseEvent as ReactMouseEvent,
  memo,
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
} from "react"
import dynamic from "next/dynamic"
import styled from "@emotion/styled"
import { boxShadowColor } from "src/design-system/tokens"
import { copyTextToClipboard } from "src/libs/clipboard"
import { useLanguage } from "src/libs/language"
import MarkdownRendererRoot from "src/libs/markdown/components/MarkdownRendererRoot"
import useInlineColorEffect from "src/libs/markdown/hooks/useInlineColorEffect"
import useMermaidEffect from "src/libs/markdown/hooks/useMermaidEffect"
import useResponsiveTableEffect from "src/libs/markdown/hooks/useResponsiveTableEffect"
import { openImageLightboxOverlay } from "src/libs/markdown/imageLightboxOverlay"
import { hashString } from "src/libs/markdown/renderingCodeModel"
import { filterTrustedPostImageHtml, normalizeContentHtmlForMermaid } from "src/libs/markdown/renderingHtmlModel"
import { useTrustedHtmlCodeBlocksEffect } from "src/libs/markdown/useTrustedHtmlCodeBlocksEffect"
import type { InternalLinkPreviewItem } from "src/libs/markdown/internalWikilinkResolver"
import { zIndexes } from "src/styles/zIndexes"
import type { TrustedContentHtml } from "src/types"

const DynamicKatexStylesheet = dynamic(() =>
  import("src/libs/markdown/KatexStylesheet").then((mod) => mod.KatexStylesheet)
)

export type StaticPostHtmlRendererProps = {
  trustedContentHtml: TrustedContentHtml
  forceScheme?: "light" | "dark"
  disableMermaid?: boolean
  internalLinkPreviews?: Readonly<Record<string, InternalLinkPreviewItem>>
}

type ActiveLinkPopover = {
  preview: InternalLinkPreviewItem
  top: number
  left: number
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

const StaticPostHtmlRendererComponent: FC<StaticPostHtmlRendererProps> = ({
  trustedContentHtml,
  forceScheme = "light",
  disableMermaid = false,
  internalLinkPreviews,
}) => {
  const { t, language } = useLanguage()
  const rootRef = useRef<HTMLDivElement>(null)
  const [activePopover, setActivePopover] = useState<ActiveLinkPopover | null>(null)
  const hidePopoverTimerRef = useRef<number | null>(null)

  const blockedImageLabel = t("markdownBlockedImage")
  const resolvedHtml = useMemo(
    () =>
      filterTrustedPostImageHtml(
        normalizeContentHtmlForMermaid(trustedContentHtml.html.trim()),
        blockedImageLabel
      ),
    [blockedImageLabel, trustedContentHtml.html]
  )
  const renderKey = useMemo(
    () => `static:${resolvedHtml.length}:${hashString(resolvedHtml)}`,
    [resolvedHtml]
  )
  const hasMath = useMemo(() => resolvedHtml.includes("katex"), [resolvedHtml])
  const htmlPayload = useMemo(() => ({ __html: resolvedHtml }), [resolvedHtml])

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
    const images = root.querySelectorAll<HTMLImageElement>("img")
    for (const img of images) {
      if (img.closest(".aq-link-card-thumb, .aq-embed-thumb")) continue
      img.tabIndex = 0
      img.setAttribute("data-zoomable", "true")
    }
  }, [renderKey])

  const clearHidePopoverTimer = useCallback(() => {
    if (hidePopoverTimerRef.current !== null) {
      window.clearTimeout(hidePopoverTimerRef.current)
      hidePopoverTimerRef.current = null
    }
  }, [])

  const showPopoverForAnchor = useCallback(
    (anchor: HTMLAnchorElement) => {
      if (!internalLinkPreviews) return
      const href = anchor.getAttribute("href") || ""
      const key = normalizeInternalHrefKey(href)
      if (!key) return
      const preview = internalLinkPreviews[key] ?? internalLinkPreviews[href]
      if (!preview) return
      clearHidePopoverTimer()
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
      })
    },
    [clearHidePopoverTimer, internalLinkPreviews]
  )

  const scheduleHidePopover = useCallback(() => {
    clearHidePopoverTimer()
    hidePopoverTimerRef.current = window.setTimeout(() => {
      hidePopoverTimerRef.current = null
      setActivePopover(null)
    }, 160)
  }, [clearHidePopoverTimer])

  useEffect(() => {
    const root = rootRef.current
    if (!root || !internalLinkPreviews || Object.keys(internalLinkPreviews).length === 0) {
      return
    }
    const onPointerOver = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const anchor = target.closest<HTMLAnchorElement>('a[href^="/posts/"]')
      if (!anchor || !root.contains(anchor)) return
      showPopoverForAnchor(anchor)
    }
    const onPointerOut = (event: MouseEvent) => {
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
        setActivePopover(null)
      }
    }
    const onScroll = () => {
      clearHidePopoverTimer()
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
      root.removeEventListener("mouseover", onPointerOver)
      root.removeEventListener("mouseout", onPointerOut)
      root.removeEventListener("focusin", onFocusIn)
      root.removeEventListener("focusout", onFocusOut)
      document.removeEventListener("keydown", onKeyDown)
      window.removeEventListener("scroll", onScroll)
    }
  }, [clearHidePopoverTimer, internalLinkPreviews, renderKey, scheduleHidePopover, showPopoverForAnchor])

  const handleRootClick = useCallback((event: ReactMouseEvent<HTMLDivElement>) => {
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
        window.setTimeout(() => anchorBtn.removeAttribute("data-copied"), 1200)
      }
      return
    }

    const img = target.closest<HTMLImageElement>('img[data-zoomable="true"]')
    if (img && img.src) {
      openImageLightboxOverlay({ src: img.src, alt: img.alt || "", trigger: img })
    }
  }, [])

  const handleRootKeyDown = useCallback((event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "Enter" && event.key !== " ") return
    const target = event.target
    if (!(target instanceof HTMLImageElement) || target.getAttribute("data-zoomable") !== "true") {
      return
    }
    event.preventDefault()
    if (target.src) {
      openImageLightboxOverlay({ src: target.src, alt: target.alt || "", trigger: target })
    }
  }, [])

  return (
    <>
      {hasMath ? <DynamicKatexStylesheet /> : null}
      <MarkdownRendererRoot
        ref={rootRef}
        className="aq-markdown"
        data-force-scheme={forceScheme}
        onClick={handleRootClick}
        onKeyDown={handleRootKeyDown}
        dangerouslySetInnerHTML={htmlPayload}
      />
      {activePopover ? (
        <LinkPreviewPopover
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

StaticPostHtmlRendererComponent.displayName = "StaticPostHtmlRenderer"

const StaticPostHtmlRenderer = memo(StaticPostHtmlRendererComponent)

export default StaticPostHtmlRenderer

const LinkPreviewPopover = styled.aside`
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
