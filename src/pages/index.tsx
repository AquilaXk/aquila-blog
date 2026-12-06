import Feed from "src/routes/Feed"
import { CONFIG } from "../../site.config"
import { NextPageWithLayout } from "../types"
import MetaConfig, { resolveMetadataImageUrl } from "src/components/MetaConfig"
import { createQueryClient } from "src/libs/react-query"
import { queryKey } from "src/constants/queryKey"
import type { GetStaticProps } from "next"
import { dehydrate } from "@tanstack/react-query"
import { setAdminProfileCache, type AdminProfile } from "src/hooks/useAdminProfile"
import type { StaticAdminProfileSeedSource } from "src/libs/adminProfileSource"
import { FEED_EXPLORE_PAGE_SIZE } from "src/constants/feed"
import { useLanguage } from "src/libs/language"
import { buildPostOgImagePath, OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "src/libs/og/ogUrl"
import { buildHomePageJsonLd } from "src/libs/seoJsonLd"
import {
  buildStaticFeedSnapshot,
  loadStaticAdminProfile,
} from "src/libs/staticContent/contentLoader.server"

type HomeBootstrapStatus = "ready" | "degraded" | "shell"

export const getStaticProps: GetStaticProps = async () => {
  const queryClient = createQueryClient()
  const initialAdminProfile = loadStaticAdminProfile()
  const snapshot = buildStaticFeedSnapshot()
  const initialPosts = snapshot.posts.slice(0, FEED_EXPLORE_PAGE_SIZE)
  const hasNext = snapshot.posts.length > initialPosts.length

  setAdminProfileCache(queryClient, initialAdminProfile)
  queryClient.setQueryData(queryKey.tags(), snapshot.tagCounts)
  queryClient.setQueryData(queryKey.postsTotalCount(), snapshot.totalCount)
  queryClient.setQueryData(
    queryKey.postsFeedInfinite({
      pageSize: FEED_EXPLORE_PAGE_SIZE,
      order: "desc",
      sortMode: "latest",
    }),
    {
      pages: [
        {
          posts: initialPosts,
          totalCount: snapshot.totalCount,
          pageNumber: 1,
          pageSize: FEED_EXPLORE_PAGE_SIZE,
          hasNext,
          nextCursor: hasNext ? "2" : null,
          paginationMode: "offset",
        },
      ],
      pageParams: [1],
    }
  )

  return {
    props: {
      dehydratedState: dehydrate(queryClient),
      initialAdminProfile,
      initialAdminProfileSource: "published" as StaticAdminProfileSeedSource,
      initialHomeBootstrapStatus: "ready" as HomeBootstrapStatus,
    },
  }
}

type FeedPageProps = {
  initialAdminProfile: AdminProfile | null
  initialAdminProfileSource: StaticAdminProfileSeedSource
  initialHomeBootstrapStatus: HomeBootstrapStatus
}

const FeedPage: NextPageWithLayout<FeedPageProps> = ({
  initialAdminProfile,
  initialHomeBootstrapStatus,
}) => {
  const { language } = useLanguage()
  const feedTitle = initialAdminProfile?.blogTitle || CONFIG.blog.title || "AquilaLog"
  const feedDescription =
    initialAdminProfile?.homeIntroDescription ||
    CONFIG.blog.homeIntroDescription ||
    CONFIG.blog.description
  const defaultOgImage = resolveMetadataImageUrl(
    buildPostOgImagePath({ title: feedTitle }),
    CONFIG.link
  )

  const meta = {
    title: feedTitle,
    description: feedDescription,
    type: "website",
    url: CONFIG.link,
    locale: language === "en" ? "en_US" : "ko_KR",
    image: defaultOgImage,
    imageWidth: OG_IMAGE_WIDTH,
    imageHeight: OG_IMAGE_HEIGHT,
    jsonLd: [
      buildHomePageJsonLd({
        siteUrl: CONFIG.link,
        title: feedTitle,
        description: feedDescription,
        authorName: initialAdminProfile?.nickname || initialAdminProfile?.name || CONFIG.profile.name,
        authorUrl: `${CONFIG.link.replace(/\/+$/, "")}/about`,
        language,
      }),
    ],
  }

  return (
    <>
      <MetaConfig {...meta} />
      <Feed
        initialAdminProfile={initialAdminProfile}
        initialHomeBootstrapStatus={initialHomeBootstrapStatus}
      />
    </>
  )
}

export default FeedPage
