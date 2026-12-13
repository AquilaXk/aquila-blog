/**
 * Asset license:
 * - lucide-icons/lucide (icons/{zoom-out,zoom-in,rotate-ccw,copy,check,x,download,image,scan,maximize-2,minimize-2,code-2,eye,chevron-up,chevron-down,chevron-left,chevron-right,locate-fixed}.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import { getClientStoredLanguage } from "src/libs/language"
import {
  LUCIDE_CHECK_SVG,
  LUCIDE_CHEVRON_DOWN_SVG,
  LUCIDE_CHEVRON_LEFT_SVG,
  LUCIDE_CHEVRON_RIGHT_SVG,
  LUCIDE_CHEVRON_UP_SVG,
  LUCIDE_CLIPBOARD_COPY_SVG,
  LUCIDE_CLOSE_SVG,
  LUCIDE_CODE_SVG,
  LUCIDE_COPY_SVG,
  LUCIDE_DOWNLOAD_SVG,
  LUCIDE_EYE_SVG,
  LUCIDE_FULLSCREEN_ENTER_SVG,
  LUCIDE_FULLSCREEN_EXIT_SVG,
  LUCIDE_IMAGE_SVG,
  LUCIDE_LOCATE_SVG,
  LUCIDE_MAP_SVG,
  LUCIDE_ROTATE_CCW_SVG,
  LUCIDE_SCAN_SVG,
  LUCIDE_WRAP_TEXT_SVG,
  LUCIDE_ZOOM_IN_SVG,
  LUCIDE_ZOOM_OUT_SVG,
} from "src/libs/markdown/mermaidIcons"

export {
  LUCIDE_CHECK_SVG,
  LUCIDE_CHEVRON_DOWN_SVG,
  LUCIDE_CHEVRON_LEFT_SVG,
  LUCIDE_CHEVRON_RIGHT_SVG,
  LUCIDE_CHEVRON_UP_SVG,
  LUCIDE_CLIPBOARD_COPY_SVG,
  LUCIDE_CLOSE_SVG,
  LUCIDE_CODE_SVG,
  LUCIDE_COPY_SVG,
  LUCIDE_DOWNLOAD_SVG,
  LUCIDE_EYE_SVG,
  LUCIDE_FULLSCREEN_ENTER_SVG,
  LUCIDE_FULLSCREEN_EXIT_SVG,
  LUCIDE_IMAGE_SVG,
  LUCIDE_LOCATE_SVG,
  LUCIDE_MAP_SVG,
  LUCIDE_ROTATE_CCW_SVG,
  LUCIDE_SCAN_SVG,
  LUCIDE_WRAP_TEXT_SVG,
  LUCIDE_ZOOM_IN_SVG,
  LUCIDE_ZOOM_OUT_SVG,
}

const OVERLAY_TRANSLATIONS = {
  ko: {
    lightboxDialogAria: "이미지 확대 보기",
    lightboxZoomOut: "이미지 축소",
    lightboxZoomIn: "이미지 확대",
    lightboxZoomReset: "원본 배율로 복원",
    lightboxClose: "이미지 보기 닫기",
    mermaidOverlayAria: "Mermaid 다이어그램 크게 보기",
    mermaidToolbarAria: "다이어그램 보기 제어",
    mermaidExpandAria: "다이어그램 크게 보기",
    mermaidStageHint: "클릭하여 다이어그램 크게 보기",
    mermaidCopyCode: "코드 복사",
    mermaidCopyCodeAria: "Mermaid 원본 코드 복사",
    mermaidCopyDone: "복사됨",
    mermaidCopyFailed: "복사 실패",
    mermaidCopyPng: "이미지 복사",
    mermaidCopyPngAria: "PNG 이미지를 클립보드에 복사",
    mermaidCopyPngDone: "이미지 복사됨",
    mermaidCopyPngFailed: "이미지 복사 실패",
    mermaidDownloadSvg: "SVG",
    mermaidDownloadSvgAria: "SVG 파일 다운로드",
    mermaidDownloadPng: "PNG",
    mermaidDownloadPngAria: "PNG 이미지 다운로드",
    mermaidDownloadDone: "저장됨",
    mermaidDownloadFailed: "저장 실패",
    mermaidFullscreenEnter: "전체 화면",
    mermaidFullscreenExit: "전체 화면 종료",
    mermaidTabDiagram: "다이어그램",
    mermaidTabCode: "코드",
    mermaidViewModeAria: "보기 모드 전환",
    mermaidZoomControlsAria: "확대 및 축소 제어",
    mermaidPanControlsAria: "다이어그램 방향 이동 제어",
    mermaidMinimapAria: "다이어그램 미니맵",
    mermaidMinimapHint: "클릭·드래그로 영역 이동 · 더블클릭 중앙 맞춤",
    mermaidMinimapToggle: "미니맵 표시 전환 (M)",
    mermaidCodeWrap: "줄 바꿈",
    mermaidCodeLines: (count: number) => `${count}줄`,
    mermaidFitView: "맞춤",
    mermaidFitViewAria: "화면에 맞춤 (0)",
    mermaidActualSize: "100%",
    mermaidActualSizeAria: "원본 100% 배율로 보기 (1)",
    mermaidZoomOut: "축소 (-)",
    mermaidZoomOutAria: "다이어그램 축소",
    mermaidZoomIn: "확대 (+)",
    mermaidZoomInAria: "다이어그램 확대",
    mermaidReset: "초기화",
    mermaidResetAria: "배율과 위치 초기화",
    mermaidPanUp: "위로 이동",
    mermaidPanDown: "아래로 이동",
    mermaidPanLeft: "왼쪽으로 이동",
    mermaidPanRight: "오른쪽으로 이동",
    mermaidPanCenter: "중앙 맞춤",
    mermaidClose: "닫기",
    mermaidCloseAria: "Mermaid 크게 보기 닫기 (Esc)",
    mermaidDesktopHint: "드래그·Space 이동 · 스크롤 확대/축소 · 더블클릭 2× · M 미니맵 · Esc 닫기",
    mermaidTouchHint: "두 손가락으로 확대/축소 · 한 손가락으로 이동",
    mermaidErrorTitle: "Mermaid를 렌더하지 못했습니다.",
    mermaidErrorUnknown: "알 수 없는 오류",
    mermaidErrorGuidance:
      "특수문자나 긴 라벨은 따옴표로 감싸고, 블록/화살표 문법이 줄 단위로 닫혔는지 먼저 확인해 주세요.",
    mermaidErrorLine: (line: string) => `${line}번째 줄 근처 문법을 확인해 주세요.`,
    mermaidErrorTimeout:
      "다이어그램이 복잡해 렌더 시간이 초과되었습니다. 노드/연결을 나누거나 확대 보기로 확인해 주세요.",
    mermaidErrorParse: "문법을 해석하지 못했습니다. 블록 문법을 다시 확인해 주세요.",
    mermaidErrorFallback: "문법 또는 블록 구조를 확인해 주세요.",
    mermaidErrorViewCode: "Mermaid 코드 보기",
    mermaidErrorViewDetails: "상세 오류 보기",
    mermaidErrorZeroWidth:
      "다이어그램 영역 너비를 계산할 수 없습니다. 레이아웃이 안정되면 다시 렌더링됩니다.",
  },
  en: {
    lightboxDialogAria: "Expanded image preview",
    lightboxZoomOut: "Zoom out image",
    lightboxZoomIn: "Zoom in image",
    lightboxZoomReset: "Reset zoom",
    lightboxClose: "Close image preview",
    mermaidOverlayAria: "Expanded Mermaid diagram",
    mermaidToolbarAria: "Diagram viewer controls",
    mermaidExpandAria: "Expand diagram",
    mermaidStageHint: "Click to expand diagram",
    mermaidCopyCode: "Copy code",
    mermaidCopyCodeAria: "Copy Mermaid source code",
    mermaidCopyDone: "Copied",
    mermaidCopyFailed: "Failed",
    mermaidCopyPng: "Copy PNG",
    mermaidCopyPngAria: "Copy PNG image to clipboard",
    mermaidCopyPngDone: "PNG copied",
    mermaidCopyPngFailed: "Copy failed",
    mermaidDownloadSvg: "SVG",
    mermaidDownloadSvgAria: "Download SVG file",
    mermaidDownloadPng: "PNG",
    mermaidDownloadPngAria: "Download PNG image",
    mermaidDownloadDone: "Saved",
    mermaidDownloadFailed: "Export failed",
    mermaidFullscreenEnter: "Fullscreen",
    mermaidFullscreenExit: "Exit fullscreen",
    mermaidTabDiagram: "Diagram",
    mermaidTabCode: "Code",
    mermaidViewModeAria: "Switch view mode",
    mermaidZoomControlsAria: "Zoom controls",
    mermaidPanControlsAria: "Directional pan controls",
    mermaidMinimapAria: "Diagram minimap",
    mermaidMinimapHint: "Click or drag to navigate · Double-click to fit",
    mermaidMinimapToggle: "Toggle minimap (M)",
    mermaidCodeWrap: "Wrap lines",
    mermaidCodeLines: (count: number) => `${count} lines`,
    mermaidFitView: "Fit",
    mermaidFitViewAria: "Fit diagram to screen (0)",
    mermaidActualSize: "100%",
    mermaidActualSizeAria: "Actual size 100% (1)",
    mermaidZoomOut: "Zoom out (-)",
    mermaidZoomOutAria: "Zoom out diagram",
    mermaidZoomIn: "Zoom in (+)",
    mermaidZoomInAria: "Zoom in diagram",
    mermaidReset: "Reset",
    mermaidResetAria: "Reset zoom and position",
    mermaidPanUp: "Pan up",
    mermaidPanDown: "Pan down",
    mermaidPanLeft: "Pan left",
    mermaidPanRight: "Pan right",
    mermaidPanCenter: "Center and fit diagram",
    mermaidClose: "Close",
    mermaidCloseAria: "Close expanded Mermaid diagram (Esc)",
    mermaidDesktopHint: "Drag or Space+drag · Scroll zoom · Double-click 2× · M minimap · Esc close",
    mermaidTouchHint: "Pinch to zoom · Drag to pan",
    mermaidErrorTitle: "Failed to render Mermaid diagram.",
    mermaidErrorUnknown: "Unknown error",
    mermaidErrorGuidance:
      "Wrap special characters or long labels in quotes, and verify that block and arrow syntax closes cleanly on each line.",
    mermaidErrorLine: (line: string) => `Check the syntax near line ${line}.`,
    mermaidErrorTimeout:
      "Diagram rendering timed out due to complexity. Split nodes or links, or open the expanded view.",
    mermaidErrorParse: "Could not parse the diagram syntax. Check the block syntax.",
    mermaidErrorFallback: "Check the diagram syntax or block structure.",
    mermaidErrorViewCode: "View Mermaid source",
    mermaidErrorViewDetails: "View error details",
    mermaidErrorZeroWidth:
      "Could not measure the diagram container width. It will render again once the layout stabilizes.",
  },
} as const

export type OverlayTranslations = (typeof OVERLAY_TRANSLATIONS)[keyof typeof OVERLAY_TRANSLATIONS]

export const resolveOverlayTranslations = (doc?: Document | null): OverlayTranslations => {
  const targetDoc = doc ?? (typeof document !== "undefined" ? document : null)
  const docLang = (targetDoc?.documentElement?.lang ?? "").trim().toLowerCase()
  if (docLang.startsWith("en")) return OVERLAY_TRANSLATIONS.en
  if (docLang.startsWith("ko")) return OVERLAY_TRANSLATIONS.ko
  return getClientStoredLanguage() === "en" ? OVERLAY_TRANSLATIONS.en : OVERLAY_TRANSLATIONS.ko
}

const FOCUSABLE_SELECTOR =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])'

const createBaseOverlayButton = (ariaLabel: string, padding: string): HTMLButtonElement => {
  const button = document.createElement("button")
  button.type = "button"
  button.setAttribute("aria-label", ariaLabel)
  button.style.display = "inline-flex"
  button.style.alignItems = "center"
  button.style.justifyContent = "center"
  button.style.minWidth = "44px"
  button.style.minHeight = "44px"
  button.style.padding = padding
  button.style.borderRadius = "6px"
  button.style.border = "1px solid var(--aq-border)"
  button.style.background = "var(--aq-surface)"
  button.style.color = "var(--aq-text)"
  button.style.fontSize = "0.75rem"
  button.style.fontWeight = "600"
  button.style.fontVariantNumeric = "tabular-nums"
  button.style.cursor = "pointer"
  return button
}

export const createOverlayActionButton = (label: string, ariaLabel: string): HTMLButtonElement => {
  const button = createBaseOverlayButton(ariaLabel, "0 0.75rem")
  button.textContent = label
  return button
}

export const createOverlayIconControl = ({
  iconSvg,
  ariaLabel,
  titleLabel,
  textLabel = "",
  className = "",
  useClassStyling = false,
}: {
  iconSvg: string
  ariaLabel: string
  titleLabel: string
  textLabel?: string
  className?: string
  useClassStyling?: boolean
}) => {
  const button = useClassStyling
    ? (() => {
        const el = document.createElement("button")
        el.type = "button"
        el.className = className || "aq-mermaid-modal-btn"
        el.setAttribute("aria-label", ariaLabel)
        if (!textLabel) el.setAttribute("data-icon-only", "true")
        return el
      })()
    : createBaseOverlayButton(ariaLabel, textLabel ? "0 0.7rem" : "0")

  if (!useClassStyling && className) {
    button.className = className
  }
  button.setAttribute("title", titleLabel)
  if (!useClassStyling) {
    button.style.gap = "0.35rem"
  }

  const iconSpan = document.createElement("span")
  iconSpan.setAttribute("aria-hidden", "true")
  iconSpan.style.display = "inline-flex"
  iconSpan.style.alignItems = "center"
  iconSpan.style.justifyContent = "center"
  iconSpan.style.pointerEvents = "none"
  if (!useClassStyling) {
    iconSpan.style.width = "16px"
    iconSpan.style.height = "16px"
  }
  iconSpan.innerHTML = iconSvg
  button.appendChild(iconSpan)

  const labelSpan = textLabel ? document.createElement("span") : null
  if (labelSpan) {
    if (useClassStyling) {
      labelSpan.className = "aq-mermaid-modal-btn-label"
    }
    labelSpan.textContent = textLabel
    button.appendChild(labelSpan)
  }

  const setVisual = (nextIconSvg: string, nextTextLabel = "") => {
    iconSpan.innerHTML = nextIconSvg
    if (labelSpan) {
      labelSpan.textContent = nextTextLabel
    }
  }

  return { button, setVisual }
}

export const handleZoomShortcutKey = (
  event: KeyboardEvent,
  handlers: {
    onZoomIn: () => void
    onZoomOut: () => void
    onZoomReset: () => void
    onActualSize?: () => void
    onPan?: (dx: number, dy: number) => void
    onToggleMinimap?: () => void
  }
): boolean => {
  if (event.metaKey || event.ctrlKey || event.altKey) return false
  if (event.key === "+" || event.key === "=") {
    event.preventDefault()
    handlers.onZoomIn()
    return true
  }
  if (event.key === "-" || event.key === "_") {
    event.preventDefault()
    handlers.onZoomOut()
    return true
  }
  if (event.key === "0" || event.key === "f" || event.key === "F") {
    event.preventDefault()
    handlers.onZoomReset()
    return true
  }
  if (event.key === "1" && handlers.onActualSize) {
    event.preventDefault()
    handlers.onActualSize()
    return true
  }
  if ((event.key === "m" || event.key === "M") && handlers.onToggleMinimap) {
    event.preventDefault()
    handlers.onToggleMinimap()
    return true
  }
  if (handlers.onPan) {
    const step = event.shiftKey ? 160 : 64
    if (event.key === "ArrowUp") {
      event.preventDefault()
      handlers.onPan(0, step)
      return true
    }
    if (event.key === "ArrowDown") {
      event.preventDefault()
      handlers.onPan(0, -step)
      return true
    }
    if (event.key === "ArrowLeft") {
      event.preventDefault()
      handlers.onPan(step, 0)
      return true
    }
    if (event.key === "ArrowRight") {
      event.preventDefault()
      handlers.onPan(-step, 0)
      return true
    }
  }
  return false
}

const isViewBoxSeparator = (code: number | undefined) =>
  code !== undefined && (code <= 32 || code === 44)

export const parseSvgViewBoxNumbers = (
  viewBox: string
): [number, number, number, number] | null => {
  if (!viewBox) return null
  const len = viewBox.length
  const out: number[] = []
  let i = 0
  while (i < len) {
    while (i < len && isViewBoxSeparator(viewBox.codePointAt(i))) i += 1
    if (i >= len) break
    const start = i
    while (i < len && !isViewBoxSeparator(viewBox.codePointAt(i))) i += 1
    const num = Number(viewBox.slice(start, i))
    if (!Number.isFinite(num)) return null
    out.push(num)
    if (out.length > 4) return null
  }
  return out.length === 4 ? [out[0], out[1], out[2], out[3]] : null
}

export const attachStageDragPan = (
  stage: HTMLElement,
  getZoomLevel: () => number
): (() => void) => {
  let dragging = false
  let activePointerId: number | null = null
  let startX = 0
  let startY = 0
  let startScrollLeft = 0
  let startScrollTop = 0

  const handlePointerDown = (event: PointerEvent) => {
    if (getZoomLevel() <= 1) return
    if (typeof event.button === "number" && event.button !== 0) return
    event.preventDefault?.()
    dragging = true
    activePointerId = event.pointerId
    startX = event.clientX
    startY = event.clientY
    startScrollLeft = stage.scrollLeft
    startScrollTop = stage.scrollTop
    stage.style.cursor = "grabbing"
    stage.setPointerCapture?.(event.pointerId)
  }

  const handlePointerMove = (event: PointerEvent) => {
    if (!dragging) return
    if (activePointerId !== null && event.pointerId !== activePointerId) return
    stage.scrollLeft = startScrollLeft - (event.clientX - startX)
    stage.scrollTop = startScrollTop - (event.clientY - startY)
  }

  const stopDragging = () => {
    if (!dragging) return
    dragging = false
    if (activePointerId !== null) {
      stage.releasePointerCapture?.(activePointerId)
      activePointerId = null
    }
    stage.style.cursor = getZoomLevel() > 1 ? "grab" : ""
  }

  stage.addEventListener("pointerdown", handlePointerDown)
  stage.addEventListener("pointermove", handlePointerMove)
  stage.addEventListener("pointerup", stopDragging)
  stage.addEventListener("pointercancel", stopDragging)

  return () => {
    stage.removeEventListener("pointerdown", handlePointerDown)
    stage.removeEventListener("pointermove", handlePointerMove)
    stage.removeEventListener("pointerup", stopDragging)
    stage.removeEventListener("pointercancel", stopDragging)
  }
}

export const trapOverlayTabFocus = (event: KeyboardEvent, overlay: HTMLElement) => {
  if (event.key !== "Tab") return

  const focusable = Array.from(overlay.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (element) =>
      !element.hasAttribute("disabled") &&
      element.tabIndex !== -1 &&
      element.offsetParent !== null
  )
  if (!focusable.length) return

  const first = focusable[0]
  const last = focusable.at(-1)!
  const active = document.activeElement as HTMLElement | null

  if (event.shiftKey) {
    if (!active || active === first || !overlay.contains(active)) {
      event.preventDefault()
      last.focus()
    }
    return
  }

  if (!active || active === last || !overlay.contains(active)) {
    event.preventDefault()
    first.focus()
  }
}

export const shouldIgnoreStageClickForZoom = (event: MouseEvent): boolean => {
  const target =
    typeof Element !== "undefined" && event.target instanceof Element ? event.target : null
  if (
    target?.closest(
      'a, button, .aq-mermaid-controls, .aq-mermaid-inline-zoom, .aq-mermaid-inline-pan, [data-aq-mermaid-hud="true"]'
    )
  ) {
    return true
  }
  const selectionText =
    typeof window !== "undefined" ? (window.getSelection?.()?.toString().trim() ?? "") : ""
  return selectionText.length > 0
}

export const configureMermaidStageSvg = (
  stageSvg: SVGSVGElement | null,
  baseWidth: number,
  baseHeight: number
) => {
  if (!stageSvg) return
  stageSvg.removeAttribute("width")
  stageSvg.removeAttribute("height")
  stageSvg.setAttribute("preserveAspectRatio", "xMidYMid meet")
  stageSvg.style.display = "block"
  stageSvg.style.margin = "0 auto"
  stageSvg.style.maxWidth = "none"
  stageSvg.style.maxHeight = "none"
  stageSvg.style.transform = ""
  stageSvg.style.transformOrigin = ""
  stageSvg.style.transition = ""
  if (baseWidth > 0 && baseHeight > 0) {
    stageSvg.style.width = `${Math.round(baseWidth)}px`
    stageSvg.style.height = `${Math.round(baseHeight)}px`
  } else {
    stageSvg.style.width = "max-content"
    stageSvg.style.height = "auto"
  }
}

export const appendCopySourceButtonIfPresent = (
  actionsBar: HTMLElement,
  sourceText: string,
  overlayT: OverlayTranslations,
  options?: {
    useClassStyling?: boolean
    onAnnounce?: (message: string) => void
  }
): (() => void) => {
  const trimmed = sourceText.trim()
  if (!trimmed) return () => {}

  const { button: copySourceButton, setVisual } = createOverlayIconControl({
    iconSvg: LUCIDE_COPY_SVG,
    ariaLabel: overlayT.mermaidCopyCodeAria,
    titleLabel: overlayT.mermaidCopyCode,
    textLabel: overlayT.mermaidCopyCode,
    useClassStyling: options?.useClassStyling ?? false,
  })
  if (!options?.useClassStyling) {
    copySourceButton.style.marginLeft = "0.25rem"
  }

  let resetTimer: ReturnType<typeof setTimeout> | null = null
  const clearCopyTimer = () => {
    if (resetTimer !== null) {
      clearTimeout(resetTimer)
      resetTimer = null
    }
  }

  const scheduleIdleRestore = () => {
    clearCopyTimer()
    resetTimer = setTimeout(() => {
      resetTimer = null
      copySourceButton.removeAttribute("data-feedback")
      setVisual(LUCIDE_COPY_SVG, overlayT.mermaidCopyCode)
    }, 1500)
  }

  copySourceButton.addEventListener("click", () => {
    const writePromise =
      typeof navigator !== "undefined" ? navigator.clipboard?.writeText(sourceText) : undefined
    if (!writePromise) {
      copySourceButton.removeAttribute("data-feedback")
      setVisual(LUCIDE_COPY_SVG, overlayT.mermaidCopyFailed)
      options?.onAnnounce?.(overlayT.mermaidCopyFailed)
      scheduleIdleRestore()
      return
    }
    void writePromise
      .then(() => {
        copySourceButton.setAttribute("data-feedback", "success")
        setVisual(LUCIDE_CHECK_SVG, overlayT.mermaidCopyDone)
        options?.onAnnounce?.(overlayT.mermaidCopyDone)
        scheduleIdleRestore()
      })
      .catch(() => {
        copySourceButton.removeAttribute("data-feedback")
        setVisual(LUCIDE_COPY_SVG, overlayT.mermaidCopyFailed)
        options?.onAnnounce?.(overlayT.mermaidCopyFailed)
        scheduleIdleRestore()
      })
  })

  actionsBar.appendChild(copySourceButton)
  return clearCopyTimer
}
