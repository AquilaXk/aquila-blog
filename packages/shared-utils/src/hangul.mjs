const HANGUL_SYLLABLE_START = 0xac00
const HANGUL_SYLLABLE_SPAN = 0xd7a3 - 0xac00
const CHOSEONG_INTERVAL = 588 // 21 * 28
const JUNGSEONG_INTERVAL = 28

const CHOSEONG_CODES = /*#__PURE__*/ new Uint16Array([
  0x3131, 0x3132, 0x3134, 0x3137, 0x3138, 0x3139, 0x3141, 0x3142, 0x3143, 0x3145,
  0x3146, 0x3147, 0x3148, 0x3149, 0x314a, 0x314b, 0x314c, 0x314d, 0x314e,
])

const JUNGSEONG_CODES = /*#__PURE__*/ new Uint16Array([
  0x314f, 0x3150, 0x3151, 0x3152, 0x3153, 0x3154, 0x3155, 0x3156, 0x3157, 0x3158,
  0x3159, 0x315a, 0x315b, 0x315c, 0x315d, 0x315e, 0x315f, 0x3160, 0x3161, 0x3162,
  0x3163,
])

const JONGSEONG_CODES = /*#__PURE__*/ new Uint16Array([
  0, 0x3131, 0x3132, 0x3133, 0x3134, 0x3135, 0x3136, 0x3137, 0x3139, 0x313a,
  0x313b, 0x313c, 0x313d, 0x313e, 0x313f, 0x3140, 0x3141, 0x3142, 0x3144, 0x3145,
  0x3146, 0x3147, 0x3148, 0x314a, 0x314b, 0x314c, 0x314d, 0x314e,
])

const isCompatConsonantCode = (code) => ((code - 0x3131) >>> 0) <= 0x1d
const isCompatJamoCode = (code) => ((code - 0x3131) >>> 0) <= 0x32
const isLeadingJamoCode = (code) => ((code - 0x1100) >>> 0) <= 0x12
const isVowelJamoCode = (code) => ((code - 0x1161) >>> 0) <= 0x14
const isTrailingJamoCode = (code) => ((code - 0x11a8) >>> 0) <= 0x1a
const isHangulSyllableCode = (code) => ((code - HANGUL_SYLLABLE_START) >>> 0) <= HANGUL_SYLLABLE_SPAN
const isHangulJamoOrSyllableCode = (code) =>
  isHangulSyllableCode(code) ||
  isCompatJamoCode(code) ||
  isLeadingJamoCode(code) ||
  isVowelJamoCode(code) ||
  isTrailingJamoCode(code) ||
  code === 0x111a ||
  code === 0x1121

const mapConjoiningJamoCodeToCompatCode = (code) => {
  if (isLeadingJamoCode(code)) return CHOSEONG_CODES[code - 0x1100] ?? 0
  if (isVowelJamoCode(code)) return JUNGSEONG_CODES[code - 0x1161] ?? 0
  if (isTrailingJamoCode(code)) return JONGSEONG_CODES[code - 0x11a7] ?? 0
  if (code === 0x111a) return 0x3140
  if (code === 0x1121) return 0x3144
  return 0
}

// 임의·조정 가능 값: JS 엔진 함수 인자 스택 상한을 넘지 않는 안전한 청크 크기.
const DECODE_CHUNK_SIZE = 4096

const decodeUint16Codes = (codes, length) => {
  if (length <= 0) return ""
  if (length <= DECODE_CHUNK_SIZE) {
    const view = length === codes.length ? codes : codes.subarray(0, length)
    return String.fromCharCode.apply(null, view)
  }
  const chunks = []
  for (let start = 0; start < length; start += DECODE_CHUNK_SIZE) {
    const end = Math.min(length, start + DECODE_CHUNK_SIZE)
    chunks.push(String.fromCharCode.apply(null, codes.subarray(start, end)))
  }
  return chunks.join("")
}

const isConsonantJamoCode = (code) =>
  isCompatConsonantCode(code) ||
  isLeadingJamoCode(code) ||
  isTrailingJamoCode(code) ||
  code === 0x111a ||
  code === 0x1121

// Fast-path scan: detects whether every code unit is guaranteed already-NFC with no conjoining Jamo
// (ASCII < 0x80, precomposed Hangul syllables AC00..D7A3, or compatibility Jamo 3131..3163).
// Returns first Hangul syllable index, -1 if safe & no syllables, or -2 if ICU NFC normalization is needed.
const scanNfcSafeHangul = (str) => {
  const len = str.length
  let firstSyllable = -1
  for (let i = 0; i < len; i += 1) {
    const code = str.charCodeAt(i)
    if (code < 0x80) continue
    if (isHangulSyllableCode(code)) {
      if (firstSyllable < 0) firstSyllable = i
      continue
    }
    if (isCompatJamoCode(code)) continue
    return -2
  }
  return firstSyllable
}

export const normalizeHangulJamoToCompat = (input) => {
  if (!input) return ""
  const len = input.length
  let firstMappedIdx = -1
  for (let i = 0; i < len; i += 1) {
    const code = input.charCodeAt(i)
    if (((code - 0x1100) >>> 0) <= 0xff && mapConjoiningJamoCodeToCompatCode(code) !== 0) {
      firstMappedIdx = i
      break
    }
  }
  if (firstMappedIdx < 0) return input

  const codes = new Uint16Array(len)
  for (let i = 0; i < firstMappedIdx; i += 1) codes[i] = input.charCodeAt(i)
  for (let i = firstMappedIdx; i < len; i += 1) {
    const code = input.charCodeAt(i)
    const mapped = ((code - 0x1100) >>> 0) <= 0xff ? mapConjoiningJamoCodeToCompatCode(code) : 0
    codes[i] = mapped !== 0 ? mapped : code
  }
  return decodeUint16Codes(codes, len)
}

