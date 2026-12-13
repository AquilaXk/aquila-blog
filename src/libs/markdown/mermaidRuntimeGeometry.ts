import { copyTextToClipboard } from "src/libs/clipboard"
import { applyMermaidSoftWrapHints, extractNormalizedMermaidSource } from "src/libs/markdown/mermaid"
import {
  buildMermaidDownloadFilename,
  detectMermaidDiagramType,
} from "src/libs/markdown/mermaidDiagramMeta"
import {
  attachInlineMermaidPanZoom,
  mountInlineMermaidHudDom,
  wasInlineMermaidRecentlyDragged,
} from "src/libs/markdown/mermaidInlinePanZoom"
import {
  MERMAID_ICON_CHECK,
  MERMAID_ICON_COPY,
  MERMAID_ICON_DOWNLOAD,
  MERMAID_ICON_EXPAND,
  installToolbarRovingFocus,
} from "src/libs/markdown/mermaidPanZoom"
import {
  MERMAID_COMPLEX_SCALE_CAP,
  MERMAID_DESKTOP_SAFE_MARGIN_PX,
  MERMAID_DESKTOP_WIDE_MAX_PX,
  MERMAID_EXPAND_THRESHOLD_PX,
} from "src/libs/markdown/mermaidRuntimeConfig"
import {
  parseSvgViewBoxNumbers,
  resolveOverlayTranslations,
  shouldIgnoreStageClickForZoom,
} from "src/libs/markdown/mermaidRuntimeOverlay"
import {
  mountMermaidErrorStateDom,
  sanitizeRenderableMermaidSource,
  stripRiskyFlowchartDirectives,
} from "src/libs/markdown/mermaidRuntimeSanitize"
import type {
  DesktopWideLaneBounds,
  MermaidComplexityLevel,
  MermaidRuntimePreset,
} from "src/libs/markdown/mermaidRuntimeTypes"

export type BlockSources = {
  raw: string
  original: string
  desired: string
  renderable: string
}

type WideLaneAllocation = {
  maxDisplayWidth: number
  wideBleedLeft: number
  wideBleedRight: number
}

export type MermaidDisplayGeometry = {
  roundedWidth: number
  roundedHeight: number
  stageWidth: number
  usesDesktopWideLane: boolean
  needsExpandAction: boolean
  wideBleedLeft: number
  wideBleedRight: number
}

const blockSourceCache = new WeakMap<HTMLElement, BlockSources>()

const queryMermaidCodeElement = (block: HTMLElement) =>
  block.querySelector<HTMLElement>(
    "code.language-mermaid, code[data-language='mermaid'], code"
  ) ?? null

const readRawBlockSource = (block: HTMLElement, codeBlock: HTMLElement | null): string => {
  const candidates = [
    block.dataset.mermaidSource,
    block.dataset.mermaidOriginalSource,
    block.dataset.mermaidRenderedSource,
    codeBlock?.textContent,
    block.textContent,
  ]
  for (const candidate of candidates) {
    if (candidate) return candidate
  }
  return ""
}

export const resolveBlockSources = (block: HTMLElement): BlockSources => {
  const raw = readRawBlockSource(block, queryMermaidCodeElement(block))
  const cached = blockSourceCache.get(block)
  if (cached?.raw === raw) return cached
  const original = extractNormalizedMermaidSource(raw)
  const desired = applyMermaidSoftWrapHints(original)
  const next: BlockSources = {
    raw,
    original,
    desired,
    renderable: desired ? sanitizeRenderableMermaidSource(desired) : "",
  }
  blockSourceCache.set(block, next)
  return next
}

export const isBlockAlreadyRendered = (
  block: HTMLElement,
  themeKey: string,
  desiredSource?: string
): boolean => {
  const state = block.dataset.mermaidRendered
  if (state !== "true" && state !== "error") return false
  if (block.dataset.mermaidTheme !== themeKey) return false
  const targetSource = desiredSource ?? resolveBlockSources(block).desired
  if (!targetSource) return true
  const renderedSource = block.dataset.mermaidRenderedSource
  return (
    renderedSource === targetSource ||
    renderedSource === stripRiskyFlowchartDirectives(targetSource).trim()
  )
}

