/**
 * Serverless GitHub Discussions comments widget (`giscus`, MIT) with IntersectionObserver lazy loading.
 * Fixed to `light` theme to uphold the Light-only invariant and syncs language with `useLanguage()`.
 *
 * References:
 * - giscus/giscus (MIT)
 * - timlrx/tailwind-nextjs-starter-blog (MIT, components/Comments.tsx)
 */
import React, { useEffect, useRef, useState } from "react"
import styled from "@emotion/styled"
import { CONFIG } from "site.config"
import { useLanguage } from "src/libs/language"

export type GiscusConfig = {
  repo: string
  repoId: string
  category: string
  categoryId: string
  mapping?: string
  reactionsEnabled?: string
  emitMetadata?: string
  inputPosition?: string
  theme?: string
}

export const isGiscusConfigured = (config?: Partial<GiscusConfig> | null): config is GiscusConfig =>
  Boolean(
    config &&
      config.repo?.trim() &&
      config.repoId?.trim() &&
      config.category?.trim() &&
      config.categoryId?.trim()
  )

export type PostDetailCommentsSectionProps = {
  postSlug: string
  giscusConfig?: Partial<GiscusConfig> | null
}

export const PostDetailCommentsSection: React.FC<PostDetailCommentsSectionProps> = ({
  postSlug,
  giscusConfig = CONFIG.giscus,
}) => {
  const { t, language } = useLanguage()
  const containerRef = useRef<HTMLDivElement | null>(null)
  const hostRef = useRef<HTMLDivElement | null>(null)
  const [shouldLoad, setShouldLoad] = useState(false)
  const configured = isGiscusConfigured(giscusConfig)
  const giscusLang = language === "en" ? "en" : "ko"

  useEffect(() => {
    if (!configured || shouldLoad) return
    const node = containerRef.current
    if (!node) return
    if (typeof IntersectionObserver === "undefined") {
      setShouldLoad(true)
      return
    }
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setShouldLoad(true)
          observer.disconnect()
        }
      },
      { rootMargin: "240px 0px" }
    )
    observer.observe(node)
    return () => observer.disconnect()
  }, [configured, shouldLoad])

  useEffect(() => {
    if (!configured || !shouldLoad) return
    const host = hostRef.current
    if (!host) return

    host.innerHTML = ""
    const script = document.createElement("script")
    script.src = "https://giscus.app/client.js"
    script.async = true
    script.crossOrigin = "anonymous"
    script.setAttribute("data-repo", giscusConfig.repo)
    script.setAttribute("data-repo-id", giscusConfig.repoId)
    script.setAttribute("data-category", giscusConfig.category)
    script.setAttribute("data-category-id", giscusConfig.categoryId)
    script.setAttribute("data-mapping", giscusConfig.mapping || "pathname")
    script.setAttribute("data-strict", "0")
    script.setAttribute("data-reactions-enabled", giscusConfig.reactionsEnabled || "1")
    script.setAttribute("data-emit-metadata", giscusConfig.emitMetadata || "0")
    script.setAttribute("data-input-position", giscusConfig.inputPosition || "bottom")
    script.setAttribute("data-theme", "light")
    script.setAttribute("data-lang", giscusLang)
    script.setAttribute("data-loading", "lazy")
    host.appendChild(script)

    return () => {
      host.innerHTML = ""
    }
  }, [configured, giscusConfig, giscusLang, postSlug, shouldLoad])

  useEffect(() => {
    if (!configured || !shouldLoad) return
    const iframe = hostRef.current?.querySelector<HTMLIFrameElement>("iframe.giscus-frame")
    iframe?.contentWindow?.postMessage(
      { giscus: { setConfig: { lang: giscusLang, theme: "light" } } },
      "https://giscus.app"
    )
  }, [configured, giscusLang, shouldLoad])

  if (!configured) return null

  return (
    <CommentsWrapper
      ref={containerRef}
      aria-label={t("postCommentsAria")}
      data-ui="post-comments-giscus"
    >
      <h2 className="commentsHeading">{t("postCommentsHeading")}</h2>
      {!shouldLoad ? <p className="commentsPlaceholder">{t("postCommentsLoading")}</p> : null}
      <div ref={hostRef} className="giscusHost" />
    </CommentsWrapper>
  )
}

const CommentsWrapper = styled.section`
  margin-top: 2.5rem;
  padding-top: 1.75rem;
  border-top: 1px solid ${({ theme }) => theme.colors.gray5};

  .commentsHeading {
    margin: 0 0 1rem;
    font-size: 1.05rem;
    font-weight: 700;
    color: ${({ theme }) => theme.colors.gray12};
  }

  .commentsPlaceholder {
    margin: 0;
    font-size: 0.88rem;
    color: ${({ theme }) => theme.colors.gray10};
  }

  .giscusHost {
    min-height: 120px;
  }
`
