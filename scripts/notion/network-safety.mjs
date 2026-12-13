/**
 * Shared SSRF protection, bounded stream reading, retry with jitter backoff,
 * and bounded concurrency/rate limiting for Notion sync scripts.
 */
import dns from "node:dns/promises"
import {
  ipv4ToNumber,
  isPrivateIpv4Number,
  isPrivateIpv6,
  isPublicExternalHostname,
  parseRetryAfterMs,
} from "../../packages/shared-utils/src/index.mjs"

export { isPublicExternalHostname }

// 근거·제약 고정 값: 비신뢰 외부 다운로드에 대한 리다이렉트·타임아웃·재시도 상한이다.
export const MAX_EXTERNAL_REDIRECTS = 5
export const DEFAULT_FETCH_TIMEOUT_MS = 25_000
export const DEFAULT_RETRY_MAX_ATTEMPTS = 3
export const DEFAULT_RETRY_BASE_DELAY_MS = 500
export const DEFAULT_RETRY_MAX_DELAY_MS = 10_000

const isPrivateIpLiteral = (address) => {
  const trimmed = String(address || "").trim()
  if (trimmed.includes(":")) return isPrivateIpv6(trimmed)
  const v4 = ipv4ToNumber(trimmed)
  return v4 === null ? true : isPrivateIpv4Number(v4)
}

export const assertSafeExternalUrl = async (rawUrl, dnsLookup = dns.lookup, label = "URL") => {
  let parsed
  try {
    parsed = new URL(rawUrl)
  } catch {
    throw new Error(`Invalid ${label}: ${String(rawUrl).slice(0, 120)}`)
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
    throw new Error(`Refused unsupported ${label} protocol: ${parsed.protocol}`)
  }
  if (parsed.username || parsed.password) {
    throw new Error(`Refused credentialed ${label} for host: ${parsed.hostname}`)
  }
  if (!isPublicExternalHostname(parsed.hostname)) {
    throw new Error(`Refused to download ${label} from forbidden host: ${parsed.hostname}`)
  }

  const isIpLiteral =
    parsed.hostname.startsWith("[") ||
    parsed.hostname.includes(":") ||
    ipv4ToNumber(parsed.hostname) !== null

  if (!isIpLiteral && typeof dnsLookup === "function") {
    const records = await dnsLookup(parsed.hostname, { all: true })
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error(`Failed to resolve host: ${parsed.hostname}`)
    }
    for (const record of records) {
      if (isPrivateIpLiteral(record?.address)) {
        throw new Error(`Refused to download ${label} from private resolved IP for host: ${parsed.hostname}`)
      }
    }
  }
  return parsed
}

export const readResponseWithByteCap = async (response, maxBytes, label = "Image") => {
  const contentLength = Number(response.headers.get("content-length") || 0)
  if (Number.isFinite(contentLength) && contentLength > maxBytes) {
    throw new Error(`${label} exceeds byte budget (${contentLength} > ${maxBytes})`)
  }

  if (response.body && typeof response.body.getReader === "function") {
    const reader = response.body.getReader()
    const chunks = []
    let totalBytes = 0
    try {
      while (true) {
        const { done, value } = await reader.read()
        if (done) break
        if (!value || value.byteLength === 0) continue
        totalBytes += value.byteLength
        if (totalBytes > maxBytes) {
          await reader.cancel().catch(() => {})
          throw new Error(`${label} stream exceeds byte budget (${totalBytes} > ${maxBytes})`)
        }
        chunks.push(Buffer.from(value.buffer, value.byteOffset, value.byteLength))
      }
    } finally {
      reader.releaseLock?.()
    }
    if (totalBytes <= 0) {
      throw new Error(`${label} payload size invalid (0)`)
    }
    return Buffer.concat(chunks, totalBytes)
  }

  const arrayBuffer = await response.arrayBuffer()
  if (arrayBuffer.byteLength <= 0 || arrayBuffer.byteLength > maxBytes) {
    throw new Error(`${label} payload size invalid (${arrayBuffer.byteLength})`)
  }
  return Buffer.from(arrayBuffer)
}

const isRetryableHttpStatus = (status) => status === 429 || (status >= 500 && status <= 599)

