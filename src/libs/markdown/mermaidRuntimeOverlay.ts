/**
 * Interactive Mermaid diagram modal viewer orchestrator.
 *
 * Asset license:
 * - lucide-icons/lucide (ISC License, Copyright (c) Lucide Contributors)
 */
import { detectMermaidDiagramType } from "src/libs/markdown/mermaidDiagramMeta"
import {
  MAX_MERMAID_ZOOM,
  MIN_MERMAID_ZOOM,
  attachInteractiveDiagramPanZoom,
  computeFitScale,
  installToolbarRovingFocus,
  type MermaidPanZoomState,
} from "src/libs/markdown/mermaidPanZoom"
import { sanitizeMermaidSvg } from "src/libs/markdown/sanitizeMermaidSvg"
import { acquireBodyScrollLock } from "src/libs/utils/bodyScrollLock"
import { zIndexes } from "src/styles/zIndexes"
import {
  appendExportAndFullscreenButtons,
  buildSourceCodeView,
  createModeTabs,
  createPanCompassHud,
  createZoomHud,
} from "./mermaidOverlayChrome"
import {
  LUCIDE_CLOSE_SVG,
  appendCopySourceButtonIfPresent,
  configureMermaidStageSvg,
  createOverlayIconControl,
  handleZoomShortcutKey,
  parseSvgViewBoxNumbers,
  resolveOverlayTranslations,
  trapOverlayTabFocus,
} from "./mermaidOverlayControls"
import { createDiagramMinimap } from "./mermaidOverlayMinimap"
import { ensureMermaidOverlayStyles } from "./mermaidOverlayStyles"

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

// 임의·조정 가능 값: 줌 버튼 1회 확대/축소 배율 및 초광폭 모바일 맞춤 최소 배율 하한(실측 근거 없음)
const OVERLAY_ZOOM_STEP_FACTOR = 1.25
const MIN_FIT_ADAPTIVE_SCALE = 0.1
let overlayInstanceSeq = 0

const parseNumericSvgDimension = (raw: string | null | undefined): number => {
  if (!raw) return 0
  const trimmed = raw.trim()
  if (!trimmed || trimmed.endsWith("%")) return 0
  const num = Number.parseFloat(trimmed.endsWith("px") ? trimmed.slice(0, -2) : trimmed)
  return Number.isFinite(num) && num > 0 ? num : 0
}

export type OpenMermaidOverlayOptions = {
  trigger?: HTMLElement | null
}

const resolvePreviousActiveElement = (trigger?: HTMLElement | null): HTMLElement | null => {
  if (trigger) return trigger
  return typeof HTMLElement !== "undefined" && document.activeElement instanceof HTMLElement
    ? document.activeElement
    : null
}

const supportsNativeModalDialog = (el: HTMLElement): el is HTMLDialogElement =>
  el.tagName === "DIALOG" &&
  typeof (el as HTMLDialogElement).showModal === "function" &&
  typeof (el as HTMLDialogElement).close === "function"

const isPointerOutsideRect = (event: PointerEvent, target: HTMLElement): boolean => {
  const rect = target.getBoundingClientRect?.()
  if (!rect || rect.width <= 0 || rect.height <= 0) return false
  return (
    event.clientX < rect.left ||
    event.clientX > rect.right ||
    event.clientY < rect.top ||
    event.clientY > rect.bottom
  )
}

