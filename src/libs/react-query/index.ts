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
import {
  createQueryClient,
  dehydrate,
  hashQueryKey,
  QueryClient,
  type DehydratedQuery,
  type DehydratedState,
  type InfiniteData,
  type QueryClientOptions,
  type QueryKey,
} from "./store"

export {
  createQueryClient,
  dehydrate,
  hashQueryKey,
  QueryClient,
  type DehydratedQuery,
  type DehydratedState,
  type InfiniteData,
  type QueryClientOptions,
  type QueryKey,
}

const FALLBACK_CLIENT = new QueryClient()
const QueryClientContext = createContext<QueryClient>(FALLBACK_CLIENT)

export const QueryClientProvider = ({
  client,
  children,
}: {
  client: QueryClient
  children?: ReactNode
}) => createElement(QueryClientContext.Provider, { value: client }, children)

export const HydrationBoundary = ({
  state,
  children,
}: {
  state?: unknown
  children?: ReactNode
}) => {
  const client = useContext(QueryClientContext)
  const hydratedRef = useRef<unknown>(null)
  if (state && hydratedRef.current !== state) {
    client.hydrate(state)
    hydratedRef.current = state
  }
  return createElement(QueryClientContext.Provider, { value: client }, children)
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
  staleTime?: number
  retry?: boolean | number
  refetchOnWindowFocus?: boolean
  refetchOnMount?: boolean
}

