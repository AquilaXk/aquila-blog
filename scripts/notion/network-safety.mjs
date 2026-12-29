/**
 * Shared SSRF protection with DNS-pinning against rebinding TOCTOU, bounded stream reading,
 * retry with jitter backoff, and bounded concurrency/rate limiting for Notion sync scripts.
 */
import dns from "node:dns/promises"
import http from "node:http"
import https from "node:https"
import net from "node:net"
import { Readable } from "node:stream"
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

const NULL_BODY_STATUSES = new Set([101, 103, 204, 205, 304])

/** @type {Promise<any> | null} */
let cachedUndiciAgentPromise = null

const loadOptionalUndiciAgent = () => {
  if (!cachedUndiciAgentPromise) {
    cachedUndiciAgentPromise = import("undici")
      .then((mod) => (typeof mod?.Agent === "function" ? mod.Agent : null))
      .catch(() => null)
  }
  return cachedUndiciAgentPromise
}

const stripIpv6Brackets = (host) =>
  host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host

const isPrivateIpLiteral = (address) => {
  const trimmed = stripIpv6Brackets(String(address || "").trim())
  if (trimmed.includes(":")) return isPrivateIpv6(trimmed)
  const v4 = ipv4ToNumber(trimmed)
  return v4 === null ? true : isPrivateIpv4Number(v4)
}

const inferAddressFamily = (address, explicitFamily) => {
  if (explicitFamily === 4 || explicitFamily === 6) return explicitFamily
  const ipVersion = net.isIP(stripIpv6Brackets(String(address || "").trim()))
  return ipVersion === 6 ? 6 : 4
}

/**
 * Validates an external URL against SSRF rules and returns both the parsed URL
 * and the verified DNS records (or literal IP record) for connection-time IP pinning.
 */
export const resolveAndValidateExternalUrl = async (
  rawUrl,
  dnsLookup = dns.lookup,
  label = "URL"
) => {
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

  const unbracketedHost = stripIpv6Brackets(parsed.hostname)
  const isIpLiteral =
    parsed.hostname.startsWith("[") ||
    parsed.hostname.includes(":") ||
    ipv4ToNumber(parsed.hostname) !== null

  /** @type {Array<{ address: string, family: 4 | 6 }>} */
  const resolvedRecords = []

  if (isIpLiteral) {
    resolvedRecords.push({
      address: unbracketedHost,
      family: inferAddressFamily(unbracketedHost),
    })
  } else if (typeof dnsLookup === "function") {
    const records = await dnsLookup(parsed.hostname, { all: true })
    if (!Array.isArray(records) || records.length === 0) {
      throw new Error(`Failed to resolve host: ${parsed.hostname}`)
    }
    for (const record of records) {
      if (isPrivateIpLiteral(record?.address)) {
        throw new Error(`Refused to download ${label} from private resolved IP for host: ${parsed.hostname}`)
      }
      const address = stripIpv6Brackets(String(record.address).trim())
      resolvedRecords.push({
        address,
        family: inferAddressFamily(address, record.family),
      })
    }
  }

  return { url: parsed, resolvedRecords }
}

export const assertSafeExternalUrl = async (rawUrl, dnsLookup = dns.lookup, label = "URL") => {
  const { url } = await resolveAndValidateExternalUrl(rawUrl, dnsLookup, label)
  return url
}

/**
 * Builds a Node `net.connect` / undici `connect.lookup` callback pinned strictly
 * to the IP addresses already validated for `expectedHostname`.
 *
 * @param {string} expectedHostname
 * @param {Array<{ address: string, family: 4 | 6 }>} records
 */
export const createPinnedDnsLookup = (expectedHostname, records) => {
  const normalizedExpected = stripIpv6Brackets(String(expectedHostname || "")).toLowerCase()
  const pinned = Array.isArray(records)
    ? records.map((record) => ({
        address: stripIpv6Brackets(String(record.address || "").trim()),
        family: inferAddressFamily(record.address, record.family),
      }))
    : []

  return (hostname, options, callback) => {
    const cb = typeof options === "function" ? options : callback
    const opts = typeof options === "function" ? {} : (options || {})
    const normalizedRequested = stripIpv6Brackets(String(hostname || "")).toLowerCase()

    if (!normalizedExpected || normalizedRequested !== normalizedExpected) {
      cb(new Error(`Refused unexpected DNS lookup host: ${hostname} (expected ${expectedHostname})`))
      return
    }
    if (pinned.length === 0) {
      cb(new Error(`Refused DNS lookup with no pinned addresses for host: ${expectedHostname}`))
      return
    }

    const requestedFamily = opts?.family === 4 || opts?.family === 6 ? opts.family : 0
    const matching = requestedFamily
      ? pinned.filter((entry) => entry.family === requestedFamily)
      : pinned
    const candidates = matching.length > 0 ? matching : pinned

    if (opts?.all) {
      cb(
        null,
        candidates.map((entry) => ({ address: entry.address, family: entry.family }))
      )
      return
    }

    cb(null, candidates[0].address, candidates[0].family)
  }
}

/**
 * Safe fallback HTTP/HTTPS transport built on Node core modules when `undici` is not
 * installed directly. Pins DNS resolution via `lookup`, preserves TLS SNI for domain hosts,
 * never auto-follows redirects, and returns a standard Web `Response`.
 *
 * @param {URL} parsedUrl
 * @param {{
 *   lookup: (hostname: string, options: any, cb: any) => void,
 *   headers?: Record<string, string>,
 *   signal?: AbortSignal,
 * }} options
 * @returns {Promise<Response>}
 */
