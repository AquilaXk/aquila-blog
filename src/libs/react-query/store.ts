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

export type FetchHandle = {
  seq: number
  signal: AbortSignal
  isCurrent: () => boolean
  finish: () => void
}

type ActiveFetchSlot = {
  seq: number
  controller: AbortController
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

const isPlainObject = (value: object): value is Record<string, unknown> => {
  const proto = Object.getPrototypeOf(value)
  return proto === Object.prototype || proto === null
}

const canonicalizeValue = (value: unknown): unknown => {
  if (value === null || typeof value !== "object") return value
  if (Array.isArray(value)) return value.map(canonicalizeValue)
  if (!isPlainObject(value)) return value
  const sorted: Record<string, unknown> = {}
  for (const key of Object.keys(value).sort()) {
    const val = value[key]
    if (val !== undefined) {
      sorted[key] = canonicalizeValue(val)
    }
  }
  return sorted
}

export const hashQueryKey = (key: QueryKey): string => JSON.stringify(canonicalizeValue(key))

const partialMatchValue = (candidate: unknown, target: unknown): boolean => {
  if (candidate === target) return true
  if (
    candidate === null ||
    target === null ||
    typeof candidate !== "object" ||
    typeof target !== "object"
  ) {
    return false
  }
  const candidateIsArray = Array.isArray(candidate)
  const targetIsArray = Array.isArray(target)
  if (candidateIsArray !== targetIsArray) return false
  if (targetIsArray) {
    const candidateArr = candidate as unknown[]
    const targetArr = target as unknown[]
    if (targetArr.length > candidateArr.length) return false
    for (let i = 0; i < targetArr.length; i += 1) {
      if (!partialMatchValue(candidateArr[i], targetArr[i])) return false
    }
    return true
  }
  const candidateObj = candidate as Record<string, unknown>
  const targetObj = target as Record<string, unknown>
  for (const key of Object.keys(targetObj)) {
    if (!Object.prototype.hasOwnProperty.call(candidateObj, key)) return false
    if (!partialMatchValue(candidateObj[key], targetObj[key])) return false
  }
  return true
}

const matchesQueryKeyFilter = (
  candidateKeyHash: string,
  targetHash: string,
  parsedTarget: unknown,
  exact: boolean
): boolean => {
  if (exact) return candidateKeyHash === targetHash
  if (candidateKeyHash === targetHash) return true
  try {
    const parsedCandidate: unknown = JSON.parse(candidateKeyHash)
    return partialMatchValue(parsedCandidate, parsedTarget)
  } catch {
    return false
  }
}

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
  private readonly activeFetches = new Map<string, ActiveFetchSlot>()
  private fetchSeqCounter = 0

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

  private cancelActiveFetch(keyHash: string): void {
    const active = this.activeFetches.get(keyHash)
    if (!active) return
    this.activeFetches.delete(keyHash)
    active.controller.abort()
  }

  getEntry(keyHash: string): QueryEntry {
    return this.entries.get(keyHash) ?? DEFAULT_PENDING_ENTRY
  }

  setEntry(keyHash: string, next: QueryEntry): void {
    this.entries.set(keyHash, next)
    this.emit(keyHash)
  }

  beginFetch(keyHash: string, externalSignal?: AbortSignal): FetchHandle {
    if (externalSignal?.aborted) {
      const abortedController = new AbortController()
      abortedController.abort()
      return {
        seq: 0,
        signal: abortedController.signal,
        isCurrent: () => false,
        finish: () => {},
      }
    }

    this.cancelActiveFetch(keyHash)

    const seq = ++this.fetchSeqCounter
    const controller = new AbortController()
    this.activeFetches.set(keyHash, { seq, controller })

    const recoverIfCurrent = () => {
      if (this.activeFetches.get(keyHash)?.seq !== seq) return
      this.activeFetches.delete(keyHash)
      const latest = this.entries.get(keyHash)
      if (latest && (latest.isFetching || latest.isFetchingNextPage)) {
        this.setEntry(keyHash, {
          ...latest,
          isFetching: false,
          isFetchingNextPage: false,
        })
      }
    }

    const onExternalAbort = () => {
      controller.abort()
      recoverIfCurrent()
    }

    if (externalSignal) {
      externalSignal.addEventListener("abort", onExternalAbort, { once: true })
    }

    return {
      seq,
      signal: controller.signal,
      isCurrent: () => this.activeFetches.get(keyHash)?.seq === seq && !controller.signal.aborted,
      finish: () => {
        externalSignal?.removeEventListener("abort", onExternalAbort)
        recoverIfCurrent()
      },
    }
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
    this.cancelActiveFetch(keyHash)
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
    const targetKey = options?.queryKey
    const targetHash = targetKey ? hashQueryKey(targetKey) : null
    const exact = options?.exact ?? false
    const parsedTarget: unknown = !exact && targetHash ? JSON.parse(targetHash) : undefined
    const matchedRefetchers: Array<() => Promise<unknown>> = []
    for (const [keyHash, refetchers] of this.activeRefetchers.entries()) {
      if (targetHash && !matchesQueryKeyFilter(keyHash, targetHash, parsedTarget, exact)) {
        continue
      }
      const primaryRefetcher = refetchers.values().next().value
      if (primaryRefetcher) {
        matchedRefetchers.push(primaryRefetcher)
      }
    }
    await Promise.all(matchedRefetchers.map((refetch) => refetch().catch(() => undefined)))
  }

  hydrate(state: unknown, options?: { notify?: boolean }): string[] {
    if (!state || typeof state !== "object") return []
    const candidate = state as Partial<DehydratedState>
    if (!Array.isArray(candidate.queries)) return []
    const notify = options?.notify ?? true
    const hydratedKeys: string[] = []
    for (const item of candidate.queries) {
      if (!item || typeof item.keyHash !== "string" || item.data === undefined) continue
      const existing = this.entries.get(item.keyHash)
      if (existing?.status === "success") continue
      this.cancelActiveFetch(item.keyHash)
      this.entries.set(item.keyHash, {
        status: "success",
        data: item.data,
        error: null,
        isFetching: false,
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        isRefetchError: false,
      })
      hydratedKeys.push(item.keyHash)
      if (notify) {
        this.emit(item.keyHash)
      }
    }
    return hydratedKeys
  }

  notifyKeys(keyHashes: readonly string[]): void {
    for (const keyHash of keyHashes) {
      this.emit(keyHash)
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
    const slots = Array.from(this.activeFetches.values())
    this.activeFetches.clear()
    for (const slot of slots) {
      slot.controller.abort()
    }
    this.entries.clear()
    this.listeners.clear()
    this.activeRefetchers.clear()
  }
}

export const createQueryClient = () => new QueryClient()

export const dehydrate = (client: QueryClient): DehydratedState => client.dehydrate()
