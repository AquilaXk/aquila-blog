import type { Dispatch, MutableRefObject, SetStateAction } from "react"
import {
  RIGHT_RAIL_HYBRID_MIN_VIEWPORT_PX,
  applyHybridRail,
  clearInlineRailStyle,
  invalidateStickyBlockingAncestorCache,
  measureHybridRail,
  resolveRailTopOffset,
  type HybridRailMetrics,
} from "./PostDetailRailModel"
import {
  createObserverRegistry,
  createRafScheduler,
  measureHeadingOffsets,
  resolveActiveTocIdFromOffsets,
  type HeadingOffset,
  type TocItem,
} from "./PostDetailTocModel"

export type RailUiState = {
  showDetailedToc: boolean
  rightHybridRailActive: boolean
}

export const INITIAL_RAIL_UI_STATE: RailUiState = {
  showDetailedToc: false,
  rightHybridRailActive: false,
}

export type PostDetailScrollControllerParams = {
  article: HTMLElement
  bodyRef: MutableRefObject<HTMLDivElement | null>
  rightRailRef: MutableRefObject<HTMLElement | null>
  rightRailInnerRef: MutableRefObject<HTMLElement | null>
  visibleTocItemsRef: MutableRefObject<TocItem[]>
  headingOffsetsRef: MutableRefObject<HeadingOffset[]>
  railTopOffsetRef: MutableRefObject<number>
  bodyRangeRef: MutableRefObject<{ topDoc: number; bottomDoc: number }>
  tocScrollLockRef: MutableRefObject<{ id: string; until: number } | null>
  showBackToTopRef: MutableRefObject<boolean>
  showStickyTocRef: MutableRefObject<boolean>
  rightHybridRailActiveRef: MutableRefObject<boolean>
  hybridRailMetricsRef: MutableRefObject<{ right: HybridRailMetrics }>
  syncReadProgress: () => void
  tryRevealLocationHash: (force?: boolean) => void
  setActiveTocId: Dispatch<SetStateAction<string>>
  setRailUiState: Dispatch<SetStateAction<RailUiState>>
  setShowBackToTop: Dispatch<SetStateAction<boolean>>
}

