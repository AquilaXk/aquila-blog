import type { GetStaticProps } from "next"
import { CONFIG } from "site.config"
import MetaConfig, { resolveMetadataImageUrl } from "src/components/MetaConfig"
import type { AdminProfile } from "src/hooks/useAdminProfile"
import type { StaticAdminProfileSeedSource } from "src/libs/adminProfileSource"
import { useLanguage, type SiteLanguage } from "src/libs/language"
import { buildPostOgImagePath, OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "src/libs/og/ogUrl"
import { buildSeriesPageJsonLd } from "src/libs/seoJsonLd"
import {
  buildStaticFeedSnapshot,
  loadStaticAdminProfile,
} from "src/libs/staticContent/contentLoader.server"
import {
  buildSeriesArchiveGroups,
  type SeriesArchiveGroup,
} from "src/routes/Series/SeriesArchiveModel"
import {
  SERIES_ARCHIVE_COPY,
  SeriesArchivePageView,
  type SeriesArchiveStatus,
} from "src/routes/Series/SeriesArchivePageView"
import type { NextPageWithLayout } from "src/types"

type SeriesPageProps = {
  initialSeriesGroups: SeriesArchiveGroup[]
  initialStatus: SeriesArchiveStatus
  initialAdminProfile: AdminProfile | null
  initialAdminProfileSource: StaticAdminProfileSeedSource
  initialLanguage?: SiteLanguage
}

export const getStaticProps: GetStaticProps<SeriesPageProps> = async () => {
  const initialAdminProfile = loadStaticAdminProfile()
  const snapshot = buildStaticFeedSnapshot()
  const initialSeriesGroups = buildSeriesArchiveGroups(snapshot.posts)

  return {
    props: {
      initialSeriesGroups,
      initialStatus: "ready",
      initialAdminProfile,
      initialAdminProfileSource: "published",
    },
  }
}

const SeriesPage: NextPageWithLayout<SeriesPageProps> = ({
  initialSeriesGroups,
  initialStatus,
  initialAdminProfile,
}) => {
  const { language } = useLanguage()
  const copy = SERIES_ARCHIVE_COPY[language]
  const blogTitle = initialAdminProfile?.blogTitle || CONFIG.blog.title || "AquilaLog"
  const pageTitle = `${copy.title} - ${blogTitle}`
  const pageDescription = copy.description
  const ogImage = resolveMetadataImageUrl(
    buildPostOgImagePath({ title: copy.title }),
    CONFIG.link
  )

  return (
    <>
      <MetaConfig
        title={pageTitle}
        description={pageDescription}
        type="website"
        url={`${CONFIG.link}/series`}
        locale={language === "en" ? "en_US" : "ko_KR"}
        image={ogImage}
        imageWidth={OG_IMAGE_WIDTH}
        imageHeight={OG_IMAGE_HEIGHT}
        jsonLd={[
          buildSeriesPageJsonLd({
            siteUrl: CONFIG.link,
            title: pageTitle,
            description: pageDescription,
            groups: initialSeriesGroups,
            language,
          }),
        ]}
      />
      <SeriesArchivePageView
        initialSeriesGroups={initialSeriesGroups}
        initialStatus={initialStatus}
      />
    </>
  )
}

export default SeriesPage