export const extractHangulChoseong = (input) => {
  if (!input) return ""
  const str = String(input)
  const fastScan = scanNfcSafeHangul(str)
  let normalized
  let firstSyllable
  if (fastScan === -1) {
    return str
  }
  if (fastScan >= 0) {
    normalized = str
    firstSyllable = fastScan
  } else {
    normalized = normalizeHangulJamoToCompat(str.normalize("NFC"))
    firstSyllable = -1
    for (let i = 0; i < normalized.length; i += 1) {
      if (isHangulSyllableCode(normalized.charCodeAt(i))) {
        firstSyllable = i
        break
      }
    }
    if (firstSyllable < 0) return normalized
  }

  const len = normalized.length
  const codes = new Uint16Array(len)
  for (let i = 0; i < firstSyllable; i += 1) codes[i] = normalized.charCodeAt(i)
  for (let i = firstSyllable; i < len; i += 1) {
    const code = normalized.charCodeAt(i)
    const offset = (code - HANGUL_SYLLABLE_START) >>> 0
    codes[i] =
      offset <= HANGUL_SYLLABLE_SPAN ? CHOSEONG_CODES[(offset / CHOSEONG_INTERVAL) | 0] : code
  }
  return decodeUint16Codes(codes, len)
}

export const decomposeHangulJamo = (input) => {
  if (!input) return ""
  const str = String(input)
  const fastScan = scanNfcSafeHangul(str)
  let normalized
  let firstSyllable
  let inlineAsciiLower = false
  if (fastScan === -1) {
    for (let i = 0; i < str.length; i += 1) {
      const code = str.charCodeAt(i)
      if (code >= 65 && code <= 90) return str.toLowerCase()
    }
    return str
  }
  if (fastScan >= 0) {
    normalized = str
    firstSyllable = fastScan
    inlineAsciiLower = true
  } else {
    normalized = normalizeHangulJamoToCompat(str.normalize("NFC").toLowerCase())
    firstSyllable = -1
    for (let i = 0; i < normalized.length; i += 1) {
      if (isHangulSyllableCode(normalized.charCodeAt(i))) {
        firstSyllable = i
        break
      }
    }
    if (firstSyllable < 0) return normalized
  }

  const len = normalized.length
  const codes = new Uint16Array(len * 3)
  let writeIdx = 0
  for (let i = 0; i < firstSyllable; i += 1) {
    const code = normalized.charCodeAt(i)
    codes[writeIdx] = inlineAsciiLower && code >= 65 && code <= 90 ? code + 32 : code
    writeIdx += 1
  }
  for (let i = firstSyllable; i < len; i += 1) {
    const code = normalized.charCodeAt(i)
    const offset = (code - HANGUL_SYLLABLE_START) >>> 0
    if (offset <= HANGUL_SYLLABLE_SPAN) {
      const choIdx = (offset / CHOSEONG_INTERVAL) | 0
      const rem = offset - choIdx * CHOSEONG_INTERVAL
      const jungIdx = (rem / JUNGSEONG_INTERVAL) | 0
      const jongIdx = rem - jungIdx * JUNGSEONG_INTERVAL
      codes[writeIdx] = CHOSEONG_CODES[choIdx]
      codes[writeIdx + 1] = JUNGSEONG_CODES[jungIdx]
      writeIdx += 2
      const jongCode = JONGSEONG_CODES[jongIdx]
      if (jongCode !== 0) {
        codes[writeIdx] = jongCode
        writeIdx += 1
      }
    } else {
      codes[writeIdx] = inlineAsciiLower && code >= 65 && code <= 90 ? code + 32 : code
      writeIdx += 1
    }
  }
  return decodeUint16Codes(codes, writeIdx)
}

export const isChoseongOnlyToken = (token) => {
  if (!token) return false
  const len = token.length
  for (let i = 0; i < len; i += 1) {
    if (!isConsonantJamoCode(token.charCodeAt(i))) return false
  }
  return len > 0
}

export const hasHangulJamoToken = (token) => {
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i)
    if (
      isCompatJamoCode(code) ||
      isLeadingJamoCode(code) ||
      isVowelJamoCode(code) ||
      isTrailingJamoCode(code) ||
      code === 0x111a ||
      code === 0x1121
    ) {
      return true
    }
  }
  return false
}

export const hasAnyHangul = (text) => {
  for (let i = 0; i < text.length; i += 1) {
    if (isHangulJamoOrSyllableCode(text.charCodeAt(i))) return true
  }
  return false
}

export const matchesHangulAwareToken = (
  haystackLower,
  haystackChoseong,
  token,
  tokenIsChoseong,
  tokenHasJamo,
  tokenJamo,
  haystackJamo
) => {
  if (!haystackLower || !token) return false
  if (haystackLower.includes(token)) return true
  const compatToken = normalizeHangulJamoToCompat(token)
  if (tokenIsChoseong && haystackChoseong.includes(compatToken)) return true
  if (tokenHasJamo && tokenJamo) {
    const resolvedJamo = haystackJamo ?? decomposeHangulJamo(haystackLower)
    if (resolvedJamo.includes(tokenJamo)) return true
  }
  return false
}

export const findHangulAwareMatchIndex = (bodyLower, bodyChoseong, token) => {
  const exactIdx = bodyLower.indexOf(token)
  if (exactIdx >= 0) return exactIdx
  if (bodyChoseong && isChoseongOnlyToken(token)) {
    return bodyChoseong.indexOf(normalizeHangulJamoToCompat(token))
  }
  return -1
}
