import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { pathToFileURL } from "node:url"
import { expect, test } from "@playwright/test"
import {
  KO_COLLATOR,
  MERMAID_HOISTED_STYLE_ATTR,
  decomposeHangulJamo,
  extractHangulChoseong,
  extractMermaidStyleId,
  hoistMermaidSvgStyle,
  isChoseongOnlyToken,
  normalizeSafeProfileLinkHref,
  parseRetryAfterMs,
  tokenizeInvertedText,
} from "@shared/utils"
import { getRenderableProfileLinkHref } from "../../src/constants/profileCardLinks"
import { prepareStandaloneMermaidSvg } from "../../src/libs/markdown/mermaidOverlayExport"
import { isUnicodeWhitespaceCode } from "../../src/libs/markdown/asciiScannerTable"
import {
  CodeLineBitset,
  EMPTY_CODE_LINE_BITSET,
  parseCodeLineBitset,
} from "../../src/libs/markdown/codeBlockMetaScanner"
import { createDocumentFootnoteModel } from "../../src/libs/markdown/renderingFootnoteModel"
import { extractPlainTextFromHtmlFragment } from "../../src/libs/markdown/renderingHtmlModel"
import { validateSafePrerenderedMermaidSvg } from "../../src/libs/markdown/sanitizeMermaidSvg.server"
import { renderStaticPostMarkdownToHtml } from "../../src/libs/markdown/staticMarkdownRenderer.server"
import {
  ipv4ToNumber,
  isPrivateIpv4Number,
  isPublicExternalHostname,
} from "../../src/libs/network/publicHostSafety"
import { MAX_QUERY_CACHE_ENTRIES, QueryClient, hashQueryKey } from "../../src/libs/react-query/store"
import { createStaticInvertedIndex } from "../../src/libs/staticContent/staticInvertedIndex"
import { buildStaticFeedSnapshot, resetStaticContentLoaderCache } from "../../src/libs/staticContent/contentLoader.server"
import {
  prefetchStaticSearchAssets,
  resetStaticSearchIndexCache,
} from "../../src/libs/staticContent/staticSearchClient"
import {
  executeStaticPostSearch,
  extractBodyMatchSnippet,
} from "../../src/libs/staticContent/staticSearchEngine"

const REPO_ROOT = process.cwd()

const importScript = async <T = Record<string, unknown>>(relPath: string): Promise<T> =>
  (await Function("u", "return import(u)")(pathToFileURL(path.join(REPO_ROOT, relPath)).href)) as T

