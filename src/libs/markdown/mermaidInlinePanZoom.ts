/**
 * Inline Mermaid card direct zoom & pan controller and HUD builders.
 * Shared across SSG prerendered diagrams (`useMermaidEffect.ts`) and client-rendered
 * diagrams (`mermaidRuntimeGeometry.ts`) while keeping `.aq-mermaid-stage > svg` intact.
 *
 * Asset license:
 * - lucide-icons/lucide (ISC License, Copyright (c) Lucide Contributors)
 */
import {
  LUCIDE_CHEVRON_DOWN_SVG,
  LUCIDE_CHEVRON_LEFT_SVG,
  LUCIDE_CHEVRON_RIGHT_SVG,
  LUCIDE_CHEVRON_UP_SVG,
  LUCIDE_LOCATE_SVG,
  LUCIDE_ROTATE_CCW_SVG,
  MERMAID_ICON_ZOOM_IN,
  MERMAID_ICON_ZOOM_OUT,
} from "src/libs/markdown/mermaidIcons"
import {
  attachInteractiveDiagramPanZoom,
  installToolbarRovingFocus,
  syncToolbarRovingFocus,
  type MermaidPanZoomState,
} from "src/libs/markdown/mermaidPanZoom"
import type { OverlayTranslations } from "src/libs/markdown/mermaidOverlayControls"

// 임의·조정 가능 값: 인라인 카드 직접 줌 범위, 단계 배율 및 방향 패드 1회 이동 거리(px)
export const INLINE_MERMAID_MIN_ZOOM = 0.5
export const INLINE_MERMAID_MAX_ZOOM = 4
const INLINE_ZOOM_STEP_FACTOR = 1.25
const INLINE_COMPASS_PAN_STEP_PX = 64
const INLINE_DRAG_THRESHOLD_PX = 5

type InlinePanZoomHandle = {
  wasRecentlyDragged: () => boolean
  reset: () => void
  getState: () => MermaidPanZoomState
  destroy: () => void
}

const inlineControllerMap = new WeakMap<HTMLElement, InlinePanZoomHandle>()

export const wasInlineMermaidRecentlyDragged = (diagram: HTMLElement | null): boolean => {
  if (!diagram) return false
  return inlineControllerMap.get(diagram)?.wasRecentlyDragged() ?? false
}

export type InlineMermaidHudIcons = {
  zoomOut: string
  zoomIn: string
  reset: string
  panUp: string
  panLeft: string
  panCenter: string
  panRight: string
  panDown: string
}

export const buildInlineMermaidHudHtml = (icons?: InlineMermaidHudIcons): string =>
  [
    `<div class="aq-mermaid-inline-zoom" data-aq-mermaid-hud="true" role="toolbar" aria-label="확대 및 축소 제어" focusgroup="toolbar wrap">`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-zoom-out" aria-label="다이어그램 축소" title="축소 (-)">${icons?.zoomOut ?? MERMAID_ICON_ZOOM_OUT}</button>`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-zoom-readout" aria-label="배율과 위치 초기화" title="초기화">100%</button>`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-zoom-in" aria-label="다이어그램 확대" title="확대 (+)">${icons?.zoomIn ?? MERMAID_ICON_ZOOM_IN}</button>`,
    `<span class="aq-mermaid-ctrl-sep" role="separator" aria-orientation="vertical" aria-hidden="true"></span>`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-reset" aria-label="배율과 위치 초기화" title="초기화">${icons?.reset ?? LUCIDE_ROTATE_CCW_SVG}</button>`,
    `</div>`,
    `<div class="aq-mermaid-inline-pan" data-aq-mermaid-hud="true" role="group" aria-label="다이어그램 방향 이동 제어">`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-pan-up" aria-label="위로 이동" title="위로 이동">${icons?.panUp ?? LUCIDE_CHEVRON_UP_SVG}</button>`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-pan-left" aria-label="왼쪽으로 이동" title="왼쪽으로 이동">${icons?.panLeft ?? LUCIDE_CHEVRON_LEFT_SVG}</button>`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-pan-center" aria-label="중앙 맞춤" title="중앙 맞춤">${icons?.panCenter ?? LUCIDE_LOCATE_SVG}</button>`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-pan-right" aria-label="오른쪽으로 이동" title="오른쪽으로 이동">${icons?.panRight ?? LUCIDE_CHEVRON_RIGHT_SVG}</button>`,
    `<button type="button" class="aq-mermaid-inline-btn aq-mermaid-inline-pan-down" aria-label="아래로 이동" title="아래로 이동">${icons?.panDown ?? LUCIDE_CHEVRON_DOWN_SVG}</button>`,
    `</div>`,
  ].join("")

