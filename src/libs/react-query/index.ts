/**
 * Cleanroom React Context + useSyncExternalStore hooks for static SSG/CSR data queries.
 */
import {
  createContext,
  createElement,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useSyncExternalStore,
  type ReactNode,
} from "react"
import { useIsomorphicLayoutEffect } from "src/libs/react/useIsomorphicLayoutEffect"
import {
  createQueryClient,
  createQueryEntry,
  dehydrate,
  hashQueryKey,
  MAX_QUERY_CACHE_ENTRIES,
  parseDehydratedEntries,
  QueryClient,
  type DehydratedQuery,
  type DehydratedState,
  type FetchHandle,
  type InfiniteData,
  type QueryClientOptions,
  type QueryEntry,
  type QueryKey,
} from "./store"

export {
  createQueryClient,
  dehydrate,
  hashQueryKey,
  MAX_QUERY_CACHE_ENTRIES,
  QueryClient,
  type DehydratedQuery,
  type DehydratedState,
  type FetchHandle,
  type InfiniteData,
  type QueryClientOptions,
  type QueryKey,
}

type HydratedOverlay = {
  state: object
  entries: ReadonlyMap<string, QueryEntry>
}

const FALLBACK_CLIENT = new QueryClient()
const QueryClientContext = createContext<QueryClient>(FALLBACK_CLIENT)
const HydratedOverlayContext = createContext<HydratedOverlay | null>(null)

const getActiveOverlayEntry = (
  client: QueryClient,
  overlay: HydratedOverlay | null,
  keyHash: string
): QueryEntry | undefined => {
  if (!overlay || client.hasHydratedState(overlay.state)) return undefined
  return overlay.entries.get(keyHash)
}

export const QueryClientProvider = ({
  client,
  children,
}: {
  client: QueryClient
  children?: ReactNode
}) => createElement(QueryClientContext.Provider, { value: client }, children)

/**
 * Pure during render (React 19 StrictMode / concurrent safe): children read dehydrated entries
 * through HydratedOverlayContext during SSR and initial render, and the external QueryClient is
 * hydrated in the commit phase via useIsomorphicLayoutEffect.
 */
export const HydrationBoundary = ({
  state,
  children,
}: {
  state?: unknown
  children?: ReactNode
}) => {
  const client = useContext(QueryClientContext)
  const parentOverlay = useContext(HydratedOverlayContext)

  const overlayValue = useMemo<HydratedOverlay | null>(() => {
    if (!state || typeof state !== "object") return parentOverlay
    const parsed = parseDehydratedEntries(state)
    if (!parsed) return parentOverlay
    if (!parentOverlay) return { state, entries: parsed }
    const merged = new Map(parentOverlay.entries)
    for (const [keyHash, entry] of parsed.entries()) {
      if (!merged.has(keyHash)) {
        merged.set(keyHash, entry)
      }
    }
    return { state, entries: merged }
  }, [parentOverlay, state])

  useIsomorphicLayoutEffect(() => {
    if (!state || typeof state !== "object") return
    if (client.hasHydratedState(state)) return
    client.hydrate(state, { notify: true })
  }, [client, state])

  return createElement(
    HydratedOverlayContext.Provider,
    { value: overlayValue },
    createElement(QueryClientContext.Provider, { value: client }, children)
  )
}

export const useQueryClient = (): QueryClient => useContext(QueryClientContext)

const resolveRetryCount = (retry: boolean | number | undefined): number => {
  if (retry === false || retry === undefined) return 0
  if (retry === true) return 1
  return Math.max(0, Math.trunc(retry))
}

const runWithRetry = async <T,>(
  fn: (signal: AbortSignal) => Promise<T>,
  retryCount: number,
  signal: AbortSignal
): Promise<T> => {
  let attempt = 0
  while (true) {
    try {
      return await fn(signal)
    } catch (error) {
      if (signal.aborted || attempt >= retryCount) {
        throw error
      }
      attempt += 1
    }
  }
}

type UseQueryOptions<TData, TSelected = TData> = {
  queryKey: QueryKey
  queryFn: (context: { signal?: AbortSignal }) => TData | Promise<TData>
  enabled?: boolean
  initialData?: TData | (() => TData | undefined)
  select?: (data: TData) => TSelected
  retry?: boolean | number
}

