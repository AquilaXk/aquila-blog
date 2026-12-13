export const hasUniformFenceMarker = (text, markerChar) => {
  if (!text || text.length < 3 || !markerChar) return false
  const expectedCode = markerChar.charCodeAt(0)
  for (let i = 0; i < text.length; i += 1) {
    if (text.charCodeAt(i) !== expectedCode) return false
  }
  return true
}

/**
 * Parses a CommonMark fenced code block opening delimiter (up to 3 leading spaces).
 */
export const parseCodeFenceOpening = (line) => {
  const raw = String(line || "")
  const end = raw.endsWith("\r") ? raw.length - 1 : raw.length
  let pos = 0
  while (pos < end && pos < 3 && raw.charCodeAt(pos) === 32) pos += 1
  if (pos >= end) return null
  const markerCode = raw.charCodeAt(pos)
  if (markerCode !== 96 && markerCode !== 126) return null
  let length = 0
  while (pos + length < end && raw.charCodeAt(pos + length) === markerCode) length += 1
  if (length < 3) return null
  const info = raw.slice(pos + length, end)
  if (markerCode === 96 && info.includes("`")) return null
  return {
    marker: markerCode === 96 ? "`" : "~",
    markerCode,
    length,
    info,
    infoTrimmed: info.trim(),
  }
}

export const isCodeFenceClosing = (line, activeFence) => {
  if (!activeFence) return false
  const raw = String(line || "")
  const end = raw.endsWith("\r") ? raw.length - 1 : raw.length
  let pos = 0
  while (pos < end && pos < 3 && raw.charCodeAt(pos) === 32) pos += 1
  if (pos >= end) return false
  const expectedCode =
    typeof activeFence.markerCode === "number"
      ? activeFence.markerCode
      : activeFence.marker.charCodeAt(0)
  if (raw.charCodeAt(pos) !== expectedCode) return false
  let length = 0
  while (pos + length < end && raw.charCodeAt(pos + length) === expectedCode) length += 1
  if (length < activeFence.length) return false
  for (let i = pos + length; i < end; i += 1) {
    const c = raw.charCodeAt(i)
    if (c !== 32 && c !== 9) return false
  }
  return true
}

export const stepCodeFenceState = (line, activeFence) => {
  if (!activeFence) {
    const opened = parseCodeFenceOpening(line)
    return opened
      ? { marker: opened.marker, markerCode: opened.markerCode, length: opened.length }
      : null
  }
  return isCodeFenceClosing(line, activeFence) ? null : activeFence
}