export const hasMermaidBlockHint = (block: HTMLElement): boolean => {
  const codeBlock = queryMermaidCodeElement(block)
  const codeClassName = (codeBlock?.className ?? "").toLowerCase()
  const codeDataLanguage = (codeBlock?.dataset?.language ?? "").toLowerCase()
  const blockClassName = (block.className ?? "").toLowerCase()
  const blockDataLanguage = (block.dataset?.language ?? "").toLowerCase()
  return (
    blockClassName.includes("aq-mermaid") ||
    blockDataLanguage === "mermaid" ||
    codeClassName.includes("language-mermaid") ||
    codeDataLanguage === "mermaid"
  )
}

export const collectMermaidBlocksInRoot = (root: HTMLElement): HTMLElement[] => {
  const mergedBlocks = new Set<HTMLElement>()
  root
    .querySelectorAll<HTMLElement>(
      "pre > code.language-mermaid, pre.aq-mermaid > code.language-mermaid, pre > code[data-language='mermaid'], pre[data-language='mermaid'] > code"
    )
    .forEach((codeBlock) => {
      const block = codeBlock.closest<HTMLElement>("pre")
      if (block) mergedBlocks.add(block)
    })
  root
    .querySelectorAll<HTMLElement>(
      "pre.aq-mermaid, pre[data-aq-mermaid='true'], pre[data-language='mermaid']"
    )
    .forEach((block) => mergedBlocks.add(block))
  return Array.from(mergedBlocks)
}

export const markMermaidBlockRendered = (
  block: HTMLElement,
  preset: MermaidRuntimePreset,
  renderedSource: string,
  visibleWidth: number
) => {
  block.dataset.mermaidRenderedSource = renderedSource
  block.dataset.mermaidRenderedWidth = String(Math.round(visibleWidth))
  block.dataset.mermaidTheme = preset.themeKey
  block.dataset.mermaidPreset = preset.mode
  block.dataset.mermaidRendered = "true"
  block.dataset.mermaidRetryCount = "0"
  delete block.dataset.mermaidTimeoutRetryCount
  delete block.dataset.mermaidErrorKind
  block.classList.remove("aq-mermaid-error")
}

export const markMermaidBlockError = (
  block: HTMLElement,
  preset: MermaidRuntimePreset,
  desiredSource: string,
  displaySource: string,
  error: unknown
) => {
  block.dataset.mermaidRenderedSource = desiredSource
  block.dataset.mermaidTheme = preset.themeKey
  block.dataset.mermaidPreset = preset.mode
  block.dataset.mermaidRendered = "error"
  block.classList.add("aq-mermaid-error")
  block.style.minHeight = ""
  mountMermaidErrorStateDom(block, { source: displaySource, error })
}

export const measureDesktopWideLaneBounds = (block: HTMLElement): DesktopWideLaneBounds | null => {
  const detailLayout = block.closest<HTMLElement>(".detailLayout")
  const rightRail = detailLayout?.querySelector<HTMLElement>(".rightRail")
  if (!detailLayout || rightRail?.offsetParent == null) {
    return null
  }
  const leftRail = detailLayout.querySelector<HTMLElement>(".leftRail")
  const hasVisibleLeftRail = leftRail?.offsetParent != null
  const leftBound = hasVisibleLeftRail
    ? leftRail.getBoundingClientRect().right + MERMAID_DESKTOP_SAFE_MARGIN_PX
    : MERMAID_DESKTOP_SAFE_MARGIN_PX
  return {
    leftBound,
    rightBound: rightRail.getBoundingClientRect().left - MERMAID_DESKTOP_SAFE_MARGIN_PX,
  }
}

const pickPositiveFinite = (candidate: number, fallback: number): number =>
  Number.isFinite(candidate) && candidate > 0 ? candidate : fallback

