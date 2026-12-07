/**
 * Build-time backlinks section showing articles that reference the current post.
 *
 * Reference: jackyzha0/quartz (MIT, v4:quartz/components/Backlinks.tsx)
 */
import React from "react"
import Link from "next/link"
import styled from "@emotion/styled"
import { fontSize, fontWeight, typeScale } from "src/design-system/tokens"
import { useLanguage } from "src/libs/language"
import type { BacklinkItem } from "src/libs/markdown/internalWikilinkResolver"
import { toCanonicalPostPath } from "src/libs/utils/postPath"

export type PostDetailBacklinksSectionProps = {
  backlinks: readonly BacklinkItem[]
}

export const PostDetailBacklinksSection: React.FC<PostDetailBacklinksSectionProps> = ({
  backlinks,
}) => {
  const { t } = useLanguage()
  if (!backlinks || backlinks.length === 0) return null

  return (
    <BacklinksWrapper aria-label={t("postBacklinksAria")} data-ui="post-backlinks">
      <div className="backlinksHeader">
        <h2>{t("postBacklinksHeading")}</h2>
        <span className="backlinksCount">{backlinks.length}</span>
      </div>
      <ul className="backlinksList">
        {backlinks.map((item) => {
          const href = toCanonicalPostPath(item.id, item.slug)
          return (
            <li key={item.id} className="backlinkCard">
              <Link href={href} className="backlinkLink">
                <strong className="backlinkTitle">{item.title}</strong>
                {item.excerpt || item.summary ? (
                  <p className="backlinkExcerpt">{item.excerpt || item.summary}</p>
                ) : null}
                {item.publishedAt ? (
                  <time className="backlinkDate" dateTime={item.publishedAt.slice(0, 10)}>
                    {item.publishedAt.slice(0, 10)}
                  </time>
                ) : null}
              </Link>
            </li>
          )
        })}
      </ul>
    </BacklinksWrapper>
  )
}

const BacklinksWrapper = styled.section`
  margin-top: 2.5rem;
  padding-top: 1.75rem;
  border-top: 1px solid var(--aq-border);

  .backlinksHeader {
    display: flex;
    align-items: baseline;
    gap: 0.5rem;
    margin-bottom: 1rem;
  }

  .backlinksHeader h2 {
    margin: 0;
    font-size: ${typeScale.sectionTitle.size};
    line-height: ${typeScale.sectionTitle.line};
    font-weight: ${typeScale.sectionTitle.weight};
    letter-spacing: -0.025em;
    color: var(--aq-text);
  }

  .backlinksCount {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.375rem;
    padding: 0 0.375rem;
    border-radius: 0.25rem;
    background: var(--aq-surface-subtle);
    color: var(--aq-muted);
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    line-height: 1.25rem;
    font-weight: ${fontWeight.semibold};
    font-variant-numeric: tabular-nums;
  }

  .backlinksList {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
  }

  .backlinkCard {
    border-top: 1px solid var(--aq-border);
  }

  .backlinkCard:first-of-type {
    border-top: 0;
  }

  .backlinkLink {
    display: grid;
    gap: 0.25rem;
    padding: 0.875rem 0;
    text-decoration: none;
    color: inherit;
    transition: color 120ms ease;

    &:hover .backlinkTitle {
      color: var(--aq-accent-link, var(--aq-accent));
    }
  }

  .backlinkTitle {
    display: block;
    font-size: ${fontSize.base};
    line-height: 1.5;
    font-weight: ${fontWeight.semibold};
    color: var(--aq-text);
    transition: color 120ms ease;
  }

  .backlinkExcerpt {
    margin: 0;
    font-size: ${fontSize.sm};
    line-height: 1.5;
    color: var(--aq-muted);
  }

  .backlinkDate {
    display: inline-block;
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    line-height: 1rem;
    font-weight: ${fontWeight.medium};
    font-variant-numeric: tabular-nums;
    color: var(--aq-muted);
  }
`
