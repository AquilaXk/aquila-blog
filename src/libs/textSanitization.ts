const isDisallowedControlCode = (code: number, preserveNewlines: boolean): boolean => {
  if (code === 0x7f || (code >= 0x80 && code <= 0x9f)) return true
  if (code >= 0x20) return false
  if (preserveNewlines && (code === 0x09 || code === 0x0a || code === 0x0d)) return false
  return true
}

export const stripControlChars = (
  value = "",
  { preserveNewlines = true }: { preserveNewlines?: boolean } = {}
): string => {
  if (!value) return ""
  let clean: string | null = null
  for (let i = 0; i < value.length; i += 1) {
    const code = value.charCodeAt(i)
    if (code >= 0xd800 && code <= 0xdbff) {
      if (i + 1 < value.length) {
        const next = value.charCodeAt(i + 1)
        if (next >= 0xdc00 && next <= 0xdfff) {
          if (clean !== null) clean += value[i] + value[i + 1]
          i += 1
          continue
        }
      }
      if (clean === null) clean = value.slice(0, i)
      continue
    }
    if (code >= 0xdc00 && code <= 0xdfff) {
      if (clean === null) clean = value.slice(0, i)
      continue
    }
    if (!preserveNewlines && (code === 0x09 || code === 0x0a || code === 0x0d)) {
      if (clean === null) clean = value.slice(0, i)
      clean += " "
      continue
    }
    if (!isDisallowedControlCode(code, preserveNewlines)) {
      if (clean !== null) clean += value[i]
      continue
    }
    if (clean === null) clean = value.slice(0, i)
  }
  return clean ?? value
}

export const normalizeSingleLineText = (value = ""): string => {
  const sanitized = stripControlChars(value, { preserveNewlines: false })
  let out = ""
  let pendingSpace = false
  for (let i = 0; i < sanitized.length; i += 1) {
    const ch = sanitized[i]!
    if (ch === " ") {
      if (out.length > 0) pendingSpace = true
      continue
    }
    if (pendingSpace) {
      out += " "
      pendingSpace = false
    }
    out += ch
  }
  return out
}

export const escapeMarkdownLinkText = (value = ""): string => {
  const singleLine = normalizeSingleLineText(value)
  if (!singleLine) return ""
  let out = ""
  for (let i = 0; i < singleLine.length; i += 1) {
    const ch = singleLine[i]!
    if (ch === "\\" || ch === "[" || ch === "]" || ch === "<" || ch === ">") {
      out += `\\${ch}`
    } else {
      out += ch
    }
  }
  return out
}
