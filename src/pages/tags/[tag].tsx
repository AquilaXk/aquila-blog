import type { GetStaticPaths, GetStaticProps } from "next"
import Head from "next/head"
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
import { TagDetailPageView, type TagSummaryEntry } from "src/routes/Tags/TagsArchivePageView"
import type { NextPageWithLayout, TPost } from "src/types"

type TagDetailPageProps = {
  tag: string
  posts: TPost[]
  relatedTags: TagSummaryEntry[]
  initialAdminProfile: AdminProfile
  initialAdminProfileSource: StaticAdminProfileSeedSource
}

export const getStaticPaths: GetStaticPaths = async () => {
  const snapshot = buildStaticFeedSnapshot()
  const tags = Object.keys(snapshot.tagCounts)
  return {
    paths: tags.map((tag) => ({ params: { tag } })),
    fallback: false,
  }
}

export const getStaticProps: GetStaticProps<TagDetailPageProps> = async ({ params }) => {
  const rawTag = typeof params?.tag === "string" ? params.tag.trim().normalize("NFC") : ""
  if (!rawTag) return { notFound: true }

  const initialAdminProfile = loadStaticAdminProfile()
  const snapshot = buildStaticFeedSnapshot()
  const lower = rawTag.toLowerCase()
  const matchedTag =
    Object.keys(snapshot.tagCounts).find((key) => key.normalize("NFC").toLowerCase() === lower) ??
    rawTag
  const posts = snapshot.posts.filter((post) =>
    (post.tags ?? []).some((entry) => entry.trim().normalize("NFC").toLowerCase() === lower)
  )
  if (posts.length === 0) return { notFound: true }

  const relatedTags = Object.entries(snapshot.tagCounts)
    .map(([tag, count]) => ({ tag, count }))
    .sort((a, b) => b.count - a.count || a.tag.localeCompare(b.tag, "ko"))
    .slice(0, 20)

  return {
    props: {
      tag: matchedTag,
      posts,
      relatedTags,
      initialAdminProfile,
      initialAdminProfileSource: "published",
    },
  }
}

const TagDetailPage: NextPageWithLayout<TagDetailPageProps> = ({
  tag,
  posts,
  relatedTags,
  initialAdminProfile,
}) => {
  const { language } = useLanguage()
  const blogTitle = initialAdminProfile?.blogTitle || CONFIG.blog.title || "AquilaLog"
  const title = `#${tag} - ${blogTitle}`
  const description =
    language === "en"
      ? `${posts.length} articles tagged #${tag} on ${blogTitle}.`
      : `${blogTitle}에서 #${tag} 태그로 분류된 글 ${posts.length}편을 모았습니다.`
  const siteUrl = CONFIG.link.replace(/\/+$/, "")
  const canonicalUrl = `${siteUrl}/tags/${encodeURIComponent(tag)}`
  const ogImage = resolveMetadataImageUrl(STATIC_DEFAULT_OG_IMAGE_PATH, siteUrl)

  return (
    <>
      <MetaConfig
        title={title}
        description={description}
        type="website"
        url={canonicalUrl}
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
            url: canonicalUrl,
          },
        ]}
      />
      <Head>
        <link
          rel="alternate"
          type="application/rss+xml"
          title={`${blogTitle} — #${tag} RSS`}
          href={`/tags/${encodeURIComponent(tag)}/rss.xml`}
        />
      </Head>
      <TagDetailPageView tag={tag} posts={posts} relatedTags={relatedTags} />
    </>
  )
}

export default TagDetailPage
