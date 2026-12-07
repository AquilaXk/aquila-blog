/**
 * Cleanroom Korean Hangul choseong (initial consonant) and jamo decomposition helpers
 * for static client search.
 *
 * Reference: toss/es-hangul (MIT, src/core/getChoseong/getChoseong.ts)
 */

const HANGUL_SYLLABLE_START = 0xac00
const HANGUL_SYLLABLE_END = 0xd7a3
const CHOSEONG_INTERVAL = 588 // 21 * 28
const JUNGSEONG_INTERVAL = 28

const CHOSEONG_TABLE = [
  "ㄱ", "ㄲ", "ㄴ", "ㄷ", "ㄸ", "ㄹ", "ㅁ", "ㅂ", "ㅃ", "ㅅ",
  "ㅆ", "ㅇ", "ㅈ", "ㅉ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
] as const

const JUNGSEONG_TABLE = [
  "ㅏ", "ㅐ", "ㅑ", "ㅒ", "ㅓ", "ㅔ", "ㅕ", "ㅖ", "ㅗ", "ㅘ",
  "ㅙ", "ㅚ", "ㅛ", "ㅜ", "ㅝ", "ㅞ", "ㅟ", "ㅠ", "ㅡ", "ㅢ", "ㅣ",
] as const

const JONGSEONG_TABLE = [
  "", "ㄱ", "ㄲ", "ㄳ", "ㄴ", "ㄵ", "ㄶ", "ㄷ", "ㄹ", "ㄺ",
  "ㄻ", "ㄼ", "ㄽ", "ㄾ", "ㄿ", "ㅀ", "ㅁ", "ㅂ", "ㅄ", "ㅅ",
  "ㅆ", "ㅇ", "ㅈ", "ㅊ", "ㅋ", "ㅌ", "ㅍ", "ㅎ",
] as const

const isCompatConsonantCode = (code: number): boolean => code >= 0x3131 && code <= 0x314e
const isLeadingJamoCode = (code: number): boolean => code >= 0x1100 && code <= 0x1112
const isVowelJamoCode = (code: number): boolean => code >= 0x1161 && code <= 0x1175
const isTrailingJamoCode = (code: number): boolean => code >= 0x11a8 && code <= 0x11c2
const isHangulSyllableCode = (code: number): boolean =>
  code >= HANGUL_SYLLABLE_START && code <= HANGUL_SYLLABLE_END
const isHangulJamoOrSyllableCode = (code: number): boolean =>
  isHangulSyllableCode(code) ||
  (code >= 0x3131 && code <= 0x3163) ||
  isLeadingJamoCode(code) ||
  isVowelJamoCode(code) ||
  isTrailingJamoCode(code) ||
  code === 0x111a ||
  code === 0x1121

const mapConjoiningJamoCodeToCompat = (code: number): string | null => {
  if (isLeadingJamoCode(code)) {
    return CHOSEONG_TABLE[code - 0x1100] ?? null
  }
  if (isVowelJamoCode(code)) {
    return JUNGSEONG_TABLE[code - 0x1161] ?? null
  }
  if (isTrailingJamoCode(code)) {
    return JONGSEONG_TABLE[code - 0x11a7] || null
  }
  // NFKC maps compatibility clusters U+3140 (ㅀ) and U+3144 (ㅄ) to archaic leading jamo.
  if (code === 0x111a) return "ㅀ"
  if (code === 0x1121) return "ㅄ"
  return null
}

/**
 * Normalizes conjoining Hangul Jamo (U+1100..U+11FF) back to Hangul Compatibility
 * Jamo (U+3131..U+3163) so choseong/jamo queries stay identical before and after NFKC.
 */
export const normalizeHangulJamoToCompat = (input: string): string => {
  if (!input) return ""
  let out: string | null = null
  let sliceStart = 0
  for (let i = 0; i < input.length; i += 1) {
    const mapped = mapConjoiningJamoCodeToCompat(input.charCodeAt(i))
    if (mapped === null) continue
    if (out === null) {
      out = input.slice(0, i) + mapped
    } else {
      out += input.slice(sliceStart, i) + mapped
    }
    sliceStart = i + 1
  }
  if (out === null) return input
  return sliceStart < input.length ? out + input.slice(sliceStart) : out
}

