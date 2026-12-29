import type { GetStaticProps } from "next"
import MetaConfig, { resolveMetadataImageUrl } from "src/components/MetaConfig"
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, STATIC_DEFAULT_OG_IMAGE_PATH } from "src/libs/og/ogUrl"
import { resolveCompanySubpageUrl } from "src/libs/publicSurfaceUrl"
import {
  type ConsorsOfficeReleaseInfo,
  type DownloadOsKey,
} from "src/routes/Company/CompanyDownloadModel"
import { COMPANY_SURFACE } from "src/routes/Company/CompanyPageModel"
import CompanyDownloadPageView from "src/routes/Company/CompanyDownloadPageView"
import type { NextPageWithLayout } from "../../types"

type DownloadPageProps = {
  canonicalUrl: string
  companyUrl: string
  initialOs: DownloadOsKey
  hasExplicitOsQuery: boolean
  release: ConsorsOfficeReleaseInfo | null
}

export const getStaticProps: GetStaticProps<DownloadPageProps> = async () => ({
  props: {
    canonicalUrl: resolveCompanySubpageUrl("/download", undefined),
    companyUrl: COMPANY_SURFACE.route,
    initialOs: "macos",
    hasExplicitOsQuery: false,
    release: null,
  },
})

const DownloadPage: NextPageWithLayout<DownloadPageProps> = ({
  canonicalUrl,
  companyUrl,
  initialOs,
  hasExplicitOsQuery,
  release,
}) => (
  <>
    <MetaConfig
      title={
        release
          ? `ConsorsOffice 다운로드 (${release.tag}) | Aquila Software`
          : "ConsorsOffice 다운로드 | Aquila Software"
      }
      description="macOS Apple Silicon·Intel(.dmg), Windows x64(.exe), Linux(.deb·.rpm·AppImage)용 오프라인 올인원 오피스 ConsorsOffice 설치 파일과 체크섬 검증 명령을 제공합니다."
      type="website"
      url={canonicalUrl}
      canonicalUrl={canonicalUrl}
      siteName="Aquila Software"
      image={resolveMetadataImageUrl(STATIC_DEFAULT_OG_IMAGE_PATH)}
      imageWidth={OG_IMAGE_WIDTH}
      imageHeight={OG_IMAGE_HEIGHT}
    />
    <CompanyDownloadPageView
      initialOs={initialOs}
      hasExplicitOsQuery={hasExplicitOsQuery}
      surfaceUrl="/download"
      companyUrl={companyUrl}
      release={release}
    />
  </>
)

export default DownloadPage
