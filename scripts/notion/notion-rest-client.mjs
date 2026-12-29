/**
 * Cleanroom Notion REST API client built on Node 20+ native fetch, FormData, and Blob.
 * Implements the exact subset of Notion API v2025-09-03 endpoints required for syncing
 * blog posts, syncing the dedicated profile page, and seeding snapshot content.
 */

import { parseRetryAfterMs as parseSharedRetryAfterMs } from "../../packages/shared-utils/src/index.mjs"

export const NOTION_API_BASE = "https://api.notion.com/v1"
export const NOTION_API_VERSION = "2025-09-03"

// 근거·제약 고정 값: 비정상 응답/무한 페이지네이션/타임아웃 방어 상한.
const DEFAULT_TIMEOUT_MS = 25_000
const DEFAULT_MAX_RETRIES = 3
const DEFAULT_RETRY_BASE_MS = 350
const DEFAULT_RETRY_MAX_MS = 10_000
const MAX_PAGINATION_ITERATIONS = 500

export const DEFAULT_NOTION_RETRY_OPTIONS = Object.freeze({
  maxRetries: 4,
  initialRetryDelayMs: 1_000,
  maxRetryDelayMs: 30_000,
})

const UUID_DASHED_RE = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/i
const UUID_COMPACT_RE = /[0-9a-f]{32}/i

const formatCompactUuid = (hex) =>
  `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`.toLowerCase()

/**
 * Extracts a canonical hyphenated UUID from a Notion URL or raw identifier.
 *
 * @param {string} raw
 * @returns {string | null}
 */