export const fetchWithPinnedNodeHttp = (parsedUrl, { lookup, headers = {}, signal } = {}) =>
  new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason instanceof Error ? signal.reason : new Error("The operation was aborted"))
      return
    }

    const isHttps = parsedUrl.protocol === "https:"
    const transport = isHttps ? https : http
    const unbracketedHost = stripIpv6Brackets(parsedUrl.hostname)
    const isIpHost = net.isIP(unbracketedHost) !== 0
    const port = parsedUrl.port ? Number(parsedUrl.port) : isHttps ? 443 : 80

    /** @type {https.RequestOptions} */
    const requestOptions = {
      protocol: parsedUrl.protocol,
      hostname: unbracketedHost,
      port,
      path: `${parsedUrl.pathname}${parsedUrl.search}`,
      method: "GET",
      headers: {
        Host: parsedUrl.host,
        ...headers,
      },
      lookup,
      signal,
      ...(isHttps && !isIpHost ? { servername: unbracketedHost } : {}),
    }

    const req = transport.request(requestOptions, (res) => {
      const status = typeof res.statusCode === "number" ? res.statusCode : 500
      const responseHeaders = new Headers()
      for (const [key, rawVal] of Object.entries(res.headers)) {
        if (rawVal === undefined) continue
        if (Array.isArray(rawVal)) {
          for (const item of rawVal) responseHeaders.append(key, item)
        } else {
          responseHeaders.set(key, String(rawVal))
        }
      }

      if (NULL_BODY_STATUSES.has(status)) {
        res.resume()
        resolve(new Response(null, { status, statusText: res.statusMessage || "", headers: responseHeaders }))
        return
      }

      const webStream = Readable.toWeb(res)
      resolve(
        new Response(/** @type {any} */ (webStream), {
          status,
          statusText: res.statusMessage || "",
          headers: responseHeaders,
        })
      )
    })

    req.on("error", reject)
    req.end()
  })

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
 * Fetches an external URL with SSRF validation and DNS IP pinning on every redirect hop
 * and exponential jitter backoff on 429 / 5xx responses.
 */
export const fetchExternalWithSafetyAndRetry = async (
  rawUrl,
  {
    fetchImpl = fetch,
    dnsLookup = dns.lookup,
    undiciAgentCtor = undefined,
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
  const usePinnedTransport = fetchImpl === fetch || typeof undiciAgentCtor === "function"

  const dispatchHop = async (targetUrl, resolvedRecords, signal) => {
    if (!usePinnedTransport || resolvedRecords.length === 0) {
      const response = await fetchImpl(targetUrl.toString(), {
        signal,
        redirect: "manual",
        headers,
      })
      return { response, closeDispatcher: null }
    }

    const pinnedLookup = createPinnedDnsLookup(targetUrl.hostname, resolvedRecords)
    const AgentCtor =
      undiciAgentCtor !== undefined ? undiciAgentCtor : await loadOptionalUndiciAgent()

    if (typeof AgentCtor === "function") {
      const dispatcher = new AgentCtor({
        connect: { lookup: pinnedLookup },
        keepAliveTimeout: 1_000,
        keepAliveMaxTimeout: 1_000,
      })
      const closeDispatcher = () => {
        if (typeof dispatcher?.close === "function") {
          void Promise.resolve(dispatcher.close()).catch(() => {})
        }
      }
      try {
        const response = await fetchImpl(targetUrl.toString(), {
          signal,
          redirect: "manual",
          headers,
          /** @type {any} */
          dispatcher,
        })
        return { response, closeDispatcher }
      } catch (error) {
        closeDispatcher()
        throw error
      }
    }

    // Explicit safe fallback when undici Agent is unavailable: pin DNS directly in Node core http/https.
    const response = await fetchWithPinnedNodeHttp(targetUrl, {
      lookup: pinnedLookup,
      headers,
      signal,
    })
    return { response, closeDispatcher: null }
  }

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    let resolved = await resolveAndValidateExternalUrl(rawUrl, dnsLookup, label)
    const controller = new AbortController()
    const timer = setTimeout(() => controller.abort(), timeoutMs)
    try {
      let response = null
      let closeDispatcher = null
      for (let hop = 0; hop <= maxRedirects; hop += 1) {
        const result = await dispatchHop(resolved.url, resolved.resolvedRecords, controller.signal)
        response = result.response
        closeDispatcher = result.closeDispatcher

        if (response.status >= 300 && response.status < 400) {
          const location = response.headers.get("location")
          await response.body?.cancel?.().catch(() => {})
          closeDispatcher?.()
          closeDispatcher = null
          if (!location) {
            throw new Error(`${label} redirect (${response.status}) missing Location header`)
          }
          if (hop === maxRedirects) {
            throw new Error(`${label} exceeded max redirects (${maxRedirects})`)
          }
          const nextUrl = new URL(location, resolved.url)
          resolved = await resolveAndValidateExternalUrl(nextUrl.toString(), dnsLookup, label)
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
        closeDispatcher?.()
        await sleep(delayMs)
        continue
      }

      if (closeDispatcher) {
        // Schedule graceful close so undici waits for the active response stream to drain.
        closeDispatcher()
      }

      return { response, finalUrl: resolved.url }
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
