import {
  safeStorageGetItem,
  safeStorageRemoveItem,
  safeStorageSetItem,
} from "src/libs/storage/safeStorage"

export const QUICK_SEARCH_RECENT_STORAGE_KEY = "aq-quick-search-recent-v1"
// 임의·조정 가능 값: 빠른 검색 최근 검색어 보존 최대 건수 및 항목당 최대 길이.
export const QUICK_SEARCH_RECENT_MAX_ITEMS = 5
const QUICK_SEARCH_RECENT_MAX_CHARS = 80

const normalizeRecentEntry = (raw: unknown): string => {
  if (typeof raw !== "string") return ""
  const trimmed = raw.trim().replace(/\s+/g, " ")
  if (!trimmed) return ""
  return trimmed.length > QUICK_SEARCH_RECENT_MAX_CHARS
    ? trimmed.slice(0, QUICK_SEARCH_RECENT_MAX_CHARS)
    : trimmed
}

const dedupeRecentList = (entries: readonly unknown[]): string[] => {
  const seen = new Set<string>()
  const out: string[] = []
  for (const item of entries) {
    const normalized = normalizeRecentEntry(item)
    if (!normalized) continue
    const key = normalized.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    out.push(normalized)
    if (out.length >= QUICK_SEARCH_RECENT_MAX_ITEMS) break
  }
  return out
}

export const readRecentQuickSearches = (): string[] => {
  const raw = safeStorageGetItem("local", QUICK_SEARCH_RECENT_STORAGE_KEY)
  if (!raw) return []
  try {
    const parsed: unknown = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return dedupeRecentList(parsed)
  } catch {
    return []
  }
}

export const saveRecentQuickSearch = (query: string): string[] => {
  const normalized = normalizeRecentEntry(query)
  const existing = readRecentQuickSearches()
  if (!normalized) return existing
  const next = dedupeRecentList([normalized, ...existing])
  safeStorageSetItem("local", QUICK_SEARCH_RECENT_STORAGE_KEY, JSON.stringify(next))
  return next
}

export const removeRecentQuickSearch = (query: string): string[] => {
  const target = normalizeRecentEntry(query).toLowerCase()
  const existing = readRecentQuickSearches()
  if (!target) return existing
  const next = existing.filter((item) => item.toLowerCase() !== target)
  if (next.length === 0) {
    safeStorageRemoveItem("local", QUICK_SEARCH_RECENT_STORAGE_KEY)
  } else {
    safeStorageSetItem("local", QUICK_SEARCH_RECENT_STORAGE_KEY, JSON.stringify(next))
  }
  return next
}

export const clearRecentQuickSearches = (): string[] => {
  safeStorageRemoveItem("local", QUICK_SEARCH_RECENT_STORAGE_KEY)
  return []
}