const createInlineBtn = ({
  className,
  ariaLabel,
  title,
  iconSvg,
  text,
}: {
  className: string
  ariaLabel: string
  title: string
  iconSvg?: string
  text?: string
}): HTMLButtonElement => {
  const btn = document.createElement("button")
  btn.type = "button"
  btn.className = `aq-mermaid-inline-btn ${className}`
  btn.setAttribute?.("aria-label", ariaLabel)
  btn.setAttribute?.("title", title)
  if (iconSvg) {
    btn.innerHTML = iconSvg
  } else if (text) {
    btn.textContent = text
  }
  return btn
}

export const mountInlineMermaidHudDom = (
  block: HTMLElement,
  overlayT: OverlayTranslations
): void => {
  block.querySelectorAll?.(".aq-mermaid-inline-zoom").forEach((node) => node.remove())
  block.querySelectorAll?.(".aq-mermaid-inline-pan").forEach((node) => node.remove())

  const zoomBar = document.createElement("div")
  if (typeof zoomBar.appendChild !== "function") return
  zoomBar.className = "aq-mermaid-inline-zoom"
  zoomBar.setAttribute?.("data-aq-mermaid-hud", "true")
  zoomBar.setAttribute?.("role", "toolbar")
  zoomBar.setAttribute?.("aria-label", overlayT.mermaidZoomControlsAria)

  const sep = document.createElement("span")
  sep.className = "aq-mermaid-ctrl-sep"
  sep.setAttribute?.("role", "separator")
  sep.setAttribute?.("aria-orientation", "vertical")
  sep.setAttribute?.("aria-hidden", "true")

  zoomBar.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-zoom-out",
      ariaLabel: overlayT.mermaidZoomOutAria,
      title: overlayT.mermaidZoomOut,
      iconSvg: MERMAID_ICON_ZOOM_OUT,
    })
  )
  zoomBar.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-zoom-readout",
      ariaLabel: overlayT.mermaidResetAria,
      title: overlayT.mermaidReset,
      text: "100%",
    })
  )
  zoomBar.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-zoom-in",
      ariaLabel: overlayT.mermaidZoomInAria,
      title: overlayT.mermaidZoomIn,
      iconSvg: MERMAID_ICON_ZOOM_IN,
    })
  )
  zoomBar.appendChild(sep)
  zoomBar.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-reset",
      ariaLabel: overlayT.mermaidResetAria,
      title: overlayT.mermaidReset,
      iconSvg: LUCIDE_ROTATE_CCW_SVG,
    })
  )

  const panPad = document.createElement("div")
  panPad.className = "aq-mermaid-inline-pan"
  panPad.setAttribute?.("data-aq-mermaid-hud", "true")
  panPad.setAttribute?.("role", "group")
  panPad.setAttribute?.("aria-label", overlayT.mermaidPanControlsAria)

  panPad.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-pan-up",
      ariaLabel: overlayT.mermaidPanUp,
      title: overlayT.mermaidPanUp,
      iconSvg: LUCIDE_CHEVRON_UP_SVG,
    })
  )
  panPad.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-pan-left",
      ariaLabel: overlayT.mermaidPanLeft,
      title: overlayT.mermaidPanLeft,
      iconSvg: LUCIDE_CHEVRON_LEFT_SVG,
    })
  )
  panPad.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-pan-center",
      ariaLabel: overlayT.mermaidPanCenter,
      title: overlayT.mermaidPanCenter,
      iconSvg: LUCIDE_LOCATE_SVG,
    })
  )
  panPad.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-pan-right",
      ariaLabel: overlayT.mermaidPanRight,
      title: overlayT.mermaidPanRight,
      iconSvg: LUCIDE_CHEVRON_RIGHT_SVG,
    })
  )
  panPad.appendChild(
    createInlineBtn({
      className: "aq-mermaid-inline-pan-down",
      ariaLabel: overlayT.mermaidPanDown,
      title: overlayT.mermaidPanDown,
      iconSvg: LUCIDE_CHEVRON_DOWN_SVG,
    })
  )

  block.appendChild(zoomBar)
  block.appendChild(panPad)
}

