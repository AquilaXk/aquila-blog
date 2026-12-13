/**
 * DOM chrome builders for the interactive Mermaid modal viewer:
 * segmented Diagram/Code tabs, source code view, bottom-left zoom HUD pill,
 * bottom-right directional pan compass pad, and top-right export/fullscreen actions.
 *
 * Asset license:
 * - lucide-icons/lucide (ISC License, Copyright (c) Lucide Contributors)
 */
import {
  buildMermaidDownloadFilename,
  detectMermaidDiagramType,
} from "src/libs/markdown/mermaidDiagramMeta"
import type { MermaidPanZoomState } from "src/libs/markdown/mermaidPanZoom"
import {
  LUCIDE_CHECK_SVG,
  LUCIDE_CHEVRON_DOWN_SVG,
  LUCIDE_CHEVRON_LEFT_SVG,
  LUCIDE_CHEVRON_RIGHT_SVG,
  LUCIDE_CHEVRON_UP_SVG,
  LUCIDE_CLIPBOARD_COPY_SVG,
  LUCIDE_CODE_SVG,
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
  createOverlayIconControl,
  type OverlayTranslations,
} from "./mermaidOverlayControls"
import {
  copyMermaidPngToClipboard,
  downloadMermaidPng,
  downloadMermaidSvg,
} from "./mermaidOverlayExport"
import { renderHighlightedMermaidLines } from "./mermaidSyntaxHighlight"

// 임의·조정 가능 값: 방향 패드 1회 이동 거리(px) 및 버튼 완료 피드백 복원 지연(ms)
const OVERLAY_COMPASS_PAN_STEP_PX = 88
const OVERLAY_FEEDBACK_RESET_MS = 1500

export const createHudButton = ({
  iconSvg,
  ariaLabel,
  titleLabel,
  textLabel = "",
  className = "aq-mermaid-hud-btn",
}: {
  iconSvg?: string
  ariaLabel: string
  titleLabel: string
  textLabel?: string
  className?: string
}): HTMLButtonElement => {
  const button = document.createElement("button")
  button.type = "button"
  button.className = className
  button.setAttribute("aria-label", ariaLabel)
  button.setAttribute("title", titleLabel)
  if (iconSvg) {
    const icon = document.createElement("span")
    icon.setAttribute("aria-hidden", "true")
    icon.style.display = "inline-flex"
    icon.style.pointerEvents = "none"
    icon.innerHTML = iconSvg
    button.appendChild(icon)
  }
  if (textLabel) {
    const text = document.createElement("span")
    text.textContent = textLabel
    button.appendChild(text)
  }
  return button
}

export const buildSourceCodeView = (
  sourceText: string,
  overlayT?: OverlayTranslations
): HTMLDivElement => {
  const container = document.createElement("div")
  container.className = "aq-mermaid-source-view"
  container.hidden = true

  const pre = document.createElement("pre")
  pre.className = "aq-mermaid-source-pre"
  pre.setAttribute("data-wrap", "false")
  const code = document.createElement("code")
  code.className = "language-mermaid"
  code.setAttribute("data-mermaid-highlighted", "true")
  const lineCount = renderHighlightedMermaidLines(code, sourceText)
  pre.appendChild(code)

  if (overlayT) {
    const meta = detectMermaidDiagramType(sourceText)
    const header = document.createElement("div")
    header.className = "aq-mermaid-source-header"

    const info = document.createElement("div")
    info.className = "aq-mermaid-source-info"

    const langLabel = document.createElement("span")
    langLabel.className = "aq-mermaid-source-lang"
    langLabel.textContent = `MERMAID · ${meta.label}`
    info.appendChild(langLabel)

    const countLabel = document.createElement("span")
    countLabel.className = "aq-mermaid-source-count"
    countLabel.textContent = overlayT.mermaidCodeLines(lineCount)
    info.appendChild(countLabel)

    const wrapBtn = createHudButton({
      iconSvg: LUCIDE_WRAP_TEXT_SVG,
      ariaLabel: overlayT.mermaidCodeWrap,
      titleLabel: overlayT.mermaidCodeWrap,
      textLabel: overlayT.mermaidCodeWrap,
      className: "aq-mermaid-source-wrap-btn",
    })
    wrapBtn.setAttribute("aria-pressed", "false")
    wrapBtn.addEventListener("click", () => {
      const nextWrap = wrapBtn.getAttribute("aria-pressed") !== "true"
      wrapBtn.setAttribute("aria-pressed", nextWrap ? "true" : "false")
      pre.setAttribute("data-wrap", nextWrap ? "true" : "false")
    })

    header.appendChild(info)
    header.appendChild(wrapBtn)
    container.appendChild(header)
  }

  container.appendChild(pre)
  return container
}

