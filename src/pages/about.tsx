import type { GetStaticProps } from "next"
import { CONFIG } from "site.config"
import MetaConfig, { resolveMetadataImageUrl } from "src/components/MetaConfig"
import { type AdminProfile, useAdminProfile } from "src/hooks/useAdminProfile"
import type { PublicAdminProfileSource } from "src/libs/adminProfileSource"
import { useLanguage, type SiteLanguage } from "src/libs/language"
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, STATIC_DEFAULT_OG_IMAGE_PATH } from "src/libs/og/ogUrl"
import { buildAboutPageJsonLd } from "src/libs/seoJsonLd"
import { loadStaticAdminProfile } from "src/libs/staticContent/contentLoader.server"
import { buildAboutPageViewModel } from "src/routes/About/AboutPageModel"
import { AboutPageView } from "src/routes/About/AboutPageView"
import type { NextPageWithLayout } from "../types"

export const getStaticProps: GetStaticProps<AboutPageProps> = async () => {
  const initialAdminProfile = loadStaticAdminProfile()
  return {
    props: {
      initialAdminProfile,
      initialAdminProfileSource: "published",
    },
  }
}

type AboutPageProps = {
  initialAdminProfile: AdminProfile | null
  initialAdminProfileSource: PublicAdminProfileSource
  initialLanguage?: SiteLanguage
}

const AboutPage: NextPageWithLayout<AboutPageProps> = ({ initialAdminProfile }) => {
  const { language } = useLanguage()
  const adminProfile = useAdminProfile(initialAdminProfile)
  const viewModel = adminProfile ? buildAboutPageViewModel(adminProfile, CONFIG.blog.title) : null

  if (!viewModel) {
    return <AboutPageView viewModel={null} />
  }

  const meta = {
    title: `About - ${viewModel.blogTitle}`,
    description: viewModel.displayBio,
    type: "website",
    url: `${CONFIG.link}/about`,
    locale: language === "en" ? "en_US" : "ko_KR",
    image: resolveMetadataImageUrl(STATIC_DEFAULT_OG_IMAGE_PATH, CONFIG.link),
    imageWidth: OG_IMAGE_WIDTH,
    imageHeight: OG_IMAGE_HEIGHT,
    jsonLd: [
      buildAboutPageJsonLd({
        siteUrl: CONFIG.link,
        title: `About - ${viewModel.blogTitle}`,
        description: viewModel.displayBio,
        personName: viewModel.displayName,
        jobTitle: viewModel.displayRole || undefined,
        imageUrl: resolveMetadataImageUrl(viewModel.profileImageSrc, CONFIG.link) || undefined,
        sameAs: viewModel.aboutSameAs,
        language,
      }),
    ],
  }

  return (
    <>
      <MetaConfig {...meta} />
      <AboutPageView viewModel={viewModel} />
    </>
  )
}

export default AboutPage