const readSvgIntrinsicDimensions = (
  svgElement: SVGSVGElement,
  containerWidth: number
): { intrinsicWidth: number; intrinsicHeight: number } => {
  const viewBoxValues = parseSvgViewBoxNumbers(svgElement.getAttribute("viewBox") || "")
  const viewBoxWidth = viewBoxValues ? viewBoxValues[2] : Number.NaN
  const viewBoxHeight = viewBoxValues ? viewBoxValues[3] : Number.NaN
  const fallbackWidth = pickPositiveFinite(Number(svgElement.getAttribute("width")), containerWidth)
  const fallbackHeight = pickPositiveFinite(
    Number(svgElement.getAttribute("height")),
    Math.max(120, Math.round(fallbackWidth * 0.6))
  )
  return {
    intrinsicWidth: pickPositiveFinite(viewBoxWidth, Math.max(1, fallbackWidth)),
    intrinsicHeight: pickPositiveFinite(viewBoxHeight, Math.max(1, fallbackHeight)),
  }
}

const computeWideLaneAllocation = ({
  containerWidth,
  intrinsicWidth,
  blockRect,
  desktopWideLaneBounds,
  isDesktopViewport,
}: {
  containerWidth: number
  intrinsicWidth: number
  blockRect: DOMRect
  desktopWideLaneBounds: DesktopWideLaneBounds | null
  isDesktopViewport: boolean
}): WideLaneAllocation => {
  const exceedsArticleWidth = intrinsicWidth > containerWidth + MERMAID_EXPAND_THRESHOLD_PX
  if (!isDesktopViewport || !desktopWideLaneBounds || !exceedsArticleWidth) {
    return { maxDisplayWidth: containerWidth, wideBleedLeft: 0, wideBleedRight: 0 }
  }

  const safeLaneWidth = Math.max(
    containerWidth,
    Math.round(desktopWideLaneBounds.rightBound - desktopWideLaneBounds.leftBound)
  )
  const desiredWideWidth = Math.max(
    containerWidth,
    Math.min(intrinsicWidth, MERMAID_DESKTOP_WIDE_MAX_PX, safeLaneWidth)
  )
  const desiredExtra = Math.max(0, desiredWideWidth - containerWidth)
  if (desiredExtra <= 24) {
    return { maxDisplayWidth: containerWidth, wideBleedLeft: 0, wideBleedRight: 0 }
  }

  const leftAllowance = Math.max(0, Math.round(blockRect.left - desktopWideLaneBounds.leftBound))
  const rightAllowance = Math.max(0, Math.round(desktopWideLaneBounds.rightBound - blockRect.right))
  let nextLeftBleed = Math.min(leftAllowance, Math.round(desiredExtra / 2))
  let nextRightBleed = desiredExtra - nextLeftBleed

  if (nextRightBleed > rightAllowance) {
    nextRightBleed = rightAllowance
    nextLeftBleed = Math.min(leftAllowance, desiredExtra - nextRightBleed)
  }
  if (nextLeftBleed > leftAllowance) {
    nextLeftBleed = leftAllowance
    nextRightBleed = Math.min(rightAllowance, desiredExtra - nextLeftBleed)
  }

  const actualWideWidth = containerWidth + nextLeftBleed + nextRightBleed
  if (actualWideWidth <= containerWidth + 24) {
    return { maxDisplayWidth: containerWidth, wideBleedLeft: 0, wideBleedRight: 0 }
  }
  return {
    maxDisplayWidth: actualWideWidth,
    wideBleedLeft: nextLeftBleed,
    wideBleedRight: nextRightBleed,
  }
}

