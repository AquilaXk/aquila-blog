// 근거·제약 고정 값: 비신뢰/비정상 마크다운 파일의 Frontmatter 바이트 상한.
export const MAX_FRONTMATTER_BYTES = 256 * 1024
const FRONTMATTER_BLOCK_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*)|$)/

const utf8ByteLength = (str) =>
  typeof Buffer !== "undefined" ? Buffer.byteLength(str, "utf8") : new TextEncoder().encode(str).byteLength

export const parseJsonFrontmatter = (raw) => {
  const text = String(raw || "").replace(/^\uFEFF/, "")
  const match = text.match(FRONTMATTER_BLOCK_RE)
  if (!match) {
    return { data: {}, body: text.trim(), hasFrontmatter: false }
  }
  const rawSlice = match[1]
  if (utf8ByteLength(rawSlice) > MAX_FRONTMATTER_BYTES) {
    throw new Error(`Frontmatter exceeds ${MAX_FRONTMATTER_BYTES} bytes`)
  }
  const rawHeader = rawSlice.trim()
  const parsed = JSON.parse(rawHeader)
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Frontmatter JSON must be a plain object")
  }
  return {
    data: parsed,
    body: (match[2] ?? "").trim(),
    hasFrontmatter: true,
  }
}

export const splitFrontmatter = (raw) => {
  const { data, body } = parseJsonFrontmatter(raw)
  return { data, body }
}

export const serializeJsonFrontmatter = (frontmatter, body) => {
  const cleanBody = String(body || "").trim()
  const jsonBlock = JSON.stringify(frontmatter, null, 2)
  return cleanBody ? `---\n${jsonBlock}\n---\n\n${cleanBody}\n` : `---\n${jsonBlock}\n---\n`
}