const computeBackoffDelayMs = (attempt, baseDelayMs, maxDelayMs, retryAfterHeader) => {
  if (baseDelayMs <= 0) return 0
  const retryAfter = parseRetryAfterMs(retryAfterHeader, maxDelayMs)
  if (retryAfter !== null) return retryAfter
  const exp = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt)
  const jitter = Math.floor(Math.random() * Math.max(1, Math.floor(exp * 0.25)))
  return Math.min(maxDelayMs, exp + jitter)
}

const sleep = (ms) => (ms > 0 ? new Promise((resolve) => setTimeout(resolve, ms)) : Promise.resolve())

/**
 * Fetches an external URL with SSRF validation on every redirect hop and
 * exponential jitter backoff on 429 / 5xx responses.
 */
export const fetchExternalWithSafetyAndRetry = async (
  rawUrl,
  {
    fetchImpl = fetch,
    dnsLookup = dns.lookup,
    headers = {},
    timeoutMs = DEFAULT_FETCH_TIMEOUT_MS,
    maxRedirects = MAX_EXTERNAL_REDIRECTS,
    maxRetries = DEFAULT_RETRY_MAX_ATTEMPTS,
    retryBaseDelayMs = DEFAULT_RETRY_BASE_DELAY_MS,
    retryMaxDelayMs = DEFAULT_RETRY_MAX_DELAY_MS,
    label = "image",
  } = {}
) => {
  let lastError = null

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let currentUrl = await assertSafeExternalUrl(rawUrl, dnsLookup, label)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      let response = null
      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        response = await fetchImpl(currentUrl.toString(), {
          signal: controller.signal,
          redirect: "manual",
          headers,
        })
        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location")
          if (!location) {
            throw new Error(`${label} redirect (${response.status}) missing Location header`)
          }
          if (hop === maxRedirects) {
            throw new Error(`${label} exceeded max redirects (${maxRedirects})`)
          }
          const nextUrl = new URL(location, currentUrl)
          currentUrl = await assertSafeExternalUrl(nextUrl.toString(), dnsLookup, label)
          continue
        }
        break
      }

      if (response && isRetryableHttpStatus(response.status) && attempt < maxRetries) {
        const delayMs = computeBackoffDelayMs(
          attempt,
          retryBaseDelayMs,
          retryMaxDelayMs,
          response.headers.get("retry-after")
        )
        await response.body?.cancel?.().catch(() => {})
        await sleep(delayMs)
        continue
      }

      return { response, finalUrl: currentUrl }
    } catch (error) {
      lastError = error
      const message = String(error?.message || "")
      const isSecurityOrPolicyError =
        message.startsWith("Refused ") ||
        message.startsWith("Invalid ") ||
        message.includes("exceeded max redirects") ||
        message.includes("missing Location header")
      if (isSecurityOrPolicyError || attempt >= maxRetries) {
        throw error
      }
      const delayMs = computeBackoffDelayMs(attempt, retryBaseDelayMs, retryMaxDelayMs, null)
      await sleep(delayMs)
    } finally {
      clearTimeout(timer)
    }
  }

  throw lastError || new Error(`${label} fetch failed after retries`)
}

/**
 * Cleanroom bounded concurrency + minimum dispatch interval limiter (default 3 req/s).
 */
export const createConcurrencyLimiter = ({
  concurrency = 3,
  minIntervalMs = 340,
} = {}) => {
  const maxActive = Math.max(1, Math.trunc(concurrency))
  const interval = Math.max(0, Math.trunc(minIntervalMs))
  let active = 0
  let lastDispatchAt = 0
  /** @type {Array<() => void>} */
  const queue = []

  const next = () => {
    while (active < maxActive && queue.length > 0) {
      const task = queue.shift()
      if (task) {
        active += 1
        task()
      }
    }
  }

  /**
   * @template T
   * @param {() => Promise<T>} fn
   * @returns {Promise<T>}
   */
  const run = (fn) =>
    new Promise((resolve, reject) => {
      const execute = async () => {
        try {
          if (interval > 0) {
            const now = Date.now()
            const waitMs = Math.max(0, lastDispatchAt + interval - now)
            lastDispatchAt = now + waitMs
            if (waitMs > 0) await sleep(waitMs)
          }
          const result = await fn()
          resolve(result)
        } catch (error) {
          reject(error)
        } finally {
          active -= 1
          next()
        }
      }

      if (active < maxActive) {
        active += 1
        void execute()
      } else {
        queue.push(() => {
          void execute()
        })
      }
    })

  return { run }
}
