const FIRST_OCTET_PUBLIC = 0
const FIRST_OCTET_PRIVATE = 1
const FIRST_OCTET_CHECK = 2

const IPV4_FIRST_OCTET_LUT = /*#__PURE__*/ (() => {
  const lut = new Uint8Array(256)
  lut[0] = FIRST_OCTET_PRIVATE
  lut[10] = FIRST_OCTET_PRIVATE
  lut[127] = FIRST_OCTET_PRIVATE
  for (let i = 224; i <= 255; i += 1) {
    lut[i] = FIRST_OCTET_PRIVATE
  }
  lut[100] = FIRST_OCTET_CHECK
  lut[169] = FIRST_OCTET_CHECK
  lut[172] = FIRST_OCTET_CHECK
  lut[192] = FIRST_OCTET_CHECK
  lut[198] = FIRST_OCTET_CHECK
  lut[203] = FIRST_OCTET_CHECK
  return lut
})()

const HEX_GROUP_RE = /^[0-9a-f]{1,4}$/

const isAsciiTrimWhitespace = (code) => code === 32 || (code >= 9 && code <= 13)

export const ipv4ToNumber = (rawIp) => {
  const ip = String(rawIp || "")
  const len = ip.length
  let start = 0
  let end = len
  while (start < end && isAsciiTrimWhitespace(ip.charCodeAt(start))) start += 1
  while (end > start && isAsciiTrimWhitespace(ip.charCodeAt(end - 1))) end -= 1
  const trimmedLen = end - start
  if (trimmedLen < 7 || trimmedLen > 15) return null

  let result = 0
  let octet = 0
  let digits = 0
  let dotCount = 0
  let leadingZero = false

  for (let i = start; i < end; i += 1) {
    const code = ip.charCodeAt(i)
    if (code === 46) {
      if (digits === 0 || dotCount === 3) return null
      result = ((result << 8) | octet) >>> 0
      octet = 0
      digits = 0
      leadingZero = false
      dotCount += 1
      continue
    }
    const digit = (code - 48) >>> 0
    if (digit > 9) return null
    if (digits === 0) {
      leadingZero = digit === 0
    } else if (leadingZero || digits === 3) {
      return null
    }
    octet = octet * 10 + digit
    if (octet > 255) return null
    digits += 1
  }

  if (dotCount !== 3 || digits === 0) return null
  return ((result << 8) | octet) >>> 0
}

export const isPrivateIpv4Number = (numericIp) => {
  const unsigned = numericIp >>> 0
  const firstOctet = unsigned >>> 24
  const bucket = IPV4_FIRST_OCTET_LUT[firstOctet]
  if (bucket === FIRST_OCTET_PUBLIC) return false
  if (bucket === FIRST_OCTET_PRIVATE) return true

  switch (firstOctet) {
    case 100:
      return ((unsigned & 0xffc00000) >>> 0) === 0x64400000
    case 169:
      return (unsigned >>> 16) === 0xa9fe
    case 172:
      return ((unsigned & 0xfff00000) >>> 0) === 0xac100000
    case 192: {
      const top24 = unsigned >>> 8
      return top24 === 0xc00000 || top24 === 0xc00002 || (unsigned >>> 16) === 0xc0a8
    }
    case 198:
      return ((unsigned & 0xfffe0000) >>> 0) === 0xc6120000 || (unsigned >>> 8) === 0xc63364
    case 203:
      return (unsigned >>> 8) === 0xcb0071
    default:
      return false
  }
}

export const isPrivateIpv4 = (ip) => {
  const numericIp = ipv4ToNumber(ip)
  if (numericIp === null) return true
  return isPrivateIpv4Number(numericIp)
}

export const parseIpv6Words = (rawIp) => {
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

export const isPrivateIpv6Words = (w) => {
  if (w.length !== 8) return true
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

export const isPrivateIpv6 = (ip) => {
  const words = parseIpv6Words(ip)
  if (!words) return true
  return isPrivateIpv6Words(words)
}

export const isPublicExternalHostname = (rawHostname) => {
  const trimmed = String(rawHostname || "").trim().toLowerCase()
  if (!trimmed || trimmed.includes("..")) return false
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

export const parseRetryAfterMs = (headerValue, maxDelayMs) => {
  if (!headerValue) return null
  const trimmed = String(headerValue).trim()
  if (!trimmed) return null
  const seconds = Number(trimmed)
  if (Number.isFinite(seconds) && seconds >= 0) {
    const ms = Math.round(seconds * 1000)
    return typeof maxDelayMs === "number" ? Math.min(maxDelayMs, ms) : ms
  }
  const dateMs = Date.parse(trimmed)
  if (Number.isFinite(dateMs)) {
    const delta = dateMs - Date.now()
    if (delta > 0) return typeof maxDelayMs === "number" ? Math.min(maxDelayMs, delta) : delta
  }
  return null
}