export const syncInlineMermaidHudLabels = (
  diagram: HTMLElement,
  overlayT: OverlayTranslations
): void => {
  const zoomBar = diagram.querySelector?.<HTMLElement>(".aq-mermaid-inline-zoom")
  if (zoomBar) {
    zoomBar.setAttribute("aria-label", overlayT.mermaidZoomControlsAria)
    const setAttr = (sel: string, aria: string, title: string) => {
      const btn = zoomBar.querySelector<HTMLButtonElement>(sel)
      if (!btn) return
      btn.setAttribute("aria-label", aria)
      btn.setAttribute("title", title)
    }
    setAttr(".aq-mermaid-inline-zoom-out", overlayT.mermaidZoomOutAria, overlayT.mermaidZoomOut)
    setAttr(".aq-mermaid-inline-zoom-readout", overlayT.mermaidResetAria, overlayT.mermaidReset)
    setAttr(".aq-mermaid-inline-zoom-in", overlayT.mermaidZoomInAria, overlayT.mermaidZoomIn)
    setAttr(".aq-mermaid-inline-reset", overlayT.mermaidResetAria, overlayT.mermaidReset)
  }

  const panPad = diagram.querySelector?.<HTMLElement>(".aq-mermaid-inline-pan")
  if (panPad) {
    panPad.setAttribute("aria-label", overlayT.mermaidPanControlsAria)
    const setPanAttr = (sel: string, label: string) => {
      const btn = panPad.querySelector<HTMLButtonElement>(sel)
      if (!btn) return
      btn.setAttribute("aria-label", label)
      btn.setAttribute("title", label)
    }
    setPanAttr(".aq-mermaid-inline-pan-up", overlayT.mermaidPanUp)
    setPanAttr(".aq-mermaid-inline-pan-left", overlayT.mermaidPanLeft)
    setPanAttr(".aq-mermaid-inline-pan-center", overlayT.mermaidPanCenter)
    setPanAttr(".aq-mermaid-inline-pan-right", overlayT.mermaidPanRight)
    setPanAttr(".aq-mermaid-inline-pan-down", overlayT.mermaidPanDown)
  }
}

