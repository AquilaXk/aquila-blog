/**
 * Asset license:
 * - lucide-icons/lucide (icons/arrow-left.svg, icons/arrow-right.svg, icons/arrow-up.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import styled from "@emotion/styled"
import Link from "next/link"
import { boxShadowColor, breakpoint } from "src/design-system/tokens"
import { useLanguage } from "src/libs/language"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import { zIndexes } from "src/styles/zIndexes"
import type { TPost } from "src/types"

export type PostDetailNavigationChromeProps = {
  previousPost: TPost | null
  nextPost: TPost | null
  showBackToTop: boolean
  onBackToTop: () => void
  tags?: string[]
}

const MobileFooterMeta = styled.div`
  display: grid;
  gap: 1.25rem;
  margin-top: 2rem;
  padding-top: 1.5rem;
  border-top: 1px solid var(--aq-border);

  .mobileMetaTags {
    display: flex;
    flex-wrap: wrap;
    gap: 0.375rem;
  }

  .mobileTagLink {
    display: inline-flex;
    align-items: center;
    padding: 0.25rem 0.5rem;
    border-radius: var(--aq-radius-xs, 2.4px);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface-subtle);
    color: var(--aq-text);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    line-height: 1.25rem;
    font-weight: 500;
    text-decoration: none;
    transition: background-color 150ms ease, border-color 150ms ease, color 150ms ease;

    @media (hover: hover) {
      &:hover {
        background: var(--aq-accent-muted);
        border-color: var(--aq-accent-edge, var(--aq-accent));
        color: var(--aq-accent-link, var(--aq-accent));
      }
    }

    @media (pointer: coarse) {
      min-height: 44px;
      padding: 0 0.625rem;
    }
  }

  .mobileBackWrap {
    display: block;
  }

  @media (min-width: ${breakpoint.lg}px) {
    .mobileMetaTags,
    .mobileBackWrap {
      display: none;
    }
  }

  .mobileBackLink {
    display: inline-flex;
    align-items: center;
    gap: 0.375rem;
    min-height: 44px;
    padding: 0 0.75rem;
    border-radius: var(--aq-radius-xs, 2.4px);
    border: 1px solid var(--aq-border);
    background: var(--aq-surface);
    color: var(--aq-text-secondary);
    font-size: 0.875rem;
    font-weight: 500;
    text-decoration: none;
    transition: border-color 150ms ease, background-color 150ms ease, color 150ms ease;

    @media (hover: hover) {
      &:hover {
        border-color: var(--aq-accent-edge, var(--aq-accent));
        background: var(--aq-accent-muted);
        color: var(--aq-accent-link, var(--aq-accent));
      }
    }
  }
`

const AdjacentNav = styled.nav`
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;

  @media (max-width: 640px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const AdjacentCardLink = styled(Link)`
  display: grid;
  gap: 4px;
  min-width: 0;
  min-height: 44px;
  padding: 1rem 1.25rem;
  border: 1px solid var(--aq-border);
  border-radius: var(--aq-radius-md, 16px);
  background: var(--aq-surface);
  color: var(--aq-text);
  text-decoration: none;
  transition: border-color 150ms ease, box-shadow 150ms ease, color 150ms ease;

  @media (hover: hover) {
    &:hover {
      border-color: var(--aq-accent-edge, var(--aq-accent));
      box-shadow: var(--aq-elev-1, none);
      color: var(--aq-accent-link, var(--aq-accent));
    }
  }

  &.isNext {
    text-align: right;

    .navDirection {
      justify-content: flex-end;
    }
  }

  .navDirection {
    display: inline-flex;
    align-items: center;
    gap: 0.32rem;
    color: var(--aq-muted);
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-weight: 600;
    letter-spacing: 0.04em;
  }

  strong {
    color: currentColor;
    font-size: 1rem;
    font-weight: 600;
    line-height: 1.5;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &:focus-visible {
    outline: 2px solid var(--aq-accent);
    outline-offset: 2px;
  }
`

const BackToTopButton = styled.button<{ $visible: boolean }>`
  position: fixed;
  right: max(2rem, env(safe-area-inset-right));
  bottom: max(2rem, env(safe-area-inset-bottom));
  z-index: ${zIndexes.header - 1};
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 44px;
  height: 44px;
  min-width: 44px;
  min-height: 44px;
  padding: 0;
  border: 1px solid var(--aq-border);
  border-radius: 9999px;
  background: var(--aq-surface);
  color: var(--aq-text-secondary);
  box-shadow: var(--aq-elev-1, 0 4px 12px ${boxShadowColor.cardHover});
  cursor: pointer;
  opacity: ${({ $visible }) => ($visible ? 1 : 0)};
  visibility: ${({ $visible }) => ($visible ? "visible" : "hidden")};
  pointer-events: ${({ $visible }) => ($visible ? "auto" : "none")};
  transform: translateY(${({ $visible }) => ($visible ? "0" : "8px")});
  transition: opacity 0.18s ease, transform 0.18s ease, background-color 150ms ease, border-color 150ms ease, color 150ms ease;

  &:focus-visible {
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 2px;
  }

  @media (hover: hover) and (pointer: fine) {
    &:hover {
      border-color: var(--aq-accent-edge, var(--aq-accent));
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link, var(--aq-accent));
    }
  }

  @media (max-width: 820px) {
    right: max(1rem, env(safe-area-inset-right));
    bottom: max(1.25rem, env(safe-area-inset-bottom));
  }

  @media (prefers-reduced-motion: reduce) {
    transition: none;
    transform: none;
  }
`

export const PostDetailNavigationChrome = ({
  previousPost,
  nextPost,
  showBackToTop,
  onBackToTop,
  tags = [],
}: PostDetailNavigationChromeProps) => {
  const { language, t } = useLanguage()
  const isEn = language === "en"

  return (
    <>
      <MobileFooterMeta>
        {tags.length > 0 ? (
          <div className="mobileMetaTags">
            {tags.map((tag) => (
              <Link key={tag} href={`/?tag=${encodeURIComponent(tag)}`} className="mobileTagLink">
                {tag}
              </Link>
            ))}
          </div>
        ) : null}
        {previousPost || nextPost ? (
          <AdjacentNav aria-label={isEn ? "Previous and next posts" : "이전 및 다음 글"}>
            {previousPost ? (
              <AdjacentCardLink href={toCanonicalPostPath(previousPost.id, previousPost.slug)}>
                <span className="navDirection">
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                    <path d="m12 19-7-7 7-7" />
                    <path d="M19 12H5" />
                  </svg>
                  <span>{isEn ? "Previous" : "이전 글"}</span>
                </span>
                <strong>{previousPost.title || (isEn ? "Untitled" : "제목 없음")}</strong>
              </AdjacentCardLink>
            ) : (
              <div aria-hidden="true" />
            )}
            {nextPost ? (
              <AdjacentCardLink href={toCanonicalPostPath(nextPost.id, nextPost.slug)} className="isNext">
                <span className="navDirection">
                  <span>{isEn ? "Next" : "다음 글"}</span>
                  <svg viewBox="0 0 24 24" width="14" height="14" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                    <path d="M5 12h14" />
                    <path d="m12 5 7 7-7 7" />
                  </svg>
                </span>
                <strong>{nextPost.title || (isEn ? "Untitled" : "제목 없음")}</strong>
              </AdjacentCardLink>
            ) : (
              <div aria-hidden="true" />
            )}
          </AdjacentNav>
        ) : null}
        <div className="mobileBackWrap">
          <Link href="/" className="mobileBackLink">
            <span aria-hidden="true">←</span>
            <span>{t("postAllPosts")}</span>
          </Link>
        </div>
      </MobileFooterMeta>

      <BackToTopButton
        type="button"
        $visible={showBackToTop}
        aria-label={isEn ? "Back to top" : "맨 위로 이동"}
        aria-hidden={!showBackToTop}
        tabIndex={showBackToTop ? 0 : -1}
        onClick={onBackToTop}
      >
        <svg
          viewBox="0 0 24 24"
          width="18"
          height="18"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          strokeLinecap="round"
          strokeLinejoin="round"
          aria-hidden="true"
          focusable="false"
        >
          <path d="m5 12 7-7 7 7" />
          <path d="M12 19V5" />
        </svg>
      </BackToTopButton>
    </>
  )
}