export const useQuery = <TData = unknown, TSelected = TData>(
  options: UseQueryOptions<TData, TSelected>
) => {
  const client = useQueryClient()
  const hydratedOverlay = useContext(HydratedOverlayContext)
  const keyHash = hashQueryKey(options.queryKey)
  const enabled = options.enabled ?? true
  const retryCount = resolveRetryCount(options.retry ?? client.getDefaultRetry())
  const queryFnRef = useRef(options.queryFn)
  queryFnRef.current = options.queryFn
  const mountAbortRef = useRef<AbortController | null>(null)

  const subscribe = useCallback(
    (onStoreChange: () => void) => client.subscribe(keyHash, onStoreChange),
    [client, keyHash]
  )
  const getSnapshot = useCallback(() => {
    const entry = client.getEntry(keyHash)
    if (entry.data !== undefined) return entry
    return getActiveOverlayEntry(client, hydratedOverlay, keyHash) ?? entry
  }, [client, hydratedOverlay, keyHash])
  const entry = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const hasEntryData = entry.data !== undefined
  const initialDataOption = options.initialData
  const resolvedInitialData = useMemo(() => {
    if (hasEntryData || !keyHash) return undefined
    return typeof initialDataOption === "function"
      ? (initialDataOption as () => TData | undefined)()
      : initialDataOption
  }, [hasEntryData, initialDataOption, keyHash])
  const hasInitialData = resolvedInitialData !== undefined

  const rawData = (hasEntryData ? entry.data : resolvedInitialData) as TData | undefined

  const executeFetch = useCallback(
    async (externalSignal?: AbortSignal) => {
      const handle = client.beginFetch(keyHash, externalSignal)
      if (!handle.isCurrent()) {
        handle.finish()
        return undefined
      }
      const current = client.getEntry(keyHash)
      client.setEntry(
        keyHash,
        createQueryEntry({
          status: current.status,
          data: current.data,
          error: current.error,
          fetchPhase: "fetching",
          isFetchNextPageError: current.isFetchNextPageError,
          isRefetchError: false,
        })
      )
      try {
        const result = await runWithRetry(
          (signal) => Promise.resolve(queryFnRef.current({ signal })),
          retryCount,
          handle.signal
        )
        if (!handle.isCurrent()) {
          return undefined
        }
        client.setEntry(
          keyHash,
          createQueryEntry({
            status: "success",
            data: result,
          })
        )
        return result
      } catch (error) {
        if (handle.isCurrent()) {
          const latest = client.getEntry(keyHash)
          const hasData = latest.data !== undefined
          client.setEntry(
            keyHash,
            createQueryEntry({
              status: hasData ? "success" : "error",
              data: latest.data,
              error,
              isRefetchError: hasData,
            })
          )
        }
        return undefined
      } finally {
        handle.finish()
      }
    },
    [client, keyHash, retryCount]
  )

  useEffect(() => {
    const controller = new AbortController()
    mountAbortRef.current = controller
    const unregister = client.registerRefetcher(keyHash, () => executeFetch(controller.signal))
    const current = client.getEntry(keyHash)
    const hasOverlayData = getActiveOverlayEntry(client, hydratedOverlay, keyHash)?.data !== undefined
    if (enabled && current.data === undefined && !hasInitialData && !hasOverlayData) {
      void executeFetch(controller.signal)
    }
    return () => {
      controller.abort()
      if (mountAbortRef.current === controller) {
        mountAbortRef.current = null
      }
      unregister()
    }
  }, [client, enabled, executeFetch, hasInitialData, hydratedOverlay, keyHash])

  const selectFn = options.select
  const selectedData = useMemo(() => {
    if (rawData === undefined) return undefined
    return selectFn ? selectFn(rawData) : (rawData as unknown as TSelected)
  }, [selectFn, rawData])

  const hasData = rawData !== undefined
  const isError = entry.status === "error"
  const isPending = !hasData && !isError
  const isSuccess = hasData && !isError

  const refetch = useCallback(() => executeFetch(mountAbortRef.current?.signal), [executeFetch])

  return {
    data: selectedData,
    error: entry.error,
    isPending,
    isSuccess,
    isError,
    isFetching: entry.isFetching,
    isRefetchError: entry.isRefetchError,
    refetch,
  }
}

