export const ASCII_DIGIT_BIT = 1 << 0
export const ASCII_ALPHA_BIT = 1 << 1
export const ASCII_ALNUM_BIT = ASCII_DIGIT_BIT | ASCII_ALPHA_BIT
export const ASCII_SPACE_BIT = 1 << 2
export const ASCII_PREFIX_BIT = 1 << 3
export const ASCII_HSPACE_BIT = 1 << 4
export const ASCII_QUOTE_BIT = 1 << 5
export const ASCII_FENCE_BIT = 1 << 6
export const ASCII_HEADING_SYNTAX_BIT = 1 << 7
export const ASCII_HTML_ATTR_STOP_BIT = 1 << 8
export const ASCII_HEX_BIT = 1 << 9
export const ASCII_LINE_BREAK_BIT = 1 << 10
export const ASCII_HTML_ESCAPE_BIT = 1 << 11

export const ASCII_CHAR_FLAGS = (() => {
  const table = new Uint16Array(128)
  for (let code = 48; code <= 57; code += 1) {
    table[code] |= ASCII_DIGIT_BIT | ASCII_HEX_BIT
  }
  for (let code = 65; code <= 90; code += 1) table[code] |= ASCII_ALPHA_BIT
  for (let code = 97; code <= 122; code += 1) table[code] |= ASCII_ALPHA_BIT
  for (let code = 65; code <= 70; code += 1) table[code] |= ASCII_HEX_BIT
  for (let code = 97; code <= 102; code += 1) table[code] |= ASCII_HEX_BIT
  for (const code of [9, 10, 11, 12, 13, 32]) {
    table[code] |= ASCII_SPACE_BIT | ASCII_HTML_ATTR_STOP_BIT
  }
  table[9] |= ASCII_HSPACE_BIT
  table[32] |= ASCII_HSPACE_BIT
  table[10] |= ASCII_LINE_BREAK_BIT
  table[13] |= ASCII_LINE_BREAK_BIT
  table[34] |= ASCII_QUOTE_BIT | ASCII_HTML_ESCAPE_BIT
  table[39] |= ASCII_QUOTE_BIT | ASCII_HTML_ESCAPE_BIT
  table[38] |= ASCII_HTML_ESCAPE_BIT
  table[60] |= ASCII_HTML_ESCAPE_BIT
  table[62] |= ASCII_HTML_ESCAPE_BIT
  table[96] |= ASCII_FENCE_BIT
  table[126] |= ASCII_FENCE_BIT
  for (const code of [61, 47, 62]) {
    table[code] |= ASCII_HTML_ATTR_STOP_BIT
  }
  for (const code of [0x21, 0x24, 0x2a, 0x3c, 0x3d, 0x5b, 0x5c, 0x5f, 0x60, 0x7b, 0x7e]) {
    table[code] |= ASCII_HEADING_SYNTAX_BIT
  }
  for (const code of [40, 91, 123, 34, 39, 45, 61, 47, 43, 60, 62, 44, 59, 58, 33, 63, 42, 95, 126, 124]) {
    table[code] |= ASCII_PREFIX_BIT
  }
  return table
})()

export const matchLowerAsciiPrefixAt = (text: string, start: number, lowerLiteral: string): boolean => {
  if (start + lowerLiteral.length > text.length) return false
  for (let i = 0; i < lowerLiteral.length; i += 1) {
    const target = lowerLiteral.charCodeAt(i)
    const ch = text.charCodeAt(start + i)
    if (target >= 97 && target <= 122) {
      if ((ch | 0x20) !== target) return false
    } else if (ch !== target) {
      return false
    }
  }
  return true
}

export const isAsciiDigitCode = (code: number): boolean =>
  (code & ~0x7f) === 0 && (ASCII_CHAR_FLAGS[code]! & ASCII_DIGIT_BIT) !== 0

export const isAsciiHexDigitCode = (code: number): boolean =>
  (code & ~0x7f) === 0 && (ASCII_CHAR_FLAGS[code]! & ASCII_HEX_BIT) !== 0

export const isAsciiAlphaNumericCode = (code: number): boolean =>
  (code & ~0x7f) === 0 && (ASCII_CHAR_FLAGS[code]! & ASCII_ALNUM_BIT) !== 0

export const isAsciiSpaceCode = (code: number): boolean =>
  (code & ~0x7f) === 0 && (ASCII_CHAR_FLAGS[code]! & ASCII_SPACE_BIT) !== 0

export const isAsciiHorizontalSpaceCode = (code: number): boolean =>
  (code & ~0x7f) === 0 && (ASCII_CHAR_FLAGS[code]! & ASCII_HSPACE_BIT) !== 0

export const isAsciiLineBreakCode = (code: number): boolean =>
  (code & ~0x7f) === 0 && (ASCII_CHAR_FLAGS[code]! & ASCII_LINE_BREAK_BIT) !== 0

export const isAsciiMathPrefixCode = (code: number): boolean =>
  (code & ~0x7f) === 0 && (ASCII_CHAR_FLAGS[code]! & ASCII_PREFIX_BIT) !== 0

export const isUnicodeWhitespaceCode = (code: number): boolean =>
  code < 128
    ? (ASCII_CHAR_FLAGS[code]! & ASCII_SPACE_BIT) !== 0
    : code === 0xa0 ||
      code === 0x1680 ||
      (code >= 0x2000 && code <= 0x200a) ||
      code === 0x2028 ||
      code === 0x2029 ||
      code === 0x202f ||
      code === 0x205f ||
      code === 0x3000 ||
      code === 0xfeff

export const isUnicodeWhitespaceAt = (text: string, index: number): boolean => {
  if (index < 0 || index >= text.length) return false
  return isUnicodeWhitespaceCode(text.charCodeAt(index))
}

export const isUnicodeWhitespaceChar = (ch: string | undefined): boolean => {
  if (!ch) return false
  return isUnicodeWhitespaceCode(ch.charCodeAt(0))
}

export const extractAsciiAlphaNumeric = (text: string): string => {
  let out = ""
  for (let i = 0; i < text.length; i += 1) {
    if (isAsciiAlphaNumericCode(text.charCodeAt(i))) out += text[i]!
  }
  return out
}

export const extractAlphaNumericOutsideAngles = (text: string): string => {
  let out = ""
  let inAngle = false
  for (let i = 0; i < text.length; i += 1) {
    const code = text.charCodeAt(i)
    if (code === 60) inAngle = true
    else if (code === 62 || code === 10 || code === 13 || code === 0xe000) inAngle = false
    else if (!inAngle && isAsciiAlphaNumericCode(code)) out += text[i]!
  }
  return out
}
