export type FeedRouteQuerySyncState = {
  lastObservedRouteQ: string | null
  pendingReplacedRouteQ: string | null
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

export const INITIAL_FEED_ROUTE_QUERY_SYNC_STATE: FeedRouteQuerySyncState = {
  lastObservedRouteQ: null,
  pendingReplacedRouteQ: null,
}

/**
 * Coordinates external route query updates (`/?q=...`, browser history, wikilink fallbacks)
 * with debounced search input updates so initial hydration or external navigation never
 * overwrites the incoming route query with an empty local input value.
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
    const isOwnPendingReplace = state.pendingReplacedRouteQ === routeQ
    const nextState: FeedRouteQuerySyncState = {
      lastObservedRouteQ: routeQ,
      pendingReplacedRouteQ: null,
    }

    if (!isOwnPendingReplace && normalizedInputQ !== routeQ) {
      return {
        kind: "sync-input-from-route",
        nextInput: routeQ,
        nextState,
      }
    }

    if (!isComposing && normalizedInputQ === normalizedDebouncedQ) {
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

  if (
    state.pendingReplacedRouteQ !== null &&
    state.pendingReplacedRouteQ === normalizedDebouncedQ
  ) {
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
