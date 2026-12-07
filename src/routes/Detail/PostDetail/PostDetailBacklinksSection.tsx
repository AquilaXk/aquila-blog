/**
 * Build-time backlinks section showing articles that reference the current post.
 *
 * Reference: jackyzha0/quartz (MIT, v4:quartz/components/Backlinks.tsx)
 */
import React from "react"
import Link from "next/link"
import styled from "@emotion/styled"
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
  border-top: 1px solid ${({ theme }) => theme.colors.gray5};

  .backlinksHeader {
    display: flex;
    align-items: center;
    gap: 0.55rem;
    margin-bottom: 1rem;
  }

  .backlinksHeader h2 {
    margin: 0;
    font-size: 1.05rem;
    font-weight: 700;
    color: ${({ theme }) => theme.colors.gray12};
  }

  .backlinksCount {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 1.4rem;
    height: 1.4rem;
    padding: 0 0.4rem;
    border-radius: 999px;
    background: ${({ theme }) => theme.colors.gray3};
    color: ${({ theme }) => theme.colors.gray11};
    font-size: 0.75rem;
    font-weight: 700;
  }

  .backlinksList {
    list-style: none;
    padding: 0;
    margin: 0;
    display: grid;
    gap: 0.75rem;
  }

  .backlinkCard {
    border: 1px solid ${({ theme }) => theme.colors.gray5};
    border-radius: 10px;
    background: ${({ theme }) => theme.publicDesign.readableSurface};
    transition: border-color 0.15s ease;
  }

  .backlinkCard:hover {
    border-color: ${({ theme }) => theme.colors.gray8};
  }

  .backlinkLink {
    display: block;
    padding: 0.9rem 1.05rem;
    text-decoration: none;
    color: inherit;
  }

  .backlinkTitle {
    display: block;
    font-size: 0.94rem;
    color: ${({ theme }) => theme.colors.gray12};
    margin-bottom: 0.28rem;
  }

  .backlinkExcerpt {
    margin: 0 0 0.38rem;
    font-size: 0.84rem;
    line-height: 1.5;
    color: ${({ theme }) => theme.colors.gray11};
  }

  .backlinkDate {
    display: inline-block;
    font-size: 0.74rem;
    color: ${({ theme }) => theme.colors.gray10};
  }
`