export const createModeTabs = ({
  overlayT,
  idPrefix = "aq-mermaid-view",
  onSelectMode,
}: {
  overlayT: OverlayTranslations
  idPrefix?: string
  onSelectMode: (mode: "diagram" | "code") => void
}) => {
  const diagramTabId = `${idPrefix}-tab-diagram`
  const codeTabId = `${idPrefix}-tab-code`
  const diagramPanelId = `${idPrefix}-panel-diagram`
  const codePanelId = `${idPrefix}-panel-code`

  const tablist = document.createElement("div")
  tablist.className = "aq-mermaid-mode-tabs"
  tablist.setAttribute("role", "tablist")
  tablist.setAttribute("aria-label", overlayT.mermaidViewModeAria)

  const makeTab = (
    mode: "diagram" | "code",
    iconSvg: string,
    label: string,
    selected: boolean,
    tabId: string,
    controlsId: string
  ) => {
    const tab = document.createElement("button")
    tab.type = "button"
    tab.id = tabId
    tab.className = "aq-mermaid-mode-tab"
    tab.setAttribute("role", "tab")
    tab.setAttribute("aria-controls", controlsId)
    tab.setAttribute("data-mermaid-mode", mode)
    tab.setAttribute("aria-selected", selected ? "true" : "false")
    tab.tabIndex = selected ? 0 : -1

    const icon = document.createElement("span")
    icon.setAttribute("aria-hidden", "true")
    icon.style.display = "inline-flex"
    icon.style.pointerEvents = "none"
    icon.innerHTML = iconSvg
    tab.appendChild(icon)

    const span = document.createElement("span")
    span.textContent = label
    tab.appendChild(span)
    return tab
  }

  const diagramTab = makeTab(
    "diagram",
    LUCIDE_EYE_SVG,
    overlayT.mermaidTabDiagram,
    true,
    diagramTabId,
    diagramPanelId
  )
  const codeTab = makeTab(
    "code",
    LUCIDE_CODE_SVG,
    overlayT.mermaidTabCode,
    false,
    codeTabId,
    codePanelId
  )

  const activate = (mode: "diagram" | "code") => {
    const isDiagram = mode === "diagram"
    diagramTab.setAttribute("aria-selected", isDiagram ? "true" : "false")
    diagramTab.tabIndex = isDiagram ? 0 : -1
    codeTab.setAttribute("aria-selected", isDiagram ? "false" : "true")
    codeTab.tabIndex = isDiagram ? -1 : 0
    onSelectMode(mode)
  }

  diagramTab.addEventListener("click", () => activate("diagram"))
  codeTab.addEventListener("click", () => activate("code"))
  tablist.addEventListener("keydown", (event: KeyboardEvent) => {
    if (
      event.key !== "ArrowLeft" &&
      event.key !== "ArrowRight" &&
      event.key !== "Home" &&
      event.key !== "End"
    ) {
      return
    }
    event.preventDefault()
    const nextMode =
      event.key === "Home"
        ? "diagram"
        : event.key === "End"
          ? "code"
          : diagramTab.getAttribute("aria-selected") === "true"
            ? "code"
            : "diagram"
    activate(nextMode)
    ;(nextMode === "diagram" ? diagramTab : codeTab).focus()
  })

  tablist.appendChild(diagramTab)
  tablist.appendChild(codeTab)
  return { tablist, diagramTab, codeTab, diagramTabId, codeTabId, diagramPanelId, codePanelId }
}

