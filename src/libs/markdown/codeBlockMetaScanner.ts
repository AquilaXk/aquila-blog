import {
  ASCII_CHAR_FLAGS,
  ASCII_DIGIT_BIT,
  ASCII_HSPACE_BIT,
  ASCII_QUOTE_BIT,
} from "./asciiScannerTable"

export const MAX_HIGHLIGHT_LINE = 16_384
export const MAX_HIGHLIGHT_TOTAL_LINES = 2_000
export const MAX_WORD_PATTERNS = 16
export const MAX_WORD_LENGTH = 128
export const MAX_WORD_MATCHES_PER_BLOCK = 256
export const MAX_TITLE_LENGTH = 160

const BITSET_WORDS_COUNT = MAX_HIGHLIGHT_LINE >>> 5 // 512 words for 16,384 1-based lines (0..16383)
const EMPTY_WORDS = new Uint32Array(0)

const popcount32 = (word: number): number => {
  let v = word >>> 0
  v -= (v >>> 1) & 0x55555555
  v = (v & 0x33333333) + ((v >>> 2) & 0x33333333)
  return (((v + (v >>> 4)) & 0x0f0f0f0f) * 0x01010101) >>> 24
}

export class CodeLineBitset {
  private _words: Uint32Array
  private _size = 0
  private readonly _immutable: boolean

  static parse(meta: string): CodeLineBitset {
    return parseCodeLineBitset(meta)
  }

  constructor(words?: Uint32Array, immutable = false) {
    this._immutable = immutable
    this._words = words || EMPTY_WORDS
    if (words && words.length > 0) {
      let total = 0
      for (let i = 0; i < words.length; i += 1) {
        const w = words[i]!
        if (w !== 0) total += popcount32(w)
      }
      this._size = total
    }
  }

  get words(): Uint32Array {
    return this._words
  }

  private ensureCapacity(wordIndex: number): void {
    if (this._immutable) {
      throw new Error("Cannot mutate immutable empty CodeLineBitset")
    }
    if (wordIndex < this._words.length) return
    const nextLength = Math.min(
      BITSET_WORDS_COUNT,
      Math.max(wordIndex + 1, this._words.length > 0 ? this._words.length << 1 : 4)
    )
    const grown = new Uint32Array(nextLength)
    if (this._words.length > 0) {
      grown.set(this._words)
    }
    this._words = grown
  }

  has(line: number): boolean {
    if (!Number.isInteger(line) || line < 1 || line > MAX_HIGHLIGHT_LINE) return false
    const bitIndex = line - 1
    const wordIndex = bitIndex >>> 5
    if (wordIndex >= this._words.length) return false
    const bitMask = 1 << (bitIndex & 31)
    return (this._words[wordIndex]! & bitMask) !== 0
  }

  hasLine(line: number): boolean {
    return this.has(line)
  }

  add(line: number): void {
    if (!Number.isInteger(line) || line < 1 || line > MAX_HIGHLIGHT_LINE) return
    const bitIndex = line - 1
    const wordIndex = bitIndex >>> 5
    this.ensureCapacity(wordIndex)
    const bitMask = 1 << (bitIndex & 31)
    const prev = this._words[wordIndex]!
    if ((prev & bitMask) === 0) {
      this._words[wordIndex] = prev | bitMask
      this._size += 1
    }
  }

