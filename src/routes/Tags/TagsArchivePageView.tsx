/**
 * References:
 * - timlrx/tailwind-nextjs-starter-blog (MIT, app/tags/[tag]/page.tsx)
 * - satnaing/astro-paper (MIT, src/pages/tags/[tag]/[...page].astro)
 */
import Link from "next/link"
import styled from "@emotion/styled"
import { useLanguage } from "src/libs/language"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import type { TPost } from "src/types"

export type TagSummaryEntry = {
  tag: string
  count: number
}

export const TagsIndexPageView = ({
  tags,
  totalPosts,
}: {
  tags: readonly TagSummaryEntry[]
  totalPosts: number
}) => {
  const { t, language } = useLanguage()
  return (
    <ArchiveShell data-ui="tags-archive-page">
      <header className="archiveHeader">
        <span className="archiveKicker">{t("tagTitle")}</span>
        <h1>{t("tagsArchiveTitle")}</h1>
        <p className="archiveDesc">
          {t("tagsArchiveDesc")} ({tags.length} · {totalPosts}
          {t("tagsArchiveCountUnit")})
        </p>
      </header>
      {tags.length === 0 ? (
        <p className="emptyState">{t("tagsArchiveEmpty")}</p>
      ) : (
        <ul className="tagGrid" aria-label={t("tagListAria")}>
          {tags.map((entry) => (
            <li key={entry.tag}>
              <Link href={`/tags/${encodeURIComponent(entry.tag)}`} className="tagCard">
                <span className="tagName">#{entry.tag}</span>
                <span className="tagCount">
                  {entry.count}
                  {language === "en" ? "" : t("tagsArchiveCountUnit")}
                </span>
              </Link>
            </li>
          ))}
        </ul>
      )}
    </ArchiveShell>
  )
}

export const TagDetailPageView = ({
  tag,
  posts,
  relatedTags,
}: {
  tag: string
  posts: readonly TPost[]
  relatedTags: readonly TagSummaryEntry[]
}) => {
  const { t } = useLanguage()
  const rssHref = `/tags/${encodeURIComponent(tag)}/rss.xml`

  return (
    <ArchiveShell data-ui="tag-detail-page">
      <nav className="breadcrumb" aria-label="Breadcrumb">
        <Link href="/tags">← {t("tagsArchiveAllLink")}</Link>
        <a href={rssHref} className="rssChip">
          {t("tagsArchiveRssLink")}
        </a>
      </nav>
      <header className="archiveHeader">
        <span className="archiveKicker">{t("tagTitle")}</span>
        <h1>#{tag}</h1>
        <p className="archiveDesc">
          {posts.length}
          {t("tagsArchiveCountUnit")}
        </p>
      </header>

      <ol className="postList">
        {posts.map((post) => {
          const href = toCanonicalPostPath(post.id, post.slug)
          const dateLabel = (post.publishedAt || post.createdAt || "").slice(0, 10)
          return (
            <li key={post.id} className="postRow">
              <Link href={href} className="postRowLink">
                <div className="postMetaRow">
                  {dateLabel ? <time dateTime={dateLabel}>{dateLabel}</time> : null}
                  {post.readingMinutes ? (
                    <span>
                      {post.readingMinutes}
                      {t("postReadingMinutes")}
                    </span>
                  ) : null}
                </div>
                <h2>{post.title}</h2>
                {post.summary ? <p>{post.summary}</p> : null}
              </Link>
            </li>
          )
        })}
      </ol>

      {relatedTags.length > 0 ? (
        <aside className="relatedTags" aria-label={t("tagListAria")}>
          <h3>{t("tagsArchiveAllLink")}</h3>
          <div className="relatedTagChips">
            {relatedTags.map((entry) => (
              <Link
                key={entry.tag}
                href={`/tags/${encodeURIComponent(entry.tag)}`}
                className="relatedTagChip"
                aria-current={entry.tag === tag ? "page" : undefined}
              >
                #{entry.tag} <span>{entry.count}</span>
              </Link>
            ))}
          </div>
        </aside>
      ) : null}
    </ArchiveShell>
  )
}

