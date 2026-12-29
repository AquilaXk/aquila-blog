/**
 * Static search engine combining sorted-term BM25 inverted index lookup,
 * Korean Hangul choseong/jamo matching, and deep body snippet extraction.
 */
import { KO_COLLATOR } from "@shared/utils"
import {
  decomposeHangulJamo,
  extractHangulChoseong,
  findHangulAwareMatchIndex,
  hasHangulJamoToken,
  isChoseongOnlyToken,
  matchesHangulAwareToken,
  normalizeHangulJamoToCompat,
} from "./hangulSearch"
import type { InvertedIndexLike } from "./staticInvertedIndex"
import type {
  ExplorePostsPage,
  StaticFeedSortMode,
  StaticSearchIndex,
  StaticSearchPostRecord,
} from "./types"

export type { InvertedIndexLike }

const SNIPPET_RADIUS_CHARS = 72
const MAX_SEARCH_TOKENS = 12

type PreparedFieldText = {
  lower: string
  trimmedLower: string
  choseong: string
  jamo: string | null
}

type PreparedBodyCacheEntry = {
  raw: string
  lower: string
  choseong: string | null
  jamo: string | null
}

type PreparedPostRecord = {
  post: StaticSearchPostRecord
  timestamp: number
  numericId: number
  titleLower: string
  titleChoseong: string
  titleJamo: string | null
  summaryLower: string
  summaryChoseong: string
  summaryJamo: string | null
  seriesLower: string
  seriesChoseong: string
  seriesJamo: string | null
  tags: readonly PreparedFieldText[]
  categories: readonly PreparedFieldText[]
  bodyCache: PreparedBodyCacheEntry | null
}

const preparedIndexCache = new WeakMap<readonly StaticSearchPostRecord[], PreparedPostRecord[]>()