  addRange(start: number, end: number): void {
    if (!Number.isInteger(start) || !Number.isInteger(end)) return
    const safeStart = Math.max(1, Math.min(start, end))
    const safeEnd = Math.min(MAX_HIGHLIGHT_LINE, Math.max(start, end))
    if (safeStart > safeEnd) return

    const startBit = safeStart - 1
    const endBit = safeEnd - 1
    const startWord = startBit >>> 5
    const endWord = endBit >>> 5
    this.ensureCapacity(endWord)

    const startMask = (0xffffffff << (startBit & 31)) >>> 0
    const endMask = 0xffffffff >>> (31 - (endBit & 31))

    if (startWord === endWord) {
      const mask = (startMask & endMask) >>> 0
      const prev = this._words[startWord]!
      const next = (prev | mask) >>> 0
      if (next !== prev) {
        this._size += popcount32(next ^ prev)
        this._words[startWord] = next
      }
      return
    }

    const firstPrev = this._words[startWord]!
    const firstNext = (firstPrev | startMask) >>> 0
    if (firstNext !== firstPrev) {
      this._size += popcount32(firstNext ^ firstPrev)
      this._words[startWord] = firstNext
    }

    for (let wordIdx = startWord + 1; wordIdx < endWord; wordIdx += 1) {
      const prev = this._words[wordIdx]!
      if (prev !== 0xffffffff) {
        this._size += 32 - popcount32(prev)
        this._words[wordIdx] = 0xffffffff
      }
    }

    const lastPrev = this._words[endWord]!
    const lastNext = (lastPrev | endMask) >>> 0
    if (lastNext !== lastPrev) {
      this._size += popcount32(lastNext ^ lastPrev)
      this._words[endWord] = lastNext
    }
  }

  toSet(): Set<number> {
    const set = new Set<number>()
    if (this._size === 0) return set
    for (let wordIdx = 0; wordIdx < this._words.length; wordIdx += 1) {
      let word = this._words[wordIdx]!
      if (word === 0) continue
      const baseLine = (wordIdx << 5) + 1
      while (word !== 0) {
        const tz = 31 - Math.clz32(word & -word)
        set.add(baseLine + tz)
        word &= word - 1
      }
    }
    return set
  }

  get size(): number {
    return this._size
  }
}

export const EMPTY_CODE_LINE_BITSET = new CodeLineBitset(EMPTY_WORDS, true)

/**
 * 단일 패스 ASCII 코드포인트 연산({1,3-5})으로 줄 비트셋 파싱 (최대 2,000줄 상한)
 */
export const parseCodeLineBitset = (meta: string): CodeLineBitset => {
  if (!meta) return EMPTY_CODE_LINE_BITSET

  let startIndex = 0
  let endIndex = meta.length

  const braceStart = meta.indexOf("{")
  if (braceStart !== -1) {
    const braceEnd = meta.indexOf("}", braceStart)
    if (braceEnd !== -1) {
      startIndex = braceStart + 1
      endIndex = braceEnd
    }
  }

  let bitset: CodeLineBitset | null = null
  let currentNum = 0
  let rangeStart = 0
  let hasNum = false

  for (let i = startIndex; i <= endIndex; i += 1) {
    if (bitset && bitset.size >= MAX_HIGHLIGHT_TOTAL_LINES) break

    const code = i < endIndex ? meta.charCodeAt(i) : 44 // simulate comma at end
    const asciiFlags = code < 128 ? ASCII_CHAR_FLAGS[code]! : 0
    if ((asciiFlags & ASCII_DIGIT_BIT) !== 0) {
      currentNum = currentNum * 10 + (code - 48)
      hasNum = true
    } else if (code === 45) {
      if (hasNum) {
        rangeStart = currentNum
        currentNum = 0
        hasNum = false
      }
    } else if (code === 44 || code === 125 || (asciiFlags & ASCII_HSPACE_BIT) !== 0) {
      if (hasNum) {
        if (rangeStart > 0) {
          const low = Math.max(1, Math.min(rangeStart, currentNum))
          const high = Math.min(MAX_HIGHLIGHT_LINE, Math.max(rangeStart, currentNum))
          const budget = MAX_HIGHLIGHT_TOTAL_LINES - (bitset ? bitset.size : 0)
          const cappedEnd = Math.min(high, low + budget - 1)
          if (cappedEnd >= low) {
            bitset ??= new CodeLineBitset()
            bitset.addRange(low, cappedEnd)
          }
          rangeStart = 0
        } else if (currentNum >= 1 && currentNum <= MAX_HIGHLIGHT_LINE) {
          bitset ??= new CodeLineBitset()
          bitset.add(currentNum)
        }
        currentNum = 0
        hasNum = false
      } else if (code === 44 || code === 125) {
        rangeStart = 0
      }
    }
  }

  return bitset && bitset.size > 0 ? bitset : EMPTY_CODE_LINE_BITSET
}

