import {
  executeStaticPostSearch,
  type StaticSearchQueryParams,
} from "./staticSearchEngine"
import type { ExplorePostsPage, StaticSearchIndex, StaticSearchPostRecord } from "./types"

const SEARCH_INDEX_URL = "/search-index.json"

let cachedIndex: StaticSearchIndex | null = null
let inFlightLoad: Promise<StaticSearchIndex> | null = null

export const seedStaticSearchIndex = (index: StaticSearchIndex): void => {
  cachedIndex = index
}

export const getCachedStaticSearchIndex = (): StaticSearchIndex | null => cachedIndex

export const resetStaticSearchIndexCache = (): void => {
  cachedIndex = null
  inFlightLoad = null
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
      version: 1,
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
      cachedIndex = parsed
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

export const queryStaticExplorePage = async (
  params: StaticSearchQueryParams & { signal?: AbortSignal }
): Promise<ExplorePostsPage> => {
  const index = await loadStaticSearchIndex(params.signal)
  return executeStaticPostSearch(index, params)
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
  version: 1,
  totalCount: posts.length,
  tagCounts,
  categoryCounts,
  posts: [...posts],
})