export const computeMermaidDisplayGeometry = ({
  svgElement,
  containerWidth,
  blockRect,
  desktopWideLaneBounds,
  complexityLevel,
  isMobileViewport,
  isDesktopViewport,
}: {
  svgElement: SVGSVGElement
  containerWidth: number
  blockRect: DOMRect
  desktopWideLaneBounds: DesktopWideLaneBounds | null
  complexityLevel: MermaidComplexityLevel
  isMobileViewport: boolean
  isDesktopViewport: boolean
}): MermaidDisplayGeometry => {
  const { intrinsicWidth, intrinsicHeight } = readSvgIntrinsicDimensions(svgElement, containerWidth)
  const allocation = computeWideLaneAllocation({
    containerWidth,
    intrinsicWidth,
    blockRect,
    desktopWideLaneBounds,
    isDesktopViewport,
  })
  const maxDisplayWidth =
    complexityLevel === "high"
      ? Math.min(allocation.maxDisplayWidth, Math.max(containerWidth, 860))
      : allocation.maxDisplayWidth
  const maxReadableHeight = isMobileViewport
    ? Number.POSITIVE_INFINITY
    : Math.min(760, Math.floor(window.innerHeight * 0.74))
  const usesDesktopWideLane = complexityLevel !== "high" && maxDisplayWidth > containerWidth + 24
  const horizontalInset = isMobileViewport ? 20 : 40
  const effectiveMaxDisplayWidth = Math.max(240, maxDisplayWidth - horizontalInset)

  let scale = 1
  if (intrinsicWidth > effectiveMaxDisplayWidth) {
    scale = Math.min(scale, effectiveMaxDisplayWidth / intrinsicWidth)
  }
  if (intrinsicHeight * scale > maxReadableHeight) {
    scale = Math.min(scale, maxReadableHeight / intrinsicHeight)
  }
  if (complexityLevel === "high" && !isMobileViewport) {
    scale = Math.min(scale, MERMAID_COMPLEX_SCALE_CAP)
  }

  return {
    roundedWidth: Math.max(1, Math.round(intrinsicWidth * scale)),
    roundedHeight: Math.max(1, Math.round(intrinsicHeight * scale)),
    stageWidth: usesDesktopWideLane ? maxDisplayWidth : containerWidth,
    usesDesktopWideLane,
    needsExpandAction: intrinsicWidth > 0,
    wideBleedLeft: allocation.wideBleedLeft,
    wideBleedRight: allocation.wideBleedRight,
  }
}

const stageClickListenerMap = new WeakMap<HTMLElement, (event: MouseEvent) => void>()
const stageKeyListenerMap = new WeakMap<HTMLElement, (event: KeyboardEvent) => void>()

const createToolbarSeparator = (): HTMLSpanElement => {
  const separator = document.createElement("span")
  separator.className = "aq-mermaid-ctrl-sep"
  separator.setAttribute?.("role", "separator")
  separator.setAttribute?.("aria-orientation", "vertical")
  separator.setAttribute?.("aria-hidden", "true")
  return separator
}

