import type { SiteLanguage } from "src/libs/language"
import { normalizeSingleLineText } from "src/libs/textSanitization"

export type JsonLdObject = Record<string, unknown>

const normalizeFeedSiteUrl = (siteUrl: string) => siteUrl.replace(/\/+$/, "")

const toBcp47Language = (language: SiteLanguage): string => (language === "en" ? "en-US" : "ko-KR")

export const buildHomePageJsonLd = ({
  siteUrl,
  title,
  description,
  authorName,
  authorUrl,
  language,
}: {
  siteUrl: string
  title: string
  description: string
  authorName?: string
  authorUrl?: string
  language: SiteLanguage
}): JsonLdObject => {
  const normalizedSiteUrl = normalizeFeedSiteUrl(siteUrl)
  const cleanTitle = normalizeSingleLineText(title) || "AquilaLog"
  const cleanDescription = normalizeSingleLineText(description)
  const cleanAuthor = normalizeSingleLineText(authorName ?? "")

  return {
    "@context": "https://schema.org",
    "@type": "WebSite",
    name: cleanTitle,
    description: cleanDescription,
    url: normalizedSiteUrl,
    inLanguage: toBcp47Language(language),
    ...(cleanAuthor
      ? {
          publisher: {
            "@type": "Person",
            name: cleanAuthor,
            ...(authorUrl ? { url: authorUrl } : {}),
          },
        }
      : {}),
    potentialAction: {
      "@type": "SearchAction",
      target: {
        "@type": "EntryPoint",
        urlTemplate: `${normalizedSiteUrl}/?kw={search_term_string}`,
      },
      "query-input": "required name=search_term_string",
    },
  }
}

export const buildAboutPageJsonLd = ({
  siteUrl,
  title,
  description,
  personName,
  jobTitle,
  imageUrl,
  sameAs,
  language,
}: {
  siteUrl: string
  title: string
  description: string
  personName: string
  jobTitle?: string
  imageUrl?: string
  sameAs?: string[]
  language: SiteLanguage
}): JsonLdObject => {
  const normalizedSiteUrl = normalizeFeedSiteUrl(siteUrl)
  const pageUrl = `${normalizedSiteUrl}/about`
  const cleanPersonName = normalizeSingleLineText(personName)
  const cleanJobTitle = normalizeSingleLineText(jobTitle ?? "")
  const safeSameAs = (sameAs ?? []).filter(
    (href) => href.startsWith("https://") || href.startsWith("http://")
  )

  return {
    "@context": "https://schema.org",
    "@type": "ProfilePage",
    name: normalizeSingleLineText(title),
    description: normalizeSingleLineText(description),
    url: pageUrl,
    inLanguage: toBcp47Language(language),
    mainEntity: {
      "@type": "Person",
      name: cleanPersonName,
      url: pageUrl,
      ...(description ? { description: normalizeSingleLineText(description) } : {}),
      ...(cleanJobTitle ? { jobTitle: cleanJobTitle } : {}),
      ...(imageUrl ? { image: imageUrl } : {}),
      ...(safeSameAs.length > 0 ? { sameAs: safeSameAs } : {}),
    },
  }
}

export const buildSeriesPageJsonLd = ({
  siteUrl,
  title,
  description,
  groups,
  language,
}: {
  siteUrl: string
  title: string
  description: string
  groups: ReadonlyArray<{ name: string; anchorId: string }>
  language: SiteLanguage
}): JsonLdObject => {
  const normalizedSiteUrl = normalizeFeedSiteUrl(siteUrl)
  const pageUrl = `${normalizedSiteUrl}/series`

  return {
    "@context": "https://schema.org",
    "@type": "CollectionPage",
    name: normalizeSingleLineText(title),
    description: normalizeSingleLineText(description),
    url: pageUrl,
    inLanguage: toBcp47Language(language),
    mainEntity: {
      "@type": "ItemList",
      numberOfItems: groups.length,
      itemListElement: groups.slice(0, 50).map((group, index) => ({
        "@type": "ListItem",
        position: index + 1,
        name: normalizeSingleLineText(group.name),
        url: `${pageUrl}#${group.anchorId}`,
      })),
    },
  }
}