export const createZoomHud = ({
  overlayT,
  minScale,
  getMinScale,
  maxScale,
  onZoomOut,
  onZoomIn,
  onReadoutToggle,
  onFit,
  onActualSize,
  initialMinimapVisible,
  onToggleMinimap,
}: {
  overlayT: OverlayTranslations
  minScale: number
  getMinScale?: () => number
  maxScale: number
  onZoomOut: () => void
  onZoomIn: () => void
  onReadoutToggle: () => void
  onFit: () => void
  onActualSize: () => void
  initialMinimapVisible?: boolean
  onToggleMinimap?: () => void
}) => {
  const zoomHud = document.createElement("div")
  zoomHud.className = "aq-mermaid-zoom-hud"
  zoomHud.setAttribute("data-aq-mermaid-hud", "true")
  zoomHud.setAttribute("role", "toolbar")
  zoomHud.setAttribute("aria-label", overlayT.mermaidZoomControlsAria)

  const zoomOutBtn = createHudButton({
    iconSvg: LUCIDE_ZOOM_OUT_SVG,
    ariaLabel: overlayT.mermaidZoomOutAria,
    titleLabel: overlayT.mermaidZoomOut,
  })
  const zoomReadoutBtn = createHudButton({
    ariaLabel: overlayT.mermaidActualSizeAria,
    titleLabel: overlayT.mermaidActualSizeAria,
    textLabel: "100%",
    className: "aq-mermaid-hud-btn aq-mermaid-zoom-readout",
  })
  const zoomInBtn = createHudButton({
    iconSvg: LUCIDE_ZOOM_IN_SVG,
    ariaLabel: overlayT.mermaidZoomInAria,
    titleLabel: overlayT.mermaidZoomIn,
  })
  const hudSep = document.createElement("span")
  hudSep.className = "aq-mermaid-hud-sep"
  hudSep.setAttribute("aria-hidden", "true")
  const fitBtn = createHudButton({
    iconSvg: LUCIDE_SCAN_SVG,
    ariaLabel: overlayT.mermaidFitViewAria,
    titleLabel: overlayT.mermaidFitViewAria,
    textLabel: overlayT.mermaidFitView,
  })
  const resetBtn = createHudButton({
    iconSvg: LUCIDE_ROTATE_CCW_SVG,
    ariaLabel: overlayT.mermaidResetAria,
    titleLabel: overlayT.mermaidReset,
  })

  zoomOutBtn.addEventListener("click", onZoomOut)
  zoomInBtn.addEventListener("click", onZoomIn)
  zoomReadoutBtn.addEventListener("click", onReadoutToggle)
  fitBtn.addEventListener("click", onFit)
  resetBtn.addEventListener("click", onActualSize)

  zoomHud.appendChild(zoomOutBtn)
  zoomHud.appendChild(zoomReadoutBtn)
  zoomHud.appendChild(zoomInBtn)
  zoomHud.appendChild(hudSep)
  zoomHud.appendChild(fitBtn)
  zoomHud.appendChild(resetBtn)

  let minimapToggleBtn: HTMLButtonElement | null = null
  if (onToggleMinimap) {
    const mapSep = document.createElement("span")
    mapSep.className = "aq-mermaid-hud-sep"
    mapSep.setAttribute("aria-hidden", "true")
    minimapToggleBtn = createHudButton({
      iconSvg: LUCIDE_MAP_SVG,
      ariaLabel: overlayT.mermaidMinimapToggle,
      titleLabel: overlayT.mermaidMinimapToggle,
      className: "aq-mermaid-hud-btn aq-mermaid-minimap-toggle",
    })
    minimapToggleBtn.setAttribute("aria-pressed", initialMinimapVisible ? "true" : "false")
    minimapToggleBtn.addEventListener("click", onToggleMinimap)
    zoomHud.appendChild(mapSep)
    zoomHud.appendChild(minimapToggleBtn)
  }

  const updateState = ({ scale }: MermaidPanZoomState) => {
    const pct = `${Math.round(scale * 100)}%`
    const readoutLabel = zoomReadoutBtn.firstElementChild
    if (readoutLabel) {
      readoutLabel.textContent = pct
    } else {
      zoomReadoutBtn.textContent = pct
    }
    const effectiveMin = getMinScale ? Math.min(minScale, getMinScale()) : minScale
    zoomOutBtn.disabled = scale <= effectiveMin + 0.001
    zoomInBtn.disabled = scale >= maxScale - 0.001
  }

  const setMinimapPressed = (visible: boolean) => {
    minimapToggleBtn?.setAttribute("aria-pressed", visible ? "true" : "false")
  }

  return { zoomHud, updateState, setMinimapPressed }
}

