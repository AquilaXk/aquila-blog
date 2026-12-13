import { RefObject, useEffect } from "react"
import useScheme from "src/hooks/useScheme"
import { copyTextToClipboard } from "src/libs/clipboard"
import { useLanguage } from "src/libs/language"
import {
  MERMAID_ICON_CHECK,
  MERMAID_ICON_COPY,
  MERMAID_ICON_DOWNLOAD,
  buildMermaidDownloadFilename,
  detectMermaidDiagramType,
} from "src/libs/markdown/mermaidDiagramMeta"
import {
  attachInlineMermaidPanZoom,
  syncInlineMermaidHudLabels,
  wasInlineMermaidRecentlyDragged,
} from "src/libs/markdown/mermaidInlinePanZoom"
import { installToolbarRovingFocus } from "src/libs/markdown/mermaidPanZoom"
import {
  resolveOverlayTranslations,
  shouldIgnoreStageClickForZoom,
} from "src/libs/markdown/mermaidOverlayControls"
import { shouldScheduleFromMermaidMutations } from "src/libs/markdown/mermaidRuntimeMutations"
import type { createMermaidRuntimeController } from "src/libs/markdown/mermaidRuntimeRender"

type MermaidRuntimeController = ReturnType<typeof createMermaidRuntimeController>

interface MermaidEffectOptions {
  observeMutations?: boolean
  forceScheme?: "dark" | "light"
  allowDesktopWideLane?: boolean
  lazyViewport?: boolean
}

export const shouldScheduleMermaidResize = (lastWidth: number, nextWidth: number) =>
  Math.abs(Math.floor(nextWidth) - Math.floor(lastWidth)) >= 2

const hasAnyUnrenderedMermaidPre = (root: HTMLElement): boolean =>
  typeof root.querySelector === "function"
    ? root.querySelector('pre.aq-mermaid, pre code.language-mermaid, pre[data-aq-mermaid="true"]') !== null
    : true

const hasAnyPrerenderedMermaid = (root: HTMLElement): boolean =>
  typeof root.querySelector === "function"
    ? root.querySelector('[data-mermaid-prerendered="true"]') !== null
    : false

const syncInlineMermaidLabels = (root: HTMLElement) => {
  if (typeof root.querySelectorAll !== "function") return
  const overlayT = resolveOverlayTranslations(root.ownerDocument)
  root
    .querySelectorAll<HTMLElement>('[data-mermaid-prerendered="true"], [data-aq-mermaid="true"]')
    .forEach((diagram) => {
      const controls = diagram.querySelector<HTMLElement>(".aq-mermaid-controls")
      if (controls) {
        controls.setAttribute("aria-label", overlayT.mermaidToolbarAria)
        const dl = controls.querySelector<HTMLButtonElement>(".aq-mermaid-download-btn")
        if (dl && !dl.hasAttribute("data-copied")) {
          dl.setAttribute("aria-label", overlayT.mermaidDownloadSvgAria)
          dl.setAttribute("title", overlayT.mermaidDownloadSvgAria)
        }
        const cp = controls.querySelector<HTMLButtonElement>(".aq-mermaid-copy-btn")
        if (cp && !cp.hasAttribute("data-copied")) {
          cp.setAttribute("aria-label", overlayT.mermaidCopyCodeAria)
          cp.setAttribute("title", overlayT.mermaidCopyCode)
        }
        const ex = controls.querySelector<HTMLButtonElement>(".aq-mermaid-expand-btn")
        if (ex) {
          ex.setAttribute("aria-label", overlayT.mermaidExpandAria)
          ex.setAttribute("title", overlayT.mermaidExpandAria)
        }
      }
      const stageEl = diagram.querySelector<HTMLElement>(".aq-mermaid-stage")
      if (stageEl) {
        const sourceText = diagram.getAttribute("data-mermaid-source") || ""
        const badgeLabel =
          diagram.querySelector<HTMLElement>(".aq-mermaid-badge")?.textContent?.trim() ||
          detectMermaidDiagramType(sourceText).label
        stageEl.setAttribute("title", overlayT.mermaidStageHint)
        stageEl.setAttribute("aria-label", `${badgeLabel} — ${overlayT.mermaidExpandAria}`)
      }
      syncInlineMermaidHudLabels(diagram, overlayT)
    })
}

