import {
  createStaticInvertedIndex,
  type InvertedIndexLike,
} from "./staticInvertedIndex"
import {
  executeStaticPostSearch,
  tokenizeStaticSearchQuery,
  type StaticSearchQueryParams,
} from "./staticSearchEngine"
import type {
  ExplorePostsPage,
  StaticSearchChunkManifest,
  StaticSearchIndex,
  StaticSearchPostRecord,
} from "./types"

const SEARCH_INDEX_URL = "/search-index.json"

let cachedIndex: StaticSearchIndex | null = null
let inFlightLoad: Promise<StaticSearchIndex> | null = null
let cachedInvertedIndex: InvertedIndexLike | null = null
let inFlightInvertedIndex: Promise<InvertedIndexLike | null> | null = null
const cachedBodyTextByPostId = new Map<string, string>()
const loadedSnippetChunkIds = new Set<string>()
const inFlightSnippetChunks = new Map<string, Promise<void>>()

export const seedStaticSearchIndex = (index: StaticSearchIndex): void => {
  cachedIndex = index
  for (const post of index.posts) {
    if (typeof post.bodyText === "string" && post.bodyText.length > 0) {
      cachedBodyTextByPostId.set(post.id, post.bodyText)
    }
  }
}

export const getCachedStaticSearchIndex = (): StaticSearchIndex | null => cachedIndex

export const resetStaticSearchIndexCache = (): void => {
  cachedIndex = null
  inFlightLoad = null
  cachedInvertedIndex = null
  inFlightInvertedIndex = null
  cachedBodyTextByPostId.clear()
  loadedSnippetChunkIds.clear()
  inFlightSnippetChunks.clear()
}

const isValidSearchIndex = (value: unknown): value is StaticSearchIndex => {
  if (!value || typeof value !== "object") return false
  const candidate = value as Partial<StaticSearchIndex>
  return Array.isArray(candidate.posts) && typeof candidate.totalCount === "number"
}

export const loadStaticSearchIndex = async (
  signal?: AbortSignal
): Promise<StaticSearchIndex> => {
  if (cachedIndex) return cachedIndex
  if (typeof window === "undefined") {
    return {
      version: 2,
      totalCount: 0,
      tagCounts: {},
      categoryCounts: {},
      posts: [],
    }
  }

  if (!inFlightLoad) {
    inFlightLoad = (async () => {
      const response = await fetch(SEARCH_INDEX_URL, {
        headers: { Accept: "application/json" },
      })
      if (!response.ok) {
        throw new Error(`Failed to load static search index (${response.status})`)
      }
      const parsed: unknown = await response.json()
      if (!isValidSearchIndex(parsed)) {
        throw new Error("Malformed static search index payload")
      }
      seedStaticSearchIndex(parsed)
      return parsed
    })().finally(() => {
      inFlightLoad = null
    })
  }

  if (!signal) return inFlightLoad

  return await new Promise<StaticSearchIndex>((resolve, reject) => {
    if (signal.aborted) {
      reject(new DOMException("Aborted", "AbortError"))
      return
    }
    const onAbort = () => reject(new DOMException("Aborted", "AbortError"))
    signal.addEventListener("abort", onAbort, { once: true })
    inFlightLoad!.then(
      (result) => {
        signal.removeEventListener("abort", onAbort)
        resolve(result)
      },
      (error) => {
        signal.removeEventListener("abort", onAbort)
        reject(error)
      }
    )
  })
}

const loadStaticInvertedIndexChunk = async (
  chunks?: StaticSearchChunkManifest
): Promise<InvertedIndexLike | null> => {
  if (!chunks?.invertedIndexUrl || typeof window === "undefined") return null
  if (cachedInvertedIndex) return cachedInvertedIndex
  if (!inFlightInvertedIndex) {
    inFlightInvertedIndex = (async () => {
      try {
        const res = await fetch(chunks.invertedIndexUrl, {
          headers: { Accept: "application/json" },
        })
        if (!res.ok) return null
        const parsed: unknown = await res.json()
        cachedInvertedIndex = createStaticInvertedIndex(parsed)
        return cachedInvertedIndex
      } catch {
        return null
      }
    })().finally(() => {
      inFlightInvertedIndex = null
    })
  }
  return inFlightInvertedIndex
}