export const parseHighlightedLineNumbers = (meta: string): Set<number> => {
  return parseCodeLineBitset(meta).toSet()
}

/**
 * 대괄호 [filename.ts] 및 title="...", filename="..." 메타 파싱
 */
export const extractCodeBlockTitle = (meta: string): string => {
  if (!meta) return ""

  // 1. [filename.ts] 대괄호 구문 스캔 (인용부호 바깥)
  let inQuotes = 0 // 0: none, 34: ", 39: '
  for (let i = 0; i < meta.length; i += 1) {
    const ch = meta.charCodeAt(i)
    if (ch === 92) {
      i += 1
      continue
    }
    if (inQuotes === 0) {
      if (ch < 128 && (ASCII_CHAR_FLAGS[ch]! & ASCII_QUOTE_BIT) !== 0) {
        inQuotes = ch
      } else if (ch === 91) {
        const closeIdx = meta.indexOf("]", i + 1)
        if (closeIdx > i + 1 && closeIdx - i - 1 <= MAX_TITLE_LENGTH) {
          const title = meta.slice(i + 1, closeIdx).trim()
          if (title) return title
        }
      }
    } else if (ch === inQuotes) {
      inQuotes = 0
    }
  }

  // 2. title="..." 또는 filename="..."
  const titleMatch = /(?:^|\s)(?:title|filename)=(?:"([^"]+)"|'([^']+)'|([^\s]+))/i.exec(meta)
  if (titleMatch) {
    const raw = titleMatch[1] || titleMatch[2] || titleMatch[3] || ""
    const trimmed = raw.trim().replace(/^["']|["']$/g, "")
    if (trimmed.length > MAX_TITLE_LENGTH) {
      return trimmed.slice(0, MAX_TITLE_LENGTH)
    }
    return trimmed
  }

  return ""
}

/**
 * Shiki /pattern/ 인라인 단어 하이라이트 토큰 추출
 * 인용부호("")나 대괄호([]) 내부의 슬래시는 무시
 */
export const extractWordHighlightPatterns = (meta: string): string[] => {
  if (!meta || !meta.includes("/")) return []

  const words: string[] = []
  let inQuotes = 0
  let inBrackets = false
  let i = 0

  while (i < meta.length && words.length < MAX_WORD_PATTERNS) {
    const ch = meta.charCodeAt(i)
    if (ch === 92) {
      i += 2
      continue
    }

    if (inQuotes === 0 && !inBrackets) {
      if (ch < 128 && (ASCII_CHAR_FLAGS[ch]! & ASCII_QUOTE_BIT) !== 0) {
        inQuotes = ch
      } else if (ch === 91) {
        inBrackets = true
      } else if (ch === 47) {
        const prevChar = i > 0 ? meta.charCodeAt(i - 1) : 32
        const prevFlags = prevChar < 128 ? ASCII_CHAR_FLAGS[prevChar]! : 0
        if ((prevFlags & ASCII_HSPACE_BIT) !== 0 || prevChar === 125 || prevChar === 93 || i === 0) {
          let endSlash = -1
          for (let j = i + 1; j < meta.length; j += 1) {
            const innerCode = meta.charCodeAt(j)
            if (innerCode === 92) {
              j += 1
              continue
            }
            if (innerCode === 47) {
              endSlash = j
              break
            }
          }
          if (endSlash > i + 1) {
            const rawWord = meta.slice(i + 1, endSlash).trim()
            if (rawWord && rawWord.length <= MAX_WORD_LENGTH) {
              words.push(rawWord)
            }
            i = endSlash + 1
            continue
          }
        }
      }
    } else if (inBrackets && ch === 93) {
      inBrackets = false
    } else if (inQuotes !== 0 && ch === inQuotes) {
      inQuotes = 0
    }

    i += 1
  }

  return words
}
