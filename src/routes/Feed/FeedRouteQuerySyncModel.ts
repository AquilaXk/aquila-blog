export type FeedRouteQuerySyncState = {
  lastObservedRouteQ: string | null
  pendingReplacedRouteQs: readonly string[]
}

export type FeedRouteQuerySyncDecision =
  | { kind: "noop"; nextState: FeedRouteQuerySyncState }
  | { kind: "sync-input-from-route"; nextInput: string; nextState: FeedRouteQuerySyncState }
  | { kind: "replace-route-from-input"; nextQ: string; nextState: FeedRouteQuerySyncState }

export type ResolveFeedRouteQuerySyncParams = {
  isRouterReady: boolean
  isComposing: boolean
  routeQ: string
  normalizedInputQ: string
  normalizedDebouncedQ: string
  state: FeedRouteQuerySyncState
}

// 임의·조정 가능 값: 동시 router.replace 경합 추적 큐 상한(실측 근거 없음).
const MAX_PENDING_REPLACED_ROUTE_QS = 8

export const INITIAL_FEED_ROUTE_QUERY_SYNC_STATE: FeedRouteQuerySyncState = {
  lastObservedRouteQ: null,
  pendingReplacedRouteQs: [],
}

export const extractRawRouteQueryValue = (value: string | string[] | undefined): string => {
  if (typeof value === "string") return value
  if (Array.isArray(value)) {
    for (let i = 0; i < value.length; i += 1) {
      const entry = value[i]
      if (typeof entry === "string" && entry.trim().length > 0) return entry
    }
    return typeof value[0] === "string" ? value[0] : ""
  }
  return ""
}

export const enqueuePendingReplacedRouteQ = (
  state: FeedRouteQuerySyncState,
  nextRouteQ: string
): FeedRouteQuerySyncState => {
  const existing = state.pendingReplacedRouteQs
  if (existing.length > 0 && existing[existing.length - 1] === nextRouteQ) {
    return state
  }
  const nextQueue = [...existing, nextRouteQ]
  return {
    ...state,
    pendingReplacedRouteQs:
      nextQueue.length > MAX_PENDING_REPLACED_ROUTE_QS
        ? nextQueue.slice(nextQueue.length - MAX_PENDING_REPLACED_ROUTE_QS)
        : nextQueue,
  }
}

/**
 * Coordinates external route query updates (`/?q=...`, browser history, wikilink fallbacks)
 * with debounced search input updates so initial hydration, external navigation, or overlapping
 * in-flight `router.replace` calls never clobber the incoming route or newer user input.
 */
export const resolveFeedRouteQuerySync = ({
  isRouterReady,
  isComposing,
  routeQ,
  normalizedInputQ,
  normalizedDebouncedQ,
  state,
}: ResolveFeedRouteQuerySyncParams): FeedRouteQuerySyncDecision => {
  if (!isRouterReady) {
    return { kind: "noop", nextState: state }
  }

  if (state.lastObservedRouteQ !== routeQ) {
    const matchedPendingIndex = state.pendingReplacedRouteQs.indexOf(routeQ)
    const isOwnPendingReplace = matchedPendingIndex >= 0
    const remainingPending = isOwnPendingReplace
      ? state.pendingReplacedRouteQs.slice(matchedPendingIndex + 1)
      : []
    const nextState: FeedRouteQuerySyncState = {
      lastObservedRouteQ: routeQ,
      pendingReplacedRouteQs: remainingPending,
    }

    if (!isOwnPendingReplace && normalizedInputQ !== routeQ) {
      return {
        kind: "sync-input-from-route",
        nextInput: routeQ,
        nextState,
      }
    }

    if (
      !isComposing &&
      normalizedInputQ === normalizedDebouncedQ &&
      !remainingPending.includes(normalizedDebouncedQ)
    ) {
      return {
        kind: "replace-route-from-input",
        nextQ: normalizedDebouncedQ,
        nextState,
      }
    }

    return { kind: "noop", nextState }
  }

  if (isComposing || normalizedInputQ !== normalizedDebouncedQ) {
    return { kind: "noop", nextState: state }
  }

  const lastPending =
    state.pendingReplacedRouteQs.length > 0
      ? state.pendingReplacedRouteQs[state.pendingReplacedRouteQs.length - 1]
      : null
  if (lastPending !== null && lastPending === normalizedDebouncedQ) {
    return { kind: "noop", nextState: state }
  }

  return {
    kind: "replace-route-from-input",
    nextQ: normalizedDebouncedQ,
    nextState: state,
  }
}

export const resolveFeedFilterSummary = (
  normalizedQuery: string,
  currentTag: string | undefined,
  t: (key: "searchButton" | "filterTagPrefix") => string
): string => {
  if (!normalizedQuery && !currentTag) return ""
  const parts: string[] = []
  if (normalizedQuery.length > 0) {
    parts.push(`${t("searchButton")} "${normalizedQuery}"`)
  }
  if (currentTag) {
    parts.push(`${t("filterTagPrefix")} "${currentTag}"`)
  }
  return parts.join(" · ")
}
