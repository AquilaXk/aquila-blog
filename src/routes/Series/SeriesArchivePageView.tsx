/**
 * 참조 구현:
 * - timlrx/tailwind-nextjs-starter-blog (app/Main.tsx, layouts/ListLayout.tsx, components/Tag.tsx, MIT License)
 */
import { useQuery } from "@tanstack/react-query"
import Link from "next/link"
import React, { useEffect, useRef } from "react"
import { CONFIG } from "site.config"
import { queryKey } from "src/constants/queryKey"
import { EmptyState, ErrorState } from "src/design-system/StatePresenters"
import { useLanguage } from "src/libs/language"
import { formatDate } from "src/libs/utils"
import { toCanonicalPostPath } from "src/libs/utils/postPath"
import Footer from "src/routes/Feed/Footer"
import { SeriesArchiveShell } from "./SeriesArchive.styles"
import { loadStaticSearchIndex } from "src/libs/staticContent/staticSearchClient"
import {
  buildSeriesArchiveGroups,
  type SeriesArchiveGroup,
} from "./SeriesArchiveModel"

export type SeriesArchiveStatus = "ready" | "degraded" | "shell"

export const SERIES_ARCHIVE_COPY = {
  ko: {
    title: "연재 시리즈",
    description: "주제별로 이어서 읽을 수 있도록 연재 글을 모았습니다.",
    emptyTitle: "아직 공개된 연재 시리즈가 없습니다.",
    emptyDesc: "연재 글이 발행되면 이곳에 순서대로 정리됩니다.",
    errorTitle: "시리즈 목록을 불러오지 못했습니다.",
    errorDesc: "잠시 후 다시 시도하거나 전체 글 목록으로 이동해 주세요.",
    startReading: "첫 글부터 읽기",
    postCountUnit: "편",
    updatedLabel: "최근 업데이트",
  },
  en: {
    title: "Series",
    description: "Multi-part writing organized in reading order.",
    emptyTitle: "No series published yet.",
    emptyDesc: "Multi-part articles will appear here once published.",
    errorTitle: "Failed to load series.",
    errorDesc: "Please try again shortly or browse all posts.",
    startReading: "Read from start",
    postCountUnit: " posts",
    updatedLabel: "Updated",
  },
} as const

type Props = {
  initialSeriesGroups: SeriesArchiveGroup[]
  initialStatus: SeriesArchiveStatus
}

