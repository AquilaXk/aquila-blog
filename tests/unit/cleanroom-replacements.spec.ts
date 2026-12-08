import { expect, test } from "@playwright/test"
import path from "node:path"
import { pathToFileURL } from "node:url"
import {
  createStaticInvertedIndex,
  isValidSerializedInvertedIndex,
  type SerializedInvertedIndex,
} from "../../src/libs/staticContent/staticInvertedIndex"
import {
  createQueryClient,
  dehydrate,
  hashQueryKey,
} from "../../src/libs/react-query"
import { colors } from "../../src/styles/colors"

const importMjs = async <T = Record<string, any>>(relPath: string): Promise<T> => {
  const fullPath = path.resolve(process.cwd(), relPath)
  return (await Function("u", "return import(u)")(pathToFileURL(fullPath).href)) as T
}

test.describe("Cleanroom third-party replacements edge cases", () => {
  test("staticInvertedIndex supports binary-search prefix matching, BM25 field boosts, AND/OR, and fails closed", () => {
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
        [0, 1, 1, 1, 0, 1], // architecture: body of doc-body, title of doc-title
        [1, 0, 1], // jwt: title of doc-title
        [0, 1, 2, 1, 1, 1], // stateless: body of both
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

    // Malformed payloads fail closed
    expect(isValidSerializedInvertedIndex(null)).toBe(false)
    expect(isValidSerializedInvertedIndex({ v: 2 })).toBe(false)
    expect(
      createStaticInvertedIndex({
        ...payload,
        postings: [],
      })
    ).toBeNull()
  })

  test("cleanroom QueryClient hashes keys canonically, dehydrates/hydrates without overwriting, and invalidates active refetchers", async () => {
    expect(hashQueryKey(["feed", { b: 2, a: 1 }])).toBe(hashQueryKey(["feed", { a: 1, b: 2 }]))

    const serverClient = createQueryClient()
    serverClient.setQueryData(["tags"], { JWT: 2 })
    const snapshot = dehydrate(serverClient)

    const client = createQueryClient()
    client.hydrate(snapshot)
    expect(client.getQueryData(["tags"])).toEqual({ JWT: 2 })

    // Hydrating again does not clobber newer client mutations
    client.setQueryData(["tags"], (prev: Record<string, number> | undefined) => ({
      ...(prev ?? {}),
      Spring: 3,
    }))
    client.hydrate(snapshot)
    expect(client.getQueryData(["tags"])).toEqual({ JWT: 2, Spring: 3 })

    let refetched = 0
    const unregister = client.registerRefetcher(hashQueryKey(["tags"]), async () => {
      refetched += 1
    })
    await client.invalidateQueries({ queryKey: ["tags"], exact: true, refetchType: "active" })
    expect(refetched).toBe(1)
    unregister()

    client.clear()
    expect(client.getQueryData(["tags"])).toBeUndefined()
  })

  test("cleanroom Notion REST client extracts UUIDs from URLs and iterates paginated responses", async () => {
    const { extractNotionId, iteratePaginatedAPI, createNotionRestClient } = await importMjs<{
      extractNotionId: (raw: string) => string | null
      iteratePaginatedAPI: <T>(
        fn: (args: Record<string, any>) => Promise<{ results: T[]; has_more: boolean; next_cursor: string | null }>,
        args: Record<string, any>
      ) => AsyncGenerator<T>
      createNotionRestClient: (token: string, opts?: Record<string, any>) => Record<string, any>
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

    // Verify retry on HTTP 429 succeeds on second attempt
    let calls = 0
    const rest = createNotionRestClient("tok", {
      retry: { maxRetries: 1, initialRetryDelayMs: 0, maxRetryDelayMs: 0 },
      fetchImpl: async () => {
        calls += 1
        if (calls === 1) {
          return new Response(JSON.stringify({ code: "rate_limited", message: "slow down" }), {
            status: 429,
            headers: { "retry-after": "0" },
          })
        }
        return new Response(JSON.stringify({ id: "page-ok" }), { status: 200 })
      },
    })
    const page = await rest.pages.retrieve({ page_id: "page-ok" })
    expect(page).toEqual({ id: "page-ok" })
    expect(calls).toBe(2)
  })

  test("JSON frontmatter roundtrips and fails closed on invalid or oversized headers", async () => {
    const { parseJsonFrontmatter, serializeJsonFrontmatter } = await importMjs<{
      parseJsonFrontmatter: (raw: string) => { data: Record<string, any>; body: string; hasFrontmatter: boolean }
      serializeJsonFrontmatter: (fm: Record<string, any>, body: string) => string
    }>("scripts/notion/frontmatter.mjs")

    const serialized = serializeJsonFrontmatter({ id: "1", title: "Hello: World" }, "# Body")
    const parsed = parseJsonFrontmatter(serialized)
    expect(parsed.hasFrontmatter).toBe(true)
    expect(parsed.data).toEqual({ id: "1", title: "Hello: World" })
    expect(parsed.body).toBe("# Body")

    expect(parseJsonFrontmatter("Plain body only")).toEqual({
      data: {},
      body: "Plain body only",
      hasFrontmatter: false,
    })
    expect(() => parseJsonFrontmatter("---\nnot json\n---\nbody")).toThrow()
    expect(() => parseJsonFrontmatter("---\n[]\n---\nbody")).toThrow(/plain object/i)
    expect(() =>
      parseJsonFrontmatter(`---\n${JSON.stringify({ pad: "a".repeat(300_000) })}\n---\nbody`)
    ).toThrow(/exceeds/i)
  })

  test("cleanroom light color palette preserves exact hex tokens without @radix-ui/colors", () => {
    expect(colors.light.blue10).toBe("#0081f1")
    expect(colors.light.accentLink).toBe("#0081f1")
    expect(colors.light.indigo8).toBe("#8da4ef")
    expect(colors.light.red11).toBe("#cd2b31")
    expect(colors.light.green11).toBe("#18794e")
    expect(colors.light.orange10).toBe("#ed5f00")
    expect(colors.dark).toBe(colors.light)
  })
})
