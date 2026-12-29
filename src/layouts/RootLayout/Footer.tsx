/**
 * Asset license:
 * - lucide-icons/lucide (icons/{mail,rss}.svg, ISC License, Copyright (c) Lucide Contributors)
 */
import { CONFIG } from "site.config"
import React from "react"
import Link from "next/link"
import styled from "@emotion/styled"
import { useLanguage } from "src/libs/language"

const COPYRIGHT_YEAR = Number.isFinite(Number(CONFIG.since)) ? Number(CONFIG.since) : 2026

type Props = {
  className?: string
}

const Footer: React.FC<Props> = ({ className }) => {
  const { t } = useLanguage()
  return (
    <StyledWrapper className={className}>
      <div className="footerInner">
        <div className="socialRow">
          {CONFIG.profile.email ? (
            <a
              href={`mailto:${CONFIG.profile.email}`}
              aria-label="Email"
              className="socialLink"
            >
              <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
                <rect width="20" height="16" x="2" y="4" rx="2" />
                <path d="m22 7-8.97 5.7a1.94 1.94 0 0 1-2.06 0L2 7" />
              </svg>
            </a>
          ) : null}
          {CONFIG.profile.github ? (
            <a
              href={`https://github.com/${CONFIG.profile.github}`}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="GitHub"
              className="socialLink"
            >
              <svg viewBox="0 0 24 24" width="24" height="24" fill="currentColor" aria-hidden="true" focusable="false">
                <path d="M12 .297c-6.63 0-12 5.373-12 12 0 5.303 3.438 9.8 8.205 11.385.6.113.82-.258.82-.577 0-.285-.01-1.04-.015-2.04-3.338.724-4.042-1.61-4.042-1.61C4.422 18.07 3.633 17.7 3.633 17.7c-1.087-.744.084-.729.084-.729 1.205.084 1.838 1.236 1.838 1.236 1.07 1.835 2.809 1.305 3.495.998.108-.776.417-1.305.76-1.605-2.665-.3-5.466-1.332-5.466-5.93 0-1.31.465-2.38 1.235-3.22-.135-.303-.54-1.523.105-3.176 0 0 1.005-.322 3.3 1.23.96-.267 1.98-.399 3-.405 1.02.006 2.04.138 3 .405 2.28-1.552 3.285-1.23 3.285-1.23.645 1.653.24 2.873.12 3.176.765.84 1.23 1.91 1.23 3.22 0 4.61-2.805 5.625-5.475 5.92.42.36.81 1.096.81 2.22 0 1.606-.015 2.896-.015 3.286 0 .315.21.69.825.57C20.565 22.092 24 17.592 24 12.297c0-6.627-5.373-12-12-12" />
              </svg>
            </a>
          ) : null}
          <a href="/rss.xml" aria-label={t("rssFeedLink")} className="socialLink">
            <svg viewBox="0 0 24 24" width="22" height="22" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
              <path d="M4 11a9 9 0 0 1 9 9" />
              <path d="M4 4a16 16 0 0 1 16 16" />
              <circle cx="5" cy="19" r="1" />
            </svg>
          </a>
        </div>
        <div className="metaRow">
          <span>{CONFIG.profile.name}</span>
          <span aria-hidden="true">•</span>
          <span>© {COPYRIGHT_YEAR}</span>
          <span aria-hidden="true">•</span>
          <Link href="/">{CONFIG.blog.title}</Link>
          <span aria-hidden="true">•</span>
          <Link href="/tags">{t("navTopics")}</Link>
          <span aria-hidden="true">•</span>
          <a href="/rss.xml">{t("rssFeedLink")}</a>
          <span aria-hidden="true">•</span>
          <a href="/feed.json">{t("jsonFeedLink")}</a>
          <span aria-hidden="true">•</span>
          <a href="/llms.txt">{t("llmsTxtLink")}</a>
        </div>
      </div>
    </StyledWrapper>
  )
}

export default Footer

const StyledWrapper = styled.footer`
  border-top: 1px solid var(--aq-border);
  margin-top: 4rem;

  .footerInner {
    margin-top: 2.5rem;
    margin-bottom: 2rem;
    display: flex;
    flex-direction: column;
    align-items: center;
  }

  .socialRow {
    margin-bottom: 0.75rem;
    display: flex;
    align-items: center;
    gap: 1rem;
  }

  .socialLink {
    display: inline-flex;
    align-items: center;
    justify-content: center;
    min-width: 44px;
    min-height: 44px;
    color: var(--aq-muted);
    text-decoration: none;
    border-radius: 0.375rem;
    transition: color 0.15s ease;

    &:hover {
      color: var(--aq-accent-link, var(--aq-accent));
    }

    &:focus-visible {
      outline: 2px solid var(--aq-focus-ring);
      outline-offset: 2px;
    }
  }

  .metaRow {
    margin-bottom: 0.5rem;
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    justify-content: center;
    gap: 0.5rem;
    font-size: 0.875rem;
    line-height: 1.25rem;
    color: var(--aq-muted);

    a {
      color: var(--aq-muted);
      text-decoration: none;

      &:hover {
        color: var(--aq-text);
      }

      &:focus-visible {
        outline: 2px solid var(--aq-focus-ring);
        outline-offset: 2px;
        border-radius: 0.25rem;
      }

      @media (max-width: 820px), (pointer: coarse) {
        display: inline-flex;
        align-items: center;
        min-height: 44px;
        padding: 0 0.25rem;
      }
    }
  }
`
