// 참조 구현: jackyzha0/quartz (MIT) & fuma-nama/fumadocs (MIT) — 관련·이전·다음 글 정적 스냅샷 조회
import { useMemo, type RefObject } from "react"
import type { PostDetail as PostDetailType, TPost } from "src/types"
import { isEligibleForAdjacentLookup } from "./PostDetailNavigationModel"

export type StaticAdjacentPosts = {
  previousPost: TPost | null
  nextPost: TPost | null
}

type UsePostDetailRelatedPostsArgs = {
  data?: PostDetailType
  prefetchTriggerRef: RefObject<HTMLDivElement | null>
  initialAdjacentPosts?: StaticAdjacentPosts
  initialRelatedByTagPosts?: TPost[]
  initialRelatedByAuthorPosts?: TPost[]
}

const EMPTY_POSTS: TPost[] = []

export const usePostDetailRelatedPosts = ({
  data,
  initialAdjacentPosts,
  initialRelatedByTagPosts,
  initialRelatedByAuthorPosts,
}: UsePostDetailRelatedPostsArgs) => {
  const detailType = data?.type?.[0] ?? "Post"
  const eligibleForAdjacent = isEligibleForAdjacentLookup(detailType, data?.id)

  const adjacentPosts = useMemo<StaticAdjacentPosts>(() => {
    if (!eligibleForAdjacent || !data?.id) {
      return { previousPost: null, nextPost: null }
    }
    return {
      previousPost: initialAdjacentPosts?.previousPost ?? null,
      nextPost: initialAdjacentPosts?.nextPost ?? null,
    }
  }, [data?.id, eligibleForAdjacent, initialAdjacentPosts?.nextPost, initialAdjacentPosts?.previousPost])

  const relatedByTagPosts = initialRelatedByTagPosts ?? EMPTY_POSTS
  const relatedByAuthorPosts = initialRelatedByAuthorPosts ?? EMPTY_POSTS
  const shouldFetchRelated =
    detailType === "Post" && (relatedByTagPosts.length > 0 || relatedByAuthorPosts.length > 0)

  return {
    adjacentPosts,
    relatedByAuthorPosts,
    relatedByTagPosts,
    shouldFetchRelated,
    showRelatedAuthorSkeleton: false,
    showRelatedTagSkeleton: false,
  }
}