export const useQuery = <TData = unknown, TSelected = TData>(
  options: UseQueryOptions<TData, TSelected>
) => {
  const client = useQueryClient()
  const keyHash = hashQueryKey(options.queryKey)
  const enabled = options.enabled ?? true
  const retryCount = resolveRetryCount(options.retry)
  const queryFnRef = useRef(options.queryFn)
  queryFnRef.current = options.queryFn

  const subscribe = useCallback(
    (onStoreChange: () => void) => client.subscribe(keyHash, onStoreChange),
    [client, keyHash]
  )
  const getSnapshot = useCallback(() => client.getEntry(keyHash), [client, keyHash])
  const entry = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const resolvedInitialData = useMemo(() => {
    if (entry.data !== undefined) return undefined
    return typeof options.initialData === "function"
      ? (options.initialData as () => TData | undefined)()
      : options.initialData
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [keyHash, entry.data !== undefined])

  const rawData = (entry.data !== undefined ? entry.data : resolvedInitialData) as TData | undefined

  const executeFetch = useCallback(
    async (externalSignal?: AbortSignal) => {
      const controller = new AbortController()
      const onExternalAbort = () => controller.abort()
      externalSignal?.addEventListener("abort", onExternalAbort, { once: true })
      const current = client.getEntry(keyHash)
      client.setEntry(keyHash, {
        ...current,
        isFetching: true,
        isRefetchError: false,
      })
      try {
        const result = await runWithRetry(
          (signal) => Promise.resolve(queryFnRef.current({ signal })),
          retryCount,
          controller.signal
        )
        if (!controller.signal.aborted) {
          client.setEntry(keyHash, {
            status: "success",
            data: result,
            error: null,
            isFetching: false,
            isFetchingNextPage: false,
            isFetchNextPageError: false,
            isRefetchError: false,
          })
        }
        return result
      } catch (error) {
        if (!controller.signal.aborted) {
          const latest = client.getEntry(keyHash)
          const hasData = latest.data !== undefined
          client.setEntry(keyHash, {
            status: hasData ? "success" : "error",
            data: latest.data,
            error,
            isFetching: false,
            isFetchingNextPage: false,
            isFetchNextPageError: false,
            isRefetchError: hasData,
          })
        }
        return undefined
      } finally {
        externalSignal?.removeEventListener("abort", onExternalAbort)
      }
    },
    [client, keyHash, retryCount]
  )

  useEffect(() => {
    const unregister = client.registerRefetcher(keyHash, () => executeFetch())
    if (!enabled) return unregister
    const current = client.getEntry(keyHash)
    if (current.data !== undefined || resolvedInitialData !== undefined) {
      return unregister
    }
    const controller = new AbortController()
    void executeFetch(controller.signal)
    return () => {
      controller.abort()
      unregister()
    }
  }, [client, enabled, executeFetch, keyHash, resolvedInitialData])

  const selectFn = options.select
  const selectedData = useMemo(() => {
    if (rawData === undefined) return undefined
    return selectFn ? selectFn(rawData) : (rawData as unknown as TSelected)
  }, [selectFn, rawData])

  const hasData = rawData !== undefined
  const isError = entry.status === "error"
  const isPending = !hasData && !isError
  const isSuccess = hasData && !isError

  return {
    data: selectedData,
    error: entry.error,
    isPending,
    isSuccess,
    isError,
    isFetching: entry.isFetching,
    isRefetchError: entry.isRefetchError,
    refetch: () => executeFetch(),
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
  staleTime?: number
  retry?: boolean | number
  refetchOnMount?: boolean
  refetchOnWindowFocus?: boolean
  refetchOnReconnect?: boolean
}

export const useInfiniteQuery = <TPage, TPageParam = number>(
  options: UseInfiniteQueryOptions<TPage, TPageParam>
) => {
  const client = useQueryClient()
  const keyHash = hashQueryKey(options.queryKey)
  const enabled = options.enabled ?? true
  const retryCount = resolveRetryCount(options.retry)
  const queryFnRef = useRef(options.queryFn)
  queryFnRef.current = options.queryFn
  const getNextPageParamRef = useRef(options.getNextPageParam)
  getNextPageParamRef.current = options.getNextPageParam
  const initialPageParamRef = useRef(options.initialPageParam)
  initialPageParamRef.current = options.initialPageParam

  const subscribe = useCallback(
    (onStoreChange: () => void) => client.subscribe(keyHash, onStoreChange),
    [client, keyHash]
  )
  const getSnapshot = useCallback(() => client.getEntry(keyHash), [client, keyHash])
  const entry = useSyncExternalStore(subscribe, getSnapshot, getSnapshot)

  const data = entry.data as InfiniteData<TPage, TPageParam> | undefined

  const fetchInitialPage = useCallback(
    async (externalSignal?: AbortSignal) => {
      const controller = new AbortController()
      const onExternalAbort = () => controller.abort()
      externalSignal?.addEventListener("abort", onExternalAbort, { once: true })
      const current = client.getEntry(keyHash)
      client.setEntry(keyHash, {
        ...current,
        isFetching: true,
        isRefetchError: false,
      })
      try {
        const firstParam = initialPageParamRef.current
        const firstPage = await runWithRetry(
          (signal) => queryFnRef.current({ pageParam: firstParam, signal }),
          retryCount,
          controller.signal
        )
        if (!controller.signal.aborted) {
          client.setEntry(keyHash, {
            status: "success",
            data: { pages: [firstPage], pageParams: [firstParam] } satisfies InfiniteData<
              TPage,
              TPageParam
            >,
            error: null,
            isFetching: false,
            isFetchingNextPage: false,
            isFetchNextPageError: false,
            isRefetchError: false,
          })
        }
        return firstPage
      } catch (error) {
        if (!controller.signal.aborted) {
          const latest = client.getEntry(keyHash)
          const hasData = latest.data !== undefined
          client.setEntry(keyHash, {
            status: hasData ? "success" : "error",
            data: latest.data,
            error,
            isFetching: false,
            isFetchingNextPage: false,
            isFetchNextPageError: false,
            isRefetchError: hasData,
          })
        }
        return undefined
      } finally {
        externalSignal?.removeEventListener("abort", onExternalAbort)
      }
    },
    [client, keyHash, retryCount]
  )

  const fetchNextPage = useCallback(async () => {
    const current = client.getEntry(keyHash)
    const currentData = current.data as InfiniteData<TPage, TPageParam> | undefined
    if (!currentData || currentData.pages.length === 0 || current.isFetchingNextPage) {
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

    client.setEntry(keyHash, {
      ...current,
      isFetching: true,
      isFetchingNextPage: true,
      isFetchNextPageError: false,
    })

    const controller = new AbortController()
    try {
      const nextPage = await runWithRetry(
        (signal) => queryFnRef.current({ pageParam: nextParam, signal }),
        retryCount,
        controller.signal
      )
      const latest = client.getEntry(keyHash)
      const latestData = (latest.data as InfiniteData<TPage, TPageParam> | undefined) ?? currentData
      client.setEntry(keyHash, {
        status: "success",
        data: {
          pages: [...latestData.pages, nextPage],
          pageParams: [...latestData.pageParams, nextParam],
        },
        error: null,
        isFetching: false,
        isFetchingNextPage: false,
        isFetchNextPageError: false,
        isRefetchError: false,
      })
      return nextPage
    } catch (error) {
      const latest = client.getEntry(keyHash)
      client.setEntry(keyHash, {
        ...latest,
        error,
        isFetching: false,
        isFetchingNextPage: false,
        isFetchNextPageError: true,
      })
      return undefined
    }
  }, [client, keyHash, retryCount])

  useEffect(() => {
    const unregister = client.registerRefetcher(keyHash, () => fetchInitialPage())
    if (!enabled) return unregister
    const current = client.getEntry(keyHash)
    if (current.data !== undefined) return unregister
    const controller = new AbortController()
    void fetchInitialPage(controller.signal)
    return () => {
      controller.abort()
      unregister()
    }
  }, [client, enabled, fetchInitialPage, keyHash])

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
    refetch: () => fetchInitialPage(),
  }
}