export const extractNotionId = (raw) => {
  const input = String(raw || "").trim()
  if (!input) return null

  const dashedMatch = input.match(UUID_DASHED_RE)
  if (dashedMatch) {
    return dashedMatch[0].toLowerCase()
  }

  // Strip query/hash before scanning trailing 32-hex compact IDs in Notion URLs.
  const withoutQuery = input.split(/[?#]/, 1)[0]
  const allCompact = withoutQuery.match(/[0-9a-f]{32}/gi)
  if (allCompact && allCompact.length > 0) {
    return formatCompactUuid(allCompact[allCompact.length - 1])
  }

  const fallbackCompact = input.match(UUID_COMPACT_RE)
  return fallbackCompact ? formatCompactUuid(fallbackCompact[0]) : null
}

/**
 * Iterates all pages of a cursor-paginated Notion API endpoint.
 *
 * @template TArgs, TItem
 * @param {(args: TArgs & { start_cursor?: string }) => Promise<{ results?: TItem[], has_more?: boolean, next_cursor?: string | null }>} listFn
 * @param {TArgs} firstPageArgs
 */
export async function* iteratePaginatedAPI(listFn, firstPageArgs) {
  let nextCursor = /** @type {string | undefined} */ (firstPageArgs?.start_cursor)
  for (let page = 0; page < MAX_PAGINATION_ITERATIONS; page += 1) {
    const response = await listFn({
      ...firstPageArgs,
      ...(nextCursor ? { start_cursor: nextCursor } : {}),
    })
    const results = Array.isArray(response?.results) ? response.results : []
    for (const item of results) {
      yield item
    }
    if (!response?.has_more || !response?.next_cursor) {
      return
    }
    nextCursor = response.next_cursor
  }
  throw new NotionRestError(
    `Notion pagination exceeded ${MAX_PAGINATION_ITERATIONS} pages`,
    { code: "pagination_limit_exceeded" }
  )
}

export class NotionRestError extends Error {
  /**
   * @param {string} message
   * @param {{ status?: number, code?: string, body?: unknown }} [details]
   */
  constructor(message, details = {}) {
    super(message)
    this.name = "NotionRestError"
    this.status = details.status ?? 0
    this.code = details.code ?? "notion_rest_error"
    this.body = details.body
  }
}

const sleepMs = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

const parseRetryAfterMs = (headerValue, maxDelayMs = DEFAULT_RETRY_MAX_MS) => {
  const cap = Number.isFinite(maxDelayMs) && maxDelayMs >= 0 ? maxDelayMs : DEFAULT_RETRY_MAX_MS
  return parseSharedRetryAfterMs(headerValue, cap)
}

export const computeNotionRetryBackoffMs = (
  attempt,
  baseDelayMs,
  maxDelayMs,
  randomFn = Math.random
) => {
  if (baseDelayMs <= 0 || maxDelayMs <= 0) return 0
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt)
  const jitterWindow = Math.max(1, Math.floor(exp * 0.25))
  const jitter = Math.floor(Math.max(0, Math.min(0.999999, randomFn())) * jitterWindow)
  return Math.min(maxDelayMs, exp + jitter)
}

/**
 * Creates a minimal Notion REST client matching the method shape used by sync/seed scripts.
 *
 * @param {string} token
 * @param {{
 *   fetchImpl?: typeof fetch,
 *   notionVersion?: string,
 *   baseUrl?: string,
 *   timeoutMs?: number,
 *   limiter?: { run: <T>(fn: () => Promise<T>) => Promise<T> } | null,
 *   randomFn?: () => number,
 *   retry?: { maxRetries?: number, initialRetryDelayMs?: number, maxRetryDelayMs?: number } | false,
 * }} [options]
 */
export const createNotionRestClient = (
  token,
  {
    fetchImpl = fetch,
    notionVersion = NOTION_API_VERSION,
    baseUrl = NOTION_API_BASE,
    timeoutMs = DEFAULT_TIMEOUT_MS,
    limiter = null,
    randomFn = Math.random,
    retry = {
      maxRetries: DEFAULT_MAX_RETRIES,
      initialRetryDelayMs: DEFAULT_RETRY_BASE_MS,
      maxRetryDelayMs: DEFAULT_RETRY_MAX_MS,
    },
  } = {}
) => {
  const normalizedBase = baseUrl.replace(/\/+$/, "")
  const resolveNonNegativeInt = (value, fallback) =>
    typeof value === "number" && Number.isFinite(value) ? Math.max(0, Math.trunc(value)) : fallback

  const maxRetries =
    retry === false ? 0 : resolveNonNegativeInt(retry?.maxRetries, DEFAULT_MAX_RETRIES)
  const maxDelayMs =
    retry === false ? 0 : resolveNonNegativeInt(retry?.maxRetryDelayMs, DEFAULT_RETRY_MAX_MS)
  const baseDelayMs =
    retry === false
      ? 0
      : Math.min(maxDelayMs, resolveNonNegativeInt(retry?.initialRetryDelayMs, DEFAULT_RETRY_BASE_MS))

  const request = async ({ method, pathname, query, body, formData, buildFormData }) => {
    const url = new URL(`${normalizedBase}${pathname}`)
    if (query && typeof query === "object") {
      for (const [key, value] of Object.entries(query)) {
        if (value !== undefined && value !== null && value !== "") {
          url.searchParams.set(key, String(value))
        }
      }
    }

    for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
      /** @type {Record<string, string>} */
      const headers = {
        Authorization: `Bearer ${token}`,
        "Notion-Version": notionVersion,
      }
      /** @type {RequestInit} */
      const init = {
        method,
        headers,
      }
      if (typeof buildFormData === "function") {
        init.body = buildFormData()
      } else if (formData) {
        init.body = formData
      } else if (body !== undefined) {
        headers["Content-Type"] = "application/json"
        init.body = JSON.stringify(body)
      }
      if (Number.isFinite(timeoutMs) && timeoutMs > 0 && typeof AbortSignal?.timeout === "function") {
        init.signal = AbortSignal.timeout(timeoutMs)
      }

      let response
      try {
        // Acquire the rate-limiter slot only for the HTTP round-trip so retry backoff waits outside the slot.
        const dispatch = () => fetchImpl(url.toString(), init)
        response = limiter ? await limiter.run(dispatch) : await dispatch()
      } catch (networkError) {
        if (attempt < maxRetries) {
          const delay = computeNotionRetryBackoffMs(attempt, baseDelayMs, maxDelayMs, randomFn)
          if (delay > 0) await sleepMs(delay)
          continue
        }
        throw networkError
      }

      const rawText = await response.text()
      let parsedBody = null
      if (rawText) {
        try {
          parsedBody = JSON.parse(rawText)
        } catch {
          parsedBody = rawText
        }
      }

      if (response.ok) {
        return parsedBody
      }

      const shouldRetry =
        attempt < maxRetries &&
        (response.status === 429 || (response.status >= 500 && response.status < 600))
      if (shouldRetry) {
        const retryAfterMs = parseRetryAfterMs(response.headers?.get?.("retry-after"), maxDelayMs)
        const delay =
          retryAfterMs ?? computeNotionRetryBackoffMs(attempt, baseDelayMs, maxDelayMs, randomFn)
        if (delay > 0) await sleepMs(delay)
        continue
      }

      const errCode =
        parsedBody && typeof parsedBody === "object" && typeof parsedBody.code === "string"
          ? parsedBody.code
          : `http_${response.status}`
      const errMessage =
        parsedBody && typeof parsedBody === "object" && typeof parsedBody.message === "string"
          ? parsedBody.message
          : `Notion API request failed (${response.status} ${method} ${pathname})`
      throw new NotionRestError(errMessage, {
        status: response.status,
        code: errCode,
        body: parsedBody,
      })
    }
    throw new NotionRestError(`Notion API request exhausted retries (${method} ${pathname})`)
  }

  return {
    databases: {
      retrieve: ({ database_id }) =>
        request({
          method: "GET",
          pathname: `/databases/${encodeURIComponent(database_id)}`,
        }),
    },
    dataSources: {
      retrieve: ({ data_source_id }) =>
        request({
          method: "GET",
          pathname: `/data_sources/${encodeURIComponent(data_source_id)}`,
        }),
      query: ({ data_source_id, ...rest }) =>
        request({
          method: "POST",
          pathname: `/data_sources/${encodeURIComponent(data_source_id)}/query`,
          body: rest,
        }),
    },
    pages: {
      retrieve: ({ page_id }) =>
        request({
          method: "GET",
          pathname: `/pages/${encodeURIComponent(page_id)}`,
        }),
      create: (payload) =>
        request({
          method: "POST",
          pathname: "/pages",
          body: payload,
        }),
    },
    blocks: {
      children: {
        list: ({ block_id, page_size, start_cursor }) =>
          request({
            method: "GET",
            pathname: `/blocks/${encodeURIComponent(block_id)}/children`,
            query: { page_size, start_cursor },
          }),
        append: ({ block_id, children, after }) =>
          request({
            method: "PATCH",
            pathname: `/blocks/${encodeURIComponent(block_id)}/children`,
            body: {
              children,
              ...(after ? { after } : {}),
            },
          }),
      },
    },
    fileUploads: {
      create: (payload) =>
        request({
          method: "POST",
          pathname: "/file_uploads",
          body: payload,
        }),
      send: ({ file_upload_id, file, part_number }) => {
        const blob =
          file?.data instanceof Blob
            ? file.data
            : new Blob([file?.data ?? ""], { type: "application/octet-stream" })
        const filename = file?.filename || "upload.bin"
        return request({
          method: "POST",
          pathname: `/file_uploads/${encodeURIComponent(file_upload_id)}/send`,
          buildFormData: () => {
            const formData = new FormData()
            formData.append("file", blob, filename)
            if (part_number !== undefined && part_number !== null) {
              formData.append("part_number", String(part_number))
            }
            return formData
          },
        })
      },
    },
  }
}
