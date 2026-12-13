/**
 * Interactive Minimap (Overview) navigator for the Mermaid modal viewer.
 * Projects the active pan-zoom viewport onto a miniature diagram preview and supports
 * click-to-jump and drag-to-scrub navigation.
 */
import type { MermaidPanZoomState } from "src/libs/markdown/mermaidPanZoom"
import type { OverlayTranslations } from "./mermaidOverlayControls"
import { prepareStandaloneMermaidSvg } from "./mermaidOverlayExport"

// 임의·조정 가능 값: 미니맵 캔버스 기본 치수(px) 및 내부 여백(px)
export const MINIMAP_DEFAULT_WIDTH_PX = 168
export const MINIMAP_DEFAULT_HEIGHT_PX = 108
export const MINIMAP_PADDING_PX = 8
const MIN_VIEWPORT_RECT_PX = 10

export type MinimapViewportRect = {
  left: number
  top: number
  width: number
  height: number
  minimapScale: number
}

export const computeMinimapProjection = ({
  minimapWidth,
  minimapHeight,
  padding = MINIMAP_PADDING_PX,
  stageWidth,
  stageHeight,
  contentWidth,
  contentHeight,
  state,
}: {
  minimapWidth: number
  minimapHeight: number
  padding?: number
  stageWidth: number
  stageHeight: number
  contentWidth: number
  contentHeight: number
  state: MermaidPanZoomState
}): MinimapViewportRect | null => {
  if (
    !Number.isFinite(minimapWidth) ||
    !Number.isFinite(minimapHeight) ||
    !Number.isFinite(stageWidth) ||
    !Number.isFinite(stageHeight) ||
    !Number.isFinite(contentWidth) ||
    !Number.isFinite(contentHeight) ||
    !Number.isFinite(state.scale) ||
    minimapWidth <= 0 ||
    minimapHeight <= 0 ||
    stageWidth <= 0 ||
    stageHeight <= 0 ||
    contentWidth <= 0 ||
    contentHeight <= 0 ||
    state.scale <= 0
  ) {
    return null
  }

  const availW = Math.max(16, minimapWidth - padding * 2)
  const availH = Math.max(16, minimapHeight - padding * 2)
  const minimapScale = Math.min(availW / contentWidth, availH / contentHeight)

  const visLeft = (-stageWidth * 0.5 - state.panX) / state.scale
  const visTop = (-stageHeight * 0.5 - state.panY) / state.scale
  const visWidth = stageWidth / state.scale
  const visHeight = stageHeight / state.scale

  const rawWidth = visWidth * minimapScale
  const rawHeight = visHeight * minimapScale
  const width = Math.max(MIN_VIEWPORT_RECT_PX, rawWidth)
  const height = Math.max(MIN_VIEWPORT_RECT_PX, rawHeight)

  const centerX = minimapWidth * 0.5 + (visLeft + visWidth * 0.5) * minimapScale
  const centerY = minimapHeight * 0.5 + (visTop + visHeight * 0.5) * minimapScale

  return {
    left: Math.round((centerX - width * 0.5) * 100) / 100,
    top: Math.round((centerY - height * 0.5) * 100) / 100,
    width: Math.round(width * 100) / 100,
    height: Math.round(height * 100) / 100,
    minimapScale,
  }
}

export const minimapPointToPan = ({
  minimapX,
  minimapY,
  minimapWidth,
  minimapHeight,
  padding = MINIMAP_PADDING_PX,
  contentWidth,
  contentHeight,
  scale,
}: {
  minimapX: number
  minimapY: number
  minimapWidth: number
  minimapHeight: number
  padding?: number
  contentWidth: number
  contentHeight: number
  scale: number
}): { panX: number; panY: number } | null => {
  if (
    !Number.isFinite(minimapX) ||
    !Number.isFinite(minimapY) ||
    !Number.isFinite(minimapWidth) ||
    !Number.isFinite(minimapHeight) ||
    !Number.isFinite(contentWidth) ||
    !Number.isFinite(contentHeight) ||
    !Number.isFinite(scale) ||
    minimapWidth <= 0 ||
    minimapHeight <= 0 ||
    contentWidth <= 0 ||
    contentHeight <= 0 ||
    scale <= 0
  ) {
    return null
  }

  const availW = Math.max(16, minimapWidth - padding * 2)
  const availH = Math.max(16, minimapHeight - padding * 2)
  const minimapScale = Math.min(availW / contentWidth, availH / contentHeight)
  const targetContentX = (minimapX - minimapWidth * 0.5) / minimapScale
  const targetContentY = (minimapY - minimapHeight * 0.5) / minimapScale

  return {
    panX: Math.round(-targetContentX * scale * 100) / 100 || 0,
    panY: Math.round(-targetContentY * scale * 100) / 100 || 0,
  }
}