export const attachInlineMermaidPanZoom = (diagram: HTMLElement): (() => void) => {
  const prev = inlineControllerMap.get(diagram)
  prev?.destroy()

  const stage = diagram.querySelector?.<HTMLElement>(".aq-mermaid-stage")
  const svg =
    stage?.querySelector?.<SVGSVGElement>("svg") ?? diagram.querySelector?.<SVGSVGElement>("svg")
  if (!stage || !svg) return () => {}

  const zoomBar = diagram.querySelector?.<HTMLElement>(".aq-mermaid-inline-zoom")
  const panPad = diagram.querySelector?.<HTMLElement>(".aq-mermaid-inline-pan")
  const zoomOutBtn = zoomBar?.querySelector?.<HTMLButtonElement>(".aq-mermaid-inline-zoom-out")
  const zoomReadoutBtn = zoomBar?.querySelector?.<HTMLButtonElement>(
    ".aq-mermaid-inline-zoom-readout"
  )
  const zoomInBtn = zoomBar?.querySelector?.<HTMLButtonElement>(".aq-mermaid-inline-zoom-in")
  const resetBtn = zoomBar?.querySelector?.<HTMLButtonElement>(".aq-mermaid-inline-reset")

  const savedStageOverflowX = stage.style?.overflowX ?? ""
  const savedDiagramOverflowX = diagram.style?.overflowX ?? ""

  const syncInlineState = (state: MermaidPanZoomState) => {
    const pct = `${Math.round(state.scale * 100)}%`
    if (zoomReadoutBtn) {
      zoomReadoutBtn.textContent = pct
    }
    if (zoomOutBtn) {
      zoomOutBtn.disabled = state.scale <= INLINE_MERMAID_MIN_ZOOM + 0.001
    }
    if (zoomInBtn) {
      zoomInBtn.disabled = state.scale >= INLINE_MERMAID_MAX_ZOOM - 0.001
    }
    syncToolbarRovingFocus(zoomBar)
    const isTransformed =
      Math.abs(state.scale - 1) > 0.01 || Math.abs(state.panX) > 0.5 || Math.abs(state.panY) > 0.5
    if (isTransformed) {
      diagram.setAttribute?.("data-mermaid-inline-transformed", "true")
      if (stage.style) stage.style.overflowX = "hidden"
      if (diagram.style) diagram.style.overflowX = "hidden"
    } else {
      diagram.removeAttribute?.("data-mermaid-inline-transformed")
      if (stage.style) stage.style.overflowX = savedStageOverflowX
      if (diagram.style) diagram.style.overflowX = savedDiagramOverflowX
    }
  }

  const spaceTarget =
    typeof document !== "undefined" && typeof document.addEventListener === "function"
      ? document
      : diagram

  const panZoom = attachInteractiveDiagramPanZoom({
    stage,
    canvas: svg,
    minScale: INLINE_MERMAID_MIN_ZOOM,
    maxScale: INLINE_MERMAID_MAX_ZOOM,
    wheelRequiresModifier: true,
    enableDoubleClick: false,
    enableSpacePan: true,
    spacePanTarget: spaceTarget,
    spacePanRequireHover: true,
    isSpacePanEnabled: () =>
      typeof document === "undefined" || !document.querySelector?.('[data-aq-mermaid-overlay="true"]'),
    dragThresholdPx: INLINE_DRAG_THRESHOLD_PX,
    idleCursor: "",
    onTransformChange: syncInlineState,
  })
  syncInlineState(panZoom.getState())

  const unbindFns: Array<() => void> = []
  const bindClick = (el: HTMLElement | null | undefined, action: () => void) => {
    if (!el || typeof el.addEventListener !== "function") return
    const handler = (event: MouseEvent) => {
      event.stopPropagation?.()
      action()
    }
    el.addEventListener("click", handler)
    unbindFns.push(() => el.removeEventListener?.("click", handler))
  }

  bindClick(zoomOutBtn, () => panZoom.zoomByFactor(1 / INLINE_ZOOM_STEP_FACTOR))
  bindClick(zoomInBtn, () => panZoom.zoomByFactor(INLINE_ZOOM_STEP_FACTOR))
  bindClick(zoomReadoutBtn, () => panZoom.reset())
  bindClick(resetBtn, () => panZoom.reset())

  bindClick(panPad?.querySelector?.<HTMLElement>(".aq-mermaid-inline-pan-up"), () =>
    panZoom.panBy(0, INLINE_COMPASS_PAN_STEP_PX)
  )
  bindClick(panPad?.querySelector?.<HTMLElement>(".aq-mermaid-inline-pan-down"), () =>
    panZoom.panBy(0, -INLINE_COMPASS_PAN_STEP_PX)
  )
  bindClick(panPad?.querySelector?.<HTMLElement>(".aq-mermaid-inline-pan-left"), () =>
    panZoom.panBy(INLINE_COMPASS_PAN_STEP_PX, 0)
  )
  bindClick(panPad?.querySelector?.<HTMLElement>(".aq-mermaid-inline-pan-right"), () =>
    panZoom.panBy(-INLINE_COMPASS_PAN_STEP_PX, 0)
  )
  bindClick(panPad?.querySelector?.<HTMLElement>(".aq-mermaid-inline-pan-center"), () =>
    panZoom.reset()
  )

  const detachZoomRoving = zoomBar ? installToolbarRovingFocus(zoomBar) : () => {}

  const destroy = () => {
    while (unbindFns.length > 0) {
      unbindFns.pop()?.()
    }
    detachZoomRoving()
    panZoom.destroy()
    if (stage.style) stage.style.overflowX = savedStageOverflowX
    if (diagram.style) diagram.style.overflowX = savedDiagramOverflowX
    diagram.removeAttribute?.("data-mermaid-inline-transformed")
    inlineControllerMap.delete(diagram)
  }

  inlineControllerMap.set(diagram, {
    wasRecentlyDragged: panZoom.wasRecentlyDragged,
    reset: panZoom.reset,
    getState: panZoom.getState,
    destroy,
  })

  return destroy
}
