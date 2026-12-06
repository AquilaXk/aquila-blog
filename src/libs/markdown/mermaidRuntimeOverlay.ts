/**
 * 참조 구현:
 * - mermaid-js/mermaid-live-editor (src/lib/components/PanZoomToolbar.svelte, MIT License)
 * - lucide-icons/lucide (icons/zoom-out.svg, icons/zoom-in.svg, icons/rotate-ccw.svg, icons/copy.svg, icons/check.svg, icons/x.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import { boxShadowColor, overlayScrim } from "src/design-system/tokens"
import { sanitizeMermaidSvg } from "src/libs/markdown/sanitizeMermaidSvg"
import { attachInteractiveDiagramPanZoom, installToolbarRovingFocus } from "src/libs/markdown/mermaidPanZoom"
import { acquireBodyScrollLock } from "src/libs/utils/bodyScrollLock"
import { zIndexes } from "src/styles/zIndexes"
import {
  LUCIDE_CLOSE_SVG,
  LUCIDE_ROTATE_CCW_SVG,
  LUCIDE_ZOOM_IN_SVG,
  LUCIDE_ZOOM_OUT_SVG,
  appendCopySourceButtonIfPresent,
  configureMermaidStageSvg,
  createOverlayIconControl,
  handleZoomShortcutKey,
  parseSvgViewBoxNumbers,
  resolveOverlayTranslations,
  trapOverlayTabFocus,
} from "./mermaidOverlayControls"

export {
  LUCIDE_CHECK_SVG,
  LUCIDE_CLOSE_SVG,
  LUCIDE_COPY_SVG,
  LUCIDE_ROTATE_CCW_SVG,
  LUCIDE_ZOOM_IN_SVG,
  LUCIDE_ZOOM_OUT_SVG,
  attachStageDragPan,
  createOverlayActionButton,
  createOverlayIconControl,
  handleZoomShortcutKey,
  parseSvgViewBoxNumbers,
  resolveOverlayTranslations,
  shouldIgnoreStageClickForZoom,
  trapOverlayTabFocus,
} from "./mermaidOverlayControls"

const resolvePreviousActiveElement = (): HTMLElement | null =>
  typeof HTMLElement !== "undefined" && document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null

export const openMermaidOverlay = (
  svgMarkup: string,
  previousCleanup?: (() => void) | null,
  sourceText = ""
) => {
  if (typeof document === "undefined") return null

  previousCleanup?.()
  const previousFocusedElement = resolvePreviousActiveElement()
  const overlayT = resolveOverlayTranslations()

  const overlay = document.createElement("div")
  overlay.setAttribute("data-aq-mermaid-overlay", "true")
  overlay.setAttribute("role", "dialog")
  overlay.setAttribute("aria-modal", "true")
  overlay.setAttribute("aria-label", overlayT.mermaidOverlayAria)
  overlay.style.position = "fixed"
  overlay.style.inset = "0"
  overlay.style.zIndex = String(zIndexes.lightbox)
  overlay.style.background = overlayScrim.diagram
  overlay.style.display = "grid"
  overlay.style.alignItems = "center"
  overlay.style.justifyItems = "center"
  overlay.style.padding =
    "max(0.9rem, env(safe-area-inset-top, 0px)) max(0.9rem, env(safe-area-inset-right, 0px)) max(0.9rem, env(safe-area-inset-bottom, 0px)) max(0.9rem, env(safe-area-inset-left, 0px))"

  const panel = document.createElement("div")
  panel.style.width = "min(96vw, 1320px)"
  panel.style.maxHeight = "min(92dvh, 900px)"
  panel.style.display = "flex"
  panel.style.flexDirection = "column"
  panel.style.overflow = "hidden"
  panel.style.borderRadius = "8px"
  panel.style.border = "1px solid var(--aq-border)"
  panel.style.background = "var(--aq-surface)"
  panel.style.boxShadow = `0 16px 40px ${boxShadowColor.cardFloating}`
  panel.style.padding = "0"

  const actionsBar = document.createElement("div")
  actionsBar.className = "aq-mermaid-modal-actions"
  actionsBar.setAttribute("role", "toolbar")
  actionsBar.setAttribute("aria-label", overlayT.mermaidToolbarAria)
  actionsBar.style.display = "flex"
  actionsBar.style.alignItems = "center"
  actionsBar.style.justifyContent = "flex-end"
  actionsBar.style.flexWrap = "wrap"
  actionsBar.style.gap = "0.35rem"
  actionsBar.style.padding = "0.55rem 0.75rem"
  actionsBar.style.background = "var(--aq-surface-subtle)"
  actionsBar.style.borderBottom = "1px solid var(--aq-border)"

  const { button: zoomOutButton } = createOverlayIconControl({
    iconSvg: LUCIDE_ZOOM_OUT_SVG,
    ariaLabel: overlayT.mermaidZoomOutAria,
    titleLabel: overlayT.mermaidZoomOut,
  })
  const { button: zoomResetButton, setVisual: setZoomResetVisual } = createOverlayIconControl({
    iconSvg: LUCIDE_ROTATE_CCW_SVG,
    ariaLabel: overlayT.mermaidResetAria,
    titleLabel: overlayT.mermaidReset,
    textLabel: "100%",
  })
  zoomResetButton.style.minWidth = "72px"

  const { button: zoomInButton } = createOverlayIconControl({
    iconSvg: LUCIDE_ZOOM_IN_SVG,
    ariaLabel: overlayT.mermaidZoomInAria,
    titleLabel: overlayT.mermaidZoomIn,
  })
  const { button: closeButton } = createOverlayIconControl({
    iconSvg: LUCIDE_CLOSE_SVG,
    ariaLabel: overlayT.mermaidClose,
    titleLabel: overlayT.mermaidCloseAria,
    textLabel: overlayT.mermaidClose,
  })
  closeButton.style.marginLeft = "0.25rem"

  const stage = document.createElement("div")
  stage.style.position = "relative"
  stage.style.overflow = "hidden"
  stage.style.flex = "1 1 auto"
  stage.style.minHeight = "min(68dvh, 600px)"
  stage.style.padding = "1.5rem"
  stage.style.background = "var(--aq-surface)"
  stage.style.display = "flex"
  stage.style.alignItems = "center"
  stage.style.justifyContent = "center"
  stage.style.touchAction = "none"
  stage.style.userSelect = "none"

  const canvas = document.createElement("div")
  canvas.style.display = "inline-flex"
  canvas.style.alignItems = "center"
  canvas.style.justifyContent = "center"
  canvas.style.willChange = "transform"
  canvas.innerHTML = sanitizeMermaidSvg(svgMarkup)
  stage.appendChild(canvas)

  const hintBadge = document.createElement("span")
  hintBadge.setAttribute("aria-hidden", "true")
  hintBadge.textContent = overlayT.mermaidTouchHint
  hintBadge.style.position = "absolute"
  hintBadge.style.bottom = "0.75rem"
  hintBadge.style.left = "50%"
  hintBadge.style.transform = "translateX(-50%)"
  hintBadge.style.padding = "0.24rem 0.65rem"
  hintBadge.style.borderRadius = "6px"
  hintBadge.style.border = "1px solid var(--aq-border)"
  hintBadge.style.background = "var(--aq-surface-subtle)"
  hintBadge.style.color = "var(--aq-text-secondary)"
  hintBadge.style.fontSize = "0.72rem"
  hintBadge.style.pointerEvents = "none"
  hintBadge.style.whiteSpace = "nowrap"
  stage.appendChild(hintBadge)

  const stageSvg = typeof canvas.querySelector === "function" ? canvas.querySelector("svg") : null
  const viewBoxParts = parseSvgViewBoxNumbers(stageSvg?.getAttribute?.("viewBox") || "")
  const baseWidth = viewBoxParts && viewBoxParts[2] > 0 ? viewBoxParts[2] : 0
  const baseHeight = viewBoxParts && viewBoxParts[3] > 0 ? viewBoxParts[3] : 0
  configureMermaidStageSvg(stageSvg, baseWidth, baseHeight)

  const panZoom = attachInteractiveDiagramPanZoom({
    stage,
    canvas,
    onTransformChange: ({ scale }) => {
      setZoomResetVisual(LUCIDE_ROTATE_CCW_SVG, `${Math.round(scale * 100)}%`)
    },
  })

  const handleZoomOut = () => panZoom.zoomBy(-0.25)
  const handleZoomReset = () => panZoom.reset()
  const handleZoomIn = () => panZoom.zoomBy(0.25)

  zoomOutButton.addEventListener("click", handleZoomOut)
  zoomResetButton.addEventListener("click", handleZoomReset)
  zoomInButton.addEventListener("click", handleZoomIn)

  actionsBar.appendChild(zoomOutButton)
  actionsBar.appendChild(zoomResetButton)
  actionsBar.appendChild(zoomInButton)
  const clearCopyTimer = appendCopySourceButtonIfPresent(actionsBar, sourceText, overlayT)
  actionsBar.appendChild(closeButton)
  const detachToolbarFocus = installToolbarRovingFocus(actionsBar, closeButton)

  panel.appendChild(actionsBar)
  panel.appendChild(stage)
  overlay.appendChild(panel)
  document.body.appendChild(overlay)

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
        onZoomIn: handleZoomIn,
        onZoomOut: handleZoomOut,
        onZoomReset: handleZoomReset,
      })
    ) {
      return
    }

    trapOverlayTabFocus(event, overlay)
  }

  const handleOverlayClick = (event: MouseEvent) => {
    if (event.target === overlay) {
      closeOverlay()
    }
  }

  const handlePopState = () => {
    closeOverlay()
  }

  closeOverlay = () => {
    if (closed) return
    closed = true
    clearCopyTimer()
    detachToolbarFocus()
    panZoom.destroy()
    releaseBodyScrollLock()
    overlay.remove()
    document.removeEventListener("keydown", handleOverlayKeyDown, true)
    if (typeof window !== "undefined") {
      window.removeEventListener("popstate", handlePopState)
    }
    closeButton.removeEventListener("click", closeOverlay)
    overlay.removeEventListener("click", handleOverlayClick)
    if (previousFocusedElement?.isConnected) {
      previousFocusedElement.focus()
    }
  }

  closeButton.focus()
  overlay.addEventListener("click", handleOverlayClick)
  closeButton.addEventListener("click", closeOverlay)
  document.addEventListener("keydown", handleOverlayKeyDown, true)
  if (typeof window !== "undefined") {
    window.addEventListener("popstate", handlePopState)
  }

  return closeOverlay
}