const mountInlineMermaidToolbar = ({
  block,
  stage,
  sourceText,
  onTriggerOverlay,
  overlayT,
}: {
  block: HTMLElement
  stage: HTMLElement
  sourceText: string
  onTriggerOverlay: (trigger?: HTMLElement | null) => void
  overlayT: ReturnType<typeof resolveOverlayTranslations>
}) => {
  const meta = detectMermaidDiagramType(sourceText)
  block.dataset.mermaidType = meta.key

  const badge = document.createElement("span")
  badge.className = "aq-mermaid-badge"
  badge.setAttribute?.("aria-hidden", "true")
  badge.textContent = meta.label
  block.appendChild(badge)

  const liveRegion = document.createElement("span")
  liveRegion.className = "aq-mermaid-live aq-sr-only"
  liveRegion.setAttribute?.("aria-live", "polite")
  const announce = (msg: string) => {
    liveRegion.textContent = ""
    liveRegion.textContent = msg
  }

  const controls = document.createElement("div")
  controls.className = "aq-mermaid-controls"
  controls.setAttribute?.("role", "toolbar")
  controls.setAttribute?.("aria-label", overlayT.mermaidToolbarAria)

  const expandButton = document.createElement("button")
  expandButton.type = "button"
  expandButton.className = "aq-mermaid-ctrl-btn aq-mermaid-expand-btn"
  expandButton.setAttribute?.("aria-label", overlayT.mermaidExpandAria)
  expandButton.setAttribute?.("title", overlayT.mermaidExpandAria)
  expandButton.innerHTML = MERMAID_ICON_EXPAND
  expandButton.addEventListener?.("click", (event) => {
    event.stopPropagation?.()
    onTriggerOverlay(expandButton)
  })

  if (typeof controls.appendChild !== "function") {
    block.appendChild(expandButton)
    return
  }

  const downloadButton = document.createElement("button")
  downloadButton.type = "button"
  downloadButton.className = "aq-mermaid-ctrl-btn aq-mermaid-download-btn"
  downloadButton.setAttribute?.("aria-label", overlayT.mermaidDownloadSvgAria)
  downloadButton.setAttribute?.("title", overlayT.mermaidDownloadSvgAria)
  downloadButton.innerHTML = MERMAID_ICON_DOWNLOAD
  let downloadTimer: ReturnType<typeof setTimeout> | null = null
  downloadButton.addEventListener?.("click", (event) => {
    event.stopPropagation?.()
    const svgMarkup = stage.querySelector?.("svg")?.outerHTML ?? ""
    if (!svgMarkup) return
    void import("src/libs/markdown/mermaidOverlayExport").then(({ downloadMermaidSvg }) => {
      const ok = downloadMermaidSvg(svgMarkup, buildMermaidDownloadFilename(sourceText, "svg"))
      if (downloadTimer !== null) {
        clearTimeout(downloadTimer)
        downloadTimer = null
      }
      if (ok) {
        downloadButton.setAttribute?.("data-copied", "true")
        downloadButton.setAttribute?.("aria-label", overlayT.mermaidDownloadDone)
        downloadButton.setAttribute?.("title", overlayT.mermaidDownloadDone)
        downloadButton.innerHTML = MERMAID_ICON_CHECK
        announce(overlayT.mermaidDownloadDone)
      } else {
        downloadButton.removeAttribute?.("data-copied")
        announce(overlayT.mermaidDownloadFailed)
      }
      downloadTimer = setTimeout(() => {
        downloadTimer = null
        downloadButton.removeAttribute?.("data-copied")
        downloadButton.setAttribute?.("aria-label", overlayT.mermaidDownloadSvgAria)
        downloadButton.setAttribute?.("title", overlayT.mermaidDownloadSvgAria)
        downloadButton.innerHTML = MERMAID_ICON_DOWNLOAD
      }, 1400)
    })
  })
  controls.appendChild(downloadButton)
  controls.appendChild(createToolbarSeparator())

  const trimmedSource = sourceText.trim()
  if (trimmedSource) {
    const copyButton = document.createElement("button")
    copyButton.type = "button"
    copyButton.className = "aq-mermaid-ctrl-btn aq-mermaid-copy-btn"
    copyButton.setAttribute?.("aria-label", overlayT.mermaidCopyCodeAria)
    copyButton.setAttribute?.("title", overlayT.mermaidCopyCode)
    copyButton.innerHTML = MERMAID_ICON_COPY

    let resetTimer: ReturnType<typeof setTimeout> | null = null
    copyButton.addEventListener?.("click", (event) => {
      event.stopPropagation?.()
      void copyTextToClipboard(sourceText).then((ok) => {
        if (resetTimer !== null) {
          clearTimeout(resetTimer)
          resetTimer = null
        }
        if (ok) {
          copyButton.setAttribute?.("data-copied", "true")
          copyButton.setAttribute?.("aria-label", overlayT.mermaidCopyDone)
          copyButton.setAttribute?.("title", overlayT.mermaidCopyDone)
          copyButton.innerHTML = MERMAID_ICON_CHECK
          announce(overlayT.mermaidCopyDone)
        } else {
          copyButton.removeAttribute?.("data-copied")
          copyButton.setAttribute?.("aria-label", overlayT.mermaidCopyFailed)
          copyButton.setAttribute?.("title", overlayT.mermaidCopyFailed)
          announce(overlayT.mermaidCopyFailed)
        }
        resetTimer = setTimeout(() => {
          resetTimer = null
          copyButton.removeAttribute?.("data-copied")
          copyButton.setAttribute?.("aria-label", overlayT.mermaidCopyCodeAria)
          copyButton.setAttribute?.("title", overlayT.mermaidCopyCode)
          copyButton.innerHTML = MERMAID_ICON_COPY
        }, 1400)
      })
    })
    controls.appendChild(copyButton)
    controls.appendChild(createToolbarSeparator())
  }

  controls.appendChild(expandButton)
  installToolbarRovingFocus(controls)
  block.appendChild(controls)
  block.appendChild(liveRegion)
}

