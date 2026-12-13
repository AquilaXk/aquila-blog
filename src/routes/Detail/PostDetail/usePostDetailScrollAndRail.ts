import { type Dispatch, type MutableRefObject, type SetStateAction, useCallback, useEffect, useRef } from "react"
import {
  measureHeadingOffsets,
  revealHashedTargetInArticle,
  type HeadingOffset,
  type TocItem,
} from "./PostDetailTocModel"
import {
  INITIAL_RAIL_UI_STATE,
  attachPostDetailScrollAndRailController,
  type RailUiState,
} from "./postDetailScrollController"

export { INITIAL_RAIL_UI_STATE, type RailUiState }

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

    return attachPostDetailScrollAndRailController({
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
    })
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
