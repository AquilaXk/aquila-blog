/**
 * Shared SSRF protection, bounded stream reading, retry with jitter backoff,
 * and bounded concurrency/rate limiting for Notion sync scripts.
 *
 * References:
 * - NotionX/react-notion-x (MIT, packages/notion-client/src/retry.ts)
 * - sindresorhus/p-limit (MIT)
 */
import dns from "node:dns/promises"

// 근거·제약 고정 값: 비신뢰 외부 다운로드에 대한 리다이렉트·타임아웃·재시도 상한이다.
export const MAX_EXTERNAL_REDIRECTS = 5
export const DEFAULT_FETCH_TIMEOUT_MS = 25_000
export const DEFAULT_RETRY_MAX_ATTEMPTS = 3
export const DEFAULT_RETRY_BASE_DELAY_MS = 500
export const DEFAULT_RETRY_MAX_DELAY_MS = 10_000

// 근거·제약 고정 값: RFC 1918/6598/3927/5737/1112 비공개·예약 IPv4 대역(32비트 무부호 정수 범위).
const IPV4_PRIVATE_RANGES = [
  [0x00000000, 0x00ffffff], // 0.0.0.0/8
  [0x0a000000, 0x0affffff], // 10.0.0.0/8
  [0x64400000, 0x647fffff], // 100.64.0.0/10 (CGNAT)
  [0x7f000000, 0x7fffffff], // 127.0.0.0/8 (Loopback)
  [0xa9fe0000, 0xa9feffff], // 169.254.0.0/16 (Link-local / metadata)
  [0xac100000, 0xac1fffff], // 172.16.0.0/12
  [0xc0000000, 0xc00000ff], // 192.0.0.0/24
  [0xc0000200, 0xc00002ff], // 192.0.2.0/24
  [0xc0a80000, 0xc0a8ffff], // 192.168.0.0/16
  [0xc6120000, 0xc613ffff], // 198.18.0.0/15
  [0xc6336400, 0xc63364ff], // 198.51.100.0/24
  [0xcb007100, 0xcb0071ff], // 203.0.113.0/24
  [0xe0000000, 0xffffffff], // 224.0.0.0/4 Multicast & 240.0.0.0/4 Reserved
]

const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/

const ipv4ToNumber = (ip) => {
  const parts = String(ip || "").trim().split(".")
  if (parts.length !== 4) return null
  let result = 0
  for (let i = 0; i < 4; i += 1) {
    const part = parts[i]
    if (!/^\d{1,3}$/.test(part)) return null
    if (part.length > 1 && part.charCodeAt(0) === 48) return null
    const octet = Number.parseInt(part, 10)
    if (octet < 0 || octet > 255) return null
    result = ((result << 8) | octet) >>> 0
  }
  return result
}

const isPrivateIpv4Number = (numericIp) => {
  const unsigned = numericIp >>> 0
  for (let i = 0; i < IPV4_PRIVATE_RANGES.length; i += 1) {
    const [start, end] = IPV4_PRIVATE_RANGES[i]
    if (unsigned >= start && unsigned <= end) return true
  }
  return false
}

const parseIpv6Words = (rawIp) => {
  let normalized = String(rawIp || "").trim().toLowerCase()
  if (normalized.startsWith("[") && normalized.endsWith("]")) {
    normalized = normalized.slice(1, -1)
  }
  const zoneIndex = normalized.indexOf("%")
  if (zoneIndex >= 0) normalized = normalized.slice(0, zoneIndex)
  if (!normalized || normalized.length > 64) return null

  const words = new Uint16Array(8)
  const doubleColonIndex = normalized.indexOf("::")
  if (doubleColonIndex >= 0 && normalized.indexOf("::", doubleColonIndex + 2) >= 0) {
    return null
  }

  const hasCompression = doubleColonIndex >= 0
  const leftRaw = hasCompression ? normalized.slice(0, doubleColonIndex) : normalized
  const rightRaw = hasCompression ? normalized.slice(doubleColonIndex + 2) : ""

  const parseSegmentList = (segmentText) => {
    if (!segmentText) return []
    const tokens = segmentText.split(":")
    const parsed = []
    for (let i = 0; i < tokens.length; i += 1) {
      const token = tokens[i]
      if (!token) return null
      if (token.includes(".")) {
        if (i !== tokens.length - 1) return null
        const v4 = ipv4ToNumber(token)
        if (v4 === null) return null
        parsed.push((v4 >>> 16) & 0xffff, v4 & 0xffff)
      } else {
        if (!HEX_GROUP_RE.test(token)) return null
        parsed.push(Number.parseInt(token, 16) & 0xffff)
      }
    }
    return parsed
  }

  const leftWords = parseSegmentList(leftRaw)
  if (leftWords === null) return null
  if (!hasCompression) {
    if (leftWords.length !== 8) return null
    for (let i = 0; i < 8; i += 1) words[i] = leftWords[i]
    return words
  }

  const rightWords = parseSegmentList(rightRaw)
  if (rightWords === null) return null
  if (leftWords.length + rightWords.length > 7) return null

  for (let i = 0; i < leftWords.length; i += 1) words[i] = leftWords[i]
  const rightStart = 8 - rightWords.length
  for (let i = 0; i < rightWords.length; i += 1) words[rightStart + i] = rightWords[i]
  return words
}