export const createPanCompassHud = ({
  overlayT,
  onPan,
  onFit,
}: {
  overlayT: OverlayTranslations
  onPan: (dx: number, dy: number) => void
  onFit: () => void
}): HTMLDivElement => {
  const pad = document.createElement("div")
  pad.className = "aq-mermaid-pan-pad"
  pad.setAttribute("data-aq-mermaid-hud", "true")
  pad.setAttribute("role", "group")
  pad.setAttribute("aria-label", overlayT.mermaidPanControlsAria)

  const upBtn = createHudButton({
    iconSvg: LUCIDE_CHEVRON_UP_SVG,
    ariaLabel: overlayT.mermaidPanUp,
    titleLabel: overlayT.mermaidPanUp,
    className: "aq-mermaid-hud-btn aq-mermaid-pan-up",
  })
  const leftBtn = createHudButton({
    iconSvg: LUCIDE_CHEVRON_LEFT_SVG,
    ariaLabel: overlayT.mermaidPanLeft,
    titleLabel: overlayT.mermaidPanLeft,
    className: "aq-mermaid-hud-btn aq-mermaid-pan-left",
  })
  const centerBtn = createHudButton({
    iconSvg: LUCIDE_LOCATE_SVG,
    ariaLabel: overlayT.mermaidPanCenter,
    titleLabel: overlayT.mermaidPanCenter,
    className: "aq-mermaid-hud-btn aq-mermaid-pan-center",
  })
  const rightBtn = createHudButton({
    iconSvg: LUCIDE_CHEVRON_RIGHT_SVG,
    ariaLabel: overlayT.mermaidPanRight,
    titleLabel: overlayT.mermaidPanRight,
    className: "aq-mermaid-hud-btn aq-mermaid-pan-right",
  })
  const downBtn = createHudButton({
    iconSvg: LUCIDE_CHEVRON_DOWN_SVG,
    ariaLabel: overlayT.mermaidPanDown,
    titleLabel: overlayT.mermaidPanDown,
    className: "aq-mermaid-hud-btn aq-mermaid-pan-down",
  })

  upBtn.addEventListener("click", () => onPan(0, OVERLAY_COMPASS_PAN_STEP_PX))
  downBtn.addEventListener("click", () => onPan(0, -OVERLAY_COMPASS_PAN_STEP_PX))
  leftBtn.addEventListener("click", () => onPan(OVERLAY_COMPASS_PAN_STEP_PX, 0))
  rightBtn.addEventListener("click", () => onPan(-OVERLAY_COMPASS_PAN_STEP_PX, 0))
  centerBtn.addEventListener("click", onFit)

  pad.appendChild(upBtn)
  pad.appendChild(leftBtn)
  pad.appendChild(centerBtn)
  pad.appendChild(rightBtn)
  pad.appendChild(downBtn)
  return pad
}