export const SeriesArchivePageView: React.FC<Props> = ({
  initialSeriesGroups,
  initialStatus,
}) => {
  const { language, t } = useLanguage()
  const isEn = language === "en"
  const copy = SERIES_ARCHIVE_COPY[language]
  const locale = isEn ? "en-US" : CONFIG.lang || "ko-KR"
  const shouldHydrateOnClient = initialStatus !== "ready"

  const seriesQuery = useQuery<SeriesArchiveGroup[]>({
    queryKey: queryKey.publicSeriesArchive(),
    queryFn: async ({ signal }) => {
      const index = await loadStaticSearchIndex(signal)
      return buildSeriesArchiveGroups(index.posts)
    },
    initialData: initialStatus === "ready" ? initialSeriesGroups : undefined,
    enabled: shouldHydrateOnClient,
    staleTime: Infinity,
    retry: 1,
    refetchOnWindowFocus: false,
  })

  const groups = seriesQuery.data ?? initialSeriesGroups
  const isLoading = shouldHydrateOnClient && seriesQuery.isPending && groups.length === 0
  const isError = shouldHydrateOnClient && seriesQuery.isError && groups.length === 0
  const lastScrolledHashRef = useRef("")

  useEffect(() => {
    if (!shouldHydrateOnClient || groups.length === 0 || typeof window === "undefined") return
    const rawHash = window.location.hash.replace(/^#/, "")
    if (!rawHash || lastScrolledHashRef.current === rawHash) return
    let targetEl = document.getElementById(rawHash)
    if (!targetEl) {
      try {
        const decoded = decodeURIComponent(rawHash)
        targetEl = document.getElementById(encodeURIComponent(decoded))
      } catch {
        targetEl = null
      }
    }
    if (!targetEl) return
    lastScrolledHashRef.current = rawHash
    targetEl.scrollIntoView({ behavior: "auto", block: "start" })
  }, [groups, shouldHydrateOnClient])

  return (
    <SeriesArchiveShell data-ui="series-archive-shell">
      <header className="seriesPageHeader">
        <div className="seriesPageTitleGroup">
          <h1 className="seriesPageHeading">{copy.title}</h1>
          <p className="seriesPageDesc">{copy.description}</p>
        </div>
        {!isLoading && !isError ? (
          <span className="seriesPageCount">
            {isEn ? `${groups.length} series` : `총 ${groups.length}개 시리즈`}
          </span>
        ) : null}
      </header>

      <div className="seriesBody">
        {isLoading ? (
          <div className="seriesSkeletonList" role="status" aria-busy="true" aria-label={t("loadingMore")}>
            <div className="seriesSkeletonRow" />
            <div className="seriesSkeletonRow" />
          </div>
        ) : isError ? (
          <ErrorState
            label="UNAVAILABLE"
            title={copy.errorTitle}
            description={copy.errorDesc}
            actions={
              <>
                <button type="button" onClick={() => void seriesQuery.refetch()}>
                  {t("initialErrorRetry")}
                </button>
                <Link href="/">{t("postAllPosts")}</Link>
              </>
            }
          />
        ) : groups.length === 0 ? (
          <EmptyState
            label="SERIES"
            title={copy.emptyTitle}
            description={copy.emptyDesc}
            actions={<Link href="/">{t("postAllPosts")}</Link>}
          />
        ) : (
          groups.map((group, groupIndex) => {
            const firstPost = group.items[0]
            const updatedLabel = formatDate(group.latestUpdatedAt, locale)
            return (
              <section
                key={group.name}
                id={group.anchorId}
                className="seriesGroupSection"
                data-ui="series-archive-card"
                aria-labelledby={`series-heading-${groupIndex}`}
              >
                <dl className="seriesMetaColumn">
                  <dt className="srOnly">{copy.updatedLabel}</dt>
                  {updatedLabel ? (
                    <dd className="seriesMetaDate">
                      <time dateTime={group.latestUpdatedAt}>{updatedLabel}</time>
                    </dd>
                  ) : null}
                  <dd className="seriesMetaCount">{`${group.postCount}${copy.postCountUnit}`}</dd>
                </dl>

                <div className="seriesContentColumn">
                  <div className="seriesTitleGroup">
                    <h2 id={`series-heading-${groupIndex}`} className="seriesTitle">
                      {group.name}
                    </h2>
                    {group.tags.length > 0 ? (
                      <div className="seriesTagRow">
                        {group.tags.map((tag) => (
                          <Link
                            key={tag}
                            href={`/?tag=${encodeURIComponent(tag)}`}
                            className="seriesTagLink"
                          >
                            {tag}
                          </Link>
                        ))}
                      </div>
                    ) : null}
                  </div>

                  <ol className="seriesEpisodeList">
                    {group.items.map((item, idx) => {
                      const orderNum = item.seriesOrder ?? idx + 1
                      const dateText = formatDate(item.createdAt, locale)
                      return (
                        <li key={item.id} className="seriesEpisodeItem">
                          <Link href={toCanonicalPostPath(item.id, item.slug)} className="seriesEpisodeLink">
                            <span className="episodeOrder">{`${orderNum}.`}</span>
                            <span className="episodeTitle">{item.title}</span>
                            {dateText ? (
                              <time className="episodeDate" dateTime={item.createdAt}>
                                {dateText}
                              </time>
                            ) : null}
                          </Link>
                        </li>
                      )
                    })}
                  </ol>

                  {firstPost ? (
                    <div className="seriesReadAction">
                      <Link
                        href={toCanonicalPostPath(firstPost.id, firstPost.slug)}
                        className="seriesStartLink"
                      >
                        <span>{copy.startReading}</span>
                        <span aria-hidden="true">→</span>
                      </Link>
                    </div>
                  ) : null}
                </div>
              </section>
            )
          })
        )}
      </div>

      <Footer />
    </SeriesArchiveShell>
  )
}
