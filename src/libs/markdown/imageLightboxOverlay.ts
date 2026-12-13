/**
 * Asset license:
 * - lucide-icons/lucide (icons/zoom-out.svg, icons/zoom-in.svg, icons/rotate-ccw.svg, icons/x.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import { boxShadowColor, overlayScrim } from "src/design-system/tokens"
import { acquireBodyScrollLock } from "src/libs/utils/bodyScrollLock"
import { zIndexes } from "src/styles/zIndexes"
import { attachImageLightboxGestures } from "./imageLightboxGestures"
import {
  LUCIDE_CLOSE_SVG,
  LUCIDE_ROTATE_CCW_SVG,
  LUCIDE_ZOOM_IN_SVG,
  LUCIDE_ZOOM_OUT_SVG,
  createOverlayIconControl,
  handleZoomShortcutKey,
  resolveOverlayTranslations,
  trapOverlayTabFocus,
} from "./mermaidRuntimeOverlay"

// 임의·조정 가능 값: 라이트박스 오픈 중 스크롤 자동 닫힘 임계 거리(px).
const LIGHTBOX_SCROLL_CLOSE_DELTA_PX = 24

export type ImageLightboxOverlayOptions = {
  src: string
  alt?: string
  caption?: string
  trigger?: HTMLElement | null
}

let activeImageLightboxCleanup: (() => void) | null = null

const resolveReturnFocusTarget = (trigger?: HTMLElement | null): HTMLElement | null => {
  if (trigger) return trigger
  if (typeof HTMLElement !== "undefined" && document.activeElement instanceof HTMLElement) {
    return document.activeElement
  }
  return null
}

const createLightboxImageElement = (src: string, alt: string): HTMLImageElement => {
  const image = document.createElement("img")
  image.src = src
  image.alt = alt
  image.draggable = false
  image.setAttribute("src", src)
  image.setAttribute("alt", alt)
  image.style.display = "block"
  image.style.maxWidth = "min(90vw, 1200px)"
  image.style.maxHeight = "min(76dvh, 760px)"
  image.style.width = "auto"
  image.style.height = "auto"
  image.style.objectFit = "contain"
  image.style.userSelect = "none"
  image.style.transformOrigin = "center center"
  image.style.transform = "translate3d(0px, 0px, 0) scale(1)"
  image.style.transition = "transform 0.18s cubic-bezier(0.2, 0, 0.2, 1)"
  image.style.cursor = "zoom-out"
  return image
}

const appendCaptionIfPresent = (panel: HTMLElement, captionText: string) => {
  const trimmed = captionText.trim()
  if (!trimmed) return
  const captionEl = document.createElement("p")
  captionEl.className = "aq-image-lightbox-caption"
  captionEl.textContent = trimmed
  captionEl.style.margin = "0 auto"
  captionEl.style.padding = "0.45rem 0.9rem"
  captionEl.style.borderRadius = "6px"
  captionEl.style.background = overlayScrim.adminStrong
  captionEl.style.color = "var(--aq-on-accent)"
  captionEl.style.fontSize = "0.875rem"
  captionEl.style.lineHeight = "1.5"
  captionEl.style.textAlign = "center"
  captionEl.style.maxWidth = "min(92vw, 720px)"
  panel.appendChild(captionEl)
}

const styleDarkToolbarButton = (button: HTMLButtonElement, minWidth = "44px") => {
  button.style.minWidth = minWidth
  button.style.minHeight = "44px"
  button.style.borderRadius = "6px"
  button.style.border = "0"
  button.style.background = "transparent"
  button.style.color = "var(--aq-on-accent)"
}

const createLightboxDomElements = ({
  src,
  altText,
  captionText,
  overlayT,
}: {
  src: string
  altText: string
  captionText: string
  overlayT: ReturnType<typeof resolveOverlayTranslations>
}) => {
  const overlay = document.createElement("div")
  overlay.className = "aq-image-lightbox-backdrop"
  overlay.dataset.aqImageLightbox = "true"
  overlay.setAttribute("role", "dialog")
  overlay.setAttribute("aria-modal", "true")
  overlay.setAttribute("aria-label", altText)
  overlay.style.position = "fixed"
  overlay.style.inset = "0"
  overlay.style.zIndex = String(zIndexes.lightbox)
  overlay.style.background = overlayScrim.adminStrong
  overlay.style.display = "grid"
  overlay.style.alignItems = "center"
  overlay.style.justifyItems = "center"
  overlay.style.padding =
    "max(0.9rem, env(safe-area-inset-top, 0px)) max(0.9rem, env(safe-area-inset-right, 0px)) max(0.9rem, env(safe-area-inset-bottom, 0px)) max(0.9rem, env(safe-area-inset-left, 0px))"

  const panel = document.createElement("div")
  panel.className = "aq-image-lightbox-panel"
  panel.style.position = "relative"
  panel.style.width = "100%"
  panel.style.height = "100%"
  panel.style.overflow = "hidden"
  panel.style.display = "grid"
  panel.style.gridTemplateRows = "minmax(0, 1fr) auto"
  panel.style.gap = "0.75rem"
  panel.style.background = "transparent"
  panel.style.border = "0"
  panel.style.padding = "0"

  const actionsBar = document.createElement("div")
  actionsBar.className = "aq-image-lightbox-actions"
  actionsBar.setAttribute("role", "toolbar")
  actionsBar.setAttribute("aria-label", overlayT.lightboxDialogAria)
  actionsBar.style.position = "absolute"
  actionsBar.style.top = "0"
  actionsBar.style.right = "0"
  actionsBar.style.zIndex = "2"
  actionsBar.style.display = "inline-flex"
  actionsBar.style.alignItems = "center"
  actionsBar.style.gap = "4px"
  actionsBar.style.padding = "4px"
  actionsBar.style.borderRadius = "8px"
  actionsBar.style.border = "1px solid color-mix(in srgb, var(--aq-on-accent) 16%, transparent)"
  actionsBar.style.background = overlayScrim.adminStrong
  actionsBar.style.boxShadow = `0 8px 24px ${boxShadowColor.modalStrong}`

  const { button: zoomOutButton } = createOverlayIconControl({
    iconSvg: LUCIDE_ZOOM_OUT_SVG,
    ariaLabel: overlayT.lightboxZoomOut,
    titleLabel: overlayT.lightboxZoomOut,
  })
  const { button: zoomResetButton, setVisual: setZoomResetVisual } = createOverlayIconControl({
    iconSvg: LUCIDE_ROTATE_CCW_SVG,
    ariaLabel: overlayT.lightboxZoomReset,
    titleLabel: overlayT.lightboxZoomReset,
    textLabel: "100%",
  })
  const { button: zoomInButton } = createOverlayIconControl({
    iconSvg: LUCIDE_ZOOM_IN_SVG,
    ariaLabel: overlayT.lightboxZoomIn,
    titleLabel: overlayT.lightboxZoomIn,
  })
  const { button: closeButton } = createOverlayIconControl({
    iconSvg: LUCIDE_CLOSE_SVG,
    ariaLabel: overlayT.lightboxClose,
    titleLabel: overlayT.lightboxClose,
  })
  styleDarkToolbarButton(zoomOutButton)
  styleDarkToolbarButton(zoomResetButton, "74px")
  styleDarkToolbarButton(zoomInButton)
  styleDarkToolbarButton(closeButton)

  const stage = document.createElement("div")
  stage.className = "aq-image-lightbox-stage"
  stage.style.overflow = "auto"
  stage.style.display = "grid"
  stage.style.justifyItems = "center"
  stage.style.alignItems = "center"
  stage.style.touchAction = "none"
  stage.style.setProperty("-webkit-overflow-scrolling", "touch")

  const stageImg = createLightboxImageElement(src, altText)
  stage.appendChild(stageImg)
  actionsBar.append(zoomOutButton, zoomResetButton, zoomInButton, closeButton)
  panel.append(actionsBar, stage)
  appendCaptionIfPresent(panel, captionText)
  overlay.appendChild(panel)

  return {
    overlay,
    panel,
    stage,
    stageImg,
    zoomOutButton,
    zoomResetButton,
    zoomInButton,
    closeButton,
    setZoomResetVisual,
  }
}

export const openImageLightboxOverlay = (
  options: ImageLightboxOverlayOptions
): (() => void) | null => {
  if (typeof document === "undefined" || !options.src) return null

  activeImageLightboxCleanup?.()
  const returnFocusTarget = resolveReturnFocusTarget(options.trigger)
  const overlayT = resolveOverlayTranslations()
  const altText = options.alt || options.caption || overlayT.lightboxDialogAria
  const captionText = options.caption || options.alt || ""

  const {
    overlay,
    panel,
    stage,
    stageImg,
    zoomOutButton,
    zoomResetButton,
    zoomInButton,
    closeButton,
    setZoomResetVisual,
  } = createLightboxDomElements({ src: options.src, altText, captionText, overlayT })

  document.body.appendChild(overlay)
  stageImg.style.transformOrigin = "center center"

  const gestures = attachImageLightboxGestures({ stage, stageImg, setZoomResetVisual })
  zoomOutButton.addEventListener("click", gestures.zoomOut)
  zoomResetButton.addEventListener("click", gestures.zoomReset)
  zoomInButton.addEventListener("click", gestures.zoomIn)

  const initialScrollY = typeof window !== "undefined" ? window.scrollY : 0
  const releaseBodyScrollLock = acquireBodyScrollLock()
  let closed = false
  let closeOverlay: () => void

  const handleOverlayKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      event.preventDefault()
      closeOverlay()
      return
    }
    if (
      handleZoomShortcutKey(event, {
        onZoomIn: gestures.zoomIn,
        onZoomOut: gestures.zoomOut,
        onZoomReset: gestures.zoomReset,
      })
    ) {
      return
    }
    trapOverlayTabFocus(event, overlay)
  }

  const handleOverlayClick = (event: MouseEvent) => {
    if (
      event.target === overlay ||
      event.target === panel ||
      (event.target === stage && gestures.getZoomLevel() <= 1)
    ) {
      closeOverlay()
    }
  }

  const handleImageClick = () => {
    if (gestures.consumeSuppressClick()) return
    if (gestures.getZoomLevel() === 1) {
      closeOverlay()
    }
  }

  const handleWheel = (event: WheelEvent) => {
    if (gestures.getZoomLevel() === 1 && Math.abs(event.deltaY) > 0) {
      closeOverlay()
    }
  }

  const handleWindowScroll = () => {
    if (typeof window === "undefined") return
    if (Math.abs(window.scrollY - initialScrollY) > LIGHTBOX_SCROLL_CLOSE_DELTA_PX) {
      closeOverlay()
    }
  }

  const handlePopState = () => closeOverlay()

  closeOverlay = () => {
    if (closed) return
    closed = true
    if (activeImageLightboxCleanup === closeOverlay) {
      activeImageLightboxCleanup = null
    }
    gestures.dispose()
    zoomOutButton.removeEventListener("click", gestures.zoomOut)
    zoomResetButton.removeEventListener("click", gestures.zoomReset)
    zoomInButton.removeEventListener("click", gestures.zoomIn)
    releaseBodyScrollLock()
    overlay.remove()
    document.removeEventListener("keydown", handleOverlayKeyDown, true)
    if (typeof window !== "undefined") {
      window.removeEventListener("popstate", handlePopState)
      window.removeEventListener("scroll", handleWindowScroll)
    }
    closeButton.removeEventListener("click", closeOverlay)
    overlay.removeEventListener("click", handleOverlayClick)
    stageImg.removeEventListener("click", handleImageClick)
    overlay.removeEventListener("wheel", handleWheel)
    if (returnFocusTarget?.isConnected) {
      returnFocusTarget.focus()
    }
  }

  activeImageLightboxCleanup = closeOverlay
  closeButton.focus()
  overlay.addEventListener("click", handleOverlayClick)
  stageImg.addEventListener("click", handleImageClick)
  overlay.addEventListener("wheel", handleWheel, { passive: true })
  closeButton.addEventListener("click", closeOverlay)
  document.addEventListener("keydown", handleOverlayKeyDown, true)
  if (typeof window !== "undefined") {
    window.addEventListener("popstate", handlePopState)
    window.addEventListener("scroll", handleWindowScroll, { passive: true })
  }

  return closeOverlay
}
