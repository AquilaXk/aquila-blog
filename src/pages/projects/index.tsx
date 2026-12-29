import type { GetStaticProps } from "next"
import MetaConfig, { resolveMetadataImageUrl } from "src/components/MetaConfig"
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, STATIC_DEFAULT_OG_IMAGE_PATH } from "src/libs/og/ogUrl"
import { resolvePublicSurfaceUrl } from "src/libs/publicSurfaceUrl"
import { buildStaticFeedSnapshot } from "src/libs/staticContent/contentLoader.server"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import CompanyPageView from "src/routes/Company/CompanyPageView"
import {
  COMPANY_SURFACE,
  toCompanyNewsDate,
  toCompanyNewsIndex,
  toCompanyNewsSummary,
  toCompanyNewsThumbnail,
  type CompanyNewsItem,
} from "src/routes/Company/CompanyPageModel"
import type { NextPageWithLayout } from "../../types"

const NEWS_ITEM_COUNT = 3

type ProjectsPageProps = {
  canonicalUrl: string
  news: CompanyNewsItem[]
}

export const getStaticProps: GetStaticProps<ProjectsPageProps> = async () => {
  const snapshot = buildStaticFeedSnapshot()
  const news: CompanyNewsItem[] = snapshot.posts.slice(0, NEWS_ITEM_COUNT).map((post, position) => ({
    id: post.id,
    index: toCompanyNewsIndex(position),
    title: post.title,
    summary: toCompanyNewsSummary(post.summary),
    date: toCompanyNewsDate(
      post.modifiedAt || post.modifiedTime || post.publishedAt || post.createdAt || post.createdTime || ""
    ),
    href: toCanonicalPostPath(post.id, post.slug),
    thumbnail: toCompanyNewsThumbnail(post.thumbnail),
  }))

  return {
    props: {
      canonicalUrl: resolvePublicSurfaceUrl("company", undefined),
      news,
    },
  }
}

const ProjectsPage: NextPageWithLayout<ProjectsPageProps> = ({ canonicalUrl, news }) => (
  <>
    <MetaConfig
      title={`${COMPANY_SURFACE.name} · 일상의 문턱을 낮추는 소프트웨어`}
      description="Aquila Software는 오프라인 올인원 오피스 ConsorsOffice와 Pure-Rust 문서 엔진 5종, 파일 변환 플랫폼 FileFairy, 무장애 지하철 길찾기 EasySubway, 정적 기술 블로그 AquilaLog를 직접 개발하고 운영합니다."
      type="website"
      url={canonicalUrl}
      canonicalUrl={canonicalUrl}
      siteName={COMPANY_SURFACE.name}
      image={resolveMetadataImageUrl(STATIC_DEFAULT_OG_IMAGE_PATH)}
      imageWidth={OG_IMAGE_WIDTH}
      imageHeight={OG_IMAGE_HEIGHT}
    />
    <CompanyPageView news={news} surfaceUrl={COMPANY_SURFACE.route} showSurfaceHeader={false} />
  </>
)

export default ProjectsPage