export const attachPostDetailScrollAndRailController = ({
  article,
  bodyRef,
  rightRailRef,
  rightRailInnerRef,
  visibleTocItemsRef,
  headingOffsetsRef,
  railTopOffsetRef,
  bodyRangeRef,
  tocScrollLockRef,
  showBackToTopRef,
  showStickyTocRef,
  rightHybridRailActiveRef,
  hybridRailMetricsRef,
  syncReadProgress,
  tryRevealLocationHash,
  setActiveTocId,
  setRailUiState,
  setShowBackToTop,
}: PostDetailScrollControllerParams): (() => void) => {
  const rightRailInnerNode = rightRailInnerRef.current

  const syncHybridRails = ({ remeasure = false }: { remeasure?: boolean } = {}) => {
    const viewportWidth = window.innerWidth
    const rightEnabled = showStickyTocRef.current && viewportWidth >= RIGHT_RAIL_HYBRID_MIN_VIEWPORT_PX
    if (remeasure) {
      railTopOffsetRef.current = resolveRailTopOffset()
      const bodyNode = bodyRef.current
      const progressRect = (bodyNode ?? article).getBoundingClientRect()
      bodyRangeRef.current = {
        topDoc: window.scrollY + progressRect.top,
        bottomDoc: window.scrollY + progressRect.bottom,
      }
      const articleBottomDoc = window.scrollY + article.getBoundingClientRect().bottom
      hybridRailMetricsRef.current.right = measureHybridRail(
        rightRailRef.current,
        rightRailInnerRef.current,
        rightEnabled,
        articleBottomDoc
      )
      headingOffsetsRef.current = measureHeadingOffsets(
        visibleTocItemsRef.current,
        window.scrollY
      )
    }

    const rightNeedsHybridFallback = rightEnabled && hybridRailMetricsRef.current.right.stickyBlocked

    if (rightHybridRailActiveRef.current !== rightNeedsHybridFallback) {
      rightHybridRailActiveRef.current = rightNeedsHybridFallback
      setRailUiState((prev) =>
        prev.rightHybridRailActive === rightNeedsHybridFallback
          ? prev
          : { ...prev, rightHybridRailActive: rightNeedsHybridFallback }
      )
    }

    hybridRailMetricsRef.current.right.enabled = rightEnabled
    applyHybridRail(
      rightRailInnerRef.current,
      hybridRailMetricsRef.current.right,
      railTopOffsetRef.current
    )
  }

  const resolveActiveByScrollPosition = () => {
    const items = visibleTocItemsRef.current
    if (!items.length) return ""

    if (!headingOffsetsRef.current.length) {
      headingOffsetsRef.current = measureHeadingOffsets(items, window.scrollY)
    }

    const activeBoundary = railTopOffsetRef.current + 28
    const scrollHeight =
      typeof document !== "undefined" ? document.documentElement?.scrollHeight : undefined
    return resolveActiveTocIdFromOffsets(headingOffsetsRef.current, window.scrollY, activeBoundary, {
      innerHeight: window.innerHeight,
      scrollHeight,
    })
  }

  const scrollScheduler = createRafScheduler(() => {
    syncReadProgress()
    const scrollY = window.scrollY
    const nextBackToTop = scrollY > 50
    if (showBackToTopRef.current !== nextBackToTop) {
      showBackToTopRef.current = nextBackToTop
      setShowBackToTop(nextBackToTop)
    }
    const lock = tocScrollLockRef.current
    if (lock && Date.now() < lock.until) {
      const resolved = resolveActiveByScrollPosition()
      if (resolved === lock.id) {
        tocScrollLockRef.current = null
      }
    } else {
      if (lock) tocScrollLockRef.current = null
      const nextActiveId = resolveActiveByScrollPosition()
      setActiveTocId((prev) => (prev === nextActiveId ? prev : nextActiveId))
    }
    if (rightHybridRailActiveRef.current) {
      syncHybridRails()
    }
  })

  const remeasureScheduler = createRafScheduler(() => {
    syncHybridRails({ remeasure: true })
    scrollScheduler.schedule()
  })

  const registry = createObserverRegistry()

  registry.addWindowEvent("scroll", () => scrollScheduler.schedule(), { passive: true })
  registry.addWindowEvent(
    "resize",
    () => {
      invalidateStickyBlockingAncestorCache()
      remeasureScheduler.schedule()
    },
    { passive: true }
  )
  registry.addWindowEvent("orientationchange", () => {
    invalidateStickyBlockingAncestorCache()
    remeasureScheduler.schedule()
  })
  registry.addWindowEvent("hashchange", () => {
    showBackToTopRef.current = false
    setShowBackToTop(false)
    tryRevealLocationHash(true)
  })

  registry.addResizeObserver([article], () => {
    remeasureScheduler.schedule()
  })

  const handleDetailsToggle = () => {
    remeasureScheduler.schedule()
  }
  article.addEventListener("toggle", handleDetailsToggle, true)
  registry.add(() => article.removeEventListener("toggle", handleDetailsToggle, true))

  const fontSet = document.fonts
  if (fontSet) {
    void fontSet.ready
      .then(() => {
        remeasureScheduler.schedule()
      })
      .catch(() => {})
  }

  syncHybridRails({ remeasure: true })
  syncReadProgress()
  scrollScheduler.schedule()

  return () => {
    registry.cleanup()
    scrollScheduler.cancel()
    remeasureScheduler.cancel()
    clearInlineRailStyle(rightRailInnerNode)
    if (rightHybridRailActiveRef.current) {
      rightHybridRailActiveRef.current = false
      setRailUiState((prev) =>
        prev.rightHybridRailActive ? { ...prev, rightHybridRailActive: false } : prev
      )
    }
  }
}