export const applyRenderedMermaidDom = ({
  block,
  stage,
  svgElement,
  geometry,
  sourceText = "",
  onTriggerOverlay,
}: {
  block: HTMLElement
  stage: HTMLDivElement
  svgElement: SVGSVGElement
  geometry: MermaidDisplayGeometry
  sourceText?: string
  onTriggerOverlay: (trigger?: HTMLElement | null) => void
}) => {
  const overlayT = resolveOverlayTranslations()
  const overflowValue = geometry.usesDesktopWideLane ? "visible" : "auto"
  stage.style.width = geometry.usesDesktopWideLane ? `${geometry.stageWidth}px` : "100%"
  stage.style.minHeight = `${geometry.roundedHeight}px`
  stage.style.display = "flex"
  stage.style.justifyContent = "center"
  stage.style.overflowX = overflowValue
  block.style.overflowX = overflowValue
  stage.style.setProperty("-webkit-overflow-scrolling", "touch")
  block.style.setProperty("-webkit-overflow-scrolling", "touch")
  block.dataset.mermaidWide = geometry.usesDesktopWideLane ? "true" : "false"
  block.dataset.mermaidExpandable = geometry.needsExpandAction ? "true" : "false"
  block.style.setProperty("--aq-mermaid-wide-width", `${geometry.stageWidth}px`)
  block.style.setProperty("--aq-mermaid-bleed-left", `${geometry.wideBleedLeft}px`)
  block.style.setProperty("--aq-mermaid-bleed-right", `${geometry.wideBleedRight}px`)

  svgElement.setAttribute("preserveAspectRatio", "xMidYMin meet")
  svgElement.style.width = `${geometry.roundedWidth}px`
  svgElement.style.height = `${geometry.roundedHeight}px`
  svgElement.style.maxWidth = "100%"
  svgElement.style.maxHeight = "none"
  svgElement.style.minHeight = "0"
  svgElement.style.objectFit = "contain"
  svgElement.style.margin = "0 auto"
  svgElement.removeAttribute("width")
  svgElement.removeAttribute("height")

  stage.title = overlayT.mermaidStageHint
  stage.tabIndex = 0
  stage.setAttribute?.("role", "button")
  stage.setAttribute?.("aria-label", overlayT.mermaidExpandAria)
  const prevStageListener = stageClickListenerMap.get(stage)
  if (prevStageListener) {
    stage.removeEventListener?.("click", prevStageListener)
  }
  const nextStageListener = (event: MouseEvent) => {
    if (!shouldIgnoreStageClickForZoom(event) && !wasInlineMermaidRecentlyDragged(block)) {
      onTriggerOverlay(stage)
    }
  }
  stageClickListenerMap.set(stage, nextStageListener)
  stage.addEventListener?.("click", nextStageListener)

  const prevStageKeyListener = stageKeyListenerMap.get(stage)
  if (prevStageKeyListener) {
    stage.removeEventListener?.("keydown", prevStageKeyListener)
  }
  const nextStageKeyListener = (event: KeyboardEvent) => {
    if (event.key !== "Enter") return
    event.preventDefault?.()
    onTriggerOverlay(stage)
  }
  stageKeyListenerMap.set(stage, nextStageKeyListener)
  stage.addEventListener?.("keydown", nextStageKeyListener)

  block.querySelectorAll(".aq-mermaid-badge").forEach((node) => node.remove())
  block.querySelectorAll(".aq-mermaid-live").forEach((node) => node.remove())
  block.querySelectorAll(".aq-mermaid-controls").forEach((node) => node.remove())
  block.querySelectorAll(".aq-mermaid-expand-btn").forEach((node) => node.remove())
  if (geometry.needsExpandAction) {
    mountInlineMermaidToolbar({
      block,
      stage,
      sourceText,
      onTriggerOverlay,
      overlayT,
    })
    mountInlineMermaidHudDom(block, overlayT)
    attachInlineMermaidPanZoom(block)
  }

  block.style.minHeight = ""
  stage.style.minHeight = ""
  stage.style.minWidth = "0"
}