export const appendExportAndFullscreenButtons = ({
  actionsBar,
  panel,
  sanitizedSvg,
  sourceText,
  overlayT,
  announce,
  onFullscreenChange,
}: {
  actionsBar: HTMLElement
  panel: HTMLElement
  sanitizedSvg: string
  sourceText: string
  overlayT: OverlayTranslations
  announce: (msg: string) => void
  onFullscreenChange?: (isFullscreen: boolean) => void
}) => {
  let disposed = false
  const timers = new Set<ReturnType<typeof setTimeout>>()
  const buttonTimers = new WeakMap<HTMLButtonElement, ReturnType<typeof setTimeout>>()
  const scheduleReset = (btn: HTMLButtonElement, callback: () => void) => {
    const prevId = buttonTimers.get(btn)
    if (prevId !== undefined) {
      clearTimeout(prevId)
      timers.delete(prevId)
    }
    const id = setTimeout(() => {
      timers.delete(id)
      buttonTimers.delete(btn)
      if (!disposed) callback()
    }, OVERLAY_FEEDBACK_RESET_MS)
    timers.add(id)
    buttonTimers.set(btn, id)
  }

  let copyingPng = false
  const { button: copyPngBtn, setVisual: setCopyPngVisual } = createOverlayIconControl({
    iconSvg: LUCIDE_CLIPBOARD_COPY_SVG,
    ariaLabel: overlayT.mermaidCopyPngAria,
    titleLabel: overlayT.mermaidCopyPngAria,
    textLabel: overlayT.mermaidCopyPng,
    className: "aq-mermaid-modal-btn aq-mermaid-copy-png-btn",
    useClassStyling: true,
  })
  copyPngBtn.addEventListener("click", () => {
    if (copyingPng) return
    copyingPng = true
    void copyMermaidPngToClipboard(sanitizedSvg).then((ok) => {
      copyingPng = false
      if (disposed) return
      if (ok) {
        copyPngBtn.setAttribute("data-feedback", "success")
        setCopyPngVisual(LUCIDE_CHECK_SVG, overlayT.mermaidCopyPngDone)
        announce(overlayT.mermaidCopyPngDone)
      } else {
        copyPngBtn.removeAttribute("data-feedback")
        setCopyPngVisual(LUCIDE_CLIPBOARD_COPY_SVG, overlayT.mermaidCopyPngFailed)
        announce(overlayT.mermaidCopyPngFailed)
      }
      scheduleReset(copyPngBtn, () => {
        copyPngBtn.removeAttribute("data-feedback")
        setCopyPngVisual(LUCIDE_CLIPBOARD_COPY_SVG, overlayT.mermaidCopyPng)
      })
    })
  })
  actionsBar.appendChild(copyPngBtn)

  const { button: downloadSvgBtn, setVisual: setSvgBtnVisual } = createOverlayIconControl({
    iconSvg: LUCIDE_DOWNLOAD_SVG,
    ariaLabel: overlayT.mermaidDownloadSvgAria,
    titleLabel: overlayT.mermaidDownloadSvgAria,
    textLabel: overlayT.mermaidDownloadSvg,
    useClassStyling: true,
  })
  downloadSvgBtn.addEventListener("click", () => {
    const ok = downloadMermaidSvg(sanitizedSvg, buildMermaidDownloadFilename(sourceText, "svg"))
    if (ok) {
      downloadSvgBtn.setAttribute("data-feedback", "success")
      setSvgBtnVisual(LUCIDE_CHECK_SVG, overlayT.mermaidDownloadDone)
      announce(overlayT.mermaidDownloadDone)
    } else {
      downloadSvgBtn.removeAttribute("data-feedback")
      setSvgBtnVisual(LUCIDE_DOWNLOAD_SVG, overlayT.mermaidDownloadFailed)
      announce(overlayT.mermaidDownloadFailed)
    }
    scheduleReset(downloadSvgBtn, () => {
      downloadSvgBtn.removeAttribute("data-feedback")
      setSvgBtnVisual(LUCIDE_DOWNLOAD_SVG, overlayT.mermaidDownloadSvg)
    })
  })
  actionsBar.appendChild(downloadSvgBtn)

  const { button: downloadPngBtn, setVisual: setPngBtnVisual } = createOverlayIconControl({
    iconSvg: LUCIDE_IMAGE_SVG,
    ariaLabel: overlayT.mermaidDownloadPngAria,
    titleLabel: overlayT.mermaidDownloadPngAria,
    textLabel: overlayT.mermaidDownloadPng,
    useClassStyling: true,
  })
  downloadPngBtn.addEventListener("click", () => {
    downloadPngBtn.disabled = true
    void downloadMermaidPng(sanitizedSvg, buildMermaidDownloadFilename(sourceText, "png")).then(
      (ok) => {
        if (disposed) return
        downloadPngBtn.disabled = false
        if (ok) {
          downloadPngBtn.setAttribute("data-feedback", "success")
          setPngBtnVisual(LUCIDE_CHECK_SVG, overlayT.mermaidDownloadDone)
          announce(overlayT.mermaidDownloadDone)
        } else {
          downloadPngBtn.removeAttribute("data-feedback")
          setPngBtnVisual(LUCIDE_IMAGE_SVG, overlayT.mermaidDownloadFailed)
          announce(overlayT.mermaidDownloadFailed)
        }
        scheduleReset(downloadPngBtn, () => {
          downloadPngBtn.removeAttribute("data-feedback")
          setPngBtnVisual(LUCIDE_IMAGE_SVG, overlayT.mermaidDownloadPng)
        })
      }
    )
  })
  actionsBar.appendChild(downloadPngBtn)

  const canFullscreen =
    typeof document !== "undefined" &&
    typeof document.fullscreenEnabled === "boolean" &&
    document.fullscreenEnabled &&
    typeof panel.requestFullscreen === "function"

  let syncFullscreenButton: (() => void) | null = null
  if (canFullscreen) {
    const { button: fsBtn, setVisual: setFsVisual } = createOverlayIconControl({
      iconSvg: LUCIDE_FULLSCREEN_ENTER_SVG,
      ariaLabel: overlayT.mermaidFullscreenEnter,
      titleLabel: overlayT.mermaidFullscreenEnter,
      useClassStyling: true,
    })
    syncFullscreenButton = () => {
      const isFs = document.fullscreenElement === panel
      if (isFs) {
        panel.setAttribute("data-fullscreen", "true")
        fsBtn.setAttribute("aria-label", overlayT.mermaidFullscreenExit)
        fsBtn.setAttribute("title", overlayT.mermaidFullscreenExit)
        setFsVisual(LUCIDE_FULLSCREEN_EXIT_SVG)
      } else {
        panel.removeAttribute("data-fullscreen")
        fsBtn.setAttribute("aria-label", overlayT.mermaidFullscreenEnter)
        fsBtn.setAttribute("title", overlayT.mermaidFullscreenEnter)
        setFsVisual(LUCIDE_FULLSCREEN_ENTER_SVG)
      }
      onFullscreenChange?.(isFs)
    }
    fsBtn.addEventListener("click", () => {
      if (document.fullscreenElement === panel) {
        void document.exitFullscreen?.().catch(() => {})
      } else {
        void panel.requestFullscreen().catch(() => {})
      }
    })
    document.addEventListener("fullscreenchange", syncFullscreenButton)
    actionsBar.appendChild(fsBtn)
  }

  return {
    canFullscreen,
    cleanup: () => {
      disposed = true
      timers.forEach((id) => clearTimeout(id))
      timers.clear()
      if (syncFullscreenButton) {
        document.removeEventListener("fullscreenchange", syncFullscreenButton)
      }
      if (canFullscreen && document.fullscreenElement === panel) {
        void document.exitFullscreen?.().catch(() => {})
      }
    },
  }
}
