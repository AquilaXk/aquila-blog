/**
 * Cleanroom static inverted index with sorted-term binary-search prefix lookup
 * and field-boosted BM25 scoring.
 */
import { normalizeHangulJamoToCompat } from "./hangulSearch"

export type InvertedIndexLike = {
  search: (
    query: string,
    options?: { prefix?: boolean; combineWith?: "AND" | "OR" }
  ) => Array<{ id: string | number; score: number }>
}

export type SerializedInvertedIndex = {
  v: 1
  fields: readonly string[]
  docIds: readonly string[]
  fieldLengths: readonly (readonly number[])[]
  avgFieldLengths: readonly number[]
  terms: readonly string[]
  /** Flat triplets `[docIdx, fieldIdx, tf, ...]` per sorted term. */
  postings: readonly (readonly number[])[]
}

export const STATIC_SEARCH_FIELD_BOOSTS: Readonly<Record<string, number>> = {
  title: 10,
  titleChoseong: 8,
  tagsText: 7,
  tagsChoseong: 6,
  categoryText: 5,
  seriesName: 4,
  summary: 3,
  bodyText: 1,
}

// 근거·제약 고정 값: 비신뢰 역색인 JSON 페이로드의 최대 문서·토큰·포스팅·쿼리 토큰 예산 상한.
const MAX_INDEX_DOCS = 10_000
const MAX_INDEX_TERMS = 200_000
const MAX_INDEX_FIELDS = 32
const MAX_TOTAL_POSTING_TRIPLETS = 2_000_000
const MAX_QUERY_TERMS = 12
const MAX_PREFIX_EXPANSIONS = 128

// 임의·조정 가능 값: 표준 BM25 포화·길이 정규화 상수 및 정확/접두 일치 가중치.
const BM25_K1 = 1.2
const BM25_B = 0.7
const EXACT_MATCH_WEIGHT = 1.0
const PREFIX_MATCH_WEIGHT = 0.85

const TOKEN_SPLIT_RE = /[\s\p{P}\p{S}]+/u

export const tokenizeInvertedText = (raw: string): string[] => {
  const normalized = normalizeHangulJamoToCompat(String(raw || "").normalize("NFC"))
    .trim()
    .toLowerCase()
  if (!normalized) return []
  const out: string[] = []
  for (const part of normalized.split(TOKEN_SPLIT_RE)) {
    if (!part) continue
    out.push(part.length > 64 ? part.slice(0, 64) : part)
  }
  return out
}

const lowerBound = (sortedTerms: readonly string[], target: string): number => {
  let lo = 0
  let hi = sortedTerms.length
  while (lo < hi) {
    const mid = (lo + hi) >>> 1
    if (sortedTerms[mid]! < target) {
      lo = mid + 1
    } else {
      hi = mid
    }
  }
  return lo
}

export const isValidSerializedInvertedIndex = (value: unknown): value is SerializedInvertedIndex => {
  if (!value || typeof value !== "object") return false
  const cand = value as Partial<SerializedInvertedIndex>
  if (cand.v !== 1) return false
  if (!Array.isArray(cand.fields) || cand.fields.length === 0 || cand.fields.length > MAX_INDEX_FIELDS) {
    return false
  }
  const fieldCount = cand.fields.length
  for (let i = 0; i < fieldCount; i += 1) {
    const field = cand.fields[i]
    if (typeof field !== "string" || field.length === 0) return false
  }

  if (!Array.isArray(cand.docIds) || cand.docIds.length > MAX_INDEX_DOCS) return false
  const docCount = cand.docIds.length
  for (let i = 0; i < docCount; i += 1) {
    if (typeof cand.docIds[i] !== "string") return false
  }

  if (!Array.isArray(cand.fieldLengths) || cand.fieldLengths.length !== fieldCount) return false
  for (let f = 0; f < fieldCount; f += 1) {
    const row = cand.fieldLengths[f]
    if (!Array.isArray(row) || row.length !== docCount) return false
    for (let d = 0; d < docCount; d += 1) {
      const len = row[d]
      if (typeof len !== "number" || !Number.isFinite(len) || len < 0) return false
    }
  }

  if (!Array.isArray(cand.avgFieldLengths) || cand.avgFieldLengths.length !== fieldCount) {
    return false
  }
  for (let f = 0; f < fieldCount; f += 1) {
    const avg = cand.avgFieldLengths[f]
    if (typeof avg !== "number" || !Number.isFinite(avg) || avg < 0) return false
  }

  if (!Array.isArray(cand.terms) || cand.terms.length > MAX_INDEX_TERMS) return false
  if (!Array.isArray(cand.postings) || cand.postings.length !== cand.terms.length) return false

  let prevTerm = ""
  let totalTriplets = 0
  for (let i = 0; i < cand.terms.length; i += 1) {
    const term = cand.terms[i]
    if (typeof term !== "string" || term.length === 0) return false
    if (i > 0 && term <= prevTerm) return false
    prevTerm = term

    const posting = cand.postings[i]
    if (!Array.isArray(posting) || posting.length % 3 !== 0) return false
    totalTriplets += posting.length / 3
    if (totalTriplets > MAX_TOTAL_POSTING_TRIPLETS) return false

    for (let p = 0; p < posting.length; p += 3) {
      const docIdx = posting[p]
      const fieldIdx = posting[p + 1]
      const tf = posting[p + 2]
      if (
        typeof docIdx !== "number" ||
        !Number.isInteger(docIdx) ||
        docIdx < 0 ||
        docIdx >= docCount
      ) {
        return false
      }
      if (
        typeof fieldIdx !== "number" ||
        !Number.isInteger(fieldIdx) ||
        fieldIdx < 0 ||
        fieldIdx >= fieldCount
      ) {
        return false
      }
      if (typeof tf !== "number" || !Number.isFinite(tf) || tf <= 0) {
        return false
      }
    }
  }

  return true
}

