import type { GetStaticProps } from "next"
import MetaConfig, { resolveMetadataImageUrl } from "src/components/MetaConfig"
import { useLanguage } from "src/libs/language"
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH } from "src/libs/og/ogUrl"
import { resolvePublicSurfaceUrl } from "src/libs/publicSurfaceUrl"
import EasySubwayPageView from "src/routes/EasySubway/EasySubwayPageView"
import { PRODUCT_SURFACE } from "src/routes/EasySubway/EasySubwayPageModel"
import type { NextPageWithLayout } from "../../types"

type EasySubwayPageProps = {
  canonicalUrl: string
}

export const getStaticProps: GetStaticProps<EasySubwayPageProps> = async () => ({
  props: {
    canonicalUrl: resolvePublicSurfaceUrl("product", undefined),
  },
})

const EasySubwayPage: NextPageWithLayout<EasySubwayPageProps> = ({ canonicalUrl }) => {
  const { language } = useLanguage()
  const isEn = language === "en"

  return (
    <>
      <MetaConfig
        title={
          isEn
            ? "Barrier-free subway routing for accessible mobility"
            : "교통약자를 먼저 생각한 지하철 길찾기"
        }
        description={
          isEn
            ? "Accessible Android and iOS urban rail navigation with elevator-first transfers, station maps, and step-free route guidance."
            : "전국 정식 출시를 준비하는 Android/iOS 도시철도 이동 지원 서비스입니다. 노선도와 역 검색, 계단과 환승 동선을 고려한 무장애 경로를 제공합니다."
        }
        type="website"
        locale={isEn ? "en_US" : "ko_KR"}
        url={canonicalUrl}
        canonicalUrl={canonicalUrl}
        siteName={PRODUCT_SURFACE.name}
        image={resolveMetadataImageUrl("/easysubway/og-image.png")}
        imageWidth={OG_IMAGE_WIDTH}
        imageHeight={OG_IMAGE_HEIGHT}
      />
      <EasySubwayPageView surfaceUrl={PRODUCT_SURFACE.route} language={language} />
    </>
  )
}

export default EasySubwayPage