/**
 * Extracts Hangul initial consonants (choseong) while keeping exact 1:1 character
 * offset alignment with the input string (every syllable maps to 1 choseong char).
 */
export const extractHangulChoseong = (input: string): string => {
  if (!input) return ""
  const normalized = normalizeHangulJamoToCompat(input.normalize("NFC"))
  let out = ""
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i)
    if (isHangulSyllableCode(code)) {
      const choIdx = Math.floor((code - HANGUL_SYLLABLE_START) / CHOSEONG_INTERVAL)
      out += CHOSEONG_TABLE[choIdx] ?? normalized[i]
    } else {
      out += normalized[i]
    }
  }
  return out
}

/**
 * Decomposes Hangul syllables into compatibility jamo sequences so partial-syllable
 * prefix queries (e.g. "부하 테ㅅ" matching "부하 테스트") match accurately.
 */
export const decomposeHangulJamo = (input: string): string => {
  if (!input) return ""
  const normalized = normalizeHangulJamoToCompat(input.normalize("NFC").toLowerCase())
  let out = ""
  for (let i = 0; i < normalized.length; i += 1) {
    const code = normalized.charCodeAt(i)
    if (isHangulSyllableCode(code)) {
      const offset = code - HANGUL_SYLLABLE_START
      const choIdx = Math.floor(offset / CHOSEONG_INTERVAL)
      const jungIdx = Math.floor((offset % CHOSEONG_INTERVAL) / JUNGSEONG_INTERVAL)
      const jongIdx = offset % JUNGSEONG_INTERVAL
      out += CHOSEONG_TABLE[choIdx]! + JUNGSEONG_TABLE[jungIdx]! + JONGSEONG_TABLE[jongIdx]!
    } else {
      out += normalized[i]
    }
  }
  return out
}

export const isChoseongOnlyToken = (token: string): boolean => {
  if (!token) return false
  const compat = normalizeHangulJamoToCompat(token)
  let hasConsonant = false
  for (let i = 0; i < compat.length; i += 1) {
    const code = compat.charCodeAt(i)
    if (isCompatConsonantCode(code)) {
      hasConsonant = true
      continue
    }
    return false
  }
  return hasConsonant
}

export const hasHangulJamoToken = (token: string): boolean => {
  for (let i = 0; i < token.length; i += 1) {
    const code = token.charCodeAt(i)
    if (
      (code >= 0x3131 && code <= 0x3163) ||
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

export const hasAnyHangul = (text: string): boolean => {
  for (let i = 0; i < text.length; i += 1) {
    if (isHangulJamoOrSyllableCode(text.charCodeAt(i))) return true
  }
  return false
}

/**
 * Checks whether `haystack` matches `token` via exact substring, choseong sequence,
 * or partial jamo decomposition.
 */
export const matchesHangulAwareToken = (
  haystackLower: string,
  haystackChoseong: string,
  token: string,
  tokenIsChoseong: boolean,
  tokenHasJamo: boolean,
  tokenJamo: string
): boolean => {
  if (!haystackLower || !token) return false
  if (haystackLower.includes(token)) return true
  const compatToken = normalizeHangulJamoToCompat(token)
  if (tokenIsChoseong && haystackChoseong.includes(compatToken)) return true
  if (tokenHasJamo && tokenJamo && decomposeHangulJamo(haystackLower).includes(tokenJamo)) {
    return true
  }
  return false
}

/**
 * Finds the best character offset in `bodyText` for a token, supporting both exact
 * lowercase match and 1:1 offset-aligned choseong match.
 */
export const findHangulAwareMatchIndex = (
  bodyLower: string,
  bodyChoseong: string | null,
  token: string
): number => {
  const exactIdx = bodyLower.indexOf(token)
  if (exactIdx >= 0) return exactIdx
  if (bodyChoseong && isChoseongOnlyToken(token)) {
    return bodyChoseong.indexOf(normalizeHangulJamoToCompat(token))
  }
  return -1
}