const computePostTimestamp = (post: StaticSearchPostRecord): number => {
  const raw = post.publishedAt || post.createdAt || post.createdTime || post.date?.start_date || ""
  if (!raw) return 0
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

const buildPreparedFieldList = (values: readonly string[] | undefined): PreparedFieldText[] => {
  if (!values || values.length === 0) return []
  const result = new Array<PreparedFieldText>(values.length)
  for (let i = 0; i < values.length; i += 1) {
    const lower = values[i]!.normalize("NFC").toLowerCase()
    result[i] = {
      lower,
      trimmedLower: lower.trim(),
      choseong: extractHangulChoseong(lower),
      jamo: null,
    }
  }
  return result
}

const getPreparedPosts = (index: StaticSearchIndex): PreparedPostRecord[] => {
  const cached = preparedIndexCache.get(index.posts)
  if (cached && cached.length === index.posts.length) return cached

  const prepared = new Array<PreparedPostRecord>(index.posts.length)
  for (let i = 0; i < index.posts.length; i += 1) {
    const post = index.posts[i]!
    const titleLower = (post.title || "").normalize("NFC").toLowerCase()
    const summaryLower = (post.summary || "").normalize("NFC").toLowerCase()
    const seriesLower = (post.seriesName || "").normalize("NFC").toLowerCase()
    prepared[i] = {
      post,
      timestamp: computePostTimestamp(post),
      numericId: Number(post.id),
      titleLower,
      titleChoseong: extractHangulChoseong(titleLower),
      titleJamo: null,
      summaryLower,
      summaryChoseong: extractHangulChoseong(summaryLower),
      summaryJamo: null,
      seriesLower,
      seriesChoseong: seriesLower ? extractHangulChoseong(seriesLower) : "",
      seriesJamo: null,
      tags: buildPreparedFieldList(post.tags),
      categories: buildPreparedFieldList(post.category),
      bodyCache: null,
    }
  }
  preparedIndexCache.set(index.posts, prepared)
  return prepared
}

const getPreparedBody = (
  record: PreparedPostRecord,
  effectiveBody: string,
  needsChoseong: boolean,
  needsJamo: boolean
): { lower: string; choseong: string; jamo: string | undefined } => {
  if (!effectiveBody) return { lower: "", choseong: "", jamo: undefined }
  let entry = record.bodyCache
  if (!entry || entry.raw !== effectiveBody) {
    entry = {
      raw: effectiveBody,
      lower: effectiveBody.normalize("NFC").toLowerCase(),
      choseong: null,
      jamo: null,
    }
    record.bodyCache = entry
  }
  if (needsChoseong && entry.choseong === null) {
    entry.choseong = extractHangulChoseong(entry.lower)
  }
  if (needsJamo && entry.jamo === null) {
    entry.jamo = decomposeHangulJamo(entry.lower)
  }
  return {
    lower: entry.lower,
    choseong: entry.choseong ?? "",
    jamo: entry.jamo ?? undefined,
  }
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

export type PreparedSnippetBody = {
  lower: string
  choseong: string | null
}

export const extractBodyMatchSnippet = (
  bodyText: string | undefined,
  tokens: readonly string[],
  prepared?: PreparedSnippetBody
): string | undefined => {
  if (!bodyText || tokens.length === 0) return undefined
  const lower = prepared?.lower ?? bodyText.normalize("NFC").toLowerCase()
  const needsChoseong = tokens.some((tok) => isChoseongOnlyToken(tok))
  const bodyChoseong = needsChoseong
    ? (prepared?.choseong ?? extractHangulChoseong(lower))
    : null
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

const matchPreparedFieldList = (
  entries: readonly PreparedFieldText[],
  tok: PreparedToken
): boolean => {
  for (let i = 0; i < entries.length; i += 1) {
    const entry = entries[i]!
    if (tok.hasJamo && entry.jamo === null) {
      entry.jamo = decomposeHangulJamo(entry.lower)
    }
    if (
      matchesHangulAwareToken(
        entry.lower,
        entry.choseong,
        tok.raw,
        tok.isChoseong,
        tok.hasJamo,
        tok.jamo,
        entry.jamo ?? undefined
      )
    ) {
      return true
    }
  }
  return false
}

const scorePostForTokens = (
  record: PreparedPostRecord,
  preparedTokens: readonly PreparedToken[],
  needsBodyChoseong: boolean,
  needsJamo: boolean,
  bodyTextOverride?: string,
  invertedBoost = 0
): { score: number; needsBodySnippet: boolean; snippetTokens: string[] } => {
  if (preparedTokens.length === 0) return { score: 0, needsBodySnippet: false, snippetTokens: [] }

  if (needsJamo) {
    if (record.titleJamo === null) record.titleJamo = decomposeHangulJamo(record.titleLower)
    if (record.summaryJamo === null) record.summaryJamo = decomposeHangulJamo(record.summaryLower)
    if (record.seriesLower && record.seriesJamo === null) {
      record.seriesJamo = decomposeHangulJamo(record.seriesLower)
    }
  }

  const effectiveBody = bodyTextOverride ?? record.post.bodyText ?? ""
  let bodyPrepared: { lower: string; choseong: string; jamo: string | undefined } | null = null

  let totalScore = invertedBoost
  let matchedNonBody = false
  const bodyOnlySummaryMissingTokens: string[] = []

  for (let i = 0; i < preparedTokens.length; i += 1) {
    const tok = preparedTokens[i]!
    let tokenScore = 0

    if (
      matchesHangulAwareToken(
        record.titleLower,
        record.titleChoseong,
        tok.raw,
        tok.isChoseong,
        tok.hasJamo,
        tok.jamo,
        record.titleJamo ?? undefined
      )
    ) {
      tokenScore +=
        record.titleLower.startsWith(tok.raw) || record.titleChoseong.startsWith(tok.raw) ? 14 : 10
      matchedNonBody = true
    }

    let exactTag = false
    for (let t = 0; t < record.tags.length; t += 1) {
      const entry = record.tags[t]!
      if (entry.lower === tok.raw || entry.choseong === tok.raw) {
        exactTag = true
        break
      }
    }
    if (exactTag) {
      tokenScore += 9
      matchedNonBody = true
    } else if (matchPreparedFieldList(record.tags, tok)) {
      tokenScore += 7
      matchedNonBody = true
    }

    if (matchPreparedFieldList(record.categories, tok)) {
      tokenScore += 6
      matchedNonBody = true
    }

    if (
      record.seriesLower &&
      matchesHangulAwareToken(
        record.seriesLower,
        record.seriesChoseong,
        tok.raw,
        tok.isChoseong,
        tok.hasJamo,
        tok.jamo,
        record.seriesJamo ?? undefined
      )
    ) {
      tokenScore += 5
      matchedNonBody = true
    }

    const inSummary = matchesHangulAwareToken(
      record.summaryLower,
      record.summaryChoseong,
      tok.raw,
      tok.isChoseong,
      tok.hasJamo,
      tok.jamo,
      record.summaryJamo ?? undefined
    )
    if (inSummary) {
      tokenScore += 4
      matchedNonBody = true
    }

    if (effectiveBody) {
      bodyPrepared ??= getPreparedBody(record, effectiveBody, needsBodyChoseong, needsJamo)
      const inBody =
        Boolean(bodyPrepared.lower) &&
        matchesHangulAwareToken(
          bodyPrepared.lower,
          bodyPrepared.choseong,
          tok.raw,
          tok.isChoseong,
          tok.hasJamo,
          tok.jamo,
          bodyPrepared.jamo
        )
      if (inBody) {
        tokenScore += 2
        if (!inSummary) {
          bodyOnlySummaryMissingTokens.push(tok.raw)
        }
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

const matchesPreparedFieldFilter = (
  entries: readonly PreparedFieldText[],
  normalizedTarget: string
): boolean => {
  if (!normalizedTarget) return true
  for (let i = 0; i < entries.length; i += 1) {
    if (entries[i]!.trimmedLower === normalizedTarget) return true
  }
  return false
}

const comparePreparedPosts = (
  a: PreparedPostRecord,
  b: PreparedPostRecord,
  sortMode: StaticFeedSortMode,
  order: "asc" | "desc"
): number => {
  switch (sortMode) {
    case "oldest": {
      const diff = a.timestamp - b.timestamp
      if (diff !== 0) return diff
      return a.post.id.localeCompare(b.post.id)
    }
    case "title": {
      const diff = KO_COLLATOR.compare(a.post.title || "", b.post.title || "")
      if (diff !== 0) return diff
      return b.timestamp - a.timestamp
    }
    case "latest": {
      const diff = b.timestamp - a.timestamp
      if (diff !== 0) return order === "asc" ? -diff : diff
      return b.numericId - a.numericId || b.post.id.localeCompare(a.post.id)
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
  invertedIndex?: InvertedIndexLike | null
  miniSearch?: InvertedIndexLike | null
  precomputedInvertedHits?: ReadonlyArray<{ id: string | number; score: number }> | null
  bodyTextByPostId?: ReadonlyMap<string, string>
}

export const executeStaticPostSearch = (
  index: StaticSearchIndex,
  params: StaticSearchQueryParams = {},
  context?: StaticSearchExecutionContext
): ExplorePostsPage => {
  const tokens = tokenizeStaticSearchQuery(params.kw || "")
  const preparedTokens = prepareTokens(tokens)
  const needsBodyChoseong = preparedTokens.some((tok) => tok.isChoseong)
  const needsJamo = preparedTokens.some((tok) => tok.hasJamo)
  const sortMode: StaticFeedSortMode = params.sortMode ?? "latest"
  const order: "asc" | "desc" = params.order === "asc" ? "asc" : "desc"
  const page = Math.max(1, Math.trunc(params.page ?? 1))
  const pageSize = Math.max(1, Math.trunc(params.pageSize ?? 12))
  const normalizedTag = params.tag ? params.tag.normalize("NFC").trim().toLowerCase() : ""
  const normalizedCategory = params.category ? params.category.normalize("NFC").trim().toLowerCase() : ""

  // Use precomputed BM25 hits when provided, otherwise query the inverted index once.
  const invertedBoostById = new Map<string, number>()
  const precomputedHits = context?.precomputedInvertedHits
  if (tokens.length > 0 && precomputedHits) {
    for (let i = 0; i < precomputedHits.length; i += 1) {
      const hit = precomputedHits[i]!
      invertedBoostById.set(String(hit.id), Math.min(8, Math.round(hit.score * 10) / 100))
    }
  } else {
    const activeInvertedIndex = context?.invertedIndex ?? context?.miniSearch ?? null
    if (tokens.length > 0 && activeInvertedIndex) {
      const rawQuery = tokens.join(" ")
      try {
        const hits = activeInvertedIndex.search(rawQuery, {
          prefix: true,
          combineWith: "AND",
        })
        for (let i = 0; i < hits.length; i += 1) {
          const hit = hits[i]!
          invertedBoostById.set(String(hit.id), Math.min(8, Math.round(hit.score * 10) / 100))
        }
      } catch {
        // Fall back cleanly to direct Hangul-aware scoring.
      }
    }
  }

  const preparedPosts = getPreparedPosts(index)
  const scored: Array<{
    record: PreparedPostRecord
    score: number
    bodyText?: string
    needsBodySnippet: boolean
    snippetTokens: string[]
  }> = []

  for (let i = 0; i < preparedPosts.length; i += 1) {
    const record = preparedPosts[i]!
    if (normalizedTag && !matchesPreparedFieldFilter(record.tags, normalizedTag)) continue
    if (normalizedCategory && !matchesPreparedFieldFilter(record.categories, normalizedCategory)) continue

    if (preparedTokens.length === 0) {
      scored.push({
        record,
        score: 0,
        needsBodySnippet: false,
        snippetTokens: [],
      })
      continue
    }

    const bodyText = context?.bodyTextByPostId?.get(record.post.id) ?? record.post.bodyText
    const boost = invertedBoostById.get(record.post.id) ?? 0
    const { score, needsBodySnippet, snippetTokens } = scorePostForTokens(
      record,
      preparedTokens,
      needsBodyChoseong,
      needsJamo,
      bodyText,
      boost
    )
    if (score < 0) continue

    scored.push({
      record,
      score,
      bodyText,
      needsBodySnippet,
      snippetTokens,
    })
  }

  scored.sort((left, right) => {
    if (preparedTokens.length > 0 && sortMode === "latest" && right.score !== left.score) {
      return right.score - left.score
    }
    return comparePreparedPosts(left.record, right.record, sortMode, order)
  })

  const totalCount = scored.length
  const startIndex = (page - 1) * pageSize
  const endIndex = Math.min(totalCount, startIndex + pageSize)
  const slice: StaticSearchPostRecord[] = []
  for (let i = startIndex; i < endIndex; i += 1) {
    const item = scored[i]!
    let snippet: string | undefined
    if (item.needsBodySnippet && item.bodyText) {
      const cached = item.record.bodyCache
      let prepared: PreparedSnippetBody | undefined
      if (cached && cached.raw === item.bodyText) {
        if (needsBodyChoseong && cached.choseong === null) {
          cached.choseong = extractHangulChoseong(cached.lower)
        }
        prepared = { lower: cached.lower, choseong: cached.choseong }
      }
      snippet = extractBodyMatchSnippet(item.bodyText, item.snippetTokens, prepared)
    }
    slice.push(snippet ? { ...item.record.post, matchedSnippet: snippet } : item.record.post)
  }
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