export const createStaticInvertedIndex = (
  payload: SerializedInvertedIndex
): InvertedIndexLike | null => {
  if (!isValidSerializedInvertedIndex(payload)) return null

  const { fields, docIds, fieldLengths, avgFieldLengths, terms, postings } = payload
  const docCount = docIds.length
  const fieldBoosts = fields.map((name) => STATIC_SEARCH_FIELD_BOOSTS[name] ?? 1)

  const search: InvertedIndexLike["search"] = (query, options = {}) => {
    if (docCount === 0 || terms.length === 0) return []
    const prefix = options.prefix ?? true
    const combineWith = options.combineWith ?? "AND"

    const rawTokens = tokenizeInvertedText(query)
    if (rawTokens.length === 0) return []
    const seen = new Set<string>()
    const queryTokens: string[] = []
    for (const token of rawTokens) {
      if (seen.has(token)) continue
      seen.add(token)
      queryTokens.push(token)
      if (queryTokens.length >= MAX_QUERY_TERMS) break
    }

    let combinedScores: Map<number, number> | null = null

    for (let t = 0; t < queryTokens.length; t += 1) {
      const qToken = queryTokens[t]!
      const tokenScores = new Map<number, number>()
      const startIdx = lowerBound(terms, qToken)
      let expansions = 0

      for (let i = startIdx; i < terms.length; i += 1) {
        const term = terms[i]!
        const isExact = term === qToken
        if (!isExact) {
          if (!prefix || !term.startsWith(qToken)) break
        }

        const posting = postings[i]!
        const matchWeight = isExact ? EXACT_MATCH_WEIGHT : PREFIX_MATCH_WEIGHT
        const matchedDocs = new Set<number>()
        for (let p = 0; p + 2 < posting.length; p += 3) {
          const docIdx = posting[p]!
          const fieldIdx = posting[p + 1]!
          const tf = posting[p + 2]!
          if (
            !Number.isInteger(docIdx) ||
            docIdx < 0 ||
            docIdx >= docCount ||
            !Number.isInteger(fieldIdx) ||
            fieldIdx < 0 ||
            fieldIdx >= fields.length ||
            !Number.isFinite(tf) ||
            tf <= 0
          ) {
            continue
          }
          matchedDocs.add(docIdx)
        }
        const df = matchedDocs.size
        if (df === 0) continue
        const idf = Math.log(1 + (docCount - df + 0.5) / (df + 0.5))

        for (let p = 0; p + 2 < posting.length; p += 3) {
          const docIdx = posting[p]!
          const fieldIdx = posting[p + 1]!
          const tf = posting[p + 2]!
          if (
            !Number.isInteger(docIdx) ||
            docIdx < 0 ||
            docIdx >= docCount ||
            !Number.isInteger(fieldIdx) ||
            fieldIdx < 0 ||
            fieldIdx >= fields.length ||
            !Number.isFinite(tf) ||
            tf <= 0
          ) {
            continue
          }
          const dl = fieldLengths[fieldIdx]?.[docIdx] ?? 1
          const avgDl = Math.max(1, avgFieldLengths[fieldIdx] ?? 1)
          const tfNorm = (tf * (BM25_K1 + 1)) / (tf + BM25_K1 * (1 - BM25_B + BM25_B * (dl / avgDl)))
          const termScore = fieldBoosts[fieldIdx]! * idf * tfNorm * matchWeight
          tokenScores.set(docIdx, (tokenScores.get(docIdx) ?? 0) + termScore)
        }

        expansions += 1
        if (expansions >= MAX_PREFIX_EXPANSIONS) break
      }

      if (combinedScores === null) {
        combinedScores = tokenScores
      } else if (combineWith === "AND") {
        const nextScores = new Map<number, number>()
        for (const [docIdx, prevScore] of combinedScores.entries()) {
          const addScore = tokenScores.get(docIdx)
          if (addScore !== undefined) {
            nextScores.set(docIdx, prevScore + addScore)
          }
        }
        combinedScores = nextScores
        if (combinedScores.size === 0) return []
      } else {
        for (const [docIdx, addScore] of tokenScores.entries()) {
          combinedScores.set(docIdx, (combinedScores.get(docIdx) ?? 0) + addScore)
        }
      }
    }

    if (!combinedScores || combinedScores.size === 0) return []
    const hits: Array<{ id: string; score: number }> = []
    for (const [docIdx, score] of combinedScores.entries()) {
      const id = docIds[docIdx]
      if (id !== undefined) {
        hits.push({ id, score })
      }
    }
    hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    return hits
  }

  return { search }
}