export const openMermaidOverlay = (
  svgMarkup: string,
  previousCleanup?: (() => void) | null,
  sourceText = "",
  options?: OpenMermaidOverlayOptions
) => {
  if (typeof document === "undefined") return null

  previousCleanup?.()
  ensureMermaidOverlayStyles(document)

  const previousFocusedElement = resolvePreviousActiveElement(options?.trigger)
  const overlayT = resolveOverlayTranslations()
  const diagramMeta = detectMermaidDiagramType(sourceText)
  const sanitizedSvg = sanitizeMermaidSvg(svgMarkup)
  const trimmedSource = sourceText.trim()

  const candidateDialog = document.createElement("dialog")
  const isNativeDialog = supportsNativeModalDialog(candidateDialog)
  const overlay: HTMLElement = isNativeDialog ? candidateDialog : document.createElement("div")

  overlay.setAttribute("data-aq-mermaid-overlay", "true")
  overlay.setAttribute("data-mermaid-type", diagramMeta.key)
  overlay.setAttribute("aria-label", `${diagramMeta.label} — ${overlayT.mermaidOverlayAria}`)

  if (isNativeDialog) {
    overlay.className = "aq-mermaid-dialog"
    overlay.setAttribute("closedby", "any")
  } else {
    overlay.className = "aq-mermaid-dialog-fallback"
    overlay.setAttribute("role", "dialog")
    overlay.setAttribute("aria-modal", "true")
    overlay.style.zIndex = String(zIndexes.lightbox)
  }

  const panel = document.createElement("div")
  panel.className = "aq-mermaid-dialog-panel"

  const liveRegion = document.createElement("span")
  liveRegion.className = "aq-mermaid-modal-live"
  liveRegion.setAttribute("aria-live", "polite")
  let lastAnnouncement = ""
  const announce = (message: string) => {
    const next = message === lastAnnouncement ? `${message}\u00A0` : message
    lastAnnouncement = next
    liveRegion.textContent = ""
    liveRegion.textContent = next
  }

  const header = document.createElement("div")
  header.className = "aq-mermaid-modal-header"

  const metaCluster = document.createElement("div")
  metaCluster.className = "aq-mermaid-modal-meta"

  const typeBadge = document.createElement("span")
  typeBadge.className = "aq-mermaid-modal-type"
  typeBadge.textContent = diagramMeta.label
  metaCluster.appendChild(typeBadge)

  let activeMode: "diagram" | "code" = "diagram"

  const body = document.createElement("div")
  body.className = "aq-mermaid-modal-body"

  const stage = document.createElement("div")
  stage.className = "aq-mermaid-modal-stage"

  const canvas = document.createElement("div")
  canvas.className = "aq-mermaid-modal-canvas"
  canvas.innerHTML = sanitizedSvg
  stage.appendChild(canvas)

  const sourceView = trimmedSource ? buildSourceCodeView(sourceText, overlayT) : null
  if (trimmedSource && sourceView) {
    overlayInstanceSeq += 1
    const { tablist, diagramTabId, codeTabId, diagramPanelId, codePanelId } = createModeTabs({
      overlayT,
      idPrefix: `aq-mermaid-modal-${overlayInstanceSeq}`,
      onSelectMode: (mode) => {
        activeMode = mode
        const isDiagram = mode === "diagram"
        stage.hidden = !isDiagram
        sourceView.hidden = isDiagram
      },
    })
    stage.id = diagramPanelId
    stage.setAttribute("role", "tabpanel")
    stage.setAttribute("aria-labelledby", diagramTabId)
    sourceView.id = codePanelId
    sourceView.setAttribute("role", "tabpanel")
    sourceView.setAttribute("aria-labelledby", codeTabId)
    metaCluster.appendChild(tablist)
  }

  const actionsBar = document.createElement("div")
  actionsBar.className = "aq-mermaid-modal-actions"
  actionsBar.setAttribute("role", "toolbar")
  actionsBar.setAttribute("aria-label", overlayT.mermaidToolbarAria)

  const clearCopyTimer = appendCopySourceButtonIfPresent(actionsBar, sourceText, overlayT, {
    useClassStyling: true,
    onAnnounce: announce,
  })

  let scheduleFitFrame = () => {}
  const exportControls = appendExportAndFullscreenButtons({
    actionsBar,
    panel,
    sanitizedSvg,
    sourceText,
    overlayT,
    announce,
    onFullscreenChange: () => {
      if (activeMode === "diagram") {
        scheduleFitFrame()
      }
    },
  })

  const { button: closeButton } = createOverlayIconControl({
    iconSvg: LUCIDE_CLOSE_SVG,
    ariaLabel: overlayT.mermaidClose,
    titleLabel: overlayT.mermaidCloseAria,
    textLabel: overlayT.mermaidClose,
    useClassStyling: true,
  })
  closeButton.setAttribute("autofocus", "")
  actionsBar.appendChild(closeButton)

  const detachToolbarFocus = installToolbarRovingFocus(actionsBar, closeButton)

  header.appendChild(metaCluster)
  header.appendChild(actionsBar)

  const stageSvg = typeof canvas.querySelector === "function" ? canvas.querySelector("svg") : null
  const viewBoxParts = parseSvgViewBoxNumbers(stageSvg?.getAttribute?.("viewBox") || "")
  const baseWidth =
    viewBoxParts && viewBoxParts[2] > 0
      ? viewBoxParts[2]
      : parseNumericSvgDimension(stageSvg?.getAttribute?.("width"))
  const baseHeight =
    viewBoxParts && viewBoxParts[3] > 0
      ? viewBoxParts[3]
      : parseNumericSvgDimension(stageSvg?.getAttribute?.("height"))
  configureMermaidStageSvg(stageSvg, baseWidth, baseHeight)

  const isTouchDevice =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(pointer: coarse)").matches

  const hintBadge = document.createElement("span")
  hintBadge.className = "aq-mermaid-modal-hint"
  hintBadge.setAttribute("aria-hidden", "true")
  hintBadge.textContent = isTouchDevice ? overlayT.mermaidTouchHint : overlayT.mermaidDesktopHint
  stage.appendChild(hintBadge)

  const resolveFitPadding = (stageWidth: number): number => (stageWidth <= 480 ? 20 : 56)

  const resolveEffectiveMinScale = (): number => {
    const rect = stage.getBoundingClientRect?.()
    if (!rect || rect.width <= 0 || rect.height <= 0 || baseWidth <= 0 || baseHeight <= 0) {
      return MIN_MERMAID_ZOOM
    }
    const pad = resolveFitPadding(rect.width)
    const availW = Math.max(120, rect.width - pad * 2)
    const availH = Math.max(120, rect.height - pad * 2)
    const rawFit = Math.min(availW / baseWidth, availH / baseHeight)
    return Math.min(
      MIN_MERMAID_ZOOM,
      Math.max(MIN_FIT_ADAPTIVE_SCALE, Math.floor(rawFit * 100) / 100)
    )
  }

  const computeCurrentFitState = (): MermaidPanZoomState => {
    const rect = stage.getBoundingClientRect?.()
    if (!rect || rect.width <= 0 || rect.height <= 0 || baseWidth <= 0 || baseHeight <= 0) {
      return { scale: 1, panX: 0, panY: 0 }
    }
    return {
      scale: computeFitScale({
        stageWidth: rect.width,
        stageHeight: rect.height,
        contentWidth: baseWidth,
        contentHeight: baseHeight,
        padding: resolveFitPadding(rect.width),
        minScale: resolveEffectiveMinScale(),
      }),
      panX: 0,
      panY: 0,
    }
  }

  let syncZoomHud: ((state: MermaidPanZoomState) => void) | null = null
  let syncMinimap: ((state: MermaidPanZoomState) => void) | null = null
  const panZoom = attachInteractiveDiagramPanZoom({
    stage,
    canvas,
    getMinScale: resolveEffectiveMinScale,
    computeFitState: computeCurrentFitState,
    enableSpacePan: true,
    spacePanTarget: document,
    isSpacePanEnabled: () => activeMode === "diagram",
    onTransformChange: (state) => {
      syncZoomHud?.(state)
      syncMinimap?.(state)
    },
    onInteraction: () => {
      hintBadge.setAttribute("data-interacted", "true")
    },
  })

  const handleZoomOut = () => panZoom.zoomByFactor(1 / OVERLAY_ZOOM_STEP_FACTOR)
  const handleZoomIn = () => panZoom.zoomByFactor(OVERLAY_ZOOM_STEP_FACTOR)
  const handleFitView = () => panZoom.fit(true)
  const handleActualSize = () => panZoom.setScale(1, true)
  const handleReadoutToggle = () => {
    const current = panZoom.getState()
    if (Math.abs(current.scale - 1) <= 0.04 && current.panX === 0 && current.panY === 0) {
      panZoom.fit(true)
    } else {
      panZoom.setScale(1, true)
    }
  }
  const handlePan = (dx: number, dy: number) => panZoom.panBy(dx, dy, true)

  const isNarrowViewport =
    typeof window !== "undefined" &&
    typeof window.matchMedia === "function" &&
    window.matchMedia("(max-width: 768px)").matches

  const minimap = createDiagramMinimap({
    sanitizedSvg,
    baseWidth,
    baseHeight,
    stage,
    overlayT,
    initialVisible: !isNarrowViewport,
    getScale: () => panZoom.getState().scale,
    onNavigate: (panX, panY) => panZoom.setPan(panX, panY, false),
    onFit: handleFitView,
  })
  syncMinimap = minimap.update

  let setMinimapPressed: ((visible: boolean) => void) | null = null
  const handleToggleMinimap = () => {
    const nextVisible = !minimap.isVisible()
    minimap.setVisible(nextVisible)
    setMinimapPressed?.(nextVisible)
  }

  const {
    zoomHud,
    updateState,
    setMinimapPressed: syncMinimapToggleBtn,
  } = createZoomHud({
    overlayT,
    minScale: MIN_MERMAID_ZOOM,
    getMinScale: resolveEffectiveMinScale,
    maxScale: MAX_MERMAID_ZOOM,
    onZoomOut: handleZoomOut,
    onZoomIn: handleZoomIn,
    onReadoutToggle: handleReadoutToggle,
    onFit: handleFitView,
    onActualSize: handleActualSize,
    initialMinimapVisible: minimap.isVisible(),
    onToggleMinimap: handleToggleMinimap,
  })
  setMinimapPressed = syncMinimapToggleBtn
  const detachZoomHudFocus = installToolbarRovingFocus(zoomHud)
  syncZoomHud = updateState
  updateState(panZoom.getState())
  stage.appendChild(minimap.element)
  stage.appendChild(zoomHud)

  stage.appendChild(
    createPanCompassHud({
      overlayT,
      onPan: handlePan,
      onFit: handleFitView,
    })
  )

  body.appendChild(stage)
  if (sourceView) {
    body.appendChild(sourceView)
  }

  panel.appendChild(header)
  panel.appendChild(body)
  panel.appendChild(liveRegion)
  overlay.appendChild(panel)
  document.body.appendChild(overlay)

  let releaseBodyScrollLock: (() => void) | null = null
  if (isNativeDialog) {
    candidateDialog.showModal()
  } else {
    releaseBodyScrollLock = acquireBodyScrollLock()
  }

  let closed = false
  let initialFitFrame: number | null = null
  scheduleFitFrame = () => {
    if (closed) return
    if (initialFitFrame !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame?.(initialFitFrame)
      initialFitFrame = null
    }
    if (typeof window !== "undefined" && typeof window.requestAnimationFrame === "function") {
      initialFitFrame = window.requestAnimationFrame(() => {
        initialFitFrame = null
        if (!closed) {
          panZoom.fit(false)
        }
      })
    } else {
      panZoom.fit(false)
    }
  }
  scheduleFitFrame()

  let pressedOutsideDialog = false

  const supportsClosedBy =
    isNativeDialog &&
    typeof HTMLDialogElement !== "undefined" &&
    "closedBy" in HTMLDialogElement.prototype

  const handleDialogPointerDown = (event: PointerEvent) => {
    if (typeof event.button === "number" && event.button !== 0) {
      pressedOutsideDialog = false
      return
    }
    pressedOutsideDialog = isPointerOutsideRect(event, panel)
  }

  const handleDialogPointerUp = (event: PointerEvent) => {
    if (typeof event.button === "number" && event.button !== 0) {
      pressedOutsideDialog = false
      return
    }
    if (pressedOutsideDialog && isPointerOutsideRect(event, panel)) {
      closeOverlay()
    }
    pressedOutsideDialog = false
  }

  const handleDialogPointerCancel = () => {
    pressedOutsideDialog = false
  }

  const handleOverlayKeyDown = (event: KeyboardEvent) => {
    if (event.key === "Escape") {
      if (exportControls.canFullscreen && document.fullscreenElement === panel) {
        return
      }
      if (!isNativeDialog) {
        event.preventDefault()
        closeOverlay()
      }
      return
    }

    if (activeMode === "diagram") {
      const activeEl =
        typeof Element !== "undefined" && document.activeElement instanceof Element
          ? document.activeElement
          : null
      const inHorizontalGroup = Boolean(activeEl?.closest?.('[role="toolbar"], [role="tablist"]'))
      const isHorizontalArrow = event.key === "ArrowLeft" || event.key === "ArrowRight"
      if (
        handleZoomShortcutKey(event, {
          onZoomIn: handleZoomIn,
          onZoomOut: handleZoomOut,
          onZoomReset: handleFitView,
          onActualSize: handleActualSize,
          onPan: inHorizontalGroup && isHorizontalArrow ? undefined : handlePan,
          onToggleMinimap: handleToggleMinimap,
        })
      ) {
        return
      }
    }

    if (!isNativeDialog) {
      trapOverlayTabFocus(event, overlay)
    }
  }

  const handlePopState = () => closeOverlay()
  const handleNativeDialogClose = () => closeOverlay()
  const handleWindowResize = () => {
    if (closed || activeMode !== "diagram") return
    minimap.update(panZoom.getState())
  }

  const closeOverlay = () => {
    if (closed) return
    closed = true
    if (initialFitFrame !== null && typeof window !== "undefined") {
      window.cancelAnimationFrame?.(initialFitFrame)
      initialFitFrame = null
    }
    clearCopyTimer()
    exportControls.cleanup()
    detachToolbarFocus()
    detachZoomHudFocus()
    minimap.destroy()
    panZoom.destroy()
    releaseBodyScrollLock?.()
    releaseBodyScrollLock = null

    document.removeEventListener("keydown", handleOverlayKeyDown, true)
    if (typeof window !== "undefined") {
      window.removeEventListener("popstate", handlePopState)
      window.removeEventListener("resize", handleWindowResize)
    }
    closeButton.removeEventListener("click", closeOverlay)
    overlay.removeEventListener("pointerdown", handleDialogPointerDown as EventListener)
    overlay.removeEventListener("pointerup", handleDialogPointerUp as EventListener)
    overlay.removeEventListener("pointercancel", handleDialogPointerCancel as EventListener)
    if (isNativeDialog) {
      candidateDialog.removeEventListener("close", handleNativeDialogClose)
      if (candidateDialog.open) {
        candidateDialog.close()
      }
    }
    overlay.remove()
    if (previousFocusedElement?.isConnected) {
      previousFocusedElement.focus()
    }
  }

  closeButton.focus()
  closeButton.addEventListener("click", closeOverlay)
  if (!supportsClosedBy) {
    overlay.addEventListener("pointerdown", handleDialogPointerDown as EventListener)
    overlay.addEventListener("pointerup", handleDialogPointerUp as EventListener)
    overlay.addEventListener("pointercancel", handleDialogPointerCancel as EventListener)
  }
  if (isNativeDialog) {
    candidateDialog.addEventListener("close", handleNativeDialogClose)
  }
  document.addEventListener("keydown", handleOverlayKeyDown, true)
  if (typeof window !== "undefined") {
    window.addEventListener("popstate", handlePopState)
    window.addEventListener("resize", handleWindowResize)
  }

  return closeOverlay
}
