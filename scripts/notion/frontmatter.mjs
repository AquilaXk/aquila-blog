/**
 * Cleanroom JSON frontmatter parser and serializer (`---\\n{...}\\n---\\n\\nbody`).
 */

// 근거·제약 고정 값: 비신뢰/비정상 마크다운 파일의 Frontmatter 바이트 상한.
const MAX_FRONTMATTER_BYTES = 256 * 1024
const FRONTMATTER_BLOCK_RE = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n([\s\S]*)|$)/

/**
 * Parses a Markdown file with a JSON frontmatter block delimited by `---`.
 *
 * @param {string} raw
 * @returns {{ data: Record<string, any>, body: string, hasFrontmatter: boolean }}
 */
export const parseJsonFrontmatter = (raw) => {
  const text = String(raw || "").replace(/^\uFEFF/, "")
  const match = text.match(FRONTMATTER_BLOCK_RE)
  if (!match) {
    return { data: {}, body: text.trim(), hasFrontmatter: false }
  }
  const rawSlice = match[1]
  if (Buffer.byteLength(rawSlice, "utf8") > MAX_FRONTMATTER_BYTES) {
    throw new Error(`Frontmatter exceeds ${MAX_FRONTMATTER_BYTES} bytes`)
  }
  const rawHeader = rawSlice.trim()
  const parsed = JSON.parse(rawHeader)
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
    throw new Error("Frontmatter JSON must be a plain object")
  }
  return {
    data: /** @type {Record<string, any>} */ (parsed),
    body: (match[2] ?? "").trim(),
    hasFrontmatter: true,
  }
}

/**
 * Serializes a frontmatter object and markdown body with JSON frontmatter.
 *
 * @param {Record<string, any>} frontmatter
 * @param {string} body
 * @returns {string}
 */
export const serializeJsonFrontmatter = (frontmatter, body) => {
  const cleanBody = String(body || "").trim()
  const jsonBlock = JSON.stringify(frontmatter, null, 2)
  return cleanBody ? `---\n${jsonBlock}\n---\n\n${cleanBody}\n` : `---\n${jsonBlock}\n---\n`
}
