/**
 * Static search engine combining MiniSearch inverted index lookup,
 * Korean Hangul choseong/jamo matching, and deep body snippet extraction.
 *
 * References:
 * - lucaong/minisearch (MIT)
 * - toss/es-hangul (MIT, src/core/getChoseong/getChoseong.ts)
 */
import {
  decomposeHangulJamo,
  extractHangulChoseong,
  findHangulAwareMatchIndex,
  hasHangulJamoToken,
  isChoseongOnlyToken,
  matchesHangulAwareToken,
  normalizeHangulJamoToCompat,
} from "./hangulSearch"
import type {
  ExplorePostsPage,
  StaticFeedSortMode,
  StaticSearchIndex,
  StaticSearchPostRecord,
} from "./types"

export type MiniSearchLike = {
  search: (
    query: string,
    options?: { prefix?: boolean; combineWith?: "AND" | "OR" }
  ) => Array<{ id: string | number; score: number }>
}

const KO_COLLATOR = new Intl.Collator("ko")
const SNIPPET_RADIUS_CHARS = 72
const MAX_SEARCH_TOKENS = 12

export const MINISEARCH_OPTIONS = {
  fields: ["title", "tagsText", "categoryText", "seriesName", "summary", "titleChoseong", "tagsChoseong", "bodyText"],
  storeFields: ["id"],
  searchOptions: {
    boost: {
      title: 10,
      titleChoseong: 8,
      tagsText: 7,
      tagsChoseong: 6,
      categoryText: 5,
      seriesName: 4,
      summary: 3,
      bodyText: 1,
    },
    prefix: true,
    combineWith: "AND" as const,
  },
}

