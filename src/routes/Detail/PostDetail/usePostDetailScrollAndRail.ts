import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useEffect, useRef } from "react"
import {
  RIGHT_RAIL_HYBRID_MIN_VIEWPORT_PX,
  applyHybridRail,
  clearInlineRailStyle,
  invalidateStickyBlockingAncestorCache,
  measureHybridRail,
  resolveRailTopOffset,
} from "./PostDetailRailModel"
import {
  createObserverRegistry,
  createRafScheduler,
  measureHeadingOffsets,
  resolveActiveTocIdFromOffsets,
  revealHashedTargetInArticle,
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

type UsePostDetailScrollAndRailParams = {
  postId: string | undefined
  articleRef: MutableRefObject<HTMLElement | null>
  bodyRef: MutableRefObject<HTMLDivElement | null>
  rightRailRef: MutableRefObject<HTMLElement | null>
  rightRailInnerRef: MutableRefObject<HTMLElement | null>
  visibleTocItemsRef: MutableRefObject<TocItem[]>
  headingOffsetsRef: MutableRefObject<HeadingOffset[]>
  railTopOffsetRef: MutableRefObject<number>
  bodyRangeRef: MutableRefObject<{ topDoc: number; bottomDoc: number }>
  tocScrollLockRef: MutableRefObject<{ id: string; until: number } | null>
  syncReadProgress: () => void
  visibleTocItems: TocItem[]
  showStickyToc: boolean
  rightHybridRailActive: boolean
  setActiveTocId: Dispatch<SetStateAction<string>>
  setRailUiState: Dispatch<SetStateAction<RailUiState>>
  setShowBackToTop: Dispatch<SetStateAction<boolean>>
}

export const usePostDetailScrollAndRail = ({
  postId,
  articleRef,
  bodyRef,
  rightRailRef,
  rightRailInnerRef,
  visibleTocItemsRef,
  headingOffsetsRef,
  railTopOffsetRef,
  bodyRangeRef,
  tocScrollLockRef,
  syncReadProgress,
  visibleTocItems,
  showStickyToc,
  rightHybridRailActive,
  setActiveTocId,
  setRailUiState,
  setShowBackToTop,
}: UsePostDetailScrollAndRailParams) => {
  const lastRevealedHashRef = useRef("")
  const showBackToTopRef = useRef(false)
  const showStickyTocRef = useRef(false)
  const rightHybridRailActiveRef = useRef(false)
  const hybridRailMetricsRef = useRef({
    right: {
      enabled: false,
      left: 0,
      width: 0,
      railTopDoc: 0,
      articleBottomDoc: 0,
      innerHeight: 0,
      stickyBlocked: false,
    },
  })

  const tryRevealLocationHash = useCallback(
    (force = false) => {
      if (typeof window === "undefined") return
      const rawHash = window.location.hash
      const articleNode = articleRef.current
      if (!rawHash || !articleNode || (!force && lastRevealedHashRef.current === rawHash)) return
      const resolved = revealHashedTargetInArticle(articleNode, rawHash)
      if (!resolved) return
      lastRevealedHashRef.current = rawHash
      if (resolved.expanded) {
        headingOffsetsRef.current = measureHeadingOffsets(visibleTocItemsRef.current, window.scrollY)
      }
      const targetTop =
        resolved.target.getBoundingClientRect().top + window.scrollY - (railTopOffsetRef.current + 24)
      window.scrollTo({ top: Math.max(0, targetTop), behavior: "auto" })
    },
    [articleRef, headingOffsetsRef, railTopOffsetRef, visibleTocItemsRef]
  )

  const resetLastRevealedHash = useCallback(() => {
    lastRevealedHashRef.current = ""
  }, [])

  useEffect(() => {
    showStickyTocRef.current = showStickyToc
  }, [showStickyToc])

  useEffect(() => {
    rightHybridRailActiveRef.current = rightHybridRailActive
  }, [rightHybridRailActive])

  useEffect(() => {
    if (typeof window === "undefined") return
    const article = articleRef.current
    if (!article) return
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

      const anchorTop = railTopOffsetRef.current + 24
      const activeBoundary = anchorTop + 4
      return resolveActiveTocIdFromOffsets(headingOffsetsRef.current, window.scrollY, activeBoundary)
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

    registry.addWindowEvent(
      "scroll",
      () => {
        scrollScheduler.schedule()
      },
      { passive: true }
    )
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

    const resizeTargets = [article].filter(
      (target): target is HTMLElement => Boolean(target)
    )
    registry.addResizeObserver(resizeTargets, () => {
      remeasureScheduler.schedule()
    })
    const handleDetailsToggle = () => {
      remeasureScheduler.schedule()
    }
    article.addEventListener("toggle", handleDetailsToggle, true)
    registry.add(() => article.removeEventListener("toggle", handleDetailsToggle, true))

    const fontSet = document.fonts
    if (fontSet) {
      void fontSet.ready.then(() => {
        remeasureScheduler.schedule()
      }).catch(() => {})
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
        setRailUiState((prev) => (prev.rightHybridRailActive ? { ...prev, rightHybridRailActive: false } : prev))
      }
    }
  }, [
    articleRef,
    bodyRangeRef,
    bodyRef,
    headingOffsetsRef,
    postId,
    railTopOffsetRef,
    rightRailInnerRef,
    rightRailRef,
    setActiveTocId,
    setRailUiState,
    setShowBackToTop,
    syncReadProgress,
    tocScrollLockRef,
    tryRevealLocationHash,
    visibleTocItems,
    visibleTocItemsRef,
  ])

  const handleBackToTop = useCallback(() => {
    if (typeof window === "undefined") return
    const reducedMotion =
      window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true
    window.scrollTo({ top: 0, behavior: reducedMotion ? "auto" : "smooth" })
  }, [])

  return {
    tryRevealLocationHash,
    resetLastRevealedHash,
    handleBackToTop,
  }
}
