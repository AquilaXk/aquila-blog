/**
 * Interactive pan-zoom engine and toolbar roving focus utility for Mermaid diagrams.
 *
 * Asset license:
 * - lucide-icons/lucide (ISC License, Copyright (c) Lucide Contributors)
 */
import {
  MERMAID_ICON_CHECK,
  MERMAID_ICON_CLOSE,
  MERMAID_ICON_COPY,
  MERMAID_ICON_DOWNLOAD,
  MERMAID_ICON_EXPAND,
  MERMAID_ICON_ZOOM_IN,
  MERMAID_ICON_ZOOM_OUT,
} from "src/libs/markdown/mermaidIcons"

export {
  MERMAID_ICON_CHECK,
  MERMAID_ICON_CLOSE,
  MERMAID_ICON_COPY,
  MERMAID_ICON_DOWNLOAD,
  MERMAID_ICON_EXPAND,
  MERMAID_ICON_ZOOM_IN,
  MERMAID_ICON_ZOOM_OUT,
}

// 임의·조정 가능 값: 다이어그램 뷰어 최소·최대 확대 배율(실측 근거 없음)
export const MIN_MERMAID_ZOOM = 0.25
export const MAX_MERMAID_ZOOM = 5

export type MermaidPanZoomState = {
  scale: number
  panX: number
  panY: number
}

export const clampMermaidZoom = (
  value: number,
  minScale = MIN_MERMAID_ZOOM,
  maxScale = MAX_MERMAID_ZOOM
): number => {
  if (!Number.isFinite(value)) return 1
  return Math.max(minScale, Math.min(maxScale, Math.round(value * 100) / 100))
}

export const computeFitScale = ({
  stageWidth,
  stageHeight,
  contentWidth,
  contentHeight,
  padding = 56,
  minScale = MIN_MERMAID_ZOOM,
  maxInitialScale = 1.25,
}: {
  stageWidth: number
  stageHeight: number
  contentWidth: number
  contentHeight: number
  padding?: number
  minScale?: number
  maxInitialScale?: number
}): number => {
  if (
    !Number.isFinite(stageWidth) ||
    !Number.isFinite(stageHeight) ||
    !Number.isFinite(contentWidth) ||
    !Number.isFinite(contentHeight) ||
    stageWidth <= 0 ||
    stageHeight <= 0 ||
    contentWidth <= 0 ||
    contentHeight <= 0
  ) {
    return 1
  }
  const availW = Math.max(120, stageWidth - padding * 2)
  const availH = Math.max(120, stageHeight - padding * 2)
  const raw = Math.min(availW / contentWidth, availH / contentHeight, maxInitialScale)
  return clampMermaidZoom(raw, minScale, maxInitialScale)
}

export const computeFocalPanZoom = (
  current: MermaidPanZoomState,
  nextRawScale: number,
  focalOffsetX = 0,
  focalOffsetY = 0,
  minScale = MIN_MERMAID_ZOOM,
  maxScale = MAX_MERMAID_ZOOM
): MermaidPanZoomState => {
  const nextScale = clampMermaidZoom(nextRawScale, minScale, maxScale)
  if (nextScale === current.scale) return current
  const ratio = nextScale / current.scale
  return {
    scale: nextScale,
    panX: Math.round((focalOffsetX - (focalOffsetX - current.panX) * ratio) * 100) / 100,
    panY: Math.round((focalOffsetY - (focalOffsetY - current.panY) * ratio) * 100) / 100,
  }
}

export {
  installToolbarRovingFocus,
  syncToolbarRovingFocus,
} from "src/libs/markdown/mermaidToolbarFocus"

const isEventInsideStageHud = (event: Event): boolean => {
  const target = event.target
  if (!target || typeof Element === "undefined" || !(target instanceof Element)) return false
  return Boolean(target.closest('[data-aq-mermaid-hud="true"], button, a'))
}

const isEditableElement = (el: Element | null): boolean => {
  if (!el) return false
  const tag = el.tagName
  if (tag === "INPUT" || tag === "TEXTAREA" || tag === "SELECT") return true
  return el.getAttribute?.("contenteditable") === "true"
}

