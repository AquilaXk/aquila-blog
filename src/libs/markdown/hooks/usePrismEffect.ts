import { RefObject, useEffect, useLayoutEffect } from "react"
import {
  PRISM_DEFAULT_MUTATION_DEBOUNCE_MS,
  PRISM_INITIAL_HYDRATION_TIMEOUT_MS,
  createPrismEffectRuntime,
} from "src/libs/markdown/prismEffectRuntime"

type PrismEffectOptions = {
  observeMutations?: boolean
  mutationDebounceMs?: number
}

const usePrismHydrationEffect = typeof window === "undefined" ? useEffect : useLayoutEffect

const usePrismEffect = (
  rootRef: RefObject<HTMLElement | null>,
  contentKey: string,
  enabled = true,
  options?: PrismEffectOptions
) => {
  const observeMutations = options?.observeMutations ?? true
  const mutationDebounceMs =
    typeof options?.mutationDebounceMs === "number"
      ? Math.max(16, options.mutationDebounceMs)
      : PRISM_DEFAULT_MUTATION_DEBOUNCE_MS

  usePrismHydrationEffect(() => {
    if (!enabled) return

    let disposed = false
    let hydrationSettled = false
    let running = false
    let rerunRequested = false
    let scheduledRunTimer: number | null = null
    let initialRunTimer: number | null = null
    let idleHandle: number | null = null
    let initialRunScheduled = false
    let intersectionObserver: IntersectionObserver | null = null
    const root = rootRef.current
    if (!root) return

    const runtime = createPrismEffectRuntime({
      root,
      isDisposed: () => disposed,
    })

    const run = async () => {
      if (disposed) return
      if (running) {
        rerunRequested = true
        return
      }
      running = true
      try {
        do {
          rerunRequested = false
          const targets = runtime.collectTargetBlocks()
          if (!targets.length) continue
          await runtime.highlightCodeBlocks(targets)
        } while (!disposed && rerunRequested)
      } catch (error) {
        console.warn(error)
      } finally {
        running = false
      }
    }

    const scheduleRun = ({ fullRescan = false, block }: { fullRescan?: boolean; block?: HTMLElement } = {}) => {
      if (disposed) return
      if (fullRescan) {
        runtime.requestFullRescan()
      }
      if (block) {
        runtime.queueBlock(block)
      }
      if (!hydrationSettled) return
      if (scheduledRunTimer !== null) return
      scheduledRunTimer = window.setTimeout(() => {
        scheduledRunTimer = null
        void run()
      }, mutationDebounceMs)
    }

    const scheduleInitialRun = () => {
      if (initialRunScheduled || disposed) return
      initialRunScheduled = true

      if (runtime.hasImmediateHighlightWork()) {
        hydrationSettled = true
        runtime.requestFullRescan()
        void run()
      }

      const pendingNonStatic = runtime.collectPendingNonStaticBlocks()
      if (pendingNonStatic.length === 0) {
        hydrationSettled = true
        return
      }

      if (typeof IntersectionObserver !== "undefined") {
        const blockLanguageMap = new Map<Element, { block: HTMLElement; language: string }>()
        intersectionObserver = new IntersectionObserver(
          (entries) => {
            if (disposed) return
            const visibleBlocks: HTMLElement[] = []
            const visibleLanguages: string[] = []
            for (const entry of entries) {
              if (!entry.isIntersecting) continue
              const item = blockLanguageMap.get(entry.target)
              if (!item) continue
              intersectionObserver?.unobserve(entry.target)
              blockLanguageMap.delete(entry.target)
              visibleBlocks.push(item.block)
              visibleLanguages.push(item.language)
            }
            if (visibleBlocks.length > 0) {
              hydrationSettled = true
              void runtime.prefetchLanguages(visibleLanguages).then(() => {
                if (disposed) return
                for (const block of visibleBlocks) runtime.queueBlock(block)
                void run()
              })
            }
          },
          { rootMargin: "240px 0px" }
        )
        for (const item of pendingNonStatic) {
          const target = item.block.closest(".aq-code-block") ?? item.block
          blockLanguageMap.set(target, item)
          intersectionObserver.observe(target)
        }
      }

      const idleWindow = window as Window & {
        requestIdleCallback?: (
          callback: IdleRequestCallback,
          options?: IdleRequestOptions
        ) => number
        cancelIdleCallback?: (id: number) => void
      }

      const prefetchRemaining = () => {
        if (disposed) return
        hydrationSettled = true
        const remainingLanguages = pendingNonStatic.map((item) => item.language)
        void runtime.prefetchLanguages(remainingLanguages).then(() => {
          if (disposed) return
          scheduleRun({ fullRescan: true })
        })
      }

      if (typeof idleWindow.requestIdleCallback === "function") {
        idleHandle = idleWindow.requestIdleCallback(
          () => {
            idleHandle = null
            prefetchRemaining()
          },
          { timeout: PRISM_INITIAL_HYDRATION_TIMEOUT_MS }
        )
        return
      }

      initialRunTimer = window.setTimeout(() => {
        initialRunTimer = null
        prefetchRemaining()
      }, PRISM_INITIAL_HYDRATION_TIMEOUT_MS)
    }

    scheduleInitialRun()

    const observer =
      observeMutations && typeof MutationObserver !== "undefined"
        ? new MutationObserver((mutations) => {
            if (disposed) return
            runtime.handleMutationRecords(mutations, scheduleRun)
          })
        : null

    observer?.observe(root, {
      childList: true,
      subtree: true,
      characterData: true,
      attributes: true,
      attributeFilter: ["class", "data-language", "data-theme"],
    })

    return () => {
      disposed = true
      if (scheduledRunTimer !== null) {
        window.clearTimeout(scheduledRunTimer)
        scheduledRunTimer = null
      }
      if (initialRunTimer !== null) {
        window.clearTimeout(initialRunTimer)
        initialRunTimer = null
      }
      if (idleHandle !== null) {
        const idleWindow = window as Window & {
          cancelIdleCallback?: (id: number) => void
        }
        if (typeof idleWindow.cancelIdleCallback === "function") {
          idleWindow.cancelIdleCallback(idleHandle)
        } else {
          window.clearTimeout(idleHandle)
        }
        idleHandle = null
      }
      observer?.disconnect()
      intersectionObserver?.disconnect()
    }
  }, [contentKey, enabled, mutationDebounceMs, observeMutations, rootRef])
}

export default usePrismEffect
