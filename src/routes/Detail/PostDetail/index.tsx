/**
 * 참조 구현:
 * - fuma-nama/fumadocs (packages/ui/src/components/layout/toc.tsx, MIT License)
 * - jackyzha0/quartz (MIT License)
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from "react"
import dynamic from "next/dynamic"
import PostHeader, {
  resolvePostHeaderViewModel,
  shouldRenderPostHeader,
} from "./PostHeader"
import { CONFIG } from "site.config"
import usePostQuery from "src/hooks/usePostQuery"
import { BodySection, StyledWrapper } from "./PostDetail.styles"
import type { RelatedPostsSectionProps } from "./PostDetailRelatedSection"
import type { PostDetailSeriesLookupCardProps } from "./PostDetailSeriesCard"
import { computeArticleReadingProgress } from "./PostDetailRailModel"
import {
  buildInitialTocFromMarkdown,
  collectTocFromArticle,
  expandClosedAncestorDetails,
  isSameToc,
  measureHeadingOffsets,
  shouldSyncTocFromMutations,
  type HeadingOffset,
  type TocItem,
} from "./PostDetailTocModel"
import type { PostLayoutSidebarProps } from "./PostDetailDesktopRails"
import type { MobileSummaryActionsProps } from "./PostDetailActionSections"
import type { PostDetailNavigationChromeProps } from "./PostDetailNavigationChrome"
import { usePostDetailEngagementActions } from "./usePostDetailEngagementActions"
import {
  usePostDetailRelatedPosts,
  type StaticAdjacentPosts,
} from "./usePostDetailRelatedPosts"
import type { PublicSeriesPostItem } from "src/libs/staticContent/types"
import type { PostDetail as PostDetailType, PostRenderedImageMetadata, TPost } from "src/types"
import {
  INITIAL_RAIL_UI_STATE,
  usePostDetailScrollAndRail,
  type RailUiState,
} from "./usePostDetailScrollAndRail"
import { usePostDetailTocEffects } from "./usePostDetailTocEffects"
import type {
  BacklinkItem,
  InternalLinkPreviewItem,
} from "src/libs/markdown/internalWikilinkResolver"
import { createMarkdownDocumentInsights } from "src/libs/markdown/markdownDocumentInsights"
import type { PostDetailBacklinksSectionProps } from "./PostDetailBacklinksSection"
import type { PostDetailCommentsSectionProps } from "./PostDetailCommentsSection"
import { useLanguage } from "src/libs/language"
import { RecoverableSurfaceBoundary } from "src/components/error/ErrorBoundary"

export { INITIAL_RAIL_UI_STATE, type RailUiState }

const MarkdownLoadingSkeleton: React.FC = () => {
  const { t } = useLanguage()
  return (
    <div
      className="markdownLoadingSkeleton"
      role="status"
      aria-busy="true"
      aria-label={t("postLoadingAria")}
    >
      <span className="skeletonLine skeletonLineWide" />
      <span className="skeletonLine skeletonLineFull" />
      <span className="skeletonLine skeletonLineMid" />
    </div>
  )
}

const StaticPostHtmlRenderer = dynamic(
  () => import("src/libs/markdown/StaticPostHtmlRenderer"),
  {
    loading: () => <MarkdownLoadingSkeleton />,
  }
)

const MarkdownRenderer = dynamic(() => import("src/libs/markdown/MarkdownRenderer"), {
  loading: () => <MarkdownLoadingSkeleton />,
})

const PostDetailBacklinksSection = dynamic<PostDetailBacklinksSectionProps>(() =>
  import("./PostDetailBacklinksSection").then((m) => m.PostDetailBacklinksSection)
)
const PostDetailCommentsSection = dynamic<PostDetailCommentsSectionProps>(
  () => import("./PostDetailCommentsSection").then((m) => m.PostDetailCommentsSection),
  { ssr: false }
)

const RelatedPostsSection = dynamic<RelatedPostsSectionProps>(() => import("./PostDetailRelatedSection").then((m) => m.RelatedPostsSection))
const PostDetailMobileToc = dynamic(() => import("./PostDetailMobileToc"))
const PostLayoutSidebar = dynamic<PostLayoutSidebarProps>(() => import("./PostDetailDesktopRails").then((m) => m.PostLayoutSidebar))
const MobileSummaryActions = dynamic<MobileSummaryActionsProps>(() => import("./PostDetailActionSections").then((m) => m.MobileSummaryActions))
const PostDetailNavigationChrome = dynamic<PostDetailNavigationChromeProps>(() => import("./PostDetailNavigationChrome").then((m) => m.PostDetailNavigationChrome))
const PostDetailSeriesLookupCard = dynamic<PostDetailSeriesLookupCardProps>(() => import("./PostDetailSeriesCard").then((m) => m.PostDetailSeriesLookupCard))

type PostDetailProps = {
  initialPost?: PostDetailType
  initialToc?: TocItem[]
  initialInternalLinkTargets?: Record<string, string>
  initialBacklinks?: BacklinkItem[]
  initialInternalLinkPreviews?: Record<string, InternalLinkPreviewItem>
  initialImageMetadata?: Record<string, PostRenderedImageMetadata>
  initialAdjacentPosts?: StaticAdjacentPosts
  initialRelatedByTagPosts?: TPost[]
  initialRelatedByAuthorPosts?: TPost[]
  initialSeriesItems?: PublicSeriesPostItem[]
}

const PostDetail: React.FC<PostDetailProps> = ({
  initialPost,
  initialToc: initialTocProp,
  initialInternalLinkTargets,
  initialBacklinks,
  initialInternalLinkPreviews,
  initialImageMetadata,
  initialAdjacentPosts,
  initialRelatedByTagPosts,
  initialRelatedByAuthorPosts,
  initialSeriesItems,
}) => {
  const { language } = useLanguage()
  const { post: data } = usePostQuery(initialPost)
  const postId = data?.id ?? ""
  const articleRef = useRef<HTMLElement | null>(null)
  const bodyRef = useRef<HTMLDivElement | null>(null)
  const relatedPrefetchTriggerRef = useRef<HTMLDivElement | null>(null)
  const rightRailRef = useRef<HTMLElement | null>(null)
  const rightRailInnerRef = useRef<HTMLElement | null>(null)
  const rightTocListRef = useRef<HTMLOListElement | null>(null)
  const rightTocButtonRefs = useRef(new Map<string, HTMLButtonElement>())
  const readProgressRef = useRef<HTMLSpanElement | null>(null)
  const documentInsights = useMemo(
    () => (data?.content ? createMarkdownDocumentInsights(data.content) : null),
    [data?.content]
  )
  const initialToc = useMemo(
    () =>
      initialTocProp && initialTocProp.length > 0
        ? initialTocProp
        : documentInsights
          ? buildInitialTocFromMarkdown(data?.content ?? "", documentInsights.headings)
          : [],
    [data?.content, documentInsights, initialTocProp]
  )
  const [tocItems, setTocItems] = useState<TocItem[]>(initialToc)
  const [activeTocId, setActiveTocId] = useState<string>(() => initialToc[0]?.id ?? "")
  const [railUiState, setRailUiState] = useState<RailUiState>(INITIAL_RAIL_UI_STATE)
  const [showBackToTop, setShowBackToTop] = useState(false)
  const { showDetailedToc, rightHybridRailActive } = railUiState
  const visibleTocItemsRef = useRef<TocItem[]>([])
  const headingOffsetsRef = useRef<HeadingOffset[]>([])
  const hasMountedTocOffsetsRef = useRef(false)
  const railTopOffsetRef = useRef(85)
  const bodyRangeRef = useRef({ topDoc: 0, bottomDoc: 1 })
  const tocScrollLockRef = useRef<{ id: string; until: number } | null>(null)

  const {
    handleSharePost,
    shareFeedback,
  } = usePostDetailEngagementActions({
    data,
    postId,
  })
  const hasDepth4Toc = useMemo(() => tocItems.some((item) => item.level === 4), [tocItems])
  const visibleTocItems = useMemo(
    () => (showDetailedToc ? tocItems : tocItems.filter((item) => item.level <= 3)),
    [showDetailedToc, tocItems]
  )
  const showStickyToc = visibleTocItems.length >= 2
  const headerDeckSummaryText =
    data?.summarySource === "LEADING_BLOCK" || data?.summarySource === "NONE"
      ? ""
      : data?.summary ?? ""
  const renderedContent = data?.content ?? ""
  const {
    adjacentPosts,
    relatedByAuthorPosts,
    relatedByTagPosts,
    shouldFetchRelated,
    showRelatedAuthorSkeleton,
    showRelatedTagSkeleton,
  } = usePostDetailRelatedPosts({
    data,
    prefetchTriggerRef: relatedPrefetchTriggerRef,
    initialAdjacentPosts,
    initialRelatedByTagPosts,
    initialRelatedByAuthorPosts,
  })

  const syncReadProgress = useCallback(() => {
    const progressNode = readProgressRef.current
    if (!progressNode) return
    const { topDoc, bottomDoc } = bodyRangeRef.current
    const progress = computeArticleReadingProgress({
      scrollY: window.scrollY,
      articleTopDoc: topDoc,
      articleBottomDoc: bottomDoc,
      innerHeight: window.innerHeight,
      viewportReadingAnchor: Math.max(0, railTopOffsetRef.current - 20),
    })
    progressNode.style.transform = `scaleX(${progress})`
  }, [])

  const {
    tryRevealLocationHash,
    resetLastRevealedHash,
    handleBackToTop,
  } = usePostDetailScrollAndRail({
    postId: data?.id,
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
  })

  const handleTocNavigate = useCallback((id: string) => {
    const heading = document.getElementById(id)
    if (!heading) return
    if (expandClosedAncestorDetails(heading)) {
      headingOffsetsRef.current = measureHeadingOffsets(visibleTocItemsRef.current, window.scrollY)
    }
    const targetTop = heading.getBoundingClientRect().top + window.scrollY - (railTopOffsetRef.current + 24)
    tocScrollLockRef.current = { id, until: Date.now() + 700 }
    setActiveTocId(id)
    if (typeof window !== "undefined") {
      window.history?.replaceState?.(null, "", `#${id}`)
      const reducedMotion =
        window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches === true
      window.scrollTo({ top: targetTop, behavior: reducedMotion ? "auto" : "smooth" })
    }
  }, [])

  usePostDetailTocEffects({
    articleRef,
    rightTocListRef,
    rightTocButtonRefs,
    visibleTocItemsRef,
    headingOffsetsRef,
    hasMountedTocOffsetsRef,
    visibleTocItems,
    activeTocId,
    showDetailedToc,
    showStickyToc,
  })

  useEffect(() => {
    const article = articleRef.current
    if (!article) {
      setTocItems(initialToc)
      setActiveTocId(initialToc[0]?.id ?? "")
      return
    }
    let rafId: number | null = null
    const syncToc = () => {
      const domCollected = collectTocFromArticle(article)
      const collected = domCollected.length > 0 ? domCollected : initialToc
      setTocItems((prev) => (isSameToc(prev, collected) ? prev : collected))
      setActiveTocId((prev) => (collected.some((item) => item.id === prev) ? prev : collected[0]?.id ?? ""))
      tryRevealLocationHash()
    }
    const scheduleSync = () => {
      if (rafId !== null) return
      rafId = window.requestAnimationFrame(() => {
        rafId = null
        syncToc()
      })
    }
    resetLastRevealedHash()
    setRailUiState((prev) => (prev.showDetailedToc ? { ...prev, showDetailedToc: false } : prev))
    syncToc()
    let observer: MutationObserver | null = null
    if (typeof MutationObserver !== "undefined") {
      observer = new MutationObserver((mutations) => {
        if (!shouldSyncTocFromMutations(mutations)) return
        scheduleSync()
      })
      observer.observe(article, { childList: true, subtree: true, characterData: true })
    }
    return () => {
      observer?.disconnect()
      if (rafId !== null) window.cancelAnimationFrame(rafId)
    }
  }, [data?.id, renderedContent, initialToc, resetLastRevealedHash, tryRevealLocationHash])

  const handleToggleDetailedToc = useCallback(() => {
    setRailUiState((prev) => ({ ...prev, showDetailedToc: !prev.showDetailedToc }))
  }, [])

  if (!data) return null

  const isPostType = (data.type?.[0] ?? "Post") === "Post"
  const showPostHeader = shouldRenderPostHeader(data)
  const locale = language === "en" ? "en-US" : CONFIG.lang
  const headerVm = resolvePostHeaderViewModel(
    { data, shareFeedback },
    locale
  )
  const sidebarTags = Array.isArray(data.tags)
    ? data.tags.map((tag) => tag.trim()).filter(Boolean)
    : []
  const resolvedReadingMinutes =
    typeof data.readingMinutes === "number" && Number.isFinite(data.readingMinutes) && data.readingMinutes > 0
      ? Math.max(1, Math.trunc(data.readingMinutes))
      : documentInsights?.readingMinutes ?? 1

  return (
    <StyledWrapper data-sticky-rail-safe="true">
      <div className="detailReadProgress" aria-hidden="true">
        <span ref={readProgressRef} />
      </div>
      {showPostHeader && (
        <section className="detailHero">
          <PostHeader
            data={data}
            hideShareActionOnDesktop
            hideActionButtonsOnMobile
            shareFeedback={shareFeedback}
            onSharePost={handleSharePost}
            deckSummary={headerDeckSummaryText}
            showEngagement={isPostType}
            showReadingTime
            readingMinutes={resolvedReadingMinutes}
            showThumbnail={false}
          />
        </section>
      )}
      <div
        className="detailLayout"
        data-right-hybrid={rightHybridRailActive}
        data-toc={showStickyToc ? "true" : "false"}
        data-sticky-rail-safe="true"
      >
        <PostLayoutSidebar
          authorName={headerVm.authorName}
          authorImageSrc={headerVm.authorImageSrc}
          readingMinutes={resolvedReadingMinutes}
          tags={sidebarTags}
          isPostType={isPostType}
          shareFeedback={shareFeedback}
          onSharePost={handleSharePost}
          previousPost={adjacentPosts.previousPost}
          nextPost={adjacentPosts.nextPost}
          railRef={rightRailRef}
          innerRef={rightRailInnerRef}
          listRef={rightTocListRef}
          buttonRefsById={rightTocButtonRefs}
          active={rightHybridRailActive}
          showStickyToc={showStickyToc}
          visibleTocItems={visibleTocItems}
          activeTocId={activeTocId}
          hasDepth4Toc={hasDepth4Toc}
          showDetailedToc={showDetailedToc}
          onToggleDetailed={handleToggleDetailedToc}
          onNavigate={handleTocNavigate}
        />

        <article ref={articleRef}>
          {isPostType ? (
            <MobileSummaryActions
              shareFeedback={shareFeedback}
              onSharePost={handleSharePost}
            />
          ) : null}
          {showStickyToc ? (
            <PostDetailMobileToc
              items={visibleTocItems}
              activeTocId={activeTocId}
              hasDepth4Toc={hasDepth4Toc}
              showDetailedToc={showDetailedToc}
              onToggleDetailed={handleToggleDetailedToc}
              onNavigate={handleTocNavigate}
            />
          ) : null}
          <BodySection ref={bodyRef}>
            <RecoverableSurfaceBoundary surface="markdown" resetKey={postId}>
              {data?.trustedContentHtml?.html ? (
                <StaticPostHtmlRenderer
                  trustedContentHtml={data.trustedContentHtml}
                  internalLinkPreviews={initialInternalLinkPreviews}
                  forceScheme="light"
                />
              ) : (
                <MarkdownRenderer
                  content={renderedContent}
                  trustedContentHtml={data?.trustedContentHtml}
                  internalLinkTargets={initialInternalLinkTargets}
                  imageMetadata={initialImageMetadata}
                  forceScheme="light"
                />
              )}
            </RecoverableSurfaceBoundary>
          </BodySection>
          {isPostType && initialBacklinks && initialBacklinks.length > 0 ? (
            <PostDetailBacklinksSection backlinks={initialBacklinks} />
          ) : null}
          {isPostType && data?.seriesName && data?.listed !== false && (initialSeriesItems?.length ?? 0) > 0 ? (
            <PostDetailSeriesLookupCard
              seriesName={data.seriesName}
              postId={String(postId)}
              items={initialSeriesItems}
            />
          ) : null}
          {isPostType && <div ref={relatedPrefetchTriggerRef} className="relatedPrefetchTrigger" aria-hidden="true" />}
          {isPostType && shouldFetchRelated ? (
            <RelatedPostsSection
              showRelatedTagSkeleton={showRelatedTagSkeleton}
              relatedByTagPosts={relatedByTagPosts}
              showRelatedAuthorSkeleton={showRelatedAuthorSkeleton}
              relatedByAuthorPosts={relatedByAuthorPosts}
              excludePostIds={[adjacentPosts.previousPost?.id, adjacentPosts.nextPost?.id]}
            />
          ) : null}
          {isPostType ? <PostDetailCommentsSection postSlug={data.slug || String(postId)} /> : null}
          <PostDetailNavigationChrome
            previousPost={adjacentPosts.previousPost}
            nextPost={adjacentPosts.nextPost}
            showBackToTop={showBackToTop}
            onBackToTop={handleBackToTop}
            tags={sidebarTags}
          />
        </article>
      </div>
    </StyledWrapper>
  )
}

export default PostDetail
