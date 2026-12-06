import type {
  ExplorePostsPage,
  StaticFeedSortMode,
  StaticSearchIndex,
  StaticSearchPostRecord,
} from "./types"

const KO_COLLATOR = new Intl.Collator("ko")
const SNIPPET_RADIUS_CHARS = 72
const MAX_SEARCH_TOKENS = 12

const toTimestamp = (post: StaticSearchPostRecord): number => {
  const raw = post.publishedAt || post.createdAt || post.createdTime || post.date?.start_date || ""
  if (!raw) return 0
  const parsed = Date.parse(raw)
  return Number.isFinite(parsed) ? parsed : 0
}

export const tokenizeStaticSearchQuery = (rawQuery: string): string[] => {
  const normalized = rawQuery.normalize("NFC").trim().toLowerCase()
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
  const lower = bodyText.toLowerCase()
  let bestPos = -1

  // Prefer an exact multi-token phrase match before falling back to individual tokens.
  if (tokens.length > 1) {
    const phrase = tokens.join(" ")
    bestPos = lower.indexOf(phrase)
  }

  // Next, prefer the token occurrence whose surrounding window covers the most query tokens.
  if (bestPos < 0 && tokens.length > 1) {
    let bestCoverage = 0
    for (let i = 0; i < tokens.length; i += 1) {
      const pos = lower.indexOf(tokens[i]!)
      if (pos < 0) continue
      const winStart = Math.max(0, pos - SNIPPET_RADIUS_CHARS)
      const winEnd = Math.min(lower.length, pos + SNIPPET_RADIUS_CHARS + 32)
      const windowSlice = lower.slice(winStart, winEnd)
      let coverage = 0
      for (let j = 0; j < tokens.length; j += 1) {
        if (windowSlice.includes(tokens[j]!)) coverage += 1
      }
      if (coverage > bestCoverage || (coverage === bestCoverage && (bestPos < 0 || pos < bestPos))) {
        bestCoverage = coverage
        bestPos = pos
      }
    }
  }

  if (bestPos < 0) {
    for (let i = 0; i < tokens.length; i += 1) {
      const pos = lower.indexOf(tokens[i]!)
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

const scorePostForTokens = (
  post: StaticSearchPostRecord,
  tokens: readonly string[]
): { score: number; needsBodySnippet: boolean; snippetTokens: string[] } => {
  if (tokens.length === 0) return { score: 0, needsBodySnippet: false, snippetTokens: [] }
  const titleLower = (post.title || "").normalize("NFC").toLowerCase()
  const summaryLower = (post.summary || "").normalize("NFC").toLowerCase()
  const tagsLower = (post.tags || []).map((t) => t.normalize("NFC").toLowerCase())
  const categoriesLower = (post.category || []).map((c) => c.normalize("NFC").toLowerCase())
  const seriesLower = (post.seriesName || "").normalize("NFC").toLowerCase()
  const bodyLower = (post.bodyText || "").normalize("NFC").toLowerCase()

  let totalScore = 0
  let matchedNonBody = false
  const bodyOnlySummaryMissingTokens: string[] = []

  for (let i = 0; i < tokens.length; i += 1) {
    const token = tokens[i]!
    let tokenScore = 0

    if (titleLower.includes(token)) {
      tokenScore += titleLower.startsWith(token) ? 14 : 10
      matchedNonBody = true
    }
    if (tagsLower.some((tag) => tag === token)) {
      tokenScore += 9
      matchedNonBody = true
    } else if (tagsLower.some((tag) => tag.includes(token))) {
      tokenScore += 7
      matchedNonBody = true
    }
    if (categoriesLower.some((cat) => cat.includes(token))) {
      tokenScore += 6
      matchedNonBody = true
    }
    if (seriesLower && seriesLower.includes(token)) {
      tokenScore += 5
      matchedNonBody = true
    }
    const inSummary = summaryLower.includes(token)
    if (inSummary) {
      tokenScore += 4
      matchedNonBody = true
    }
    const inBody = bodyLower.includes(token)
    if (inBody) {
      tokenScore += 2
      if (!inSummary) {
        bodyOnlySummaryMissingTokens.push(token)
      }
    }

    // All tokens must match somewhere (AND semantics).
    if (tokenScore === 0) {
      return { score: -1, needsBodySnippet: false, snippetTokens: [] }
    }
    totalScore += tokenScore
  }

  return {
    score: totalScore,
    needsBodySnippet: !matchedNonBody || bodyOnlySummaryMissingTokens.length > 0,
    snippetTokens:
      bodyOnlySummaryMissingTokens.length > 0 ? bodyOnlySummaryMissingTokens : [...tokens],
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

export const executeStaticPostSearch = (
  index: StaticSearchIndex,
  params: StaticSearchQueryParams = {}
): ExplorePostsPage => {
  const tokens = tokenizeStaticSearchQuery(params.kw || "")
  const sortMode: StaticFeedSortMode = params.sortMode ?? "latest"
  const order: "asc" | "desc" = params.order === "asc" ? "asc" : "desc"
  const page = Math.max(1, Math.trunc(params.page ?? 1))
  const pageSize = Math.max(1, Math.trunc(params.pageSize ?? 12))

  const scored: Array<{ post: StaticSearchPostRecord; score: number }> = []

  for (let i = 0; i < index.posts.length; i += 1) {
    const post = index.posts[i]!
    if (!matchesTagFilter(post, params.tag)) continue
    if (!matchesCategoryFilter(post, params.category)) continue

    if (tokens.length === 0) {
      scored.push({ post, score: 0 })
      continue
    }

    const { score, needsBodySnippet, snippetTokens } = scorePostForTokens(post, tokens)
    if (score < 0) continue

    const snippet = needsBodySnippet ? extractBodyMatchSnippet(post.bodyText, snippetTokens) : undefined
    scored.push({
      post: snippet ? { ...post, matchedSnippet: snippet } : post,
      score,
    })
  }

  scored.sort((left, right) => {
    if (tokens.length > 0 && sortMode === "latest" && right.score !== left.score) {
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
