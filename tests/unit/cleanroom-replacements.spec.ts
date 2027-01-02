import { expect, test } from "@playwright/test"
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { act, createElement, StrictMode } from "react"
import { createRoot } from "react-dom/client"
import { renderToString } from "react-dom/server"
import {
  createStaticInvertedIndex,
  isValidSerializedInvertedIndex,
  type SerializedInvertedIndex,
} from "../../src/libs/staticContent/staticInvertedIndex"
import { splitFrontmatter } from "../../src/libs/staticContent/contentLoader.server"
import {
  createQueryClient,
  dehydrate,
  hashQueryKey,
  HydrationBoundary,
  QueryClientProvider,
  useInfiniteQuery,
  useQuery,
  type InfiniteData,
} from "../../src/libs/react-query"
import { colors } from "../../src/styles/colors"

const importMjs = async <T = Record<string, any>>(relPath: string): Promise<T> => {
  const fullPath = path.resolve(process.cwd(), relPath)
  return (await Function("u", "return import(u)")(pathToFileURL(fullPath).href)) as T
}

const withMiniReactRoot = async (
  run: (root: ReturnType<typeof createRoot>) => Promise<void>
): Promise<void> => {
  class MiniNode {
    nodeType: number
    nodeName: string
    tagName: string
    ownerDocument: MiniDoc
    parentNode: MiniNode | null = null
    childNodes: MiniNode[] = []
    nodeValue: string | null = null

    constructor(nodeType: number, tag: string, ownerDocument: MiniDoc) {
      this.nodeType = nodeType
      this.nodeName = tag.toUpperCase()
      this.tagName = tag.toUpperCase()
      this.ownerDocument = ownerDocument
    }

    get firstChild(): MiniNode | null {
      return this.childNodes[0] ?? null
    }

    get nextSibling(): MiniNode | null {
      if (!this.parentNode) return null
      const idx = this.parentNode.childNodes.indexOf(this)
      return idx >= 0 ? (this.parentNode.childNodes[idx + 1] ?? null) : null
    }

    appendChild(child: MiniNode): MiniNode {
      if (child.parentNode) child.parentNode.removeChild(child)
      child.parentNode = this
      this.childNodes.push(child)
      return child
    }

    removeChild(child: MiniNode): MiniNode {
      const idx = this.childNodes.indexOf(child)
      if (idx >= 0) this.childNodes.splice(idx, 1)
      child.parentNode = null
      return child
    }

    insertBefore(child: MiniNode, reference: MiniNode | null): MiniNode {
      if (!reference) return this.appendChild(child)
      if (child.parentNode) child.parentNode.removeChild(child)
      const idx = this.childNodes.indexOf(reference)
      child.parentNode = this
      if (idx < 0) {
        this.childNodes.push(child)
      } else {
        this.childNodes.splice(idx, 0, child)
      }
      return child
    }

    addEventListener() {}
    removeEventListener() {}
  }

  type MiniDoc = {
    nodeType: number
    activeElement: MiniNode | null
    body: MiniNode
    defaultView: unknown
    createElement: (tag: string) => MiniNode
    createElementNS: (_ns: string, tag: string) => MiniNode
    createTextNode: (text: string) => MiniNode
    createComment: () => MiniNode
    addEventListener: () => void
    removeEventListener: () => void
  }

  class FakeIFrameElement {}

  const doc: MiniDoc = {
    nodeType: 9,
    activeElement: null,
    body: null as unknown as MiniNode,
    defaultView: null,
    createElement: (tag: string) => new MiniNode(1, tag, doc),
    createElementNS: (_ns: string, tag: string) => new MiniNode(1, tag, doc),
    createTextNode: (text: string) => {
      const node = new MiniNode(3, "#text", doc)
      node.nodeValue = text
      return node
    },
    createComment: () => new MiniNode(8, "#comment", doc),
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  doc.body = new MiniNode(1, "BODY", doc)

  const fakeWindow = {
    document: doc,
    HTMLElement: MiniNode,
    HTMLIFrameElement: FakeIFrameElement,
    Element: MiniNode,
    Node: MiniNode,
    addEventListener: () => {},
    removeEventListener: () => {},
  }
  doc.defaultView = fakeWindow

  const prevActEnv = (globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT
  const prevWindow = Object.getOwnPropertyDescriptor(globalThis, "window")
  const prevDocument = Object.getOwnPropertyDescriptor(globalThis, "document")
  const prevHtmlElement = Object.getOwnPropertyDescriptor(globalThis, "HTMLElement")

  ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = true
  Object.defineProperty(globalThis, "window", { configurable: true, writable: true, value: fakeWindow })
  Object.defineProperty(globalThis, "document", { configurable: true, writable: true, value: doc })
  Object.defineProperty(globalThis, "HTMLElement", {
    configurable: true,
    writable: true,
    value: MiniNode,
  })

  const container = new MiniNode(1, "DIV", doc)
  const root = createRoot(container as unknown as Element)
  try {
    await run(root)
  } finally {
    await act(async () => {
      root.unmount()
    })
    ;(globalThis as Record<string, unknown>).IS_REACT_ACT_ENVIRONMENT = prevActEnv
    if (prevWindow) Object.defineProperty(globalThis, "window", prevWindow)
    else delete (globalThis as Record<string, unknown>).window
    if (prevDocument) Object.defineProperty(globalThis, "document", prevDocument)
    else delete (globalThis as Record<string, unknown>).document
    if (prevHtmlElement) Object.defineProperty(globalThis, "HTMLElement", prevHtmlElement)
    else delete (globalThis as Record<string, unknown>).HTMLElement
  }
}

test.describe("Cleanroom third-party replacements edge cases", () => {
  test("staticInvertedIndex supports binary-search prefix matching, BM25 field boosts, AND/OR, fails closed on corrupted elements, and counts only valid-range docIdx in df", () => {
    const payload: SerializedInvertedIndex = {
      v: 1,
      fields: ["title", "bodyText"],
      docIds: ["doc-body", "doc-title"],
      fieldLengths: [
        [2, 2],
        [4, 4],
      ],
      avgFieldLengths: [2, 4],
      terms: ["architecture", "jwt", "stateless"],
      postings: [
        [0, 1, 1, 1, 0, 1],
        [1, 0, 1],
        [0, 1, 2, 1, 1, 1],
      ],
    }

    const idx = createStaticInvertedIndex(payload)
    expect(idx).not.toBeNull()

    // Title boost (10) outranks bodyText (1) on prefix "arch"
    const prefixHits = idx!.search("arch", { prefix: true, combineWith: "AND" })
    expect(prefixHits.map((h) => h.id)).toEqual(["doc-title", "doc-body"])
    expect(prefixHits[0]!.score).toBeGreaterThan(prefixHits[1]!.score)

    // AND semantics intersects tokens
    const andHits = idx!.search("arch jwt", { prefix: true, combineWith: "AND" })
    expect(andHits.map((h) => h.id)).toEqual(["doc-title"])

    // Empty / non-matching queries return empty
    expect(idx!.search("   ")).toEqual([])
    expect(idx!.search("nonexistent")).toEqual([])

    // Malformed payloads fail closed (structure, terms, postings, ranges)
    expect(isValidSerializedInvertedIndex(null)).toBe(false)
    expect(isValidSerializedInvertedIndex({ v: 2 })).toBe(false)
    expect(createStaticInvertedIndex({ ...payload, postings: [] })).toBeNull()
    expect(
      isValidSerializedInvertedIndex({ ...payload, terms: ["architecture", 123, "stateless"] })
    ).toBe(false)
    expect(
      isValidSerializedInvertedIndex({ ...payload, terms: ["stateless", "architecture", "jwt"] })
    ).toBe(false)
    expect(
      isValidSerializedInvertedIndex({
        ...payload,
        terms: ["architecture", "jwt", "jwt"],
      })
    ).toBe(false)
    expect(
      isValidSerializedInvertedIndex({
        ...payload,
        terms: ["", "architecture", "jwt"],
      })
    ).toBe(false)
    expect(
      isValidSerializedInvertedIndex({
        ...payload,
        postings: [null, [1, 0, 1], [0, 1, 2]],
      })
    ).toBe(false)
    expect(
      isValidSerializedInvertedIndex({
        ...payload,
        postings: [[0, 1], [1, 0, 1], [0, 1, 2]],
      })
    ).toBe(false)
    expect(
      isValidSerializedInvertedIndex({
        ...payload,
        postings: [[0, 1, Number.NaN], [1, 0, 1], [0, 1, 2]],
      })
    ).toBe(false)
    expect(
      isValidSerializedInvertedIndex({
        ...payload,
        postings: [[99, 1, 1], [1, 0, 1], [0, 1, 2]],
      })
    ).toBe(false)
    expect(
      isValidSerializedInvertedIndex({
        ...payload,
        postings: [[0, 5, 1], [1, 0, 1], [0, 1, 2]],
      })
    ).toBe(false)

    // Even if postings are mutated after validation with out-of-range docIdx, df ignores invalid entries
    const mutablePostings = payload.postings.map((p) => [...p])
    const mutableIndex = createStaticInvertedIndex({
      ...payload,
      postings: mutablePostings,
    })
    const baselineJwtScore = mutableIndex!.search("jwt", { prefix: false })[0]!.score
    mutablePostings[1]!.push(999, 0, 1, -1, 0, 1, 1, 99, 1, 0, 0, 0)
    const afterMutationHits = mutableIndex!.search("jwt", { prefix: false })
    expect(afterMutationHits).toHaveLength(1)
    expect(afterMutationHits[0]!.id).toBe("doc-title")
    expect(Number.isFinite(afterMutationHits[0]!.score)).toBe(true)
    expect(afterMutationHits[0]!.score).toBe(baselineJwtScore)
  })

  test("cleanroom QueryClient supports prefix invalidation, status-based hydration, and per-key fetch sequence/abort recovery", async () => {
    expect(hashQueryKey(["feed", { b: 2, a: 1 }])).toBe(hashQueryKey(["feed", { a: 1, b: 2 }]))
    expect(hashQueryKey([{ b: 1, Z: 2, a: 3 }])).toBe('[{"Z":2,"a":3,"b":1}]')

    const serverClient = createQueryClient()
    serverClient.setQueryData(["tags"], { JWT: 2 })
    const snapshot = dehydrate(serverClient)

    const client = createQueryClient()
    // Hydrate populates pending or error entries, but does not overwrite succeeded entries
    client.setEntry(hashQueryKey(["tags"]), {
      status: "error",
      data: undefined,
      error: new Error("initial failure"),
      isFetching: false,
      isFetchingNextPage: false,
      isFetchNextPageError: false,
      isRefetchError: false,
    })
    client.hydrate(snapshot)
    expect(client.getQueryData(["tags"])).toEqual({ JWT: 2 })
    expect(client.getEntry(hashQueryKey(["tags"])).status).toBe("success")

    client.setQueryData(["tags"], (prev: Record<string, number> | undefined) => ({
      ...(prev ?? {}),
      Spring: 3,
    }))
    client.hydrate(snapshot)
    expect(client.getQueryData(["tags"])).toEqual({ JWT: 2, Spring: 3 })

    // Prefix partial matching (exact: false / omitted) vs exact: true
    let feedCalls = 0
    let feedDetailCalls = 0
    let otherPrefixCalls = 0
    const unreg1 = client.registerRefetcher(
      hashQueryKey(["posts", { kw: "react", pageSize: 10 }]),
      async () => {
        feedCalls += 1
      }
    )
    const unreg2 = client.registerRefetcher(
      hashQueryKey(["posts", { kw: "vue", pageSize: 10 }]),
      async () => {
        feedDetailCalls += 1
      }
    )
    const unreg3 = client.registerRefetcher(hashQueryKey(["postsFeed", 1]), async () => {
      otherPrefixCalls += 1
    })

    await client.invalidateQueries({ queryKey: ["posts"], exact: true })
    expect(feedCalls).toBe(0)
    expect(feedDetailCalls).toBe(0)
    expect(otherPrefixCalls).toBe(0)

    await client.invalidateQueries({ queryKey: ["posts", { kw: "react" }], exact: false })
    expect(feedCalls).toBe(1)
    expect(feedDetailCalls).toBe(0)
    expect(otherPrefixCalls).toBe(0)

    await client.invalidateQueries({ queryKey: ["posts"] })
    expect(feedCalls).toBe(2)
    expect(feedDetailCalls).toBe(1)
    expect(otherPrefixCalls).toBe(0)

    unreg1()
    unreg2()
    unreg3()

    // Per-key AbortController coordination and abort isFetching recovery
    const keyHash = hashQueryKey(["slow"])
    const externalAbort = new AbortController()
    const handle1 = client.beginFetch(keyHash, externalAbort.signal)
    client.setEntry(keyHash, {
      ...client.getEntry(keyHash),
      isFetching: true,
    })
    externalAbort.abort()
    expect(handle1.signal.aborted).toBe(true)
    expect(handle1.isCurrent()).toBe(false)
    expect(client.getEntry(keyHash).isFetching).toBe(false)
    handle1.finish()

    // Newer fetch aborts earlier fetch without clearing isFetching
    const first = client.beginFetch(keyHash)
    client.setEntry(keyHash, { ...client.getEntry(keyHash), isFetching: true })
    const second = client.beginFetch(keyHash)
    expect(first.signal.aborted).toBe(true)
    expect(first.isCurrent()).toBe(false)
    expect(second.isCurrent()).toBe(true)
    expect(client.getEntry(keyHash).isFetching).toBe(true)
    first.finish()
    expect(client.getEntry(keyHash).isFetching).toBe(true)
    second.finish()
    expect(client.getEntry(keyHash).isFetching).toBe(false)

    // Date objects preserve distinct canonical hashes; undefined prefix elements match canonical null
    expect(hashQueryKey(["date", new Date("2026-01-01T00:00:00.000Z")])).not.toBe(
      hashQueryKey(["date", new Date("2026-01-02T00:00:00.000Z")])
    )
    let undefPrefixCalls = 0
    const unregUndef = client.registerRefetcher(
      hashQueryKey(["posts", undefined, "page1"]),
      async () => {
        undefPrefixCalls += 1
      }
    )
    await client.invalidateQueries({ queryKey: ["posts", undefined], exact: false })
    expect(undefPrefixCalls).toBe(1)
    unregUndef()

    // Multiple refetchers on the same keyHash deduplicate to a single refetch
    let dupRefetchCalls = 0
    const dupKeyHash = hashQueryKey(["dup-key"])
    const unregDup1 = client.registerRefetcher(dupKeyHash, async () => {
      dupRefetchCalls += 1
    })
    const unregDup2 = client.registerRefetcher(dupKeyHash, async () => {
      dupRefetchCalls += 1
    })
    await client.invalidateQueries({ queryKey: ["dup-key"], exact: true })
    expect(dupRefetchCalls).toBe(1)
    unregDup1()
    unregDup2()

    // Direct hydrate() notifies existing listeners on transitioned keys
    let hydrateNotifications = 0
    const hydrateTargetHash = hashQueryKey(["hydrate-live"])
    const unsubHydrate = client.subscribe(hydrateTargetHash, () => {
      hydrateNotifications += 1
    })
    const hydrateSrc = createQueryClient()
    hydrateSrc.setQueryData(["hydrate-live"], "fresh")
    client.hydrate(dehydrate(hydrateSrc))
    expect(hydrateNotifications).toBe(1)
    expect(client.getQueryData(["hydrate-live"])).toBe("fresh")
    unsubHydrate()

    // Pre-aborted externalSignal passed to beginFetch does not cancel an active live fetch
    const liveKeyHash = hashQueryKey(["live-vs-preaborted"])
    const liveHandle = client.beginFetch(liveKeyHash)
    client.setEntry(liveKeyHash, { ...client.getEntry(liveKeyHash), isFetching: true })
    const alreadyAborted = new AbortController()
    alreadyAborted.abort()
    const rejectedHandle = client.beginFetch(liveKeyHash, alreadyAborted.signal)
    expect(rejectedHandle.signal.aborted).toBe(true)
    expect(rejectedHandle.isCurrent()).toBe(false)
    expect(liveHandle.signal.aborted).toBe(false)
    expect(liveHandle.isCurrent()).toBe(true)
    expect(client.getEntry(liveKeyHash).isFetching).toBe(true)
    rejectedHandle.finish()
    expect(liveHandle.isCurrent()).toBe(true)
    liveHandle.finish()
    expect(client.getEntry(liveKeyHash).isFetching).toBe(false)

    client.clear()
    expect(client.getQueryData(["tags"])).toBeUndefined()
  })

  test("useInfiniteQuery sequentially refetches all loaded pages and coordinates concurrent aborts; useQuery reacts to initialData updates", async () => {
    await withMiniReactRoot(async (root) => {
      const client = createQueryClient()

      // 1. useQuery initialData dependency update
      let latestQueryData: string | undefined
      const QueryProbe = ({ seed }: { seed?: string }) => {
        const q = useQuery<string>({
          queryKey: ["post-seed"],
          queryFn: async () => "fetched",
          enabled: false,
          initialData: seed,
        })
        latestQueryData = q.data
        return null
      }

      await act(async () => {
        root.render(
          createElement(QueryClientProvider, { client }, createElement(QueryProbe, { seed: undefined }))
        )
      })
      expect(latestQueryData).toBeUndefined()

      await act(async () => {
        root.render(
          createElement(QueryClientProvider, { client }, createElement(QueryProbe, { seed: "seed-v1" }))
        )
      })
      expect(latestQueryData).toBe("seed-v1")

      await act(async () => {
        root.render(
          createElement(QueryClientProvider, { client }, createElement(QueryProbe, { seed: "seed-v2" }))
        )
      })
      expect(latestQueryData).toBe("seed-v2")

      // 2. useInfiniteQuery multi-page sequential refetch via invalidateQueries
      const fetchedParams: number[] = []
      let generation = 1
      let maxPages = 3
      let latestInfinite:
        | {
            data: InfiniteData<{ page: number; gen: number }, number> | undefined
            isFetching: boolean
            refetch: () => Promise<unknown>
          }
        | undefined

      const infiniteKey = ["explore", { sort: "latest" }] as const
      client.setQueryData<InfiniteData<{ page: number; gen: number }, number>>(infiniteKey, {
        pages: [
          { page: 1, gen: 0 },
          { page: 2, gen: 0 },
          { page: 3, gen: 0 },
        ],
        pageParams: [1, 2, 3],
      })

      const InfiniteProbe = () => {
        const q = useInfiniteQuery<{ page: number; gen: number }, number>({
          queryKey: infiniteKey,
          initialPageParam: 1,
          queryFn: async ({ pageParam }) => {
            fetchedParams.push(pageParam)
            return { page: pageParam, gen: generation }
          },
          getNextPageParam: (lastPage) => (lastPage.page < maxPages ? lastPage.page + 1 : undefined),
        })
        latestInfinite = {
          data: q.data,
          isFetching: q.isFetching,
          refetch: q.refetch,
        }
        return null
      }

      await act(async () => {
        root.render(createElement(QueryClientProvider, { client }, createElement(InfiniteProbe)))
      })
      expect(latestInfinite?.data?.pages).toHaveLength(3)

      // Prefix invalidation refetches all 3 pages sequentially
      await act(async () => {
        await client.invalidateQueries({ queryKey: ["explore"], exact: false })
      })
      expect(fetchedParams).toEqual([1, 2, 3])
      expect(latestInfinite?.data).toEqual({
        pages: [
          { page: 1, gen: 1 },
          { page: 2, gen: 1 },
          { page: 3, gen: 1 },
        ],
        pageParams: [1, 2, 3],
      })
      expect(latestInfinite?.isFetching).toBe(false)

      // If dataset shrinks to 2 pages during refetch, stops cleanly at page 2
      fetchedParams.length = 0
      generation = 2
      maxPages = 2
      await act(async () => {
        await latestInfinite?.refetch()
      })
      expect(fetchedParams).toEqual([1, 2])
      expect(latestInfinite?.data).toEqual({
        pages: [
          { page: 1, gen: 2 },
          { page: 2, gen: 2 },
        ],
        pageParams: [1, 2],
      })

      // 3. Unmount aborts in-flight fetch and recovers isFetching to false
      let resolvePending!: (value: string) => void
      let observedSignal: AbortSignal | undefined
      const PendingProbe = () => {
        useQuery<string>({
          queryKey: ["abort-recovery"],
          queryFn: ({ signal }) => {
            observedSignal = signal
            return new Promise<string>((resolve) => {
              resolvePending = resolve
            })
          },
        })
        return null
      }

      await act(async () => {
        root.render(createElement(QueryClientProvider, { client }, createElement(PendingProbe)))
      })
      expect(client.getEntry(hashQueryKey(["abort-recovery"])).isFetching).toBe(true)

      await act(async () => {
        root.render(createElement(QueryClientProvider, { client }, null))
      })
      expect(observedSignal?.aborted).toBe(true)
      expect(client.getEntry(hashQueryKey(["abort-recovery"])).isFetching).toBe(false)
      resolvePending("late-response")
      await Promise.resolve()
      expect(client.getQueryData(["abort-recovery"])).toBeUndefined()

      // 4. useQuery recomputes stable initialData function on keyHash change and keeps refetch stable
      let activeLookupId = "item-a"
      const stableInitialGetter = () => `value:${activeLookupId}`
      let capturedItemData: string | undefined
      const capturedRefetches: Array<() => Promise<unknown>> = []
      const KeySwitchProbe = ({ id }: { id: string }) => {
        const q = useQuery<string>({
          queryKey: ["item", id],
          queryFn: async () => `fetched:${id}`,
          enabled: false,
          initialData: stableInitialGetter,
        })
        capturedItemData = q.data
        capturedRefetches.push(q.refetch)
        return null
      }

      await act(async () => {
        root.render(
          createElement(QueryClientProvider, { client }, createElement(KeySwitchProbe, { id: "item-a" }))
        )
      })
      expect(capturedItemData).toBe("value:item-a")

      await act(async () => {
        root.render(
          createElement(QueryClientProvider, { client }, createElement(KeySwitchProbe, { id: "item-a" }))
        )
      })
      expect(capturedRefetches[0]).toBe(capturedRefetches[1])

      activeLookupId = "item-b"
      await act(async () => {
        root.render(
          createElement(QueryClientProvider, { client }, createElement(KeySwitchProbe, { id: "item-b" }))
        )
      })
      expect(capturedItemData).toBe("value:item-b")

      // 5. HydrationBoundary notifies already-mounted sibling subscribers after commit
      let siblingData: string | undefined
      const SiblingSubscriber = () => {
        const q = useQuery<string>({
          queryKey: ["sibling-hydrated"],
          queryFn: async () => "from-net",
          enabled: false,
        })
        siblingData = q.data
        return null
      }
      const hydrationSource = createQueryClient()
      hydrationSource.setQueryData(["sibling-hydrated"], "hydrated-ok")
      const hydratedSnapshot = dehydrate(hydrationSource)

      await act(async () => {
        root.render(
          createElement(
            QueryClientProvider,
            { client },
            createElement(SiblingSubscriber),
            createElement(HydrationBoundary, { state: undefined })
          )
        )
      })
      expect(siblingData).toBeUndefined()

      await act(async () => {
        root.render(
          createElement(
            QueryClientProvider,
            { client },
            createElement(SiblingSubscriber),
            createElement(HydrationBoundary, { state: hydratedSnapshot })
          )
        )
      })
      expect(siblingData).toBe("hydrated-ok")

      // 6. useInfiniteQuery race: fetchNextPage aborted by invalidateQueries cannot corrupt refreshed pages on late resolve or reject
      for (const settleMode of ["resolve", "reject"] as const) {
        const raceClient = createQueryClient()
        const raceKey = ["race-infinite", settleMode] as const
        raceClient.setQueryData<InfiniteData<{ page: number; tag: string }, number>>(raceKey, {
          pages: [{ page: 1, tag: "v0" }],
          pageParams: [1],
        })

        let settleSlowNext!: (action: "resolve" | "reject") => void
        let slowNextSignal: AbortSignal | undefined
        let raceState:
          | {
              data: InfiniteData<{ page: number; tag: string }, number> | undefined
              isFetching: boolean
              isFetchingNextPage: boolean
              isFetchNextPageError: boolean
              fetchNextPage: () => Promise<unknown>
            }
          | undefined

        const RaceProbe = () => {
          const q = useInfiniteQuery<{ page: number; tag: string }, number>({
            queryKey: raceKey,
            initialPageParam: 1,
            queryFn: ({ pageParam, signal }) => {
              if (pageParam === 2) {
                slowNextSignal = signal
                return new Promise<{ page: number; tag: string }>((resolve, reject) => {
                  settleSlowNext = (mode) => {
                    if (mode === "resolve") resolve({ page: 2, tag: "stale-next" })
                    else reject(new Error("late-abort-error"))
                  }
                })
              }
              return Promise.resolve({ page: pageParam, tag: "refreshed-v1" })
            },
            getNextPageParam: (lastPage) => (lastPage.page < 2 ? 2 : undefined),
          })
          raceState = {
            data: q.data,
            isFetching: q.isFetching,
            isFetchingNextPage: q.isFetchingNextPage,
            isFetchNextPageError: q.isFetchNextPageError,
            fetchNextPage: q.fetchNextPage,
          }
          return null
        }

        await act(async () => {
          root.render(createElement(QueryClientProvider, { client: raceClient }, createElement(RaceProbe)))
        })

        let nextPromise!: Promise<unknown>
        await act(async () => {
          nextPromise = raceState!.fetchNextPage()
          await Promise.resolve()
        })
        expect(raceState?.isFetchingNextPage).toBe(true)

        await act(async () => {
          await raceClient.invalidateQueries({ queryKey: ["race-infinite"], exact: false })
        })
        expect(slowNextSignal?.aborted).toBe(true)
        expect(raceState?.data).toEqual({
          pages: [{ page: 1, tag: "refreshed-v1" }],
          pageParams: [1],
        })
        expect(raceState?.isFetching).toBe(false)
        expect(raceState?.isFetchingNextPage).toBe(false)

        await act(async () => {
          settleSlowNext(settleMode)
          await nextPromise
        })
        expect(raceState?.data).toEqual({
          pages: [{ page: 1, tag: "refreshed-v1" }],
          pageParams: [1],
        })
        expect(raceState?.isFetching).toBe(false)
        expect(raceState?.isFetchingNextPage).toBe(false)
        expect(raceState?.isFetchNextPageError).toBe(false)
      }

      // 7. HydrationBoundary stays pure during SSR/StrictMode render (zero render-time client mutation)
      const ssrSource = createQueryClient()
      ssrSource.setQueryData(["ssr-pure"], "ssr-value")
      const ssrSnapshot = dehydrate(ssrSource)
      const ssrClient = createQueryClient()
      const SsrReader = () => {
        const q = useQuery<string>({
          queryKey: ["ssr-pure"],
          queryFn: async () => "network-fallback",
          enabled: false,
        })
        return createElement("output", null, q.data ?? "missing")
      }
      const html = renderToString(
        createElement(
          QueryClientProvider,
          { client: ssrClient },
          createElement(HydrationBoundary, { state: ssrSnapshot }, createElement(SsrReader))
        )
      )
      expect(html).toBe("<output>ssr-value</output>")
      // Render must not mutate external QueryClient store directly.
      expect(ssrClient.getQueryData(["ssr-pure"])).toBeUndefined()

      // Under StrictMode commit, HydrationBoundary hydrates client once and does not resurrect cleared entries.
      const strictClient = createQueryClient()
      let strictRead: string | undefined
      const StrictReader = () => {
        const q = useQuery<string>({
          queryKey: ["ssr-pure"],
          queryFn: async () => "network-fallback",
          enabled: false,
        })
        strictRead = q.data
        return null
      }
      await act(async () => {
        root.render(
          createElement(
            StrictMode,
            null,
            createElement(
              QueryClientProvider,
              { client: strictClient },
              createElement(HydrationBoundary, { state: ssrSnapshot }, createElement(StrictReader))
            )
          )
        )
      })
      expect(strictRead).toBe("ssr-value")
      expect(strictClient.getQueryData(["ssr-pure"])).toBe("ssr-value")
    })
  })

  test("cleanroom Notion REST client enforces pagination cap, caps Retry-After by maxRetryDelayMs, and builds fresh FormData per upload retry", async () => {
    const { extractNotionId, iteratePaginatedAPI, createNotionRestClient, NotionRestError } =
      await importMjs<{
        extractNotionId: (raw: string) => string | null
        iteratePaginatedAPI: <T>(
          fn: (args: Record<string, any>) => Promise<{ results: T[]; has_more: boolean; next_cursor: string | null }>,
          args: Record<string, any>
        ) => AsyncGenerator<T>
        createNotionRestClient: (token: string, opts?: Record<string, any>) => Record<string, any>
        NotionRestError: new (...args: any[]) => Error & { code: string; status: number }
      }>("scripts/notion/notion-rest-client.mjs")

    expect(extractNotionId("42ededd9-d0ff-8124-b408-c3dc5700cbd4")).toBe(
      "42ededd9-d0ff-8124-b408-c3dc5700cbd4"
    )
    expect(
      extractNotionId("https://www.notion.so/workspace/My-Post-42ededd9d0ff8124b408c3dc5700cbd4?v=123")
    ).toBe("42ededd9-d0ff-8124-b408-c3dc5700cbd4")
    expect(extractNotionId("")).toBeNull()
    expect(extractNotionId("not-a-uuid")).toBeNull()

    const items: number[] = []
    for await (const item of iteratePaginatedAPI(
      async ({ start_cursor }) =>
        start_cursor
          ? { results: [3], has_more: false, next_cursor: null }
          : { results: [1, 2], has_more: true, next_cursor: "c2" },
      {}
    )) {
      items.push(item)
    }
    expect(items).toEqual([1, 2, 3])

    // Pagination cap (500) throws NotionRestError instead of silently truncating
    let pageCounter = 0
    await expect(async () => {
      for await (const _item of iteratePaginatedAPI(async () => {
        pageCounter += 1
        return { results: [pageCounter], has_more: true, next_cursor: `cursor-${pageCounter}` }
      }, {})) {
        // exhaust pagination
      }
    }).rejects.toThrow(NotionRestError)
    expect(pageCounter).toBe(500)

    // Retry-After and backoff respect configured maxRetryDelayMs even when initialRetryDelayMs is omitted
    let calls = 0
    const startedAt = Date.now()
    const rest = createNotionRestClient("tok", {
      retry: { maxRetries: 2, maxRetryDelayMs: 5 },
      fetchImpl: async () => {
        calls += 1
        if (calls === 1) {
          return new Response(JSON.stringify({ code: "rate_limited", message: "slow down" }), {
            status: 429,
            headers: { "retry-after": "10" },
          })
        }
        if (calls === 2) {
          return new Response(JSON.stringify({ message: "server error" }), { status: 503 })
        }
        return new Response(JSON.stringify({ id: "page-ok" }), { status: 200 })
      },
    })
    const page = await rest.pages.retrieve({ page_id: "page-ok" })
    expect(page).toEqual({ id: "page-ok" })
    expect(calls).toBe(3)
    expect(Date.now() - startedAt).toBeLessThan(200)

    // Non-finite retry config values fall back cleanly instead of skipping attempts
    let nanRetryCalls = 0
    const nanClient = createNotionRestClient("tok", {
      retry: { maxRetries: Number.NaN, initialRetryDelayMs: Number.NaN, maxRetryDelayMs: Number.NaN },
      fetchImpl: async () => {
        nanRetryCalls += 1
        return new Response(JSON.stringify({ ok: true }), { status: 200 })
      },
    })
    expect(await nanClient.pages.retrieve({ page_id: "page-nan" })).toEqual({ ok: true })
    expect(nanRetryCalls).toBe(1)

    // fileUploads.send creates a fresh FormData instance on every retry
    const seenBodies: unknown[] = []
    const uploadClient = createNotionRestClient("tok", {
      retry: { maxRetries: 1, initialRetryDelayMs: 0, maxRetryDelayMs: 0 },
      fetchImpl: async (_url: string, init?: RequestInit) => {
        seenBodies.push(init?.body)
        if (seenBodies.length === 1) {
          return new Response(JSON.stringify({ message: "try again" }), { status: 503 })
        }
        return new Response(JSON.stringify({ id: "upload-1", status: "uploaded" }), { status: 200 })
      },
    })
    const uploadResult = await uploadClient.fileUploads.send({
      file_upload_id: "upload-1",
      file: { filename: "hello.txt", data: Buffer.from("hello") },
      part_number: 1,
    })
    expect(uploadResult).toEqual({ id: "upload-1", status: "uploaded" })
    expect(seenBodies).toHaveLength(2)
    expect(seenBodies[0]).toBeInstanceOf(FormData)
    expect(seenBodies[1]).toBeInstanceOf(FormData)
    expect(seenBodies[0]).not.toBe(seenBodies[1])
  })

  test("JSON frontmatter and contentLoader handle BOM, strict closing fence at EOF/newline, and fail closed on non-object JSON", async () => {
    const { parseJsonFrontmatter, serializeJsonFrontmatter } = await importMjs<{
      parseJsonFrontmatter: (raw: string) => { data: Record<string, any>; body: string; hasFrontmatter: boolean }
      serializeJsonFrontmatter: (fm: Record<string, any>, body: string) => string
    }>("scripts/notion/frontmatter.mjs")

    const serialized = serializeJsonFrontmatter({ id: "1", title: "Hello: World" }, "# Body")
    const parsed = parseJsonFrontmatter(serialized)
    expect(parsed.hasFrontmatter).toBe(true)
    expect(parsed.data).toEqual({ id: "1", title: "Hello: World" })
    expect(parsed.body).toBe("# Body")

    // UTF-8 BOM + EOF right after closing ---
    const bomEof = '\uFEFF---\n{"id":"bom-1"}\n---'
    expect(parseJsonFrontmatter(bomEof)).toEqual({
      data: { id: "bom-1" },
      body: "",
      hasFrontmatter: true,
    })
    expect(splitFrontmatter(bomEof)).toEqual({
      data: { id: "bom-1" },
      body: "",
    })

    // Closing --- followed by extra chars is NOT accepted as a valid closing delimiter
    const badFence = '---\n{"id":"1"}\n---extra\nbody'
    expect(parseJsonFrontmatter(badFence).hasFrontmatter).toBe(false)
    expect(splitFrontmatter(badFence).data).toEqual({})

    expect(parseJsonFrontmatter("Plain body only")).toEqual({
      data: {},
      body: "Plain body only",
      hasFrontmatter: false,
    })
    expect(() => parseJsonFrontmatter("---\nnot json\n---\nbody")).toThrow()
    expect(() => parseJsonFrontmatter("---\n[]\n---\nbody")).toThrow(/plain object/i)
    expect(() => parseJsonFrontmatter("---\nnull\n---\nbody")).toThrow(/plain object/i)
    expect(() => splitFrontmatter("---\n[]\n---\nbody")).toThrow(/plain object/i)
    expect(() => splitFrontmatter("---\nnull\n---\nbody")).toThrow(/plain object/i)
    expect(() => splitFrontmatter('---\n"str"\n---\nbody')).toThrow(/plain object/i)
    expect(() =>
      parseJsonFrontmatter(`---\n${JSON.stringify({ pad: "a".repeat(300_000) })}\n---\nbody`)
    ).toThrow(/exceeds/i)
    expect(() =>
      parseJsonFrontmatter(`---\n${" ".repeat(300_000)}{}\n---\nbody`)
    ).toThrow(/exceeds/i)
    expect(() =>
      splitFrontmatter(`---\n${" ".repeat(300_000)}{}\n---\nbody`)
    ).toThrow(/exceeds/i)
  })

  test("cleanroom light color palette preserves FileFairy Policy 560 violet-iris tokens and THIRD_PARTY_NOTICES lists sharp LQIP and Pretendard", () => {
    expect(colors.light.blue9).toBe("#0091ff")
    expect(colors.light.blue10).toBe("#0081f1")
    expect(colors.light.accentLink).toBe("#5937c7")
    expect(colors.light.indigo8).toBe("#8c6bd5")
    expect(colors.light.focusRing).toBe("#6644d6")
    expect(colors.light.red11).toBe("#b91c1c")
    expect(colors.light.green11).toBe("#137a3a")
    expect(colors.light.orange10).toBe("#b45309")
    expect(colors.light.orange11).toBe("#a84b08")
    expect(colors.dark).toBe(colors.light)

    const notices = fs.readFileSync(path.resolve(process.cwd(), "THIRD_PARTY_NOTICES.md"), "utf8")
    expect(notices).toContain("scripts/notion/image-lqip.mjs")
    expect(notices).toContain("Pretendard")
  })

  test("cleanroom createConcurrencyLimiter enforces concurrency cap and recovers slots after task rejection", async () => {
    const { createConcurrencyLimiter } = await importMjs<{
      createConcurrencyLimiter: (opts?: { concurrency?: number; minIntervalMs?: number }) => {
        run: <T>(fn: () => Promise<T>) => Promise<T>
      }
    }>("scripts/notion/network-safety.mjs")
    const limiter = createConcurrencyLimiter({ concurrency: 2, minIntervalMs: 0 })
    let inFlight = 0
    let maxObserved = 0
    const started: number[] = []
    const resolvers: Array<() => void> = []

    const tasks = [0, 1, 2, 3].map((id) =>
      limiter.run(
        () =>
          new Promise<number>((resolve, reject) => {
            inFlight += 1
            maxObserved = Math.max(maxObserved, inFlight)
            started.push(id)
            resolvers.push(() => {
              inFlight -= 1
              if (id === 1) {
                reject(new Error("boom"))
              } else {
                resolve(id)
              }
            })
          })
      )
    )

    expect(maxObserved).toBe(2)
    expect(started).toEqual([0, 1])

    resolvers.shift()!()
    resolvers.shift()!()
    await Promise.resolve()
    await Promise.resolve()

    expect(started).toEqual([0, 1, 2, 3])
    expect(maxObserved).toBe(2)

    while (resolvers.length > 0) {
      resolvers.shift()!()
    }
    const settled = await Promise.allSettled(tasks)
    expect(settled.map((item) => item.status)).toEqual(["fulfilled", "rejected", "fulfilled", "fulfilled"])
  })
})
