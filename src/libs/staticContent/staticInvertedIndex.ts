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
  payload: unknown
): InvertedIndexLike | null => {
  if (!isValidSerializedInvertedIndex(payload)) return null

  const { fields, docIds, fieldLengths, avgFieldLengths, terms, postings } = payload
  const docCount = docIds.length
  const fieldCount = fields.length
  const termCount = terms.length

  const fieldBoosts = new Float32Array(fieldCount)
  const invAvgFieldLengths = new Float32Array(fieldCount)
  const flatFieldLengths = new Float32Array(fieldCount * docCount)
  for (let f = 0; f < fieldCount; f += 1) {
    fieldBoosts[f] = STATIC_SEARCH_FIELD_BOOSTS[fields[f]!] ?? 1
    invAvgFieldLengths[f] = 1 / Math.max(1, avgFieldLengths[f] ?? 1)
    const row = fieldLengths[f]!
    const baseOffset = f * docCount
    for (let d = 0; d < docCount; d += 1) {
      flatFieldLengths[baseOffset + d] = row[d]!
    }
  }

  // Flatten postings into contiguous TypedArrays (Uint32 doc/field indices + Float32 tf) and precompute per-term IDF once.
  let totalTriplets = 0
  for (let i = 0; i < termCount; i += 1) {
    totalTriplets += postings[i]!.length / 3
  }
  const flatPostingDocField = new Uint32Array(totalTriplets * 2)
  const flatPostingTf = new Float32Array(totalTriplets)
  const postingOffsets = new Uint32Array(termCount + 1)
  const termIdfs = new Float32Array(termCount)
  const dfScratchEpoch = new Uint32Array(docCount)

  let tripletCursor = 0
  for (let i = 0; i < termCount; i += 1) {
    postingOffsets[i] = tripletCursor
    const posting = postings[i]!
    const epoch = i + 1
    let df = 0
    for (let p = 0; p < posting.length; p += 3) {
      const docIdx = posting[p]!
      const fieldIdx = posting[p + 1]!
      const tf = posting[p + 2]!
      const pairPos = tripletCursor << 1
      flatPostingDocField[pairPos] = docIdx
      flatPostingDocField[pairPos + 1] = fieldIdx
      flatPostingTf[tripletCursor] = tf
      tripletCursor += 1
      if (dfScratchEpoch[docIdx] !== epoch) {
        dfScratchEpoch[docIdx] = epoch
        df += 1
      }
    }
    termIdfs[i] = df > 0 ? Math.log(1 + (docCount - df + 0.5) / (df + 0.5)) : 0
  }
  postingOffsets[termCount] = tripletCursor

  // Reusable TypedArray scratch buffers for zero-Map/Set per-query BM25 accumulation.
  const tokenScores = new Float32Array(docCount)
  const tokenSeenEpoch = new Uint32Array(docCount)
  const tokenMatchedDocs = new Uint32Array(docCount)
  const combinedScores = new Float32Array(docCount)
  const combinedSeenEpoch = new Uint32Array(docCount)
  let activeDocs = new Uint32Array(docCount)
  let nextActiveDocs = new Uint32Array(docCount)
  let combinedEpochCounter = 0
  let tokenEpochCounter = 0

  const nextCombinedEpoch = (): number => {
    combinedEpochCounter = (combinedEpochCounter + 1) >>> 0
    if (combinedEpochCounter === 0) {
      combinedSeenEpoch.fill(0)
      combinedEpochCounter = 1
    }
    return combinedEpochCounter
  }

  const nextTokenEpoch = (): number => {
    tokenEpochCounter = (tokenEpochCounter + 1) >>> 0
    if (tokenEpochCounter === 0) {
      tokenSeenEpoch.fill(0)
      tokenEpochCounter = 1
    }
    return tokenEpochCounter
  }

  const bm25K1Plus1 = BM25_K1 + 1
  const bm25OneMinusB = 1 - BM25_B

  const search: InvertedIndexLike["search"] = (query, options = {}) => {
    if (docCount === 0 || termCount === 0) return []
    const prefix = options.prefix ?? true
    const combineWith = options.combineWith ?? "AND"

    const rawTokens = tokenizeInvertedText(query)
    if (rawTokens.length === 0) return []
    const queryTokens: string[] = []
    for (let i = 0; i < rawTokens.length; i += 1) {
      const tok = rawTokens[i]!
      if (queryTokens.includes(tok)) continue
      queryTokens.push(tok)
      if (queryTokens.length >= MAX_QUERY_TERMS) break
    }

    const combinedEpoch = nextCombinedEpoch()
    let activeCount = 0

    for (let t = 0; t < queryTokens.length; t += 1) {
      const qToken = queryTokens[t]!
      const tokEpoch = nextTokenEpoch()
      let tokenMatchCount = 0
      const startIdx = lowerBound(terms, qToken)
      let expansions = 0

      for (let i = startIdx; i < termCount; i += 1) {
        const term = terms[i]!
        const isExact = term === qToken
        if (!isExact) {
          if (!prefix || !term.startsWith(qToken)) break
        }

        const idf = termIdfs[i]!
        if (idf > 0) {
          const matchWeight = isExact ? EXACT_MATCH_WEIGHT : PREFIX_MATCH_WEIGHT
          const idfWeight = idf * matchWeight
          const pStart = postingOffsets[i]!
          const pEnd = postingOffsets[i + 1]!
          for (let p = pStart; p < pEnd; p += 1) {
            const pairPos = p << 1
            const docIdx = flatPostingDocField[pairPos]!
            const fieldIdx = flatPostingDocField[pairPos + 1]!
            const tf = flatPostingTf[p]!
            const dl = flatFieldLengths[fieldIdx * docCount + docIdx]!
            const invAvgDl = invAvgFieldLengths[fieldIdx]!
            const tfNorm =
              (tf * bm25K1Plus1) / (tf + BM25_K1 * (bm25OneMinusB + BM25_B * dl * invAvgDl))
            const termScore = fieldBoosts[fieldIdx]! * idfWeight * tfNorm

            if (tokenSeenEpoch[docIdx] !== tokEpoch) {
              tokenSeenEpoch[docIdx] = tokEpoch
              tokenScores[docIdx] = termScore
              tokenMatchedDocs[tokenMatchCount] = docIdx
              tokenMatchCount += 1
            } else {
              tokenScores[docIdx] = tokenScores[docIdx]! + termScore
            }
          }
        }

        expansions += 1
        if (expansions >= MAX_PREFIX_EXPANSIONS) break
      }

      if (t === 0) {
        for (let k = 0; k < tokenMatchCount; k += 1) {
          const docIdx = tokenMatchedDocs[k]!
          combinedSeenEpoch[docIdx] = combinedEpoch
          combinedScores[docIdx] = tokenScores[docIdx]!
          activeDocs[k] = docIdx
        }
        activeCount = tokenMatchCount
        if (activeCount === 0 && combineWith === "AND") return []
      } else if (combineWith === "AND") {
        let nextCount = 0
        for (let k = 0; k < activeCount; k += 1) {
          const docIdx = activeDocs[k]!
          if (tokenSeenEpoch[docIdx] === tokEpoch) {
            combinedScores[docIdx] = combinedScores[docIdx]! + tokenScores[docIdx]!
            nextActiveDocs[nextCount] = docIdx
            nextCount += 1
          }
        }
        const swap = activeDocs
        activeDocs = nextActiveDocs
        nextActiveDocs = swap
        activeCount = nextCount
        if (activeCount === 0) return []
      } else {
        for (let k = 0; k < tokenMatchCount; k += 1) {
          const docIdx = tokenMatchedDocs[k]!
          if (combinedSeenEpoch[docIdx] !== combinedEpoch) {
            combinedSeenEpoch[docIdx] = combinedEpoch
            combinedScores[docIdx] = tokenScores[docIdx]!
            activeDocs[activeCount] = docIdx
            activeCount += 1
          } else {
            combinedScores[docIdx] = combinedScores[docIdx]! + tokenScores[docIdx]!
          }
        }
      }
    }

    if (activeCount === 0) return []
    const hits = new Array<{ id: string; score: number }>(activeCount)
    for (let k = 0; k < activeCount; k += 1) {
      const docIdx = activeDocs[k]!
      hits[k] = { id: docIds[docIdx]!, score: combinedScores[docIdx]! }
    }
    hits.sort((a, b) => b.score - a.score || a.id.localeCompare(b.id))
    return hits
  }

  return { search }
}