type UseInfiniteQueryOptions<TPage, TPageParam = number> = {
  queryKey: QueryKey
  queryFn: (context: { pageParam: TPageParam; signal?: AbortSignal }) => Promise<TPage>
  enabled?: boolean
  initialPageParam: TPageParam
  getNextPageParam: (
    lastPage: TPage,
    allPages: TPage[],
    lastPageParam: TPageParam,
    allPageParams: TPageParam[]
  ) => TPageParam | undefined | null
  retry?: boolean | number
}

export const useInfiniteQuery = <TPage, TPageParam = number>(
  options: UseInfiniteQueryOptions<TPage, TPageParam>
) => {
  const client = useQueryClient()
  const hydratedOverlay = useContext(HydratedOverlayContext)
  const keyHash = hashQueryKey(options.queryKey)
  const enabled = options.enabled ?? true
  const retryCount = resolveRetryCount(options.retry ?? client.getDefaultRetry())
  const queryFnRef = useRef(options.queryFn)
  queryFnRef.current = options.queryFn
  const getNextPageParamRef = useRef(options.getNextPageParam)
  getNextPageParamRef.current = options.getNextPageParam
  const initialPageParamRef = useRef(options.initialPageParam)
  initialPageParamRef.current = options.initialPageParam
  const mountAbortRef = useRef<AbortController | null>(null)

  const subscribe = useCallback(
    (onStoreChange: () => void) => client.subscribe(keyHash, onStoreChange),
    [client, keyHash]
  )
  const getSnapshot = useCallback(() => {
    const entry = client.getEntry(keyHash)
    if (entry.data !== undefined) return entry
    return getActiveOverlayEntry(client, hydratedOverlay, keyHash) ?? entry
  }, [client, hydratedOverlay, keyHash])
  const entry = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const data = entry.data as InfiniteData<TPage, TPageParam> | undefined

  const fetchPages = useCallback(
    async (externalSignal?: AbortSignal) => {
      const handle = client.beginFetch(keyHash, externalSignal)
      if (!handle.isCurrent()) {
        handle.finish()
        return undefined
      }
      const current = client.getEntry(keyHash)
      const existingData = current.data as InfiniteData<TPage, TPageParam> | undefined
      const targetPageCount = Math.max(1, existingData?.pages.length ?? 0)
      client.setEntry(
        keyHash,
        createQueryEntry({
          status: current.status,
          data: current.data,
          error: current.error,
          fetchPhase: "fetching",
          isFetchNextPageError: current.isFetchNextPageError,
          isRefetchError: false,
        })
      )
      try {
        const nextPages: TPage[] = []
        const nextPageParams: TPageParam[] = []
        let currentParam = initialPageParamRef.current

        for (let pageIndex = 0; pageIndex < targetPageCount; pageIndex += 1) {
          if (!handle.isCurrent()) {
            return undefined
          }
          const page = await runWithRetry(
            (signal) => queryFnRef.current({ pageParam: currentParam, signal }),
            retryCount,
            handle.signal
          )
          if (!handle.isCurrent()) {
            return undefined
          }
          nextPages.push(page)
          nextPageParams.push(currentParam)

          if (pageIndex + 1 < targetPageCount) {
            const nextParam = getNextPageParamRef.current(
              page,
              nextPages,
              currentParam,
              nextPageParams
            )
            if (nextParam === undefined || nextParam === null) {
              break
            }
            currentParam = nextParam
          }
        }

        if (!handle.isCurrent()) {
          return undefined
        }
        const nextData: InfiniteData<TPage, TPageParam> = {
          pages: nextPages,
          pageParams: nextPageParams,
        }
        client.setEntry(
          keyHash,
          createQueryEntry({
            status: "success",
            data: nextData,
          })
        )
        return nextData
      } catch (error) {
        if (handle.isCurrent()) {
          const latest = client.getEntry(keyHash)
          const hasData = latest.data !== undefined
          client.setEntry(
            keyHash,
            createQueryEntry({
              status: hasData ? "success" : "error",
              data: latest.data,
              error,
              isRefetchError: hasData,
            })
          )
        }
        return undefined
      } finally {
        handle.finish()
      }
    },
    [client, keyHash, retryCount]
  )

  const fetchNextPage = useCallback(async () => {
    const current = client.getEntry(keyHash)
    const currentData = current.data as InfiniteData<TPage, TPageParam> | undefined
    if (
      !currentData ||
      currentData.pages.length === 0 ||
      current.isFetching ||
      current.isFetchingNextPage
    ) {
      return undefined
    }
    const lastIdx = currentData.pages.length - 1
    const nextParam = getNextPageParamRef.current(
      currentData.pages[lastIdx]!,
      currentData.pages,
      currentData.pageParams[lastIdx]!,
      currentData.pageParams
    )
    if (nextParam === undefined || nextParam === null) return undefined

    const handle = client.beginFetch(keyHash, mountAbortRef.current?.signal)
    if (!handle.isCurrent()) {
      handle.finish()
      return undefined
    }

    client.setEntry(
      keyHash,
      createQueryEntry({
        status: current.status,
        data: current.data,
        error: current.error,
        fetchPhase: "fetchingNextPage",
        isFetchNextPageError: false,
        isRefetchError: current.isRefetchError,
      })
    )

    try {
      const nextPage = await runWithRetry(
        (signal) => queryFnRef.current({ pageParam: nextParam, signal }),
        retryCount,
        handle.signal
      )
      if (!handle.isCurrent()) {
        return undefined
      }
      const latest = client.getEntry(keyHash)
      const latestData = (latest.data as InfiniteData<TPage, TPageParam> | undefined) ?? currentData
      client.setEntry(
        keyHash,
        createQueryEntry({
          status: "success",
          data: {
            pages: [...latestData.pages, nextPage],
            pageParams: [...latestData.pageParams, nextParam],
          },
        })
      )
      return nextPage
    } catch (error) {
      if (handle.isCurrent()) {
        const latest = client.getEntry(keyHash)
        client.setEntry(
          keyHash,
          createQueryEntry({
            status: latest.status,
            data: latest.data,
            error,
            fetchPhase: "idle",
            isFetchNextPageError: true,
            isRefetchError: latest.isRefetchError,
          })
        )
      }
      return undefined
    } finally {
      handle.finish()
    }
  }, [client, keyHash, retryCount])

  useEffect(() => {
    const controller = new AbortController()
    mountAbortRef.current = controller
    const unregister = client.registerRefetcher(keyHash, () => fetchPages(controller.signal))
    const current = client.getEntry(keyHash)
    const hasOverlayData = getActiveOverlayEntry(client, hydratedOverlay, keyHash)?.data !== undefined
    if (enabled && current.data === undefined && !hasOverlayData) {
      void fetchPages(controller.signal)
    }
    return () => {
      controller.abort()
      if (mountAbortRef.current === controller) {
        mountAbortRef.current = null
      }
      unregister()
    }
  }, [client, enabled, fetchPages, hydratedOverlay, keyHash])

  const hasNextPage = useMemo(() => {
    if (!data || data.pages.length === 0) return false
    const lastIdx = data.pages.length - 1
    const next = getNextPageParamRef.current(
      data.pages[lastIdx]!,
      data.pages,
      data.pageParams[lastIdx]!,
      data.pageParams
    )
    return next !== undefined && next !== null
  }, [data])

  const hasData = data !== undefined
  const isError = entry.status === "error"
  const isPending = !hasData && !isError
  const isSuccess = hasData && !isError

  const refetch = useCallback(() => fetchPages(mountAbortRef.current?.signal), [fetchPages])

  return {
    data,
    error: entry.error,
    hasNextPage,
    isPending,
    isSuccess,
    isError,
    isFetching: entry.isFetching,
    isRefetchError: entry.isRefetchError,
    isFetchingNextPage: entry.isFetchingNextPage,
    isFetchNextPageError: entry.isFetchNextPageError,
    fetchNextPage,
    refetch,
  }
}
