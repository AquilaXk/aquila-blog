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

const decodeUint16Codes = (codes, length) => {
  const CHUNK_SIZE = 4096
  if (length <= CHUNK_SIZE) {
    let out = ""
    for (let i = 0; i < length; i += 1) {
      out += String.fromCharCode(codes[i])
    }
    return out
  }
  const chunks = []
  for (let start = 0; start < length; start += CHUNK_SIZE) {
    const end = Math.min(length, start + CHUNK_SIZE)
    chunks.push(String.fromCharCode(...codes.subarray(start, end)))
  }
  return chunks.join("")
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
  const normalized = normalizeHangulJamoToCompat(String(input).normalize("NFC"))
  const len = normalized.length
  let firstSyllable = -1
  for (let i = 0; i < len; i += 1) {
    if (isHangulSyllableCode(normalized.charCodeAt(i))) {
      firstSyllable = i
      break
    }
  }
  if (firstSyllable < 0) return normalized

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
  const normalized = normalizeHangulJamoToCompat(String(input).normalize("NFC").toLowerCase())
  const len = normalized.length
  let firstSyllable = -1
  for (let i = 0; i < len; i += 1) {
    if (isHangulSyllableCode(normalized.charCodeAt(i))) {
      firstSyllable = i
      break
    }
  }
  if (firstSyllable < 0) return normalized

  const codes = new Uint16Array(len * 3)
  let writeIdx = 0
  for (let i = 0; i < firstSyllable; i += 1) {
    codes[writeIdx] = normalized.charCodeAt(i)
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
      codes[writeIdx] = code
      writeIdx += 1
    }
  }
  return decodeUint16Codes(codes, writeIdx)
}

export const isChoseongOnlyToken = (token) => {
  if (!token) return false
  const compat = normalizeHangulJamoToCompat(token)
  let hasConsonant = false
  for (let i = 0; i < compat.length; i += 1) {
    if (isCompatConsonantCode(compat.charCodeAt(i))) {
      hasConsonant = true
      continue
    }
    return false
  }
  return hasConsonant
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