const isPrivateIpv6 = (ip) => {
  const w = parseIpv6Words(ip)
  if (!w) return true

  const topSixZero = w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0
  if (topSixZero) {
    if (w[6] === 0 && (w[7] === 0 || w[7] === 1)) return true
    return isPrivateIpv4Number(((w[6] << 16) | w[7]) >>> 0)
  }
  if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0xffff) {
    return isPrivateIpv4Number(((w[6] << 16) | w[7]) >>> 0)
  }
  if (w[0] === 0 && w[1] === 0 && w[2] === 0 && w[3] === 0 && w[4] === 0xffff && w[5] === 0) {
    return isPrivateIpv4Number(((w[6] << 16) | w[7]) >>> 0)
  }
  if (w[0] === 0x0064 && w[1] === 0xff9b) {
    if (w[2] === 0x0001) return true
    if (w[2] === 0 && w[3] === 0 && w[4] === 0 && w[5] === 0) return true
  }
  if (w[0] === 0x0100 && w[1] === 0 && w[2] === 0 && w[3] === 0) return true
  if (w[0] === 0x2001 && (w[1] === 0x0000 || w[1] === 0x0db8)) return true
  if (w[0] === 0x2002) return true
  if ((w[0] & 0xfe00) === 0xfc00) return true
  if ((w[0] & 0xffc0) === 0xfe80) return true
  if ((w[0] & 0xffc0) === 0xfec0) return true
  if ((w[0] & 0xff00) === 0xff00) return true
  return false
}

export const isPublicExternalHostname = (rawHostname) => {
  const trimmed = String(rawHostname || "").trim().toLowerCase()
  if (!trimmed || trimmed.includes("..") || trimmed.endsWith("..")) return false
  const host = trimmed.replace(/\.$/, "")
  if (!host || host.includes("%")) return false

  if (
    host === "localhost" ||
    host === "invalid" ||
    host.endsWith(".localhost") ||
    host.endsWith(".local") ||
    host.endsWith(".internal") ||
    host.endsWith(".localdomain") ||
    host.endsWith(".arpa") ||
    host.endsWith(".invalid")
  ) {
    return false
  }

  if (host.startsWith("[") || host.includes(":")) {
    return !isPrivateIpv6(host)
  }

  const ipv4Number = ipv4ToNumber(host)
  if (ipv4Number !== null) {
    return !isPrivateIpv4Number(ipv4Number)
  }

  if (!host.includes(".")) return false
  if (/^\d+$/.test(host) || /^0x[0-9a-f]+$/i.test(host)) return false
  const lastLabel = host.slice(host.lastIndexOf(".") + 1)
  if (/^\d+$/.test(lastLabel) || /^0x[0-9a-f]+$/i.test(lastLabel)) return false

  return true
}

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

const parseRetryAfterMs = (headerValue, maxDelayMs) => {
  if (!headerValue) return null
  const seconds = Number(headerValue)
  if (Number.isFinite(seconds) && seconds >= 0) {
    return Math.min(maxDelayMs, Math.round(seconds * 1000))
  }
  const dateMs = Date.parse(headerValue)
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now()
    if (delta > 0) return Math.min(maxDelayMs, delta)
  }
  return null
}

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
 * Reference: sindresorhus/p-limit (MIT).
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
      if (task) task()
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
        active += 1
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
        void execute()
      } else {
        queue.push(() => {
          void execute()
        })
      }
    })

  return { run }
}
