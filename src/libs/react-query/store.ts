/**
 * Cleanroom lightweight query cache store backing static SSG/CSR hydration.
 */

export type QueryKey = readonly unknown[]

export type InfiniteData<TPage, TPageParam = unknown> = {
  pages: TPage[]
  pageParams: TPageParam[]
}

export type DehydratedQuery = {
  keyHash: string
  data: unknown
}

export type DehydratedState = {
  queries: DehydratedQuery[]
}

export type QueryEntryStatus = "pending" | "success" | "error"

export type QueryEntry = {
  status: QueryEntryStatus
  data: unknown
  error: unknown
  isFetching: boolean
  isFetchingNextPage: boolean
  isFetchNextPageError: boolean
  isRefetchError: boolean
}

export const DEFAULT_PENDING_ENTRY: QueryEntry = Object.freeze({
  status: "pending",
  data: undefined,
  error: null,
  isFetching: false,
  isFetchingNextPage: false,
  isFetchNextPageError: false,
  isRefetchError: false,
})

const canonicalizeValue = (value: unknown): unknown => {
  if (value === null || typeof value !== "object") return value
  if (Array.isArray(value)) return value.map(canonicalizeValue)
  const record = value as Record<string, unknown>
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(record).sort()) {
    const val = record[key]
    if (val !== undefined) {
      sorted[key] = canonicalizeValue(val)
    }
  }
  return sorted
}

export const hashQueryKey = (key: QueryKey): string => JSON.stringify(canonicalizeValue(key))

export type QueryClientOptions = {
  defaultOptions?: {
    queries?: {
      staleTime?: number
      gcTime?: number
      retry?: boolean | number
      refetchOnWindowFocus?: boolean
      refetchOnMount?: boolean
    }
  }
}

export class QueryClient {
  private readonly entries = new Map<string, QueryEntry>()
  private readonly listeners = new Map<string, Set<() => void>>()
  private readonly activeRefetchers = new Map<string, Set<() => Promise<unknown>>>()

  constructor(_options?: QueryClientOptions) {
    // Options accepted for structural compatibility with static query defaults.
  }

  private emit(keyHash: string): void {
    const subs = this.listeners.get(keyHash)
    if (!subs) return
    for (const listener of subs) {
      listener()
    }
  }

  getEntry(keyHash: string): QueryEntry {
    return this.entries.get(keyHash) ?? DEFAULT_PENDING_ENTRY
  }

  setEntry(keyHash: string, next: QueryEntry): void {
    this.entries.set(keyHash, next)
    this.emit(keyHash)
  }

  subscribe(keyHash: string, listener: () => void): () => void {
    let subs = this.listeners.get(keyHash)
    if (!subs) {
      subs = new Set()
      this.listeners.set(keyHash, subs)
    }
    subs.add(listener)
    return () => {
      subs?.delete(listener)
      if (subs && subs.size === 0) {
        this.listeners.delete(keyHash)
      }
    }
  }

  registerRefetcher(keyHash: string, refetcher: () => Promise<unknown>): () => void {
    let set = this.activeRefetchers.get(keyHash)
    if (!set) {
      set = new Set()
      this.activeRefetchers.set(keyHash, set)
    }
    set.add(refetcher)
    return () => {
      set?.delete(refetcher)
      if (set && set.size === 0) {
        this.activeRefetchers.delete(keyHash)
      }
    }
  }

  getQueryData<T = unknown>(key: QueryKey): T | undefined {
    const entry = this.entries.get(hashQueryKey(key))
    return entry?.data as T | undefined
  }

  setQueryData<T = unknown>(key: QueryKey, updater: T | ((prev: T | undefined) => T)): T {
    const keyHash = hashQueryKey(key)
    const prev = this.entries.get(keyHash)
    const nextData =
      typeof updater === "function"
        ? (updater as (prev: T | undefined) => T)(prev?.data as T | undefined)
        : updater
    this.setEntry(keyHash, {
      status: nextData === undefined ? "pending" : "success",
      data: nextData,
      error: null,
      isFetching: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      isRefetchError: false,
    })
    return nextData
  }

  async invalidateQueries(options?: {
    queryKey?: QueryKey
    exact?: boolean
    refetchType?: "active" | "all" | "none"
  }): Promise<void> {
    if (options?.refetchType === "none") return
    const targetHash = options?.queryKey ? hashQueryKey(options.queryKey) : null
    const tasks: Promise<unknown>[] = []
    for (const [keyHash, refetchers] of this.activeRefetchers.entries()) {
      if (targetHash && keyHash !== targetHash) continue
      for (const refetch of refetchers) {
        tasks.push(refetch().catch(() => undefined))
      }
    }
    await Promise.all(tasks)
  }

  hydrate(state: unknown): void {
    if (!state || typeof state !== "object") return
    const candidate = state as Partial<DehydratedState>
    if (!Array.isArray(candidate.queries)) return
    for (const item of candidate.queries) {
      if (!item || typeof item.keyHash !== "string" || item.data === undefined) continue
      if (this.entries.has(item.keyHash)) continue
      this.entries.set(item.keyHash, {
        status: "success",
        data: item.data,
        error: null,
        isFetching: false,
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        isRefetchError: false,
      })
    }
  }

  dehydrate(): DehydratedState {
    const queries: DehydratedQuery[] = []
    for (const [keyHash, entry] of this.entries.entries()) {
      if (entry.status === "success" && entry.data !== undefined) {
        queries.push({ keyHash, data: entry.data })
      }
    }
    return { queries }
  }

  clear(): void {
    this.entries.clear()
    this.listeners.clear()
    this.activeRefetchers.clear()
  }
}

export const createQueryClient = () => new QueryClient()

export const dehydrate = (client: QueryClient): DehydratedState => client.dehydrate()
