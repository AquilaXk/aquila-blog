import type { GetStaticPaths, GetStaticProps } from "next"
import dynamic from "next/dynamic"
import { dehydrate } from "@tanstack/react-query"
import styled from "@emotion/styled"
import MetaConfig from "src/components/MetaConfig"
import { setAdminProfileCache, type AdminProfile } from "src/hooks/useAdminProfile"
import usePostQuery from "src/hooks/usePostQuery"
import type { StaticAdminProfileSeedSource } from "src/libs/adminProfileSource"
import { useLanguage } from "src/libs/language"
import type {
  BacklinkItem,
  InternalLinkPreviewItem,
} from "src/libs/markdown/internalWikilinkResolver"
import { renderStaticPostMarkdownToHtml } from "src/libs/markdown/staticMarkdownRenderer.server"
import { createQueryClient } from "src/libs/react-query"
import {
  collectStaticPostRouteSegments,
  loadStaticAdminProfile,
  resolveStaticPostDetailBundle,
} from "src/libs/staticContent/contentLoader.server"
import type { PublicSeriesPostItem } from "src/libs/staticContent/types"
import PostDetail from "src/routes/Detail/PostDetail"
import { buildPostDetailMetadata } from "src/routes/Detail/PostDetail/postDetailMetadataModel"
import type { StaticAdjacentPosts } from "src/routes/Detail/PostDetail/usePostDetailRelatedPosts"
import { resolvePostDetailRenderState } from "src/routes/Detail/postDetailRenderState"
import type {
  NextPageWithLayout,
  PostDetail as PostDetailType,
  PostRenderedImageMetadata,
  TPost,
} from "src/types"

const CustomError = dynamic(() => import("src/routes/Error"))
const PostDetailErrorFallback = dynamic(() =>
  import("src/routes/Detail/PostDetailFallbackStates").then((mod) => mod.PostDetailErrorFallback)
)
const PostDetailLoadingFallback = dynamic(() =>
  import("src/routes/Detail/PostDetailFallbackStates").then((mod) => mod.PostDetailLoadingFallback)
)

type CanonicalPostPageProps = {
  initialPost: PostDetailType
  initialAdminProfile: AdminProfile
  initialAdminProfileSource: StaticAdminProfileSeedSource
  initialInternalLinkTargets?: Record<string, string>
  initialBacklinks?: BacklinkItem[]
  initialInternalLinkPreviews?: Record<string, InternalLinkPreviewItem>
  initialImageMetadata?: Record<string, PostRenderedImageMetadata>
  initialAdjacentPosts: StaticAdjacentPosts
  initialRelatedByTagPosts: TPost[]
  initialRelatedByAuthorPosts: TPost[]
  initialSeriesItems: PublicSeriesPostItem[]
  dehydratedState: unknown
}

export const getStaticPaths: GetStaticPaths = async () => {
  const segments = collectStaticPostRouteSegments()
  return {
    paths: segments.map((id) => ({ params: { id } })),
    fallback: false,
  }
}

export const getStaticProps: GetStaticProps<CanonicalPostPageProps> = async ({ params }) => {
  const routeSegment = typeof params?.id === "string" ? params.id : ""
  const bundle = resolveStaticPostDetailBundle(routeSegment)
  if (!bundle) {
    return { notFound: true }
  }

  const initialAdminProfile = loadStaticAdminProfile()
  const queryClient = createQueryClient()
  setAdminProfileCache(queryClient, initialAdminProfile)

  const prerenderedHtml = await renderStaticPostMarkdownToHtml({
    content: bundle.post.content,
    internalLinkTargets: bundle.internalLinkTargets,
    imageMetadata: bundle.renderedImageMetadata,
  })

  const post: PostDetailType = prerenderedHtml
    ? {
        ...bundle.post,
        trustedContentHtml: {
          kind: "trusted-content-html",
          html: prerenderedHtml,
        },
      }
    : bundle.post

  return {
    props: {
      initialPost: post,
      initialAdminProfile,
      initialAdminProfileSource: "published",
      ...(Object.keys(bundle.internalLinkTargets).length > 0
        ? { initialInternalLinkTargets: bundle.internalLinkTargets }
        : {}),
      ...(bundle.backlinks.length > 0 ? { initialBacklinks: bundle.backlinks } : {}),
      ...(Object.keys(bundle.internalLinkPreviews).length > 0
        ? { initialInternalLinkPreviews: bundle.internalLinkPreviews }
        : {}),
      ...(Object.keys(bundle.renderedImageMetadata).length > 0
        ? { initialImageMetadata: bundle.renderedImageMetadata }
        : {}),
      initialAdjacentPosts: bundle.adjacentPosts,
      initialRelatedByTagPosts: bundle.relatedByTagPosts,
      initialRelatedByAuthorPosts: bundle.relatedByAuthorPosts,
      initialSeriesItems: bundle.seriesItems,
      dehydratedState: dehydrate(queryClient),
    },
  }
}

const CanonicalPostPage: NextPageWithLayout<CanonicalPostPageProps> = ({
  initialPost,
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
  const { post, isNotFound, isError, isPending, refetch } = usePostQuery(initialPost)
  const renderState = resolvePostDetailRenderState({
    isNotFound,
    isError,
    isPending,
    hasPost: Boolean(post),
  })

  if (renderState === "not_found") return <CustomError />

  if (renderState === "error") {
    return <PostDetailErrorFallback onRetry={() => void refetch()} />
  }

  if (renderState === "loading") {
    return <PostDetailLoadingFallback />
  }

  if (!post) return <CustomError />

  const meta = {
    ...buildPostDetailMetadata(post, { language }),
    locale: language === "en" ? "en_US" : "ko_KR",
  }

  return (
    <>
      <MetaConfig {...meta} />
      <DetailShell data-type={post.type?.[0] ?? "Post"}>
        <PostDetail
          initialPost={post}
          initialInternalLinkTargets={initialInternalLinkTargets}
          initialBacklinks={initialBacklinks}
          initialInternalLinkPreviews={initialInternalLinkPreviews}
          initialImageMetadata={initialImageMetadata}
          initialAdjacentPosts={initialAdjacentPosts}
          initialRelatedByTagPosts={initialRelatedByTagPosts}
          initialRelatedByAuthorPosts={initialRelatedByAuthorPosts}
          initialSeriesItems={initialSeriesItems}
        />
      </DetailShell>
    </>
  )
}

CanonicalPostPage.getLayout = (page) => <>{page}</>
export default CanonicalPostPage

const DetailShell = styled.div`
  padding: 0.5rem 0 2rem;

  &[data-type="Paper"] {
    padding: 40px 0;
  }
`