const isInteractiveControlElement = (el: Element | null): boolean => {
  if (!el) return false
  const tag = el.tagName
  if (tag === "BUTTON" || tag === "A") return true
  const role = el.getAttribute?.("role")
  return role === "button" || role === "tab" || role === "menuitem"
}

const matchesFocusVisible = (el: Element): boolean => {
  try {
    return typeof el.matches === "function" && el.matches(":focus-visible")
  } catch {
    return false
  }
}

export const attachInteractiveDiagramPanZoom = ({
  stage,
  canvas,
  initialState,
  minScale = MIN_MERMAID_ZOOM,
  getMinScale,
  maxScale = MAX_MERMAID_ZOOM,
  computeFitState,
  onTransformChange,
  onInteraction,
  enableSpacePan = true,
  spacePanTarget,
  spacePanRequireHover = false,
  isSpacePanEnabled,
  wheelRequiresModifier = false,
  enableDoubleClick = true,
  dragThresholdPx = 0,
  idleCursor = "grab",
}: {
  stage: HTMLElement
  canvas: HTMLElement | SVGElement
  initialState?: MermaidPanZoomState
  minScale?: number
  getMinScale?: () => number
  maxScale?: number
  computeFitState?: () => MermaidPanZoomState
  onTransformChange?: (state: MermaidPanZoomState) => void
  onInteraction?: () => void
  enableSpacePan?: boolean
  spacePanTarget?: Document | HTMLElement | null
  spacePanRequireHover?: boolean
  isSpacePanEnabled?: () => boolean
  wheelRequiresModifier?: boolean
  enableDoubleClick?: boolean
  dragThresholdPx?: number
  idleCursor?: string
}) => {
  const resolveMinScale = (): number => {
    const dynamicMin = getMinScale ? getMinScale() : minScale
    return Number.isFinite(dynamicMin) && dynamicMin > 0 ? Math.min(minScale, dynamicMin) : minScale
  }

  let state: MermaidPanZoomState = initialState
    ? {
        scale: clampMermaidZoom(initialState.scale, resolveMinScale(), maxScale),
        panX: initialState.panX,
        panY: initialState.panY,
      }
    : { scale: 1, panX: 0, panY: 0 }

  const activePointers = new Map<
    number,
    { x: number; y: number; startX: number; startY: number }
  >()
  let lastPinchDistance = 0
  let lastPinchMidX = 0
  let lastPinchMidY = 0
  let spacePanActive = false
  let pointerOverStage = false
  let dragCommitted = false
  let didMoveDuringDrag = false
  let lastDragEndTimestamp = 0

  const resolveBaselineState = (): MermaidPanZoomState =>
    computeFitState ? computeFitState() : { scale: 1, panX: 0, panY: 0 }

  const syncStageCursor = () => {
    const isActivelyPanning = activePointers.size > 0 && (dragCommitted || dragThresholdPx <= 0)
    if (isActivelyPanning) {
      stage.style.cursor = "grabbing"
      stage.setAttribute?.("data-panning", "true")
    } else {
      stage.removeAttribute?.("data-panning")
      stage.style.cursor = spacePanActive ? "grab" : idleCursor
    }
    if (spacePanActive) {
      stage.setAttribute?.("data-space-pan", "true")
    } else {
      stage.removeAttribute?.("data-space-pan")
    }
  }

  const applyTransform = (nextState: MermaidPanZoomState, animate = false) => {
    const effectiveMin = resolveMinScale()
    state = {
      scale: clampMermaidZoom(nextState.scale, effectiveMin, maxScale),
      panX: Math.round(nextState.panX * 100) / 100,
      panY: Math.round(nextState.panY * 100) / 100,
    }
    canvas.style.transition = animate ? "transform 0.16s cubic-bezier(0.2, 0, 0.2, 1)" : "none"
    canvas.style.transformOrigin = "center center"
    canvas.style.transform = `translate3d(${state.panX}px, ${state.panY}px, 0) scale(${state.scale})`
    syncStageCursor()
    onTransformChange?.(state)
  }

  const resolveStageFocalOffset = (clientX: number, clientY: number): [number, number] => {
    const rect = stage.getBoundingClientRect?.()
    if (!rect || rect.width <= 0 || rect.height <= 0) return [0, 0]
    return [clientX - (rect.left + rect.width * 0.5), clientY - (rect.top + rect.height * 0.5)]
  }

  const handlePointerEnter = () => {
    pointerOverStage = true
  }

  const handlePointerLeave = () => {
    pointerOverStage = false
  }

  const handlePointerDown = (event: PointerEvent) => {
    if (isEventInsideStageHud(event)) return
    const btn = typeof event.button === "number" ? event.button : 0
    if (btn !== 0 && btn !== 1) return
    if (activePointers.size >= 2) return
    if (dragThresholdPx <= 0 || spacePanActive || btn === 1) {
      event.preventDefault?.()
      if (
        typeof document !== "undefined" &&
        typeof HTMLElement !== "undefined" &&
        document.activeElement instanceof HTMLElement &&
        isInteractiveControlElement(document.activeElement)
      ) {
        document.activeElement.blur?.()
      }
    }
    onInteraction?.()
    activePointers.set(event.pointerId, {
      x: event.clientX,
      y: event.clientY,
      startX: event.clientX,
      startY: event.clientY,
    })
    dragCommitted = dragThresholdPx <= 0 || spacePanActive || btn === 1
    if (activePointers.size === 1) {
      didMoveDuringDrag = false
    }
    if (dragCommitted) {
      try {
        stage.setPointerCapture?.(event.pointerId)
      } catch {
        // Ignore synthetic pointer events or detached targets.
      }
    }
    syncStageCursor()

    if (activePointers.size === 2) {
      dragCommitted = true
      didMoveDuringDrag = true
      const [p1, p2] = Array.from(activePointers.values())
      lastPinchDistance = Math.hypot(p2.x - p1.x, p2.y - p1.y)
      lastPinchMidX = (p1.x + p2.x) * 0.5
      lastPinchMidY = (p1.y + p2.y) * 0.5
      syncStageCursor()
    }
  }

  const handlePointerMove = (event: PointerEvent) => {
    const prevPoint = activePointers.get(event.pointerId)
    if (!prevPoint) return

    if (activePointers.size === 1) {
      if (!dragCommitted) {
        const moved = Math.hypot(event.clientX - prevPoint.startX, event.clientY - prevPoint.startY)
        if (moved < dragThresholdPx) return
        dragCommitted = true
        didMoveDuringDrag = true
        try {
          stage.setPointerCapture?.(event.pointerId)
        } catch {
          // Ignore synthetic pointer events or detached targets.
        }
      }
      const dx = event.clientX - prevPoint.x
      const dy = event.clientY - prevPoint.y
      if (dx !== 0 || dy !== 0) {
        didMoveDuringDrag = true
      }
      prevPoint.x = event.clientX
      prevPoint.y = event.clientY
      applyTransform({ scale: state.scale, panX: state.panX + dx, panY: state.panY + dy }, false)
      return
    }

    prevPoint.x = event.clientX
    prevPoint.y = event.clientY
    const [p1, p2] = Array.from(activePointers.values())
    const nextDist = Math.hypot(p2.x - p1.x, p2.y - p1.y)
    const nextMidX = (p1.x + p2.x) * 0.5
    const nextMidY = (p1.y + p2.y) * 0.5
    if (lastPinchDistance > 0 && nextDist > 0) {
      const [focalX, focalY] = resolveStageFocalOffset(nextMidX, nextMidY)
      const zoomed = computeFocalPanZoom(
        state,
        state.scale * (nextDist / lastPinchDistance),
        focalX,
        focalY,
        resolveMinScale(),
        maxScale
      )
      applyTransform(
        {
          scale: zoomed.scale,
          panX: zoomed.panX + (nextMidX - lastPinchMidX),
          panY: zoomed.panY + (nextMidY - lastPinchMidY),
        },
        false
      )
    }
    lastPinchDistance = nextDist
    lastPinchMidX = nextMidX
    lastPinchMidY = nextMidY
  }

  const handlePointerEnd = (event: PointerEvent) => {
    if (!activePointers.has(event.pointerId)) return
    const prevPoint = activePointers.get(event.pointerId)
    const moved = prevPoint
      ? Math.hypot(prevPoint.x - prevPoint.startX, prevPoint.y - prevPoint.startY)
      : 0
    if (dragCommitted && (didMoveDuringDrag || moved >= dragThresholdPx || spacePanActive)) {
      lastDragEndTimestamp = Date.now()
    }
    activePointers.delete(event.pointerId)
    try {
      stage.releasePointerCapture?.(event.pointerId)
    } catch {
      // Ignore if pointer capture was already released.
    }
    lastPinchDistance = 0
    if (activePointers.size === 0) {
      dragCommitted = false
      didMoveDuringDrag = false
    }
    syncStageCursor()
  }

  const handleWheel = (event: WheelEvent) => {
    if (isEventInsideStageHud(event)) return
    if (wheelRequiresModifier && !event.ctrlKey && !event.metaKey) return
    event.preventDefault?.()
    onInteraction?.()
    // Normalize line/page wheel modes to pixels (standard DOM WheelEvent deltaMode)
    const modeMultiplier = event.deltaMode === 1 ? 16 : event.deltaMode === 2 ? 240 : 1
    const deltaY = (event.deltaY ?? 0) * modeMultiplier
    const stepFactor = event.ctrlKey ? 0.0085 : 0.0022
    const nextScale = state.scale * Math.exp(-deltaY * stepFactor)
    const [focalX, focalY] = resolveStageFocalOffset(event.clientX ?? 0, event.clientY ?? 0)
    applyTransform(
      computeFocalPanZoom(state, nextScale, focalX, focalY, resolveMinScale(), maxScale),
      false
    )
  }

  const handleDoubleClick = (event: MouseEvent) => {
    if (!enableDoubleClick || isEventInsideStageHud(event)) return
    event.preventDefault?.()
    onInteraction?.()
    const baseline = resolveBaselineState()
    const effectiveMin = resolveMinScale()
    const isNearBaseline =
      Math.abs(state.scale - baseline.scale) <= 0.06 &&
      Math.abs(state.panX - baseline.panX) <= 4 &&
      Math.abs(state.panY - baseline.panY) <= 4
    if (!isNearBaseline) {
      applyTransform(baseline, true)
      return
    }
    const targetScale = clampMermaidZoom(Math.max(2, baseline.scale * 2), effectiveMin, maxScale)
    const [focalX, focalY] = resolveStageFocalOffset(event.clientX ?? 0, event.clientY ?? 0)
    applyTransform(
      computeFocalPanZoom(state, targetScale, focalX, focalY, effectiveMin, maxScale),
      true
    )
  }

  const isSpaceEvent = (event: KeyboardEvent): boolean =>
    event.code === "Space" || event.key === " "

  const handleSpaceKeyDown = (event: KeyboardEvent) => {
    if (!enableSpacePan || !isSpaceEvent(event)) return
    if (event.metaKey || event.ctrlKey || event.altKey) return
    if (spacePanRequireHover && !pointerOverStage) return
    if (isSpacePanEnabled && !isSpacePanEnabled()) return
    const activeEl =
      typeof document !== "undefined" &&
      typeof Element !== "undefined" &&
      document.activeElement instanceof Element
        ? document.activeElement
        : null
    if (isEditableElement(activeEl)) return
    if (
      activeEl &&
      isInteractiveControlElement(activeEl) &&
      (!pointerOverStage || matchesFocusVisible(activeEl))
    ) {
      return
    }
    event.preventDefault?.()
    if (!spacePanActive) {
      spacePanActive = true
      onInteraction?.()
      syncStageCursor()
    }
  }

  const clearSpacePan = () => {
    if (!spacePanActive) return
    spacePanActive = false
    syncStageCursor()
  }

  const handleSpaceKeyUp = (event: KeyboardEvent) => {
    if (!isSpaceEvent(event)) return
    clearSpacePan()
  }

  const resolvedSpaceTarget =
    enableSpacePan ? (spacePanTarget ?? (typeof document !== "undefined" ? document : null)) : null

  applyTransform(state, false)
  stage.addEventListener?.("pointerenter", handlePointerEnter)
  stage.addEventListener?.("pointerleave", handlePointerLeave)
  stage.addEventListener?.("pointerdown", handlePointerDown)
  stage.addEventListener?.("pointermove", handlePointerMove)
  stage.addEventListener?.("pointerup", handlePointerEnd)
  stage.addEventListener?.("pointercancel", handlePointerEnd)
  stage.addEventListener?.("lostpointercapture", handlePointerEnd)
  stage.addEventListener?.("wheel", handleWheel, { passive: false })
  stage.addEventListener?.("dblclick", handleDoubleClick)
  resolvedSpaceTarget?.addEventListener?.("keydown", handleSpaceKeyDown as EventListener)
  resolvedSpaceTarget?.addEventListener?.("keyup", handleSpaceKeyUp as EventListener)
  if (typeof window !== "undefined") {
    window.addEventListener?.("blur", clearSpacePan)
  }

  return {
    getState: () => state,
    isSpacePanActive: () => spacePanActive,
    clearSpacePan,
    wasRecentlyDragged: () => Date.now() - lastDragEndTimestamp < 250,
    zoomBy: (delta: number) => {
      onInteraction?.()
      applyTransform(
        computeFocalPanZoom(state, state.scale + delta, 0, 0, resolveMinScale(), maxScale),
        true
      )
    },
    zoomByFactor: (factor: number, focalOffsetX = 0, focalOffsetY = 0, animate = true) => {
      if (!Number.isFinite(factor) || factor <= 0) return
      onInteraction?.()
      applyTransform(
        computeFocalPanZoom(
          state,
          state.scale * factor,
          focalOffsetX,
          focalOffsetY,
          resolveMinScale(),
          maxScale
        ),
        animate
      )
    },
    panBy: (dx: number, dy: number, animate = true) => {
      onInteraction?.()
      applyTransform({ scale: state.scale, panX: state.panX + dx, panY: state.panY + dy }, animate)
    },
    setPan: (panX: number, panY: number, animate = false) => {
      onInteraction?.()
      applyTransform({ scale: state.scale, panX, panY }, animate)
    },
    setScale: (nextScale: number, animate = true) => {
      onInteraction?.()
      applyTransform(
        { scale: clampMermaidZoom(nextScale, resolveMinScale(), maxScale), panX: 0, panY: 0 },
        animate
      )
    },
    fit: (animate = true) => {
      applyTransform(resolveBaselineState(), animate)
    },
    reset: () => {
      applyTransform({ scale: 1, panX: 0, panY: 0 }, true)
    },
    destroy: () => {
      activePointers.clear()
      spacePanActive = false
      dragCommitted = false
      stage.removeAttribute?.("data-panning")
      stage.removeAttribute?.("data-space-pan")
      stage.removeEventListener?.("pointerenter", handlePointerEnter)
      stage.removeEventListener?.("pointerleave", handlePointerLeave)
      stage.removeEventListener?.("pointerdown", handlePointerDown)
      stage.removeEventListener?.("pointermove", handlePointerMove)
      stage.removeEventListener?.("pointerup", handlePointerEnd)
      stage.removeEventListener?.("pointercancel", handlePointerEnd)
      stage.removeEventListener?.("lostpointercapture", handlePointerEnd)
      stage.removeEventListener?.("wheel", handleWheel)
      stage.removeEventListener?.("dblclick", handleDoubleClick)
      resolvedSpaceTarget?.removeEventListener?.("keydown", handleSpaceKeyDown as EventListener)
      resolvedSpaceTarget?.removeEventListener?.("keyup", handleSpaceKeyUp as EventListener)
      if (typeof window !== "undefined") {
        window.removeEventListener?.("blur", clearSpacePan)
      }
    },
  }
}
