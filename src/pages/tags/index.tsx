import type { GetStaticProps } from "next"
import { CONFIG } from "site.config"
import MetaConfig, { resolveMetadataImageUrl } from "src/components/MetaConfig"
import type { AdminProfile } from "src/hooks/useAdminProfile"
import type { StaticAdminProfileSeedSource } from "src/libs/adminProfileSource"
import { useLanguage } from "src/libs/language"
import { OG_IMAGE_HEIGHT, OG_IMAGE_WIDTH, STATIC_DEFAULT_OG_IMAGE_PATH } from "src/libs/og/ogUrl"
import {
  buildStaticFeedSnapshot,
  loadStaticAdminProfile,
} from "src/libs/staticContent/contentLoader.server"
import { TagsIndexPageView, type TagSummaryEntry } from "src/routes/Tags/TagsArchivePageView"
import type { NextPageWithLayout } from "src/types"

type TagsIndexPageProps = {
  tags: TagSummaryEntry[]
  totalPosts: number
  initialAdminProfile: AdminProfile
  initialAdminProfileSource: StaticAdminProfileSeedSource
}

export const getStaticProps: GetStaticProps<TagsIndexPageProps> = async () => {
  const initialAdminProfile = loadStaticAdminProfile()
  const snapshot = buildStaticFeedSnapshot()
  const tags = Object.entries(snapshot.tagCounts)
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "ko"))

  return {
    props: {
      tags,
      totalPosts: snapshot.totalCount,
      initialAdminProfile,
      initialAdminProfileSource: "published",
    },
  }
}

const TagsIndexPage: NextPageWithLayout<TagsIndexPageProps> = ({
  tags,
  totalPosts,
  initialAdminProfile,
}) => {
  const { t, language } = useLanguage()
  const blogTitle = initialAdminProfile?.blogTitle || CONFIG.blog.title || "AquilaLog"
  const title = `${t("tagsArchiveTitle")} - ${blogTitle}`
  const description = t("tagsArchiveDesc")
  const siteUrl = CONFIG.link.replace(/\/+$/, "")
  const ogImage = resolveMetadataImageUrl(STATIC_DEFAULT_OG_IMAGE_PATH, siteUrl)

  return (
    <>
      <MetaConfig
        title={title}
        description={description}
        type="website"
        url={`${siteUrl}/tags`}
        locale={language === "en" ? "en_US" : "ko_KR"}
        image={ogImage}
        imageWidth={OG_IMAGE_WIDTH}
        imageHeight={OG_IMAGE_HEIGHT}
        jsonLd={[
          {
            "@context": "https://schema.org",
            "@type": "CollectionPage",
            name: title,
            description,
            url: `${siteUrl}/tags`,
          },
        ]}
      />
      <TagsIndexPageView tags={tags} totalPosts={totalPosts} />
    </>
  )
}

export default TagsIndexPage