const ensureSnippetChunksLoaded = async (
  chunks: StaticSearchChunkManifest | undefined,
  candidatePostIds?: ReadonlySet<string>
): Promise<void> => {
  if (!chunks?.snippetChunks?.length || typeof window === "undefined") return

  const targetChunks = chunks.snippetChunks.filter((chunk) => {
    if (loadedSnippetChunkIds.has(chunk.id)) return false
    if (!candidatePostIds || candidatePostIds.size === 0) return true
    return chunk.postIds.some((id) => candidatePostIds.has(id))
  })
  if (targetChunks.length === 0) return

  await Promise.all(
    targetChunks.map((chunk) => {
      const existing = inFlightSnippetChunks.get(chunk.id)
      if (existing) return existing
      const promise = (async () => {
        try {
          const res = await fetch(chunk.url, { headers: { Accept: "application/json" } })
          if (!res.ok) return
          const payload = (await res.json()) as Record<string, string>
          if (payload && typeof payload === "object") {
            for (const [postId, bodyText] of Object.entries(payload)) {
              if (typeof bodyText === "string") {
                cachedBodyTextByPostId.set(postId, bodyText)
              }
            }
          }
          loadedSnippetChunkIds.add(chunk.id)
        } catch {
          // Ignore transient chunk load error; metadata search still works.
        }
      })().finally(() => {
        inFlightSnippetChunks.delete(chunk.id)
      })
      inFlightSnippetChunks.set(chunk.id, promise)
      return promise
    })
  )
}

export const queryStaticExplorePage = async (
  params: StaticSearchQueryParams & { signal?: AbortSignal }
): Promise<ExplorePostsPage> => {
  const index = await loadStaticSearchIndex(params.signal)
  const tokens = tokenizeStaticSearchQuery(params.kw || "")

  if (tokens.length === 0 || !index.chunks) {
    return executeStaticPostSearch(index, params, {
      invertedIndex: cachedInvertedIndex,
      bodyTextByPostId: cachedBodyTextByPostId,
    })
  }

  // Lazy-load inverted BM25 index first; load only matching snippet chunks when hits exist,
  // or all snippet chunks when searching deep Korean substrings/choseong not tokenized as prefixes.
  const invertedIndex = await loadStaticInvertedIndexChunk(index.chunks)
  let precomputedInvertedHits: Array<{ id: string | number; score: number }> | null = null
  const matchedIds = new Set<string>()
  if (invertedIndex) {
    try {
      const hits = invertedIndex.search(tokens.join(" "), { prefix: true, combineWith: "AND" })
      precomputedInvertedHits = hits
      for (let i = 0; i < hits.length; i += 1) {
        matchedIds.add(String(hits[i]!.id))
      }
    } catch {
      // Ignore query parse edge cases
    }
  }

  // Load candidate chunks (or all chunks if inverted index had no prefix hit, e.g. mid-word substring or choseong in body).
  await ensureSnippetChunksLoaded(index.chunks, matchedIds.size > 0 ? matchedIds : undefined)

  return executeStaticPostSearch(index, params, {
    invertedIndex,
    precomputedInvertedHits,
    bodyTextByPostId: cachedBodyTextByPostId,
  })
}

export const getStaticTagCounts = async (
  signal?: AbortSignal
): Promise<Record<string, number>> => {
  const index = await loadStaticSearchIndex(signal)
  return index.tagCounts ?? {}
}

export const buildStaticSearchIndexFromPosts = (
  posts: readonly StaticSearchPostRecord[],
  tagCounts: Record<string, number>,
  categoryCounts: Record<string, number> = {}
): StaticSearchIndex => ({
  version: 2,
  totalCount: posts.length,
  tagCounts,
  categoryCounts,
  posts: [...posts],
})
