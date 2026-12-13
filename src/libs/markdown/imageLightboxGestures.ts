import { LUCIDE_ROTATE_CCW_SVG } from "./mermaidRuntimeOverlay"

// 임의·조정 가능 값: 더블탭 인식 지연 및 최대 이동 거리(px).
const DOUBLE_TAP_DELAY_MS = 300
const DOUBLE_TAP_MAX_DISTANCE_PX = 24

export type ImageLightboxGestureController = {
  getZoomLevel: () => number
  consumeSuppressClick: () => boolean
  zoomIn: () => void
  zoomOut: () => void
  zoomReset: () => void
  dispose: () => void
}

export const attachImageLightboxGestures = ({
  stage,
  stageImg,
  setZoomResetVisual,
}: {
  stage: HTMLElement
  stageImg: HTMLImageElement
  setZoomResetVisual: (iconSvg: string, textLabel?: string) => void
}): ImageLightboxGestureController => {
  let zoomLevel = 1
  let panX = 0
  let panY = 0
  let dragging = false
  let movedDuringPointer = false
  let activePointerId: number | null = null
  let dragStartX = 0
  let dragStartY = 0
  let panStartX = 0
  let panStartY = 0

  // 2-포인터 핀치 줌 & 더블탭 제스처 상태
  const activePointers = new Map<number, { clientX: number; clientY: number }>()
  let initialPinchDistance = 0
  let initialPinchZoom = 1
  let lastTapTimestamp = 0
  let lastTapX = 0
  let lastTapY = 0
  let doubleTapTriggered = false

  const clampPanOffsets = (nextX: number, nextY: number, scale: number) => {
    if (scale <= 1) return { x: 0, y: 0 }
    const stageRect = stage.getBoundingClientRect()
    const baseWidth = stageImg.offsetWidth || stageRect.width
    const baseHeight = stageImg.offsetHeight || stageRect.height
    const maxPanX = Math.max(0, (baseWidth * scale - stageRect.width) / 2 + 48)
    const maxPanY = Math.max(0, (baseHeight * scale - stageRect.height) / 2 + 48)
    return {
      x: Math.max(-maxPanX, Math.min(maxPanX, nextX)),
      y: Math.max(-maxPanY, Math.min(maxPanY, nextY)),
    }
  }

  const syncImageTransform = () => {
    stageImg.style.transformOrigin = "center center"
    stageImg.style.transform = `translate3d(${Math.round(panX)}px, ${Math.round(panY)}px, 0) scale(${zoomLevel})`
    stage.style.cursor = zoomLevel > 1 ? (dragging ? "grabbing" : "grab") : ""
    stageImg.style.cursor = zoomLevel > 1 ? (dragging ? "grabbing" : "grab") : "zoom-out"
  }

  const applyZoom = (nextZoom: number) => {
    zoomLevel = Math.max(0.5, Math.min(3, Math.round(nextZoom * 100) / 100))
    setZoomResetVisual(LUCIDE_ROTATE_CCW_SVG, `${Math.round(zoomLevel * 100)}%`)
    const clamped = clampPanOffsets(panX, panY, zoomLevel)
    panX = clamped.x
    panY = clamped.y
    syncImageTransform()
  }

  const handlePointerDown = (event: PointerEvent) => {
    activePointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY })

    if (activePointers.size === 2) {
      const pointers = Array.from(activePointers.values())
      const p1 = pointers[0]!
      const p2 = pointers[1]!
      initialPinchDistance = Math.hypot(p1.clientX - p2.clientX, p1.clientY - p2.clientY)
      initialPinchZoom = zoomLevel
      dragging = false
      stageImg.style.transition = "none"
      return
    }

    if (zoomLevel <= 1) return
    if (typeof event.button === "number" && event.button !== 0) return
    event.preventDefault?.()
    dragging = true
    movedDuringPointer = false
    activePointerId = event.pointerId
    dragStartX = event.clientX
    dragStartY = event.clientY
    panStartX = panX
    panStartY = panY
    stageImg.style.transition = "none"
    syncImageTransform()
    stage.setPointerCapture?.(event.pointerId)
  }

  const handlePointerMove = (event: PointerEvent) => {
    if (!activePointers.has(event.pointerId)) return
    activePointers.set(event.pointerId, { clientX: event.clientX, clientY: event.clientY })

    if (activePointers.size === 2 && initialPinchDistance > 0) {
      const pointers = Array.from(activePointers.values())
      const p1 = pointers[0]!
      const p2 = pointers[1]!
      const currentDistance = Math.hypot(p1.clientX - p2.clientX, p1.clientY - p2.clientY)
      if (Math.abs(currentDistance - initialPinchDistance) > 4) {
        movedDuringPointer = true
      }
      applyZoom(initialPinchZoom * (currentDistance / initialPinchDistance))
      return
    }

    if (!dragging) return
    if (activePointerId !== null && event.pointerId !== activePointerId) return
    const deltaX = event.clientX - dragStartX
    const deltaY = event.clientY - dragStartY
    if (Math.abs(deltaX) > 3 || Math.abs(deltaY) > 3) {
      movedDuringPointer = true
    }
    const clamped = clampPanOffsets(panStartX + deltaX, panStartY + deltaY, zoomLevel)
    panX = clamped.x
    panY = clamped.y
    syncImageTransform()
  }

  const handlePointerUpOrCancel = (event: PointerEvent) => {
    activePointers.delete(event.pointerId)

    if (activePointers.size === 1) {
      initialPinchDistance = 0
      const remainingPointer = Array.from(activePointers.entries())[0]!
      activePointerId = remainingPointer[0]
      dragStartX = remainingPointer[1].clientX
      dragStartY = remainingPointer[1].clientY
      panStartX = panX
      panStartY = panY
      dragging = zoomLevel > 1
      return
    }

    if (activePointers.size === 0) {
      initialPinchDistance = 0
      if (dragging) {
        dragging = false
        if (activePointerId !== null) {
          stage.releasePointerCapture?.(activePointerId)
          activePointerId = null
        }
        stageImg.style.transition = "transform 0.18s cubic-bezier(0.2, 0, 0.2, 1)"
        syncImageTransform()
      }

      if (!movedDuringPointer && (event.button === 0 || typeof event.button !== "number")) {
        const now = Date.now()
        const timeDiff = now - lastTapTimestamp
        const distDiff = Math.hypot(event.clientX - lastTapX, event.clientY - lastTapY)
        if (timeDiff < DOUBLE_TAP_DELAY_MS && distDiff < DOUBLE_TAP_MAX_DISTANCE_PX) {
          doubleTapTriggered = true
          lastTapTimestamp = 0
          applyZoom(zoomLevel < 1.2 ? 2 : 1)
        } else {
          lastTapTimestamp = now
          lastTapX = event.clientX
          lastTapY = event.clientY
        }
      }
    }
  }

  const handleDoubleClick = (event: MouseEvent) => {
    event.preventDefault()
    doubleTapTriggered = true
    applyZoom(zoomLevel < 1.2 ? 2 : 1)
  }

  stage.addEventListener("pointerdown", handlePointerDown)
  stage.addEventListener("pointermove", handlePointerMove)
  stage.addEventListener("pointerup", handlePointerUpOrCancel)
  stage.addEventListener("pointercancel", handlePointerUpOrCancel)
  stage.addEventListener("dblclick", handleDoubleClick)

  return {
    getZoomLevel: () => zoomLevel,
    consumeSuppressClick: () => {
      if (doubleTapTriggered) {
        doubleTapTriggered = false
        return true
      }
      if (movedDuringPointer) {
        movedDuringPointer = false
        return true
      }
      return false
    },
    zoomIn: () => applyZoom(zoomLevel + 0.25),
    zoomOut: () => applyZoom(zoomLevel - 0.25),
    zoomReset: () => applyZoom(1),
    dispose: () => {
      stage.removeEventListener("pointerdown", handlePointerDown)
      stage.removeEventListener("pointermove", handlePointerMove)
      stage.removeEventListener("pointerup", handlePointerUpOrCancel)
      stage.removeEventListener("pointercancel", handlePointerUpOrCancel)
      stage.removeEventListener("dblclick", handleDoubleClick)
    },
  }
}