const toTimestamp = (post: StaticSearchPostRecord): number => {
  const raw = post.publishedAt || post.createdAt || post.createdTime || post.date?.start_date || ""
  if (!raw) return 0
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

export const tokenizeStaticSearchQuery = (rawQuery: string): string[] => {
  const normalized = normalizeHangulJamoToCompat(rawQuery.normalize("NFC")).trim().toLowerCase()
  if (!normalized) return []
  const seen = new Set<string>()
  const tokens: string[] = []
  for (const part of normalized.split(/\s+/)) {
    if (!part || seen.has(part)) continue
    seen.add(part)
    tokens.push(part)
    if (tokens.length >= MAX_SEARCH_TOKENS) break
  }
  return tokens
}

export const extractBodyMatchSnippet = (
  bodyText: string | undefined,
  tokens: readonly string[]
): string | undefined => {
  if (!bodyText || tokens.length === 0) return undefined
  const lower = bodyText.normalize("NFC").toLowerCase()
  const needsChoseong = tokens.some((tok) => isChoseongOnlyToken(tok))
  const bodyChoseong = needsChoseong ? extractHangulChoseong(lower) : null
  let bestPos = -1

  if (tokens.length > 1) {
    const phrase = tokens.join(" ")
    bestPos = findHangulAwareMatchIndex(lower, bodyChoseong, phrase)
  }

  if (bestPos < 0 && tokens.length > 1) {
    let bestCoverage = 0
    for (let i = 0; i < tokens.length; i += 1) {
      const pos = findHangulAwareMatchIndex(lower, bodyChoseong, tokens[i]!)
      if (pos < 0) continue
      const winStart = Math.max(0, pos - SNIPPET_RADIUS_CHARS)
      const winEnd = Math.min(lower.length, pos + SNIPPET_RADIUS_CHARS + 32)
      const windowSlice = lower.slice(winStart, winEnd)
      const windowCho = bodyChoseong ? bodyChoseong.slice(winStart, winEnd) : ""
      let coverage = 0
      for (let j = 0; j < tokens.length; j += 1) {
        const tok = tokens[j]!
        if (windowSlice.includes(tok) || (windowCho && isChoseongOnlyToken(tok) && windowCho.includes(tok))) {
          coverage += 1
        }
      }
      if (coverage > bestCoverage || (coverage === bestCoverage && (bestPos < 0 || pos < bestPos))) {
        bestCoverage = coverage
        bestPos = pos
      }
    }
  }

  if (bestPos < 0) {
    for (let i = 0; i < tokens.length; i += 1) {
      const pos = findHangulAwareMatchIndex(lower, bodyChoseong, tokens[i]!)
      if (pos >= 0 && (bestPos < 0 || pos < bestPos)) {
        bestPos = pos
      }
    }
  }

  if (bestPos < 0) return undefined
  const start = Math.max(0, bestPos - SNIPPET_RADIUS_CHARS)
  const end = Math.min(bodyText.length, bestPos + SNIPPET_RADIUS_CHARS + 32)
  const prefix = start > 0 ? "…" : ""
  const suffix = end < bodyText.length ? "…" : ""
  return `${prefix}${bodyText.slice(start, end).trim()}${suffix}`
}

type PreparedToken = {
  raw: string
  isChoseong: boolean
  hasJamo: boolean
  jamo: string
}

const prepareTokens = (tokens: readonly string[]): PreparedToken[] =>
  tokens.map((raw) => {
    const isChoseong = isChoseongOnlyToken(raw)
    const hasJamo = hasHangulJamoToken(raw)
    return {
      raw,
      isChoseong,
      hasJamo,
      jamo: hasJamo ? decomposeHangulJamo(raw) : "",
    }
  })

const scorePostForTokens = (
  post: StaticSearchPostRecord,
  preparedTokens: readonly PreparedToken[],
  bodyTextOverride?: string,
  miniSearchBoost = 0
): { score: number; needsBodySnippet: boolean; snippetTokens: string[] } => {
  if (preparedTokens.length === 0) return { score: 0, needsBodySnippet: false, snippetTokens: [] }

  const titleLower = (post.title || "").normalize("NFC").toLowerCase()
  const titleChoseong = extractHangulChoseong(titleLower)
  const summaryLower = (post.summary || "").normalize("NFC").toLowerCase()
  const summaryChoseong = extractHangulChoseong(summaryLower)
  const tagsEntries = (post.tags || []).map((t) => {
    const lower = t.normalize("NFC").toLowerCase()
    return { lower, choseong: extractHangulChoseong(lower) }
  })
  const categoriesEntries = (post.category || []).map((c) => {
    const lower = c.normalize("NFC").toLowerCase()
    return { lower, choseong: extractHangulChoseong(lower) }
  })
  const seriesLower = (post.seriesName || "").normalize("NFC").toLowerCase()
  const seriesChoseong = seriesLower ? extractHangulChoseong(seriesLower) : ""
  const effectiveBody = bodyTextOverride ?? post.bodyText ?? ""
  const bodyLower = effectiveBody.normalize("NFC").toLowerCase()
  const needsBodyChoseong = preparedTokens.some((tok) => tok.isChoseong)
  const bodyChoseong = needsBodyChoseong && bodyLower ? extractHangulChoseong(bodyLower) : ""

  let totalScore = miniSearchBoost
  let matchedNonBody = false
  const bodyOnlySummaryMissingTokens: string[] = []

  for (let i = 0; i < preparedTokens.length; i += 1) {
    const tok = preparedTokens[i]!
    let tokenScore = 0

    if (
      matchesHangulAwareToken(
        titleLower,
        titleChoseong,
        tok.raw,
        tok.isChoseong,
        tok.hasJamo,
        tok.jamo
      )
    ) {
      tokenScore += titleLower.startsWith(tok.raw) || titleChoseong.startsWith(tok.raw) ? 14 : 10
      matchedNonBody = true
    }

    if (tagsEntries.some((entry) => entry.lower === tok.raw || entry.choseong === tok.raw)) {
      tokenScore += 9
      matchedNonBody = true
    } else if (
      tagsEntries.some((entry) =>
        matchesHangulAwareToken(
          entry.lower,
          entry.choseong,
          tok.raw,
          tok.isChoseong,
          tok.hasJamo,
          tok.jamo
        )
      )
    ) {
      tokenScore += 7
      matchedNonBody = true
    }

    if (
      categoriesEntries.some((entry) =>
        matchesHangulAwareToken(
          entry.lower,
          entry.choseong,
          tok.raw,
          tok.isChoseong,
          tok.hasJamo,
          tok.jamo
        )
      )
    ) {
      tokenScore += 6
      matchedNonBody = true
    }

    if (
      seriesLower &&
      matchesHangulAwareToken(
        seriesLower,
        seriesChoseong,
        tok.raw,
        tok.isChoseong,
        tok.hasJamo,
        tok.jamo
      )
    ) {
      tokenScore += 5
      matchedNonBody = true
    }

    const inSummary = matchesHangulAwareToken(
      summaryLower,
      summaryChoseong,
      tok.raw,
      tok.isChoseong,
      tok.hasJamo,
      tok.jamo
    )
    if (inSummary) {
      tokenScore += 4
      matchedNonBody = true
    }

    const inBody =
      Boolean(bodyLower) &&
      matchesHangulAwareToken(
        bodyLower,
        bodyChoseong,
        tok.raw,
        tok.isChoseong,
        tok.hasJamo,
        tok.jamo
      )
    if (inBody) {
      tokenScore += 2
      if (!inSummary) {
        bodyOnlySummaryMissingTokens.push(tok.raw)
      }
    }

    if (tokenScore === 0) {
      return { score: -1, needsBodySnippet: false, snippetTokens: [] }
    }
    totalScore += tokenScore
  }

  return {
    score: totalScore,
    needsBodySnippet: !matchedNonBody || bodyOnlySummaryMissingTokens.length > 0,
    snippetTokens:
      bodyOnlySummaryMissingTokens.length > 0
        ? bodyOnlySummaryMissingTokens
        : preparedTokens.map((t) => t.raw),
  }
}

const matchesTagFilter = (post: StaticSearchPostRecord, tag: string | undefined): boolean => {
  if (!tag) return true
  const target = tag.normalize("NFC").trim().toLowerCase()
  if (!target) return true
  return (post.tags || []).some((entry) => entry.normalize("NFC").trim().toLowerCase() === target)
}

const matchesCategoryFilter = (post: StaticSearchPostRecord, category: string | undefined): boolean => {
  if (!category) return true
  const target = category.normalize("NFC").trim().toLowerCase()
  if (!target) return true
  return (post.category || []).some((entry) => entry.normalize("NFC").trim().toLowerCase() === target)
}

const comparePosts = (
  a: StaticSearchPostRecord,
  b: StaticSearchPostRecord,
  sortMode: StaticFeedSortMode,
  order: "asc" | "desc"
): number => {
  switch (sortMode) {
    case "oldest": {
      const diff = toTimestamp(a) - toTimestamp(b)
      if (diff !== 0) return diff
      return a.id.localeCompare(b.id)
    }
    case "title": {
      const diff = KO_COLLATOR.compare(a.title || "", b.title || "")
      if (diff !== 0) return diff
      return toTimestamp(b) - toTimestamp(a)
    }
    case "latest": {
      const diff = toTimestamp(b) - toTimestamp(a)
      if (diff !== 0) return order === "asc" ? -diff : diff
      return Number(b.id) - Number(a.id) || b.id.localeCompare(a.id)
    }
    default: {
      const _exhaustive: never = sortMode
      return _exhaustive
    }
  }
}

export type StaticSearchQueryParams = {
  kw?: string
  tag?: string
  category?: string
  sortMode?: StaticFeedSortMode
  order?: "asc" | "desc"
  page?: number
  pageSize?: number
}

export type StaticSearchExecutionContext = {
  miniSearch?: MiniSearchLike | null
  bodyTextByPostId?: ReadonlyMap<string, string>
}

export const executeStaticPostSearch = (
  index: StaticSearchIndex,
  params: StaticSearchQueryParams = {},
  context?: StaticSearchExecutionContext
): ExplorePostsPage => {
  const tokens = tokenizeStaticSearchQuery(params.kw || "")
  const preparedTokens = prepareTokens(tokens)
  const sortMode: StaticFeedSortMode = params.sortMode ?? "latest"
  const order: "asc" | "desc" = params.order === "asc" ? "asc" : "desc"
  const page = Math.max(1, Math.trunc(params.page ?? 1))
  const pageSize = Math.max(1, Math.trunc(params.pageSize ?? 12))

  // Use MiniSearch inverted index to score prefix/BM25 relevance when available.
  const miniSearchBoostById = new Map<string, number>()
  if (tokens.length > 0 && context?.miniSearch) {
    const rawQuery = tokens.join(" ")
    try {
      const hits = context.miniSearch.search(rawQuery, {
        prefix: true,
        combineWith: "AND",
      })
      for (const hit of hits) {
        const id = String(hit.id)
        const normalizedBoost = Math.min(8, Math.round(hit.score * 10) / 100)
        miniSearchBoostById.set(id, normalizedBoost)
      }
    } catch {
      // Fall back cleanly to direct Hangul-aware scoring.
    }
  }

  const scored: Array<{ post: StaticSearchPostRecord; score: number }> = []

  for (let i = 0; i < index.posts.length; i += 1) {
    const post = index.posts[i]!
    if (!matchesTagFilter(post, params.tag)) continue
    if (!matchesCategoryFilter(post, params.category)) continue

    if (preparedTokens.length === 0) {
      scored.push({ post, score: 0 })
      continue
    }

    const bodyText = context?.bodyTextByPostId?.get(post.id) ?? post.bodyText
    const boost = miniSearchBoostById.get(post.id) ?? 0
    const { score, needsBodySnippet, snippetTokens } = scorePostForTokens(
      post,
      preparedTokens,
      bodyText,
      boost
    )
    if (score < 0) continue

    const snippet = needsBodySnippet ? extractBodyMatchSnippet(bodyText, snippetTokens) : undefined
    scored.push({
      post: snippet ? { ...post, matchedSnippet: snippet } : post,
      score,
    })
  }

  scored.sort((left, right) => {
    if (preparedTokens.length > 0 && sortMode === "latest" && right.score !== left.score) {
      return right.score - left.score
    }
    return comparePosts(left.post, right.post, sortMode, order)
  })

  const totalCount = scored.length
  const startIndex = (page - 1) * pageSize
  const slice = scored.slice(startIndex, startIndex + pageSize).map((item) => item.post)
  const hasNext = startIndex + slice.length < totalCount

  return {
    posts: slice,
    totalCount,
    pageNumber: page,
    pageSize,
    hasNext,
    nextCursor: hasNext ? String(page + 1) : null,
    paginationMode: "offset",
  }
}