test.describe("low-level optimizations and fail-closed safety edge cases", () => {
  test("CodeLineBitset handles MAX_HIGHLIGHT_LINE(16384), dynamic growth, reversed ranges, and empty singleton immutability", () => {
    const bitset = new CodeLineBitset()
    bitset.add(1)
    bitset.add(32)
    bitset.add(33)
    bitset.add(16384)
    bitset.add(0)
    bitset.add(-5)
    bitset.add(16385)
    bitset.add(Number.NaN)
    bitset.add(1.5)
    bitset.addRange(Number.NaN, 5)

    expect(bitset.size).toBe(4)
    expect(bitset.has(1)).toBe(true)
    expect(bitset.has(32)).toBe(true)
    expect(bitset.has(33)).toBe(true)
    expect(bitset.has(16384)).toBe(true)
    expect(bitset.has(0)).toBe(false)
    expect(bitset.has(16385)).toBe(false)
    expect(bitset.has(Number.NaN)).toBe(false)
    expect(bitset.has(1.5)).toBe(false)
    expect([...bitset.toSet()].sort((a, b) => a - b)).toEqual([1, 32, 33, 16384])

    const dangling = parseCodeLineBitset("10-, 5")
    expect([...dangling.toSet()]).toEqual([5])

    const reversed = parseCodeLineBitset("10-5, 16384-16382")
    expect(reversed.size).toBe(9)
    expect(reversed.has(5)).toBe(true)
    expect(reversed.has(10)).toBe(true)
    expect(reversed.has(16382)).toBe(true)
    expect(reversed.has(16384)).toBe(true)

    const empty = parseCodeLineBitset("")
    expect(empty).toBe(EMPTY_CODE_LINE_BITSET)
    expect(empty.size).toBe(0)
    expect(() => empty.add(1)).toThrow(/immutable/i)
    expect(empty.size).toBe(0)
    expect(empty.has(1)).toBe(false)
  })

  test("extractPlainTextFromHtmlFragment rejects UTF-16 surrogates and null code point entities", () => {
    expect(extractPlainTextFromHtmlFragment("&#x41;&#66;")).toBe("AB")
    expect(extractPlainTextFromHtmlFragment("&#0;")).toBe("&#0;")
    expect(extractPlainTextFromHtmlFragment("&#xd800;")).toBe("&#xd800;")
    expect(extractPlainTextFromHtmlFragment("&#57343;")).toBe("&#57343;")
    expect(extractPlainTextFromHtmlFragment("&#x110000;")).toBe("&#x110000;")
  })

  test("isUnicodeWhitespaceCode matches JS regex /\\s/ across ASCII and Unicode whitespace boundaries", () => {
    const samples = [
      0x09, 0x0a, 0x0b, 0x0c, 0x0d, 0x20, 0x21, 0x41,
      0x85, 0xa0, 0x1680, 0x2000, 0x200a, 0x200b, 0x2028, 0x2029,
      0x202f, 0x205f, 0x3000, 0xfeff, 0xac00,
    ]
    for (const cp of samples) {
      expect(isUnicodeWhitespaceCode(cp)).toBe(/^\s$/u.test(String.fromCodePoint(cp)))
    }
  })

  test("ipv4ToNumber and isPrivateIpv4Number LUT classify boundary CIDRs and reject malformed IPv4", () => {
    const privateCases = [
      "0.0.0.0",
      "10.0.0.1",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "169.254.169.254",
      "172.16.0.1",
      "172.31.255.255",
      "192.0.2.1",
      "192.168.0.1",
      "198.18.0.1",
      "198.19.255.254",
      "224.0.0.1",
      "240.0.0.1",
      "255.255.255.255",
    ]
    for (const ip of privateCases) {
      const num = ipv4ToNumber(ip)
      expect(num).not.toBeNull()
      expect(isPrivateIpv4Number(num!)).toBe(true)
    }

    const publicCases = [
      "1.1.1.1",
      "8.8.8.8",
      "100.63.255.255",
      "100.128.0.0",
      "172.15.255.255",
      "172.32.0.0",
      "192.167.255.255",
      "198.17.255.255",
      "198.20.0.0",
      "223.255.255.255",
    ]
    for (const ip of publicCases) {
      const num = ipv4ToNumber(ip)
      expect(num).not.toBeNull()
      expect(isPrivateIpv4Number(num!)).toBe(false)
    }

    for (const invalid of [
      "",
      "1.2.3",
      "1.2.3.4.5",
      "256.0.0.1",
      "01.2.3.4",
      "1.2.3.-1",
      "1.2.3.4.",
      "\x008.8.8.8",
      "8.8.8.8\x00",
      "\x018.8.8.8",
    ]) {
      expect(ipv4ToNumber(invalid)).toBeNull()
    }
    expect(isPublicExternalHostname("\x008.8.8.8")).toBe(false)
    expect(isPublicExternalHostname("example.com..")).toBe(false)
    expect(isPublicExternalHostname("example.com")).toBe(true)
    expect(parseRetryAfterMs("   ")).toBeNull()
    expect(parseRetryAfterMs("2")).toBe(2000)
  })

  test("QueryClient.invalidateQueries matches partial and exact keys with cached parsed keys", async () => {
    const client = new QueryClient()
    let callsA = 0
    let callsB = 0

    const keyA = ["posts", { tag: "tech", page: 1 }]
    const keyB = ["profile", "main"]
    client.setQueryData(keyA, "a")
    client.setQueryData(keyB, "b")

    const unsubA = client.registerRefetcher(hashQueryKey(keyA), async () => {
      callsA += 1
      return "a2"
    })
    const unsubB = client.registerRefetcher(hashQueryKey(keyB), async () => {
      callsB += 1
      return "b2"
    })

    await client.invalidateQueries({ queryKey: ["posts", { tag: "tech" }] })
    expect(callsA).toBe(1)
    expect(callsB).toBe(0)

    await client.invalidateQueries({ queryKey: ["posts", { tag: "tech" }], exact: true })
    expect(callsA).toBe(1)

    await client.invalidateQueries({ queryKey: keyA, exact: true })
    expect(callsA).toBe(2)
    expect(callsB).toBe(0)

    // Non-finite numbers and JSON-omitted object values stay parity-aligned with JSON.parse(keyHash).
    let callsC = 0
    const keyC = ["special", Number.NaN, { a: 1, ignored: () => {} }] as const
    client.setQueryData(keyC, "c")
    const unsubC = client.registerRefetcher(hashQueryKey(keyC), async () => {
      callsC += 1
      return "c2"
    })
    await client.invalidateQueries({ queryKey: ["special", Number.NaN, { a: 1 }] })
    expect(callsC).toBe(1)

    unsubA()
    unsubB()
    unsubC()
  })

  test("QueryClient enforces 128-key LRU cap while keeping recently read and subscribed keys", () => {
    const client = new QueryClient()
    const pinnedKey = ["pinned", 0] as const
    const touchedKey = ["touched", 1] as const
    client.setQueryData(pinnedKey, "pinned-val")
    client.setQueryData(touchedKey, "touched-val")

    const unsubPinned = client.subscribe(hashQueryKey(pinnedKey), () => {})

    for (let i = 2; i < MAX_QUERY_CACHE_ENTRIES + 20; i += 1) {
      if (i === 50) {
        expect(client.getQueryData(touchedKey)).toBe("touched-val")
      }
      client.setQueryData(["bulk", i], i)
    }

    expect(client.dehydrate().queries.length).toBeLessThanOrEqual(MAX_QUERY_CACHE_ENTRIES)
    expect(client.getQueryData(pinnedKey)).toBe("pinned-val")
    expect(client.getQueryData(touchedKey)).toBe("touched-val")
    expect(client.getQueryData(["bulk", 2])).toBeUndefined()
    expect(client.getQueryData(["bulk", MAX_QUERY_CACHE_ENTRIES + 19])).toBe(
      MAX_QUERY_CACHE_ENTRIES + 19
    )

    unsubPinned()
    client.clear()
  })

  test("createStaticInvertedIndex preserves fractional tf and fieldLengths without Uint32 truncation", () => {
    const idx = createStaticInvertedIndex({
      v: 1,
      fields: ["title"],
      docIds: ["doc-1", "doc-2"],
      fieldLengths: [[1.5, 2.5]],
      avgFieldLengths: [2],
      terms: ["alpha"],
      postings: [[0, 0, 0.5]],
    })
    expect(idx).not.toBeNull()
    const hits = idx!.search("alpha")
    expect(hits).toHaveLength(1)
    expect(hits[0]!.id).toBe("doc-1")
    expect(hits[0]!.score).toBeGreaterThan(0)
  })

  test("createDocumentFootnoteModel does not rewind cursor on nested footnote definitions", () => {
    const md = "Body[^a]\n\n[^a]: outer\n\n    [^b]: inner\n\nAfter paragraph"
    const model = createDocumentFootnoteModel({
      source: md,
      segments: [{ type: "markdown", content: md }],
    })
    const firstContent = model.segments[0]?.type === "markdown" ? model.segments[0].content : ""
    expect(firstContent).toContain("After paragraph")
    expect(firstContent).not.toContain("outer")
    expect(firstContent).not.toContain("inner")
  })

  test("probeImageHeaderDimensions pre-validates PNG/GIF/WebP/JPEG headers fail-closed before sharp", async () => {
    const { probeImageHeaderDimensions, computeStaticImageMetadataFromBuffer } = await importScript<{
      probeImageHeaderDimensions: (buf: Buffer) => { ok: boolean; width?: number; height?: number; reason?: string }
      computeStaticImageMetadataFromBuffer: (buf: Buffer) => Promise<unknown>
    }>("scripts/notion/image-lqip.mjs")

    // Forged PNG header claiming 20000 x 20000 pixels (400MP > 100MP budget)
    const oversizedPng = Buffer.alloc(32)
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(oversizedPng, 0)
    oversizedPng.writeUInt32BE(13, 8)
    oversizedPng.write("IHDR", 12, "ascii")
    oversizedPng.writeUInt32BE(20_000, 16)
    oversizedPng.writeUInt32BE(20_000, 20)
    expect(probeImageHeaderDimensions(oversizedPng).ok).toBe(false)
    expect(await computeStaticImageMetadataFromBuffer(oversizedPng)).toBeNull()

    // Valid GIF89a header (640 x 480)
    const gifHeader = Buffer.alloc(14)
    gifHeader.write("GIF89a", 0, "ascii")
    gifHeader.writeUInt16LE(640, 6)
    gifHeader.writeUInt16LE(480, 8)
    expect(probeImageHeaderDimensions(gifHeader)).toEqual({ ok: true, width: 640, height: 480 })

    // Forged WebP VP8X claiming 20000 x 10000
    const oversizedWebp = Buffer.alloc(30)
    oversizedWebp.write("RIFF", 0, "ascii")
    oversizedWebp.writeUInt32LE(22, 4)
    oversizedWebp.write("WEBP", 8, "ascii")
    oversizedWebp.write("VP8X", 12, "ascii")
    oversizedWebp.writeUInt32LE(10, 16)
    // width - 1 = 19999 = 0x004e1f (little-endian 24-bit)
    oversizedWebp[24] = 0x1f
    oversizedWebp[25] = 0x4e
    oversizedWebp[26] = 0x00
    // height - 1 = 9999 = 0x00270f
    oversizedWebp[27] = 0x0f
    oversizedWebp[28] = 0x27
    oversizedWebp[29] = 0x00
    expect(probeImageHeaderDimensions(oversizedWebp).ok).toBe(false)

    // Valid minimal 25-byte WebP VP8L lossless header (16 x 12)
    const minimalVp8l = Buffer.alloc(25)
    minimalVp8l.write("RIFF", 0, "ascii")
    minimalVp8l.writeUInt32LE(17, 4)
    minimalVp8l.write("WEBP", 8, "ascii")
    minimalVp8l.write("VP8L", 12, "ascii")
    minimalVp8l.writeUInt32LE(5, 16)
    minimalVp8l[20] = 0x2f
    const packedBits = (16 - 1) | ((12 - 1) << 14)
    minimalVp8l.writeUInt32LE(packedBits >>> 0, 21)
    expect(probeImageHeaderDimensions(minimalVp8l)).toEqual({ ok: true, width: 16, height: 12 })

    // Corrupt JPEG missing 0xFF marker prefix after SOI must fail closed
    const corruptJpeg = Buffer.from([0xff, 0xd8, 0x00, 0xc0, 0x00, 0x0b, 0x08, 0x00, 0x10, 0x00, 0x10, 0x01, 0x01, 0x11, 0x00])
    expect(probeImageHeaderDimensions(corruptJpeg).ok).toBe(false)

    // Non-image junk buffer
    expect(probeImageHeaderDimensions(Buffer.from("not an image at all")).ok).toBe(false)
  })

  test("evaluateStaticExportIntegrity skips HTML comments containing broken tags", async () => {
    const { evaluateStaticExportIntegrity } = await importScript<{
      evaluateStaticExportIntegrity: (opts: { outDir: string; siteOrigin: string }) => {
        ok: boolean
        brokenLinks: string[]
        brokenAnchors: string[]
        brokenAssets: string[]
        orphanAssets: string[]
      }
    }>("scripts/check-static-export-integrity.mjs")

    const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "aq-export-comment-"))
    try {
      fs.writeFileSync(
        path.join(tmpOut, "index.html"),
        [
          "<!doctype html><html><head></head><body>",
          '<!-- <a href="/does-not-exist">broken</a> <img src="/missing.png" /> -->',
          '<h1 id="real-heading">Hello</h1>',
          '<a href="#real-heading">Jump</a>',
          "</body></html>",
        ].join("\n"),
        "utf8"
      )
      const result = evaluateStaticExportIntegrity({
        outDir: tmpOut,
        siteOrigin: "https://www.aquilaxk.site",
      })
      expect(result.ok).toBe(true)
      expect(result.brokenLinks).toEqual([])
      expect(result.brokenAnchors).toEqual([])
      expect(result.brokenAssets).toEqual([])
      expect(result.orphanAssets).toEqual([])
    } finally {
      fs.rmSync(tmpOut, { recursive: true, force: true })
    }
  })

  test("generateStaticOgImages reuses SHA-256 content cache on unchanged inputs and regenerates on change", async () => {
    const { generateStaticOgImages } = await importScript<{
      generateStaticOgImages: (opts: Record<string, unknown>) => Promise<{
        count: number
        cacheHits: number
        rendered: number
        totalBytes: number
      }>
    }>("scripts/notion/generate-og-images.mjs")

    const tmpPublic = fs.mkdtempSync(path.join(os.tmpdir(), "aq-og-cache-"))
    try {
      const post = {
        id: "1",
        slug: "cache-test-post",
        title: "OG Cache Title",
        summary: "Summary text",
        listed: true,
        tags: ["Tech"],
        category: ["Dev"],
        publishedAt: "2026-12-01T00:00:00.000Z",
      }
      const profile = { blogTitle: "AquilaLog", homeIntroDescription: "Desc" }

      const first = await generateStaticOgImages({
        posts: [post],
        profile,
        publicDir: tmpPublic,
        siteUrl: "https://www.aquilaxk.site",
      })
      expect(first.count).toBe(2)
      expect(first.rendered).toBe(2)
      expect(first.cacheHits).toBe(0)

      const second = await generateStaticOgImages({
        posts: [post],
        profile,
        publicDir: tmpPublic,
        siteUrl: "https://www.aquilaxk.site",
      })
      expect(second.count).toBe(2)
      expect(second.cacheHits).toBe(2)
      expect(second.rendered).toBe(0)

      const third = await generateStaticOgImages({
        posts: [{ ...post, title: "Updated OG Title" }],
        profile,
        publicDir: tmpPublic,
        siteUrl: "https://www.aquilaxk.site",
      })
      expect(third.count).toBe(2)
      expect(third.cacheHits).toBe(1)
      expect(third.rendered).toBe(1)
      expect(fs.existsSync(path.join(tmpPublic, ".og-images-cache.json"))).toBe(true)
      expect(fs.existsSync(path.join(path.dirname(tmpPublic), ".og-images-cache.json"))).toBe(false)
    } finally {
      fs.rmSync(tmpPublic, { recursive: true, force: true })
    }
  })

  test("PostDetail imports StaticPostHtmlRenderer statically so SSG never emits a loading skeleton", () => {
    const postDetailSource = fs.readFileSync(
      path.join(REPO_ROOT, "src/routes/Detail/PostDetail/index.tsx"),
      "utf8"
    )
    expect(postDetailSource).toMatch(
      /import\s+StaticPostHtmlRenderer\s+from\s+"src\/libs\/markdown\/StaticPostHtmlRenderer"/
    )
    expect(postDetailSource).not.toContain('import("src/libs/markdown/StaticPostHtmlRenderer")')
  })

  test("L1 hangul fast-paths match NFC/conjoining behavior across ASCII, long strings, and jamo tokens", () => {
    // Pure ASCII fast-path
    expect(extractHangulChoseong("Spring Boot 4.1")).toBe("Spring Boot 4.1")
    expect(decomposeHangulJamo("spring boot 4.1")).toBe("spring boot 4.1")
    expect(decomposeHangulJamo("Spring Boot 4.1")).toBe("spring boot 4.1")

    // Precomposed Hangul + mixed ASCII (short & > 4096 chunk boundary)
    expect(extractHangulChoseong("한글 Test ㄱㄴ")).toBe("ㅎㄱ Test ㄱㄴ")
    expect(decomposeHangulJamo("A한글Z")).toBe("aㅎㅏㄴㄱㅡㄹz")

    const longHangul = "한글테스트".repeat(1200) // 6000 chars > 4096 chunk size
    const longChoseong = extractHangulChoseong(longHangul)
    expect(longChoseong.length).toBe(longHangul.length)
    expect(longChoseong.startsWith("ㅎㄱㅌㅅㅌ")).toBe(true)
    expect(longChoseong.endsWith("ㅎㄱㅌㅅㅌ")).toBe(true)

    const longDecomposed = decomposeHangulJamo(longHangul)
    expect(longDecomposed.startsWith("ㅎㅏㄴㄱㅡㄹㅌㅔㅅㅡㅌㅡ")).toBe(true)

    // NFD decomposed Hangul & standalone conjoining Jamo fallback
    const nfdHangul = "한글".normalize("NFD")
    expect(extractHangulChoseong(nfdHangul)).toBe("ㅎㄱ")
    expect(decomposeHangulJamo(nfdHangul)).toBe("ㅎㅏㄴㄱㅡㄹ")
    expect(extractHangulChoseong("\u1100\u1102")).toBe("ㄱㄴ")

    // isChoseongOnlyToken zero-allocation charCode scan
    expect(isChoseongOnlyToken("ㅎㄱ")).toBe(true)
    expect(isChoseongOnlyToken("\u1100\u1102")).toBe(true)
    expect(isChoseongOnlyToken("\u11a8\u111a\u1121")).toBe(true)
    expect(isChoseongOnlyToken("ㅏ")).toBe(false)
    expect(isChoseongOnlyToken("ㅎㅏ")).toBe(false)
    expect(isChoseongOnlyToken("한")).toBe(false)
    expect(isChoseongOnlyToken("")).toBe(false)

    // Shared Korean collator
    expect(KO_COLLATOR.compare("가나다", "나다라")).toBeLessThan(0)
  })

  test("A-1/L3 inverted tokenizer normalizes jamo, strips Cf/VS without stripping Mn, and profile link policy rejects empty hostnames", () => {
    // Conjoining Jamo + ZWSP/BOM/VS16 stripping
    expect(tokenizeInvertedText("스프\u200B링\uFEFF \u1100\u1102 ☁\uFE0F")).toEqual([
      "스프링",
      "ㄱㄴ",
    ])
    // Combining acute accent (NFD e + U+0301 -> NFC é) is preserved (\p{Mn} not stripped)
    expect(tokenizeInvertedText("cafe\u0301")).toEqual(["café"])
    // Token length cap at 64
    const longTok = "a".repeat(80)
    expect(tokenizeInvertedText(longTok)).toEqual(["a".repeat(64)])

    // Unified profile link policy rejects empty-hostname http(s) and dangerous schemes identically
    expect(normalizeSafeProfileLinkHref("service", "https://")).toBeNull()
    expect(getRenderableProfileLinkHref("service", "https://")).toBeNull()
    expect(getRenderableProfileLinkHref("service", "http:///only-path")).toBe("http://only-path/")
    expect(getRenderableProfileLinkHref("service", "javascript:alert(1)")).toBeNull()
    expect(getRenderableProfileLinkHref("contact", "user@example.com")).toBe(
      "mailto:user@example.com"
    )
    expect(getRenderableProfileLinkHref("service", "user@example.com")).toBe(
      "https://user@example.com/"
    )
  })

  test("L2/L6/M4 bodyCache snippet reuse, lazy buildStaticFeedSnapshot.searchIndex, and parallel search asset prefetch", async () => {
    // L2: extractBodyMatchSnippet reuses caller-supplied prepared lower/choseong buffers
    const snippet = extractBodyMatchSnippet(
      "Spring Boot 성능 최적화 가이드입니다.",
      ["ㅅㄴ"],
      { lower: "spring boot 성능 최적화 가이드입니다.", choseong: "spring boot ㅅㄴ ㅊㅈㅎ ㄱㅇㄷㅇㄴㄷ." }
    )
    expect(snippet).toContain("성능 최적화")

    // L2 end-to-end: executeStaticPostSearch produces body snippet using cached bodyCache
    const searchResult = executeStaticPostSearch(
      {
        version: 2,
        totalCount: 1,
        tagCounts: {},
        categoryCounts: {},
        posts: [
          {
            id: "101",
            slug: "perf",
            title: "Performance",
            summary: "Summary",
            tags: [],
            category: [],
            publishedAt: "2026-12-01T00:00:00.000Z",
            createdAt: "2026-12-01T00:00:00.000Z",
            modifiedAt: "2026-12-01T00:00:00.000Z",
            authorName: "aquila",
            authorProfileImgUrl: "/avatar.png",
            bodyText: "앞부분 내용이고 중간에 한글초성매칭 테스트가 들어있습니다.",
          },
        ],
      },
      { kw: "ㅎㄱㅊㅅ" }
    )
    expect(searchResult.posts).toHaveLength(1)
    expect(searchResult.posts[0]!.matchedSnippet).toContain("한글초성매칭")

    // L6: buildStaticFeedSnapshot exposes lazy searchIndex getter (not eagerly materialized)
    resetStaticContentLoaderCache()
    const snapshot = buildStaticFeedSnapshot()
    const descriptor = Object.getOwnPropertyDescriptor(snapshot, "searchIndex")
    expect(typeof descriptor?.get).toBe("function")
    expect(snapshot.posts.length).toBeGreaterThan(0)
    const materialized = snapshot.searchIndex
    expect(materialized.posts.length).toBe(snapshot.posts.length)
    expect(snapshot.searchIndex).toBe(materialized)

    // M4 + T-2: prefetchStaticSearchAssets fires search-index.json & inverted-index.json in parallel
    // and warns in non-production on fetch failure
    const g = globalThis as unknown as {
      window?: unknown
      fetch?: typeof fetch
    }
    const prevWindow = g.window
    const prevFetch = g.fetch
    const requestedUrls: string[] = []
    let releaseSearchIndex!: () => void
    const searchIndexGate = new Promise<void>((resolve) => {
      releaseSearchIndex = resolve
    })
    resetStaticSearchIndexCache()
    try {
      g.window = {}
      g.fetch = (async (input: RequestInfo | URL) => {
        const url = String(input)
        requestedUrls.push(url)
        if (url === "/search-index.json") {
          await searchIndexGate
          return new Response(
            JSON.stringify({
              version: 2,
              totalCount: 0,
              tagCounts: {},
              categoryCounts: {},
              posts: [],
              chunks: {
                invertedIndexUrl: "/search-chunks/inverted-index.json",
                snippetChunks: [],
              },
            }),
            { status: 200, headers: { "Content-Type": "application/json" } }
          )
        }
        return new Response(
          JSON.stringify({
            v: 1,
            fields: ["title"],
            docIds: [],
            fieldLengths: [[]],
            avgFieldLengths: [0],
            terms: [],
            postings: [],
          }),
          { status: 200, headers: { "Content-Type": "application/json" } }
        )
      }) as typeof fetch

      const prefetchPromise = prefetchStaticSearchAssets()
      // Both requests must be dispatched concurrently before /search-index.json resolves
      await Promise.resolve()
      expect(requestedUrls).toContain("/search-index.json")
      expect(requestedUrls).toContain("/search-chunks/inverted-index.json")
      releaseSearchIndex()
      const prefetched = await prefetchPromise
      expect(prefetched.index).not.toBeNull()
      expect(prefetched.invertedIndex).not.toBeNull()
    } finally {
      resetStaticSearchIndexCache()
      g.window = prevWindow
      g.fetch = prevFetch
    }
  })

  test("SEC-1 validateSafePrerenderedMermaidSvg accepts all real cached SVGs and rejects malicious SVG payloads fail-closed", () => {
    // All real pre-rendered SVGs in content/mermaid-svg-cache.json must pass
    const cachePath = path.join(REPO_ROOT, "content", "mermaid-svg-cache.json")
    const cache = JSON.parse(fs.readFileSync(cachePath, "utf8")) as {
      svgs: Record<string, string | { svg: string }>
    }
    const entries = Object.values(cache.svgs)
    expect(entries.length).toBeGreaterThan(0)
    for (const entry of entries) {
      const svg = typeof entry === "string" ? entry : entry.svg
      expect(validateSafePrerenderedMermaidSvg(svg)).not.toBeNull()
    }

    // Legitimate SVG containing benign text mentioning onClick / javascript in text node stays valid
    const benignTextSvg =
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 100 40"><g><text>onClick = handler</text></g></svg>'
    expect(validateSafePrerenderedMermaidSvg(benignTextSvg)).toBe(benignTextSvg)

    // Malicious payloads must be rejected fail-closed (return null)
    const maliciousPayloads = [
      '<svg><script>alert(1)</script></svg>',
      '<svg><foreignObject><script>alert(1)</script></foreignObject></svg>',
      '<svg><iframe src="https://evil.test"></iframe></svg>',
      '<svg><object data="https://evil.test"></object></svg>',
      '<svg><embed src="https://evil.test"></embed></svg>',
      '<svg onload="alert(1)"><rect width="10" height="10"/></svg>',
      '<svg><g><image href="x" onerror=alert(1) /></g></svg>',
      '<svg><a href="javascript:alert(1)"><text>x</text></a></svg>',
      '<svg><a xlink:href="&#x6a;avascript:alert(1)"><text>x</text></a></svg>',
      '<svg><a href="vbscript:msgbox(1)"><text>x</text></a></svg>',
      '<svg><a href="data:text/html,<script>alert(1)</script>"><text>x</text></a></svg>',
      '<svg><style>@import url(https://evil.test/x.css);</style></svg>',
      '<svg><style>rect{background:url(javascript:alert(1))}</style></svg>',
      '<svg><use href="https://evil.test/sprite.svg#x"/></svg>',
      '<!DOCTYPE svg [<!ENTITY xxe SYSTEM "file:///etc/passwd">]><svg>&xxe;</svg>',
      'not-an-svg<svg></svg>',
      '<svg><rect width="10"</svg>',
    ]
    for (const payload of maliciousPayloads) {
      expect(validateSafePrerenderedMermaidSvg(payload)).toBeNull()
    }
  })

  test("L4 frozen unified processors render concurrent math and non-math chunks independently via vfile.data", async () => {
    const [mathHtml, plainHtml] = await Promise.all([
      renderStaticPostMarkdownToHtml({
        content: "# Title\n\nInline math $x^2 + y^2 = z^2$ and escaped \\=.\n\n```ts\nconst a = 1\n```",
      }),
      renderStaticPostMarkdownToHtml({
        content: "# Plain\n\nNormal **bold** and $5 price tag.\n\n- item 1",
      }),
    ])
    expect(mathHtml).toContain("katex")
    expect(mathHtml).toContain("=")
    expect(mathHtml).toContain("aq-code-block")
    expect(plainHtml).toContain("<strong>bold</strong>")
    expect(plainHtml).toContain("$5 price tag.")
    expect(plainHtml).not.toContain("katex")
  })

  test("M2 deduplicates repeated code/callout/chevron icons via per-post SVG sprite and hoists/re-injects Mermaid styles", async () => {
    const html = await renderStaticPostMarkdownToHtml({
      content: [
        "```ts\nconst a = 1\n```",
        "",
        "```ts\nconst b = 2\n```",
        "",
        "> [!TIP]+ 첫 번째 팁",
        "> 내용 1",
        "",
        "> [!TIP]+ 두 번째 팁",
        "> 내용 2",
      ].join("\n"),
    })

    // Single hidden sprite sheet with <symbol> definitions per post
    const spriteMatches = html.match(/<svg aria-hidden="true" hidden><defs>/g) ?? []
    expect(spriteMatches).toHaveLength(1)
    expect(html).toContain('<symbol id="aq-icon-code-wrap"')
    expect(html).toContain('<symbol id="aq-icon-copy"')
    expect(html).toContain('<symbol id="aq-icon-check"')
    expect(html).toContain('<symbol id="aq-icon-callout-tip"')
    expect(html).toContain('<symbol id="aq-icon-chevron"')

    // Icons use <use href="#..."/> instead of duplicating full SVG path payloads
    expect((html.match(/<use href="#aq-icon-copy"\/>/g) ?? []).length).toBe(2)
    expect((html.match(/<use href="#aq-icon-callout-tip"\/>/g) ?? []).length).toBe(2)
    expect((html.match(/<use href="#aq-icon-chevron"\/>/g) ?? []).length).toBe(2)

    // Mermaid style hoisting & standalone SVG/PNG export style re-injection
    const sampleRawSvg =
      '<svg id="aq-mmd-deadbeef" class="flowchart" viewBox="0 0 320 180" xmlns="http://www.w3.org/2000/svg">' +
      "<style>#aq-mmd-deadbeef{font-size:14px;fill:#0f1724;}#aq-mmd-deadbeef .node rect{fill:#f8fafc;}</style>" +
      '<g class="node"><rect width="100" height="40"/></g></svg>'

    const hoisted = hoistMermaidSvgStyle(sampleRawSvg, () => "abc123def456")
    expect(hoisted.styleId).toBe("aq-mmd-s-abc123def456")
    expect(hoisted.styleCss).toContain(".aq-mmd-s-abc123def456{font-size:14px;fill:#0f1724;}")
    expect(hoisted.styleCss).not.toContain("#aq-mmd-deadbeef")
    expect(hoisted.svg).not.toContain("<style")
    expect(hoisted.svg).toContain('data-mermaid-style-id="aq-mmd-s-abc123def456"')
    expect(extractMermaidStyleId(hoisted.svg)).toBe("aq-mmd-s-abc123def456")

    // prepareStandaloneMermaidSvg re-injects hoisted CSS via explicit map
    const standaloneFromMap = prepareStandaloneMermaidSvg(hoisted.svg, {
      hoistedStyles: { [hoisted.styleId!]: hoisted.styleCss! },
    })
    expect(standaloneFromMap).toContain(`<style>${hoisted.styleCss}</style>`)
    expect(standaloneFromMap).toContain('xmlns="http://www.w3.org/2000/svg"')

    // prepareStandaloneMermaidSvg also re-injects hoisted CSS from live DOM <style data-aq-mermaid-style="...">
    const prevDoc = Object.getOwnPropertyDescriptor(globalThis, "document")
    try {
      Object.defineProperty(globalThis, "document", {
        configurable: true,
        writable: true,
        value: {
          querySelector: (selector: string) =>
            selector === `style[${MERMAID_HOISTED_STYLE_ATTR}="${hoisted.styleId}"]`
              ? { textContent: hoisted.styleCss }
              : null,
        },
      })
      const standaloneFromDom = prepareStandaloneMermaidSvg(hoisted.svg)
      expect(standaloneFromDom).toContain(`<style>${hoisted.styleCss}</style>`)
    } finally {
      if (prevDoc) {
        Object.defineProperty(globalThis, "document", prevDoc)
      } else {
        delete (globalThis as Record<string, unknown>).document
      }
    }

    // Real multi-diagram post renders hoisted <style> once across repeated pre-rendered diagrams
    const cachePath = path.join(REPO_ROOT, "content", "mermaid-svg-cache.json")
    const postsDir = path.join(REPO_ROOT, "content", "posts")
    const postWithMermaid = fs
      .readdirSync(postsDir)
      .sort()
      .map((f) => fs.readFileSync(path.join(postsDir, f), "utf8"))
      .find((body) => (body.match(/```mermaid\b/g) ?? []).length >= 4)
    expect(postWithMermaid).toBeTruthy()
    expect(fs.existsSync(cachePath)).toBe(true)
    const renderedMultiMermaid = await renderStaticPostMarkdownToHtml({
      content: postWithMermaid!,
    })
    const hoistedStyleCount = (
      renderedMultiMermaid.match(/<style data-aq-mermaid-style="aq-mmd-s-[a-z0-9]+">/g) ?? []
    ).length
    const diagramSvgCount = (
      renderedMultiMermaid.match(/data-mermaid-style-id="aq-mmd-s-[a-z0-9]+"/g) ?? []
    ).length
    expect(diagramSvgCount).toBeGreaterThanOrEqual(2)
    expect(hoistedStyleCount).toBeGreaterThanOrEqual(1)
    expect(hoistedStyleCount).toBeLessThan(diagramSvgCount)
  })
})
