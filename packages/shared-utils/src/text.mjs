export const toSafeInt = (value, fallback) => {
  if (typeof value === "number" && Number.isFinite(value)) {
    return Math.trunc(value)
  }
  return fallback
}

export const compareCodeUnits = (a, b) => (a < b ? -1 : a > b ? 1 : 0)

export const KO_COLLATOR = /*#__PURE__*/ new Intl.Collator("ko")

export const toStableTimestamp = (value) => {
  if (typeof value !== "string" || !value.trim()) return 0
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : 0
}

// 128-byte ASCII escape mask: bit 0 = HTML/XML specials (& < > " '), bit 1 = XML illegal control chars
const ESCAPE_FLAG_HTML = 1
const ESCAPE_FLAG_CTRL = 2

const ESCAPE_CHAR_FLAGS = /*#__PURE__*/ (() => {
  const lut = new Uint8Array(128)
  lut[34] = ESCAPE_FLAG_HTML // "
  lut[38] = ESCAPE_FLAG_HTML // &
  lut[39] = ESCAPE_FLAG_HTML // '
  lut[60] = ESCAPE_FLAG_HTML // <
  lut[62] = ESCAPE_FLAG_HTML // >
  for (let c = 0; c <= 8; c += 1) lut[c] = ESCAPE_FLAG_CTRL
  lut[11] = ESCAPE_FLAG_CTRL
  lut[12] = ESCAPE_FLAG_CTRL
  for (let c = 14; c <= 31; c += 1) lut[c] = ESCAPE_FLAG_CTRL
  lut[127] = ESCAPE_FLAG_CTRL
  return lut
})()

const escapeMarkupSinglePass = (raw, stripControl, aposEntity) => {
  const str = String(raw ?? "")
  const len = str.length
  const mask = stripControl ? ESCAPE_FLAG_HTML | ESCAPE_FLAG_CTRL : ESCAPE_FLAG_HTML

  let firstHit = -1
  for (let i = 0; i < len; i += 1) {
    const code = str.charCodeAt(i)
    if (code < 128 && (ESCAPE_CHAR_FLAGS[code] & mask) !== 0) {
      firstHit = i
      break
    }
  }
  if (firstHit < 0) return str

  let out = firstHit > 0 ? str.slice(0, firstHit) : ""
  let copyFrom = firstHit
  for (let i = firstHit; i < len; i += 1) {
    const code = str.charCodeAt(i)
    if (code >= 128) continue
    const flags = ESCAPE_CHAR_FLAGS[code]
    if ((flags & mask) === 0) continue
    if (i > copyFrom) out += str.slice(copyFrom, i)
    if ((flags & ESCAPE_FLAG_HTML) !== 0) {
      if (code === 38) out += "&amp;"
      else if (code === 60) out += "&lt;"
      else if (code === 62) out += "&gt;"
      else if (code === 34) out += "&quot;"
      else out += aposEntity
    }
    copyFrom = i + 1
  }
  return copyFrom < len ? out + str.slice(copyFrom) : out
}

export const escapeHtmlText = (raw) => escapeMarkupSinglePass(raw, false, "&#39;")

export const escapeHtmlAttr = (raw) => {
  const escaped = escapeMarkupSinglePass(raw, false, "&#39;")
  return escaped.includes("\n") ? escaped.replaceAll("\n", "&#10;") : escaped
}

export const escapeXmlText = (raw) => escapeMarkupSinglePass(raw, true, "&apos;")

export const escapeSvgText = (raw) => escapeMarkupSinglePass(raw, true, "&#39;")