const useMermaidEffect = (
  rootRef?: RefObject<HTMLElement | null>,
  contentKey?: string,
  enabled = true,
  options?: MermaidEffectOptions
) => {
  const [scheme] = useScheme()
  const { language } = useLanguage()
  const shouldLogMermaidWarnings = process.env.NODE_ENV !== "production"
  const observeMutations = options?.observeMutations ?? true
  const allowDesktopWideLane = options?.allowDesktopWideLane ?? true
  const lazyViewport = options?.lazyViewport ?? false
  const effectiveScheme = options?.forceScheme ?? (scheme === "dark" ? "dark" : "light")

  useEffect(() => {
    if (!enabled) return
    const root = rootRef?.current
    if (!root) return
    syncInlineMermaidLabels(root)
  }, [contentKey, enabled, language, rootRef])

  useEffect(() => {
    if (!enabled) return
    const root = rootRef?.current
    if (!root) return

    let disposed = false
    let overlayCleanup: (() => void) | null = null
    const prerenderedTimers = new Set<ReturnType<typeof setTimeout>>()
    const prerenderedButtonTimers = new WeakMap<
      HTMLButtonElement,
      ReturnType<typeof setTimeout>
    >()
    const prerenderedCleanups: Array<() => void> = []

    const scheduleButtonReset = (btn: HTMLButtonElement, callback: () => void) => {
      const prevTimer = prerenderedButtonTimers.get(btn)
      if (prevTimer !== undefined) {
        clearTimeout(prevTimer)
        prerenderedTimers.delete(prevTimer)
      }
      const timerId = setTimeout(() => {
        prerenderedTimers.delete(timerId)
        prerenderedButtonTimers.delete(btn)
        if (!disposed) callback()
      }, 1400)
      prerenderedTimers.add(timerId)
      prerenderedButtonTimers.set(btn, timerId)
    }

    const announceDiagramStatus = (diagramEl: HTMLElement, message: string) => {
      const liveEl = diagramEl.querySelector<HTMLElement>(".aq-mermaid-live")
      if (!liveEl) return
      liveEl.textContent = ""
      liveEl.textContent = message
    }

    const handlePrerenderedOpen = (diagramEl: HTMLElement, trigger?: HTMLElement | null) => {
      const svgNode = diagramEl.querySelector(".aq-mermaid-stage > svg") ?? diagramEl.querySelector("svg")
      if (!svgNode) return
      const svgMarkup = svgNode.outerHTML
      const sourceText = diagramEl.getAttribute("data-mermaid-source") || ""
      void import("src/libs/markdown/mermaidRuntimeOverlay").then(({ openMermaidOverlay }) => {
        if (disposed || !diagramEl.isConnected) return
        overlayCleanup = openMermaidOverlay(svgMarkup, overlayCleanup, sourceText, {
          trigger: trigger ?? diagramEl.querySelector<HTMLElement>(".aq-mermaid-stage") ?? diagramEl,
        })
      })
    }

    const handlePrerenderedCopy = (diagramEl: HTMLElement, copyBtn: HTMLButtonElement) => {
      const sourceText = diagramEl.getAttribute("data-mermaid-source") || ""
      if (!sourceText.trim()) return
      const overlayT = resolveOverlayTranslations(root.ownerDocument)
      void copyTextToClipboard(sourceText).then((ok) => {
        if (disposed) return
        if (ok) {
          copyBtn.setAttribute("data-copied", "true")
          copyBtn.setAttribute("aria-label", overlayT.mermaidCopyDone)
          copyBtn.setAttribute("title", overlayT.mermaidCopyDone)
          copyBtn.innerHTML = MERMAID_ICON_CHECK
          announceDiagramStatus(diagramEl, overlayT.mermaidCopyDone)
        } else {
          copyBtn.removeAttribute("data-copied")
          copyBtn.setAttribute("aria-label", overlayT.mermaidCopyFailed)
          copyBtn.setAttribute("title", overlayT.mermaidCopyFailed)
          announceDiagramStatus(diagramEl, overlayT.mermaidCopyFailed)
        }
        scheduleButtonReset(copyBtn, () => {
          const latestT = resolveOverlayTranslations(root.ownerDocument)
          copyBtn.removeAttribute("data-copied")
          copyBtn.setAttribute("aria-label", latestT.mermaidCopyCodeAria)
          copyBtn.setAttribute("title", latestT.mermaidCopyCode)
          copyBtn.innerHTML = MERMAID_ICON_COPY
        })
      })
    }

    const handlePrerenderedDownload = (diagramEl: HTMLElement, downloadBtn: HTMLButtonElement) => {
      const svgNode = diagramEl.querySelector(".aq-mermaid-stage > svg") ?? diagramEl.querySelector("svg")
      if (!svgNode) return
      const svgMarkup = svgNode.outerHTML
      const sourceText = diagramEl.getAttribute("data-mermaid-source") || ""
      const overlayT = resolveOverlayTranslations(root.ownerDocument)
      void import("src/libs/markdown/mermaidOverlayExport").then(({ downloadMermaidSvg }) => {
        if (disposed) return
        const ok = downloadMermaidSvg(svgMarkup, buildMermaidDownloadFilename(sourceText, "svg"))
        if (ok) {
          downloadBtn.setAttribute("data-copied", "true")
          downloadBtn.setAttribute("aria-label", overlayT.mermaidDownloadDone)
          downloadBtn.setAttribute("title", overlayT.mermaidDownloadDone)
          downloadBtn.innerHTML = MERMAID_ICON_CHECK
          announceDiagramStatus(diagramEl, overlayT.mermaidDownloadDone)
        } else {
          downloadBtn.removeAttribute("data-copied")
          announceDiagramStatus(diagramEl, overlayT.mermaidDownloadFailed)
        }
        scheduleButtonReset(downloadBtn, () => {
          const latestT = resolveOverlayTranslations(root.ownerDocument)
          downloadBtn.removeAttribute("data-copied")
          downloadBtn.setAttribute("aria-label", latestT.mermaidDownloadSvgAria)
          downloadBtn.setAttribute("title", latestT.mermaidDownloadSvgAria)
          downloadBtn.innerHTML = MERMAID_ICON_DOWNLOAD
        })
      })
    }

    const handlePrerenderedClick = (event: MouseEvent) => {
      const target = event.target
      if (!(target instanceof Element)) return
      const diagram = target.closest<HTMLElement>('[data-mermaid-prerendered="true"]')
      if (!diagram || !root.contains(diagram)) return

      const copyBtn = target.closest<HTMLButtonElement>(".aq-mermaid-copy-btn")
      if (copyBtn) {
        event.stopPropagation()
        handlePrerenderedCopy(diagram, copyBtn)
        return
      }

      const downloadBtn = target.closest<HTMLButtonElement>(".aq-mermaid-download-btn")
      if (downloadBtn) {
        event.stopPropagation()
        handlePrerenderedDownload(diagram, downloadBtn)
        return
      }

      const expandBtn = target.closest<HTMLButtonElement>(".aq-mermaid-expand-btn")
      if (expandBtn) {
        event.stopPropagation()
        handlePrerenderedOpen(diagram, expandBtn)
        return
      }

      if (target.closest('[data-aq-mermaid-hud="true"]')) return
      if (shouldIgnoreStageClickForZoom(event)) return
      if (wasInlineMermaidRecentlyDragged(diagram)) return
      const stageEl = diagram.querySelector<HTMLElement>(".aq-mermaid-stage")
      handlePrerenderedOpen(diagram, stageEl ?? diagram)
    }

    const handlePrerenderedKeyDown = (event: KeyboardEvent) => {
      if (event.key !== "Enter") return
      const target = event.target
      if (!(target instanceof Element)) return
      if (target.closest('button, a, .aq-mermaid-controls, [data-aq-mermaid-hud="true"]')) return
      const diagram = target.closest<HTMLElement>('[data-mermaid-prerendered="true"]')
      if (!diagram || !root.contains(diagram)) return
      event.preventDefault()
      handlePrerenderedOpen(diagram, target as HTMLElement)
    }

    const handlePrerenderedKeyUp = (event: KeyboardEvent) => {
      if (event.key !== " " && event.code !== "Space") return
      const target = event.target
      if (!(target instanceof Element)) return
      if (!target.classList.contains("aq-mermaid-stage")) return
      const diagram = target.closest<HTMLElement>('[data-mermaid-prerendered="true"]')
      if (!diagram || !root.contains(diagram)) return
      if (wasInlineMermaidRecentlyDragged(diagram)) return
      event.preventDefault()
      handlePrerenderedOpen(diagram, target as HTMLElement)
    }

    const hasPrerendered = hasAnyPrerenderedMermaid(root)
    if (hasPrerendered) {
      syncInlineMermaidLabels(root)
      root.querySelectorAll<HTMLElement>('[data-mermaid-prerendered="true"]').forEach((diagram) => {
        const controls = diagram.querySelector<HTMLElement>(".aq-mermaid-controls")
        if (controls) {
          prerenderedCleanups.push(installToolbarRovingFocus(controls))
        }
        prerenderedCleanups.push(attachInlineMermaidPanZoom(diagram))
      })
      root.addEventListener("click", handlePrerenderedClick)
      root.addEventListener("keydown", handlePrerenderedKeyDown)
      root.addEventListener("keyup", handlePrerenderedKeyUp)
    }

    const cleanupPrerendered = () => {
      prerenderedTimers.forEach((id) => clearTimeout(id))
      prerenderedTimers.clear()
      while (prerenderedCleanups.length > 0) {
        prerenderedCleanups.pop()?.()
      }
      if (hasPrerendered) {
        root.removeEventListener("click", handlePrerenderedClick)
        root.removeEventListener("keydown", handlePrerenderedKeyDown)
        root.removeEventListener("keyup", handlePrerenderedKeyUp)
      }
    }

    const needsClientMermaidRuntime = observeMutations || hasAnyUnrenderedMermaidPre(root)
    if (!needsClientMermaidRuntime) {
      return () => {
        disposed = true
        overlayCleanup?.()
        overlayCleanup = null
        cleanupPrerendered()
      }
    }

    let running = false
    let rerunRequested = false
    let pendingForceResetCache = false
    let mutationObserver: MutationObserver | null = null
    let scheduledRunFrame: number | null = null
    let controller: MermaidRuntimeController | null = null
    let controllerPromise: Promise<MermaidRuntimeController | null> | null = null
    const retryTimers = new Set<number>()

    const ensureController = (): Promise<MermaidRuntimeController | null> => {
      if (controller) return Promise.resolve(controller)
      if (controllerPromise) return controllerPromise
      controllerPromise = Promise.all([
        import("src/libs/markdown/mermaidRuntimeConfig"),
        import("src/libs/markdown/mermaidRuntimeRender"),
      ]).then(([{ resolveMermaidPreset }, { createMermaidRuntimeController }]) => {
        if (disposed) return null
        const preset = resolveMermaidPreset(effectiveScheme)
        controller = createMermaidRuntimeController({
          root,
          preset,
          scheme: effectiveScheme,
          allowDesktopWideLane,
          lazyViewport,
          shouldLogMermaidWarnings,
          isDisposed: () => disposed,
          retryTimers,
        })
        return controller
      })
      return controllerPromise
    }

    const scheduleRun = (forceResetCache = false) => {
      if (disposed) return
      if (!hasAnyUnrenderedMermaidPre(root)) return
      if (forceResetCache) pendingForceResetCache = true
      if (typeof document !== "undefined" && document.visibilityState !== "visible") {
        rerunRequested = true
        return
      }
      if (running) {
        rerunRequested = true
        return
      }
      if (controller) {
        controller.resetLayoutCache(pendingForceResetCache)
        pendingForceResetCache = false
      }
      rerunRequested = false
      if (scheduledRunFrame !== null) return
      scheduledRunFrame = window.requestAnimationFrame(() => {
        scheduledRunFrame = null
        void run()
      })
    }

    const run = async () => {
      if (disposed) return
      if (running) {
        rerunRequested = true
        return
      }

      running = true

      try {
        const activeController = await ensureController()
        if (!activeController || disposed) return
        if (pendingForceResetCache) {
          activeController.resetLayoutCache(true)
          pendingForceResetCache = false
        }
        await activeController.renderMermaidBlocks()
      } catch (error) {
        if (shouldLogMermaidWarnings) {
          console.warn(error)
        }
      } finally {
        running = false
        if (rerunRequested && !disposed) {
          const nextForceReset = pendingForceResetCache
          rerunRequested = false
          pendingForceResetCache = false
          scheduleRun(nextForceReset)
        }
      }
    }

    scheduleRun()
    const handleVisibilityChange = () => {
      if (document.visibilityState === "visible") {
        scheduleRun(true)
      }
    }
    let lastObservedWidth = Math.floor(root.getBoundingClientRect().width)
    const resizeObserver =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(() => {
            const nextWidth = Math.floor(root.getBoundingClientRect().width)
            if (!shouldScheduleMermaidResize(lastObservedWidth, nextWidth)) return
            lastObservedWidth = nextWidth
            scheduleRun(true)
          })
        : null
    resizeObserver?.observe(root)
    mutationObserver =
      observeMutations && typeof MutationObserver !== "undefined"
        ? new MutationObserver((mutations) => {
            if (!shouldScheduleFromMermaidMutations(mutations)) return
            scheduleRun()
          })
        : null
    mutationObserver?.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
    })
    document.addEventListener("visibilitychange", handleVisibilityChange)

    return () => {
      disposed = true
      overlayCleanup?.()
      overlayCleanup = null
      cleanupPrerendered()
      controller?.dispose()
      resizeObserver?.disconnect()
      mutationObserver?.disconnect()
      document.removeEventListener("visibilitychange", handleVisibilityChange)
      retryTimers.forEach((timerId) => window.clearTimeout(timerId))
      retryTimers.clear()
      if (scheduledRunFrame !== null) {
        window.cancelAnimationFrame(scheduledRunFrame)
        scheduledRunFrame = null
      }
    }
  }, [
    allowDesktopWideLane,
    contentKey,
    effectiveScheme,
    enabled,
    lazyViewport,
    observeMutations,
    rootRef,
    shouldLogMermaidWarnings,
  ])

  return
}

export default useMermaidEffect
