import styled from "@emotion/styled"
import Link from "next/link"
import { control, fontSize, fontWeight, typeScale } from "src/design-system/tokens"
import { useLanguage } from "src/libs/language"
import type { PublicSeriesPostItem } from "src/libs/staticContent/types"
import { toCanonicalPostPath } from "src/libs/utils/postPath"

export type PostDetailSeriesCardProps = {
  seriesName: string | null
  items: PublicSeriesPostItem[]
  currentPostId: string
}

export type PostDetailSeriesLookupCardProps = {
  seriesName: string
  postId: string
  items?: PublicSeriesPostItem[]
}

const SeriesSection = styled.section`
  margin-top: 2.5rem;
  padding: 1.5rem;
  border: 1px solid var(--aq-border);
  border-radius: var(--aq-radius-md, 16px);
  background: var(--aq-surface);
  scroll-margin-top: calc(var(--app-header-height, 65px) + 1.5rem);
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  min-width: 0;
  box-sizing: border-box;
  gap: 0.875rem;
  transition: border-color 150ms ease, box-shadow 150ms ease;

  @media (hover: hover) {
    &:hover {
      border-color: var(--aq-accent-edge, var(--aq-border));
      box-shadow: var(--aq-elev-1, none);
    }
  }
`

const SeriesHeader = styled.div`
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  justify-content: space-between;
  gap: 0.375rem 0.75rem;
  min-width: 0;

  .seriesHeaderMain {
    min-width: 0;
    flex: 1 1 12rem;
  }

  h2 {
    margin: 0;
    font-size: ${typeScale.sectionTitle.size};
    line-height: ${typeScale.sectionTitle.line};
    font-weight: ${typeScale.sectionTitle.weight};
    letter-spacing: -0.025em;
    color: var(--aq-text);
    overflow-wrap: break-word;
    word-break: keep-all;
    text-wrap: balance;
  }

  .seriesHeaderRight {
    display: flex;
    align-items: baseline;
    gap: 0.75rem;
    flex-shrink: 0;
  }

  .seriesCount {
    flex-shrink: 0;
    display: inline-flex;
    align-items: center;
    padding: 0.125rem 0.5rem;
    border-radius: var(--aq-radius-xs, 2.4px);
    border: 1px solid var(--aq-accent-edge, var(--aq-border));
    background: var(--aq-accent-muted);
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    font-weight: ${fontWeight.semibold};
    color: var(--aq-accent-link, var(--aq-accent));
    font-variant-numeric: tabular-nums;
  }

  .seriesArchiveLink {
    font-size: ${fontSize.sm};
    font-weight: ${fontWeight.medium};
    color: var(--aq-accent-link, var(--aq-accent));
    text-decoration: none;
    white-space: nowrap;
    transition: color 150ms ease;

    @media (hover: hover) {
      &:hover {
        text-decoration: underline;
        text-underline-offset: 3px;
      }
    }

    &:focus-visible {
      outline: 1px solid var(--aq-focus-ring);
      outline-offset: 2px;
      border-radius: var(--aq-radius-xs, 2.4px);
    }

    @media (pointer: coarse) {
      display: inline-flex;
      align-items: center;
      min-height: ${control.lg}px;
    }
  }
`

const SeriesList = styled.ol`
  margin: 0;
  padding: 0;
  list-style: none;
  display: grid;
  grid-template-columns: minmax(0, 1fr);
  gap: 0.25rem;
  min-width: 0;

  li {
    min-width: 0;
  }
`

const SeriesItemLink = styled(Link, {
  shouldForwardProp: (prop) => prop !== "$active",
})<{ $active: boolean }>`
  display: flex;
  align-items: baseline;
  gap: 0.5rem;
  min-width: 0;
  max-width: 100%;
  box-sizing: border-box;
  min-height: 36px;
  padding: 0.45rem 0.75rem;
  border-radius: var(--aq-radius-xs, 2.4px);
  border: 1px solid ${({ $active }) => ($active ? "var(--aq-accent-edge, var(--aq-border))" : "transparent")};
  background: ${({ $active }) => ($active ? "var(--aq-accent-muted)" : "transparent")};
  text-decoration: none;
  font-size: ${fontSize.sm};
  line-height: 1.5;
  color: ${({ $active }) => ($active ? "var(--aq-accent-link, var(--aq-accent))" : "var(--aq-text-secondary)")};
  font-weight: ${({ $active }) => ($active ? fontWeight.semibold : fontWeight.medium)};
  transition: color 150ms ease, background-color 150ms ease, border-color 150ms ease;

  .orderIndex {
    flex-shrink: 0;
    min-width: 1.25rem;
    color: ${({ $active }) => ($active ? "var(--aq-accent-link, var(--aq-accent))" : "var(--aq-muted)")};
    font-family: var(--aq-font-mono);
    font-size: 0.75rem;
    font-variant-numeric: tabular-nums;
  }

  .itemTitle {
    min-width: 0;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (hover: hover) {
    &:hover {
      background: ${({ $active }) => ($active ? "var(--aq-accent-muted)" : "var(--aq-surface-subtle)")};
      color: var(--aq-accent-link, var(--aq-accent));
    }
  }

  &:focus-visible {
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 2px;
    border-radius: var(--aq-radius-xs, 2.4px);
  }

  @media (pointer: coarse) {
    align-items: center;
    min-height: ${control.lg}px;
  }
`

