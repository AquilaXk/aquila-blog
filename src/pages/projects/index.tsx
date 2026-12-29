import type { GetStaticProps } from "next"
import MetaConfig, { resolveMetadataImageUrl } from "src/components/MetaConfig"
import { useLanguage } from "src/libs/language"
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

const ProjectsPage: NextPageWithLayout<ProjectsPageProps> = ({ canonicalUrl, news }) => {
  const { language } = useLanguage()
  const isEn = language === "en"

  return (
    <>
      <MetaConfig
        title={
          isEn
            ? `${COMPANY_SURFACE.name} · Software that lowers everyday barriers`
            : `${COMPANY_SURFACE.name} · 일상의 문턱을 낮추는 소프트웨어`
        }
        description={
          isEn
            ? "Aquila Software builds ConsorsOffice, five Pure-Rust document engines, the FileFairy conversion platform, EasySubway accessible transit routing, and the AquilaLog static engineering blog."
            : "Aquila Software는 오프라인 올인원 오피스 ConsorsOffice와 Pure-Rust 문서 엔진 5종, 파일 변환 플랫폼 FileFairy, 무장애 지하철 길찾기 EasySubway, 정적 기술 블로그 AquilaLog를 직접 개발하고 운영합니다."
        }
        type="website"
        locale={isEn ? "en_US" : "ko_KR"}
        url={canonicalUrl}
        canonicalUrl={canonicalUrl}
        siteName={COMPANY_SURFACE.name}
        image={resolveMetadataImageUrl(STATIC_DEFAULT_OG_IMAGE_PATH)}
        imageWidth={OG_IMAGE_WIDTH}
        imageHeight={OG_IMAGE_HEIGHT}
      />
      <CompanyPageView
        news={news}
        surfaceUrl={COMPANY_SURFACE.route}
        showSurfaceHeader={false}
        language={language}
      />
    </>
  )
}

export default ProjectsPage