export const createDiagramMinimap = ({
  sanitizedSvg,
  baseWidth,
  baseHeight,
  stage,
  overlayT,
  initialVisible = true,
  getScale,
  onNavigate,
  onFit,
}: {
  sanitizedSvg: string
  baseWidth: number
  baseHeight: number
  stage: HTMLElement
  overlayT: OverlayTranslations
  initialVisible?: boolean
  getScale: () => number
  onNavigate: (panX: number, panY: number) => void
  onFit?: () => void
}) => {
  const container = document.createElement("div")
  container.className = "aq-mermaid-minimap"
  container.setAttribute("data-aq-mermaid-hud", "true")
  container.setAttribute("role", "region")
  container.setAttribute("aria-label", overlayT.mermaidMinimapAria)

  const canvas = document.createElement("div")
  canvas.className = "aq-mermaid-minimap-canvas"
  canvas.setAttribute("title", overlayT.mermaidMinimapHint)

  const standalone = prepareStandaloneMermaidSvg(sanitizedSvg)
  if (standalone) {
    const img = document.createElement("img")
    img.className = "aq-mermaid-minimap-img"
    img.alt = ""
    img.setAttribute("aria-hidden", "true")
    img.setAttribute("draggable", "false")
    img.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(standalone)}`
    canvas.appendChild(img)
  }

  const viewportBox = document.createElement("div")
  viewportBox.className = "aq-mermaid-minimap-viewport"
  viewportBox.setAttribute("aria-hidden", "true")
  canvas.appendChild(viewportBox)
  container.appendChild(canvas)

  let visible = initialVisible
  let activePointerId: number | null = null
  let lastState: MermaidPanZoomState = { scale: 1, panX: 0, panY: 0 }

  const resolveCanvasSize = (): [number, number] => {
    const rect = canvas.getBoundingClientRect?.()
    if (rect && rect.width > 0 && rect.height > 0) {
      return [rect.width, rect.height]
    }
    return [MINIMAP_DEFAULT_WIDTH_PX, MINIMAP_DEFAULT_HEIGHT_PX]
  }

  const resolveContentSize = (): [number, number] => [
    baseWidth > 0 ? baseWidth : 800,
    baseHeight > 0 ? baseHeight : 480,
  ]

  const update = (state: MermaidPanZoomState) => {
    lastState = state
    if (!visible) return
    const stageRect = stage.getBoundingClientRect?.()
    if (!stageRect || stageRect.width <= 0 || stageRect.height <= 0) return
    const [minimapWidth, minimapHeight] = resolveCanvasSize()
    const [contentWidth, contentHeight] = resolveContentSize()
    const proj = computeMinimapProjection({
      minimapWidth,
      minimapHeight,
      stageWidth: stageRect.width,
      stageHeight: stageRect.height,
      contentWidth,
      contentHeight,
      state,
    })
    if (!proj) return
    viewportBox.style.left = `${proj.left}px`
    viewportBox.style.top = `${proj.top}px`
    viewportBox.style.width = `${proj.width}px`
    viewportBox.style.height = `${proj.height}px`
  }

  const navigateFromClientPoint = (clientX: number, clientY: number) => {
    const rect = canvas.getBoundingClientRect?.()
    const minimapWidth = rect && rect.width > 0 ? rect.width : MINIMAP_DEFAULT_WIDTH_PX
    const minimapHeight = rect && rect.height > 0 ? rect.height : MINIMAP_DEFAULT_HEIGHT_PX
    const minimapX = rect ? clientX - rect.left : clientX
    const minimapY = rect ? clientY - rect.top : clientY
    const [contentWidth, contentHeight] = resolveContentSize()
    const target = minimapPointToPan({
      minimapX,
      minimapY,
      minimapWidth,
      minimapHeight,
      contentWidth,
      contentHeight,
      scale: getScale(),
    })
    if (target) {
      onNavigate(target.panX, target.panY)
    }
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (typeof event.button === "number" && event.button !== 0) return
    event.preventDefault?.()
    event.stopPropagation?.()
    if (
      typeof document !== "undefined" &&
      typeof HTMLElement !== "undefined" &&
      document.activeElement instanceof HTMLElement &&
      document.activeElement !== canvas
    ) {
      document.activeElement.blur?.()
    }
    activePointerId = event.pointerId
    canvas.setAttribute?.("data-scrubbing", "true")
    try {
      canvas.setPointerCapture?.(event.pointerId)
    } catch {
      // Ignore synthetic events in unit tests or detached targets.
    }
    navigateFromClientPoint(event.clientX, event.clientY)
  }

  const handlePointerMove = (event: PointerEvent) => {
    if (activePointerId === null || event.pointerId !== activePointerId) return
    event.preventDefault?.()
    event.stopPropagation?.()
    navigateFromClientPoint(event.clientX, event.clientY)
  }

  const handlePointerEnd = (event: PointerEvent) => {
    if (activePointerId === null || event.pointerId !== activePointerId) return
    const pid = activePointerId
    activePointerId = null
    canvas.removeAttribute?.("data-scrubbing")
    try {
      canvas.releasePointerCapture?.(pid)
    } catch {
      // Ignore if pointer capture was already released.
    }
  }

  const handleDoubleClick = (event: MouseEvent) => {
    event.preventDefault?.()
    event.stopPropagation?.()
    onFit?.()
  }

  const setVisible = (nextVisible: boolean) => {
    visible = nextVisible
    container.hidden = !nextVisible
    if (nextVisible) {
      update(lastState)
    }
  }

  setVisible(initialVisible)
  canvas.addEventListener?.("pointerdown", handlePointerDown)
  canvas.addEventListener?.("pointermove", handlePointerMove)
  canvas.addEventListener?.("pointerup", handlePointerEnd)
  canvas.addEventListener?.("pointercancel", handlePointerEnd)
  canvas.addEventListener?.("lostpointercapture", handlePointerEnd)
  canvas.addEventListener?.("dblclick", handleDoubleClick)

  return {
    element: container,
    update,
    setVisible,
    isVisible: () => visible,
    destroy: () => {
      activePointerId = null
      canvas.removeAttribute?.("data-scrubbing")
      canvas.removeEventListener?.("pointerdown", handlePointerDown)
      canvas.removeEventListener?.("pointermove", handlePointerMove)
      canvas.removeEventListener?.("pointerup", handlePointerEnd)
      canvas.removeEventListener?.("pointercancel", handlePointerEnd)
      canvas.removeEventListener?.("lostpointercapture", handlePointerEnd)
      canvas.removeEventListener?.("dblclick", handleDoubleClick)
    },
  }
}