const SeriesNavBar = styled.nav`
  margin-top: 0.75rem;
  padding-top: 0.875rem;
  border-top: 1px solid var(--aq-border);
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 0.75rem;

  @media (max-width: 640px) {
    grid-template-columns: minmax(0, 1fr);
  }
`

const SeriesNavLink = styled(Link)`
  display: grid;
  gap: 0.2rem;
  min-width: 0;
  min-height: ${control.lg}px;
  padding: 0.625rem 0.875rem;
  border: 1px solid var(--aq-border);
  border-radius: var(--aq-radius-xs, 2.4px);
  background: var(--aq-surface);
  color: var(--aq-text);
  text-decoration: none;
  transition: border-color 150ms ease, color 150ms ease, background-color 150ms ease, box-shadow 150ms ease;

  &.isNext {
    text-align: right;
  }

  .seriesNavLabel {
    color: var(--aq-muted);
    font-family: var(--aq-font-mono);
    font-size: ${fontSize.xs};
    font-weight: ${fontWeight.semibold};
    letter-spacing: 0.04em;
  }

  .seriesNavTitle {
    font-size: ${fontSize.sm};
    font-weight: ${fontWeight.semibold};
    line-height: 1.4;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  @media (hover: hover) {
    &:hover {
      border-color: var(--aq-accent-edge, var(--aq-accent));
      background: var(--aq-accent-muted);
      color: var(--aq-accent-link, var(--aq-accent));
      box-shadow: var(--aq-elev-1, none);
    }
  }

  &:focus-visible {
    outline: 1px solid var(--aq-focus-ring);
    outline-offset: 2px;
  }
`

export const PostDetailSeriesCard = ({
  seriesName,
  items,
  currentPostId,
}: PostDetailSeriesCardProps) => {
  const { language, t } = useLanguage()
  if (!seriesName || items.length === 0) return null
  const isEn = language === "en"
  const currentIdx = items.findIndex((item) => item.id === currentPostId)
  const prevItem = currentIdx > 0 ? items[currentIdx - 1] : null
  const nextItem = currentIdx >= 0 && currentIdx < items.length - 1 ? items[currentIdx + 1] : null

  return (
    <SeriesSection
      id="post-series-card"
      aria-label={isEn ? `Series: ${seriesName}` : `연재 시리즈: ${seriesName}`}
      data-testid="post-series-card"
    >
      <SeriesHeader>
        <div className="seriesHeaderMain">
          <h2>{seriesName}</h2>
        </div>
        <div className="seriesHeaderRight">
          <span className="seriesCount">
            {currentIdx >= 0 ? `${currentIdx + 1} / ${items.length}` : `${items.length}`}
          </span>
          <Link
            href={`/series#${encodeURIComponent(seriesName)}`}
            className="seriesArchiveLink"
          >
            {t("seriesViewAll")}
          </Link>
        </div>
      </SeriesHeader>
      <SeriesList>
        {items.map((item, idx) => {
          const isActive = item.id === currentPostId
          const orderNum = item.seriesOrder ?? idx + 1
          return (
            <li key={item.id}>
              <SeriesItemLink
                href={toCanonicalPostPath(item.id, item.slug)}
                $active={isActive}
                aria-current={isActive ? "page" : undefined}
              >
                <span className="orderIndex">{`${orderNum}.`}</span>
                <span className="itemTitle">{item.title}</span>
              </SeriesItemLink>
            </li>
          )
        })}
      </SeriesList>
      {prevItem || nextItem ? (
        <SeriesNavBar aria-label={t("seriesNavAria")} data-ui="series-adjacent-nav">
          {prevItem ? (
            <SeriesNavLink href={toCanonicalPostPath(prevItem.id, prevItem.slug)}>
              <span className="seriesNavLabel">{`← ${t("seriesPrevPost")}`}</span>
              <span className="seriesNavTitle">{prevItem.title}</span>
            </SeriesNavLink>
          ) : (
            <div aria-hidden="true" />
          )}
          {nextItem ? (
            <SeriesNavLink href={toCanonicalPostPath(nextItem.id, nextItem.slug)} className="isNext">
              <span className="seriesNavLabel">{`${t("seriesNextPost")} →`}</span>
              <span className="seriesNavTitle">{nextItem.title}</span>
            </SeriesNavLink>
          ) : (
            <div aria-hidden="true" />
          )}
        </SeriesNavBar>
      ) : null}
    </SeriesSection>
  )
}

export const PostDetailSeriesLookupCard = ({
  seriesName,
  postId,
  items = [],
}: PostDetailSeriesLookupCardProps) => {
  if (!seriesName || items.length === 0) return null
  return (
    <PostDetailSeriesCard
      seriesName={seriesName}
      items={items}
      currentPostId={postId}
    />
  )
}
