import Link from "next/link"
import styled from "@emotion/styled"
import { breakpoint, control, fontSize, fontWeight, typeScale } from "src/design-system/tokens"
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
                <span>#{entry.tag}</span>
                <span className="relatedTagCount">({entry.count})</span>
              </Link>
            ))}
          </div>
        </aside>
      ) : null}
    </ArchiveShell>
  )
}

const ArchiveShell = styled.section`
  width: 100%;
  min-width: 0;
  color: var(--aq-text);
  padding: 0 0 4rem;

  .breadcrumb {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 1rem;
    padding-top: 1.25rem;
    font-size: ${fontSize.sm};
    font-weight: ${fontWeight.medium};
  }

  .breadcrumb a {
    color: var(--aq-text-secondary);
    text-decoration: none;
    min-height: ${control.lg}px;
    display: inline-flex;
    align-items: center;
    transition: color 150ms ease;
  }

  .breadcrumb a:hover {
    color: var(--aq-accent-link);
  }

  .rssChip {
    padding: 0 0.75rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-accent-link);
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    font-weight: ${fontWeight.semibold};
    transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;
  }

  .rssChip:hover {
    border-color: var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
  }

  .archiveHeader {
    display: grid;
    gap: 0.5rem;
    padding: 1.5rem 0;
    border-bottom: 1px solid var(--aq-border);
  }

  .archiveHeader h1 {
    margin: 0;
    font-size: ${typeScale.pageTitle.size};
    line-height: ${typeScale.pageTitle.line};
    font-weight: ${typeScale.pageTitle.weight};
    letter-spacing: -0.025em;
    color: var(--aq-text);
    text-wrap: balance;

    @media (min-width: ${breakpoint.sm}px) {
      font-size: ${typeScale.pageTitle.sizeSm};
      line-height: ${typeScale.pageTitle.lineSm};
    }
  }

  .archiveDesc {
    margin: 0;
    font-size: ${fontSize.base};
    line-height: 1.625;
    font-weight: ${fontWeight.regular};
    font-variant-numeric: tabular-nums;
    color: var(--aq-muted);
    word-break: keep-all;
  }

  .tagGrid {
    list-style: none;
    padding: 1.75rem 0 0;
    margin: 0;
    display: flex;
    flex-wrap: wrap;
    gap: 0.75rem;
  }

  .tagCard {
    display: inline-flex;
    align-items: center;
    gap: 0.5rem;
    min-height: ${control.lg}px;
    padding: 0.5rem 0.875rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text);
    text-decoration: none;
    transition:
      border-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      background-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1),
      color 150ms cubic-bezier(0.4, 0, 0.2, 1);
  }

  @media (hover: hover) {
    .tagCard:hover {
      border-color: var(--aq-accent-edge);
      background: var(--aq-accent-muted);
      box-shadow: var(--aq-elev-1);
    }

    .tagCard:hover .tagName,
    .tagCard:hover .tagCount {
      color: var(--aq-accent-link);
    }
  }

  .tagCard:focus-visible {
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 0;
    box-shadow: 0 0 0 4px var(--aq-focus-halo);
  }

  .tagName {
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.sm};
    line-height: 1.25rem;
    font-weight: ${fontWeight.semibold};
    color: var(--aq-text);
    transition: color 150ms ease;
  }

  .tagCount {
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    line-height: 1rem;
    font-weight: ${fontWeight.medium};
    font-variant-numeric: tabular-nums;
    color: var(--aq-muted);
    transition: color 150ms ease;
  }

  .postList {
    list-style: none;
    padding: 1.5rem 0 0;
    margin: 0;
    display: grid;
    gap: 1rem;
  }

  .postRow {
    border: 1px solid var(--aq-border);
    border-radius: var(--aq-radius-md);
    background: var(--aq-surface);
    transition:
      border-color 150ms cubic-bezier(0.4, 0, 0.2, 1),
      box-shadow 150ms cubic-bezier(0.4, 0, 0.2, 1);
  }

  @media (hover: hover) {
    .postRow:hover {
      border-color: var(--aq-accent-edge);
      box-shadow: var(--aq-elev-1);
    }
  }

  .postRowLink {
    display: grid;
    gap: 0.5rem;
    padding: 1.5rem;
    border-radius: var(--aq-radius-md);
    text-decoration: none;
    color: inherit;

    @media (max-width: ${breakpoint.sm - 1}px) {
      padding: 1.25rem;
    }
  }

  .postRowLink:hover h2 {
    color: var(--aq-accent-link);
  }

  .postRowLink:focus-visible {
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 0;
    box-shadow: 0 0 0 4px var(--aq-focus-halo);
  }

  .postMetaRow {
    display: flex;
    align-items: center;
    gap: 0.75rem;
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    line-height: 1.25rem;
    font-weight: ${fontWeight.medium};
    font-variant-numeric: tabular-nums;
    color: var(--aq-muted);
  }

  .postRowLink h2 {
    margin: 0;
    font-size: ${typeScale.cardTitle.size};
    line-height: ${typeScale.cardTitle.line};
    font-weight: ${typeScale.cardTitle.weight};
    letter-spacing: -0.025em;
    color: var(--aq-text);
    word-break: keep-all;
    text-wrap: balance;
    transition: color 150ms ease;
  }

  .postRowLink p {
    margin: 0.125rem 0 0;
    font-size: ${fontSize.base};
    line-height: 1.625;
    font-weight: ${fontWeight.regular};
    color: var(--aq-muted);
    word-break: keep-all;
  }

  .relatedTags {
    margin-top: 2.5rem;
    padding-top: 1.5rem;
    border-top: 1px solid var(--aq-border);
  }

  .relatedTags h3 {
    margin: 0 0 0.875rem;
    font-size: ${typeScale.subTitle.size};
    line-height: ${typeScale.subTitle.line};
    font-weight: ${typeScale.subTitle.weight};
    letter-spacing: -0.02em;
    color: var(--aq-text);
  }

  .relatedTagChips {
    display: flex;
    flex-wrap: wrap;
    gap: 0.5rem;
  }

  .relatedTagChip {
    display: inline-flex;
    align-items: center;
    gap: 0.35rem;
    min-height: ${control.sm}px;
    padding: 0.25rem 0.625rem;
    border-radius: var(--aq-radius-xs);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface-subtle);
    color: var(--aq-text);
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    line-height: 1.25rem;
    font-weight: ${fontWeight.medium};
    text-decoration: none;
    transition: color 150ms ease, border-color 150ms ease, background-color 150ms ease;

    @media (pointer: coarse) {
      min-height: ${control.lg}px;
      padding: 0.375rem 0.75rem;
    }
  }

  .relatedTagChip:hover {
    border-color: var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
  }

  .relatedTagChip:focus-visible {
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 0;
    box-shadow: 0 0 0 4px var(--aq-focus-halo);
  }

  .relatedTagCount {
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    font-variant-numeric: tabular-nums;
    color: var(--aq-muted);
  }

  .relatedTagChip:hover .relatedTagCount,
  .relatedTagChip[aria-current="page"] .relatedTagCount {
    color: var(--aq-accent-link);
  }

  .relatedTagChip[aria-current="page"] {
    border-color: var(--aq-accent-edge);
    background: var(--aq-accent-muted);
    color: var(--aq-accent-link);
    font-weight: ${fontWeight.semibold};
  }

  .emptyState {
    margin: 1.5rem 0 0;
    font-size: ${fontSize.base};
    color: var(--aq-muted);
  }
`