const ArchiveShell = styled.section`
  max-width: 880px;
  margin: 0 auto;
  padding: 2rem 0 4rem;

  .breadcrumb {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    margin-bottom: 1.25rem;
    font-size: 0.875rem;
  }

  .breadcrumb a {
    color: ${({ theme }) => theme.colors.gray11};
    text-decoration: none;
    min-height: 44px;
    display: inline-flex;
    align-items: center;
  }

  .breadcrumb a:hover {
    color: ${({ theme }) => theme.colors.gray12};
    text-decoration: underline;
  }

  .rssChip {
    padding: 0.25rem 0.7rem;
    border-radius: 999px;
    border: 1px solid ${({ theme }) => theme.colors.gray6};
    background: ${({ theme }) => theme.publicDesign.readableSurface};
    font-weight: 600;
    font-size: 0.8rem;
  }

  .archiveHeader {
    margin-bottom: 2rem;
    padding-bottom: 1.25rem;
    border-bottom: 1px solid ${({ theme }) => theme.colors.gray5};
  }

  .archiveKicker {
    display: inline-block;
    font-size: 0.78rem;
    font-weight: 700;
    letter-spacing: 0.06em;
    text-transform: uppercase;
    color: ${({ theme }) => theme.colors.gray10};
    margin-bottom: 0.4rem;
  }

  .archiveHeader h1 {
    margin: 0 0 0.5rem;
    font-size: clamp(1.6rem, 3vw, 2.2rem);
    line-height: 1.25;
    color: ${({ theme }) => theme.colors.gray12};
  }

  .archiveDesc {
    margin: 0;
    font-size: 0.95rem;
    color: ${({ theme }) => theme.colors.gray11};
  }

  .tagGrid {
    list-style: none;
    padding: 0;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.65rem;
  }

  .tagCard {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: 44px;
    padding: 0.45rem 0.9rem;
    border-radius: 10px;
    border: 1px solid ${({ theme }) => theme.colors.gray6};
    background: ${({ theme }) => theme.publicDesign.readableSurface};
    color: ${({ theme }) => theme.colors.gray12};
    text-decoration: none;
    transition: border-color 0.15s ease, background-color 0.15s ease;
  }

  .tagCard:hover {
    border-color: ${({ theme }) => theme.colors.gray8};
    background: ${({ theme }) => theme.colors.gray3};
  }

  .tagName {
    font-weight: 600;
    font-size: 0.92rem;
  }

  .tagCount {
    font-size: 0.78rem;
    color: ${({ theme }) => theme.colors.gray10};
  }

  .postList {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 1rem;
  }

  .postRow {
    border: 1px solid ${({ theme }) => theme.colors.gray5};
    border-radius: 12px;
    background: ${({ theme }) => theme.publicDesign.readableSurface};
    transition: border-color 0.15s ease;
  }

  .postRow:hover {
    border-color: ${({ theme }) => theme.colors.gray8};
  }

  .postRowLink {
    display: block;
    padding: 1.15rem 1.25rem;
    text-decoration: none;
    color: inherit;
  }

  .postMetaRow {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-size: 0.8rem;
    color: ${({ theme }) => theme.colors.gray10};
    margin-bottom: 0.4rem;
  }

  .postRowLink h2 {
    margin: 0 0 0.4rem;
    font-size: 1.15rem;
    line-height: 1.4;
    color: ${({ theme }) => theme.colors.gray12};
  }

  .postRowLink p {
    margin: 0;
    font-size: 0.9rem;
    line-height: 1.55;
    color: ${({ theme }) => theme.colors.gray11};
  }

  .relatedTags {
    margin-top: 2.5rem;
    padding-top: 1.5rem;
    border-top: 1px solid ${({ theme }) => theme.colors.gray5};
  }

  .relatedTags h3 {
    margin: 0 0 0.75rem;
    font-size: 0.92rem;
    color: ${({ theme }) => theme.colors.gray11};
  }

  .relatedTagChips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.45rem;
  }

  .relatedTagChip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    padding: 0.3rem 0.65rem;
    border-radius: 999px;
    border: 1px solid ${({ theme }) => theme.colors.gray5};
    background: ${({ theme }) => theme.colors.gray2};
    color: ${({ theme }) => theme.colors.gray11};
    font-size: 0.8rem;
    text-decoration: none;
  }

  .relatedTagChip[aria-current="page"] {
    border-color: ${({ theme }) => theme.colors.gray9};
    color: ${({ theme }) => theme.colors.gray12};
    font-weight: 700;
  }

  .emptyState {
    color: ${({ theme }) => theme.colors.gray10};
  }
`
