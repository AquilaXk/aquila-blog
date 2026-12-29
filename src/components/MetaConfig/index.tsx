import { CONFIG } from "site.config"
import Head from "next/head"
import {
  hasAsciiControlCharacters,
  normalizeSafeRelativeMarkdownPath,
} from "src/libs/markdown/safeMarkdownUrl"

const DEFAULT_OG_IMAGE_WIDTH = 1200
const DEFAULT_OG_IMAGE_HEIGHT = 630

export type MetaConfigProps = {
  title: string
  description: string
  type: "Website" | "Post" | "Page" | string
  date?: string
  modifiedDate?: string
  author?: string
  tags?: string[]
  image?: string
  imageWidth?: number
  imageHeight?: number
  locale?: string
  url: string
  robots?: string
  canonicalUrl?: string | null
  alternateMarkdownUrl?: string
  jsonLd?: Array<Record<string, unknown>>
  siteName?: string
}

export const resolveOpenGraphLocale = (rawLocale?: string): string => {
  const candidate = (rawLocale || CONFIG.lang || "ko-KR").trim()
  if (!candidate) return "ko_KR"
  const normalized = candidate.replace("-", "_")
  const lower = normalized.toLowerCase()
  if (lower === "en" || lower.startsWith("en_")) return "en_US"
  if (lower === "ko" || lower.startsWith("ko_")) return "ko_KR"
  return normalized
}

const isPositiveInteger = (value: unknown): value is number =>
  typeof value === "number" && Number.isInteger(value) && value > 0

const isStandardOgCardUrl = (url: string): boolean =>
  /\/api\/og(?:\?|$)/.test(url) || /\/og\/[^/?#]+\.png(?:\?|$)/i.test(url)

const SITE_TITLE = CONFIG.blog.title || "AquilaLog"

const trimTrailingSlashes = (value: string): string => {
  let end = value.length
  while (end > 0 && value.codePointAt(end - 1) === 47) {
    end -= 1
  }
  return value.slice(0, end)
}

const resolveBrowserTabTitle = (title: string, siteName: string) => {
  const pageTitle = title.trim()
  if (!pageTitle || pageTitle === siteName) {
    return siteName
  }
  if (
    pageTitle.endsWith(` | ${siteName}`) ||
    pageTitle.endsWith(` - ${siteName}`)
  ) {
    return pageTitle
  }

  return `${pageTitle} | ${siteName}`
}

export const resolveOpenGraphType = (type: string | undefined): "article" | "website" => {
  const normalized = (type || "").trim().toLowerCase()
  return normalized === "post" || normalized === "paper" || normalized === "article"
    ? "article"
    : "website"
}

export const sanitizeMetadataImageUrl = (rawImage: string | undefined): string => {
  const rawWithoutFragment = (rawImage ?? "").split("#")[0] ?? ""
  const withoutFragment = rawWithoutFragment.trim()
  if (!withoutFragment || hasAsciiControlCharacters(withoutFragment)) {
    return ""
  }

  if (withoutFragment.startsWith("/")) {
    return normalizeSafeRelativeMarkdownPath(withoutFragment)
  }

  try {
    const parsed = new URL(withoutFragment)
    if (
      (parsed.protocol !== "http:" && parsed.protocol !== "https:") ||
      parsed.username ||
      parsed.password
    ) {
      return ""
    }
    parsed.hash = ""
    return parsed.toString()
  } catch {
    return ""
  }
}

export const resolveMetadataImageUrl = (
  rawImage: string | undefined,
  siteUrl: string = CONFIG.link
): string => {
  const sanitized = sanitizeMetadataImageUrl(rawImage)
  if (!sanitized) return ""

  if (sanitized.startsWith("/")) {
    const baseOrigin = trimTrailingSlashes(siteUrl.trim())
    if (!baseOrigin) return ""
    try {
      const resolved = new URL(sanitized, `${baseOrigin}/`)
      if (resolved.protocol !== "http:" && resolved.protocol !== "https:") return ""
      resolved.hash = ""
      return resolved.toString()
    } catch {
      return ""
    }
  }

  return sanitized
}

const serializeJsonLd = (value: Record<string, unknown>) =>
  JSON.stringify(value).replace(/</g, "\\u003c")

const MetaConfig: React.FC<MetaConfigProps> = (props) => {
  const siteName = props.siteName?.trim() || SITE_TITLE
  const browserTabTitle = resolveBrowserTabTitle(props.title, siteName)
  const robots = props.robots || "follow, index"
  const canonicalUrl =
    props.canonicalUrl === undefined ? props.url : props.canonicalUrl
  const ogType = resolveOpenGraphType(props.type)
  const resolvedImage = resolveMetadataImageUrl(props.image)
  const ogLocale = resolveOpenGraphLocale(props.locale)
  const resolvedImageWidth = isPositiveInteger(props.imageWidth)
    ? props.imageWidth
    : resolvedImage && isStandardOgCardUrl(resolvedImage)
      ? DEFAULT_OG_IMAGE_WIDTH
      : undefined
  const resolvedImageHeight = isPositiveInteger(props.imageHeight)
    ? props.imageHeight
    : resolvedImage && isStandardOgCardUrl(resolvedImage)
      ? DEFAULT_OG_IMAGE_HEIGHT
      : undefined
  const articleAuthor = props.author?.trim() || CONFIG.profile.name
  const articleTags = Array.isArray(props.tags)
    ? props.tags.map((tag) => tag.trim()).filter(Boolean).slice(0, 10)
    : []

  return (
    <Head>
      <title>{browserTabTitle}</title>
      <meta name="robots" content={robots} />
      <meta charSet="UTF-8" />
      <meta name="description" content={props.description} />
      {canonicalUrl && <link rel="canonical" href={canonicalUrl} />}
      {props.alternateMarkdownUrl && (
        <link rel="alternate" type="text/markdown" href={props.alternateMarkdownUrl} />
      )}
      <meta property="og:type" content={ogType} />
      <meta property="og:title" content={props.title} />
      <meta property="og:description" content={props.description} />
      <meta property="og:url" content={props.url} />
      <meta property="og:site_name" content={siteName} />
      {ogLocale && <meta property="og:locale" content={ogLocale} />}
      {resolvedImage && <meta property="og:image" content={resolvedImage} />}
      {resolvedImage && resolvedImageWidth && (
        <meta property="og:image:width" content={String(resolvedImageWidth)} />
      )}
      {resolvedImage && resolvedImageHeight && (
        <meta property="og:image:height" content={String(resolvedImageHeight)} />
      )}
      <meta name="twitter:title" content={props.title} />
      <meta name="twitter:description" content={props.description} />
      <meta
        name="twitter:card"
        content={resolvedImage ? "summary_large_image" : "summary"}
      />
      {resolvedImage && <meta name="twitter:image" content={resolvedImage} />}
      {ogType === "article" && (
        <>
          {props.date && (
            <meta property="article:published_time" content={props.date} />
          )}
          {props.modifiedDate && (
            <meta
              property="article:modified_time"
              content={props.modifiedDate}
            />
          )}
          {articleAuthor && (
            <meta property="article:author" content={articleAuthor} />
          )}
          {articleTags.map((tag) => (
            <meta key={`article-tag-${tag}`} property="article:tag" content={tag} />
          ))}
        </>
      )}
      {props.jsonLd?.map((entry, index) => (
        <script
          key={`json-ld-${index}`}
          type="application/ld+json"
          dangerouslySetInnerHTML={{ __html: serializeJsonLd(entry) }}
        />
      ))}
    </Head>
  )
}

export default MetaConfig
