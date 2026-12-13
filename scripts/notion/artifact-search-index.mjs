import fs from "node:fs"
import path from "node:path"
import {
  compareCodeUnits,
  extractHangulChoseong,
  markdownToPlainText,
} from "../../packages/shared-utils/src/index.mjs"

// 임의·조정 가능 값: 메타 인덱스 미리보기 길이(초기 전송 크기 축소)와 청크 본문 최대 길이.
const SEARCH_INDEX_PREVIEW_CHARS = 180
const MAX_SEARCH_BODY_CHARS = 32_000
const SNIPPET_CHUNK_SIZE = 4

const INVERTED_FIELDS = [
  "title",
  "tagsText",
  "categoryText",
  "seriesName",
  "summary",
  "titleChoseong",
  "tagsChoseong",
  "bodyText",
]

const TOKEN_SPLIT_RE = /[\s\p{P}\p{S}]+/u

/**
 * Builds search index metadata, inverted BM25 index, and snippet chunks, writing chunk files under `publicDir/search-chunks`.
 * @param {Array<Record<string, any>>} listedPosts
 * @param {string} publicDir
 */
export const buildAndWriteSearchArtifacts = (listedPosts, publicDir) => {
  /** @type {Record<string, number>} */
  const tagCounts = {}
  /** @type {Record<string, number>} */
  const categoryCounts = {}
  /** @type {Map<string, typeof listedPosts>} */
  const postsByTag = new Map()
  /** @type {Array<{ id: string, bodyText: string }>} */
  const fullBodyRecords = []

  /** @type {string[]} */
  const invertedDocIds = []
  /** @type {number[][]} */
  const invertedFieldLengths = INVERTED_FIELDS.map(() => [])
  /** @type {Map<string, number[]>} */
  const invertedPostingsMap = new Map()

  const addDocumentToInvertedIndex = (doc) => {
    const docIdx = invertedDocIds.length
    invertedDocIds.push(String(doc.id))
    for (let fieldIdx = 0; fieldIdx < INVERTED_FIELDS.length; fieldIdx += 1) {
      const fieldName = INVERTED_FIELDS[fieldIdx]
      const rawText = String(doc[fieldName] || "").normalize("NFC").trim().toLowerCase()
      const tokens = rawText
        ? rawText
            .split(TOKEN_SPLIT_RE)
            .filter(Boolean)
            .map((tok) => (tok.length > 64 ? tok.slice(0, 64) : tok))
        : []
      invertedFieldLengths[fieldIdx].push(tokens.length)
      /** @type {Map<string, number>} */
      const termFreq = new Map()
      for (const tok of tokens) {
        termFreq.set(tok, (termFreq.get(tok) || 0) + 1)
      }
      for (const [term, tf] of termFreq.entries()) {
        let posting = invertedPostingsMap.get(term)
        if (!posting) {
          posting = []
          invertedPostingsMap.set(term, posting)
        }
        posting.push(docIdx, fieldIdx, tf)
      }
    }
  }

  /** @type {Map<string, string>} */
  const fullPlainTextByPostId = new Map()
  const searchItems = listedPosts.map((post) => {
    for (const tag of post.tags) {
      const trimmed = tag.trim()
      if (!trimmed || trimmed.toLowerCase() === "pinned") continue
      tagCounts[trimmed] = (tagCounts[trimmed] || 0) + 1
      const list = postsByTag.get(trimmed) || []
      list.push(post)
      postsByTag.set(trimmed, list)
    }
    for (const cat of post.category) {
      const trimmed = cat.trim()
      if (!trimmed) continue
      categoryCounts[trimmed] = (categoryCounts[trimmed] || 0) + 1
    }

    const fullPlainText = markdownToPlainText(post.body)
    fullPlainTextByPostId.set(post.id, fullPlainText)
    const plainBody = fullPlainText.slice(0, MAX_SEARCH_BODY_CHARS)
    fullBodyRecords.push({ id: post.id, bodyText: plainBody })

    addDocumentToInvertedIndex({
      id: post.id,
      title: post.title,
      tagsText: post.tags.join(" "),
      categoryText: post.category.join(" "),
      seriesName: post.seriesName || "",
      summary: post.summary,
      titleChoseong: extractHangulChoseong(post.title),
      tagsChoseong: extractHangulChoseong(post.tags.join(" ")),
      bodyText: plainBody,
    })

    return {
      id: post.id,
      slug: post.slug,
      title: post.title,
      summary: post.summary,
      summarySource: post.summarySource,
      tags: post.tags,
      category: post.category,
      seriesName: post.seriesName,
      seriesOrder: post.seriesOrder,
      publishedAt: post.publishedAt,
      createdAt: post.createdAt,
      modifiedAt: post.modifiedAt,
      thumbnail: post.thumbnail || undefined,
      authorName: post.authorName,
      authorProfileImgUrl: post.authorProfileImgUrl,
      wordCount: post.wordCount,
      readingMinutes: post.readingMinutes,
      bodyText: plainBody.slice(0, SEARCH_INDEX_PREVIEW_CHARS),
    }
  })

  const searchChunksDir = path.join(publicDir, "search-chunks")
  fs.mkdirSync(searchChunksDir, { recursive: true })
  const sortedTerms = Array.from(invertedPostingsMap.keys()).sort(compareCodeUnits)
  const avgFieldLengths = invertedFieldLengths.map((lengths) => {
    if (lengths.length === 0) return 0
    const sum = lengths.reduce((acc, n) => acc + n, 0)
    return Math.round((sum / lengths.length) * 100) / 100
  })
  const invertedIndexPayload = {
    v: 1,
    fields: INVERTED_FIELDS,
    docIds: invertedDocIds,
    fieldLengths: invertedFieldLengths,
    avgFieldLengths,
    terms: sortedTerms,
    postings: sortedTerms.map((term) => invertedPostingsMap.get(term) || []),
  }
  const invertedIndexJson = JSON.stringify(invertedIndexPayload)
  fs.writeFileSync(
    path.join(searchChunksDir, "inverted-index.json"),
    invertedIndexJson,
    "utf8"
  )

  const snippetChunkDescriptors = []
  const expectedSnippetFiles = new Set(["inverted-index.json"])
  for (let i = 0; i < fullBodyRecords.length; i += SNIPPET_CHUNK_SIZE) {
    const chunkIndex = Math.floor(i / SNIPPET_CHUNK_SIZE)
    const chunkId = String(chunkIndex)
    const fileName = `snippets-${chunkId}.json`
    expectedSnippetFiles.add(fileName)
    const slice = fullBodyRecords.slice(i, i + SNIPPET_CHUNK_SIZE)
    /** @type {Record<string, string>} */
    const payload = {}
    for (const entry of slice) {
      payload[entry.id] = entry.bodyText
    }
    fs.writeFileSync(path.join(searchChunksDir, fileName), JSON.stringify(payload), "utf8")
    snippetChunkDescriptors.push({
      id: chunkId,
      url: `/search-chunks/${fileName}`,
      postIds: slice.map((entry) => entry.id),
    })
  }
  for (const existing of fs.readdirSync(searchChunksDir)) {
    if (existing.endsWith(".json") && !expectedSnippetFiles.has(existing)) {
      fs.unlinkSync(path.join(searchChunksDir, existing))
    }
  }

  const searchIndex = {
    version: 2,
    totalCount: searchItems.length,
    tagCounts,
    categoryCounts,
    posts: searchItems,
    chunks: {
      invertedIndexUrl: "/search-chunks/inverted-index.json",
      snippetChunks: snippetChunkDescriptors,
    },
  }
  const searchIndexText = JSON.stringify(searchIndex)
  fs.mkdirSync(publicDir, { recursive: true })
  fs.writeFileSync(path.join(publicDir, "search-index.json"), searchIndexText, "utf8")

  return {
    tagCounts,
    categoryCounts,
    postsByTag,
    fullPlainTextByPostId,
    searchIndexText,
    invertedIndexJson,
    snippetChunkCount: snippetChunkDescriptors.length,
  }
}
