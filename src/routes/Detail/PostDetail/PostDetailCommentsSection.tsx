/**
 * Serverless GitHub Discussions comments widget (`giscus`) with IntersectionObserver lazy loading.
 * Fixed to `light` theme to uphold the Light-only invariant and syncs language with `useLanguage()`.
 */
import React, { useEffect, useRef, useState } from "react"
import styled from "@emotion/styled"
import { CONFIG } from "site.config"
import { fontSize, typeScale } from "src/design-system/tokens"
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
  const initialLangRef = useRef(giscusLang)
  initialLangRef.current = giscusLang

  const repo = configured ? giscusConfig.repo : ""
  const repoId = configured ? giscusConfig.repoId : ""
  const category = configured ? giscusConfig.category : ""
  const categoryId = configured ? giscusConfig.categoryId : ""
  const mapping = configured ? giscusConfig.mapping || "specific" : "specific"
  const canonicalTerm = postSlug.trim() ? `/posts/${postSlug.trim()}` : ""
  const reactionsEnabled = configured ? giscusConfig.reactionsEnabled || "1" : "1"
  const emitMetadata = configured ? giscusConfig.emitMetadata || "0" : "0"
  const inputPosition = configured ? giscusConfig.inputPosition || "bottom" : "bottom"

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
    script.setAttribute("data-repo", repo)
    script.setAttribute("data-repo-id", repoId)
    script.setAttribute("data-category", category)
    script.setAttribute("data-category-id", categoryId)
    script.setAttribute("data-mapping", mapping)
    if (mapping === "specific" && canonicalTerm) {
      script.setAttribute("data-term", canonicalTerm)
    }
    script.setAttribute("data-strict", "1")
    script.setAttribute("data-reactions-enabled", reactionsEnabled)
    script.setAttribute("data-emit-metadata", emitMetadata)
    script.setAttribute("data-input-position", inputPosition)
    script.setAttribute("data-theme", "light")
    script.setAttribute("data-lang", initialLangRef.current)
    script.setAttribute("data-loading", "lazy")
    host.appendChild(script)

    return () => {
      host.innerHTML = ""
    }
  }, [
    canonicalTerm,
    category,
    categoryId,
    configured,
    emitMetadata,
    inputPosition,
    mapping,
    postSlug,
    reactionsEnabled,
    repo,
    repoId,
    shouldLoad,
  ])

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
  padding: 1.5rem;
  border: 1px solid var(--aq-border);
  border-radius: var(--aq-radius-md, 16px);
  background: var(--aq-surface);

  .commentsHeading {
    margin: 0 0 1rem;
    font-size: ${typeScale.sectionTitle.size};
    line-height: ${typeScale.sectionTitle.line};
    font-weight: ${typeScale.sectionTitle.weight};
    letter-spacing: -0.025em;
    color: var(--aq-text);
  }

  .commentsPlaceholder {
    margin: 0;
    font-size: ${fontSize.sm};
    color: var(--aq-muted);
  }

  .giscusHost {
    min-height: 120px;
  }
`
