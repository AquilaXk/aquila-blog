const OPEN_STYLE_TAG = "<style"
const CLOSE_STYLE_TAG = "</style>"

export const stripEmotionStyleTags = (html: string): string => {
  let current = html

  for (;;) {
    const lower = current.toLowerCase()
    let cursor = 0
    let parts: string[] | null = null

    while (cursor < current.length) {
      const start = lower.indexOf(OPEN_STYLE_TAG, cursor)
      if (start === -1) break
      const end = lower.indexOf(CLOSE_STYLE_TAG, start + OPEN_STYLE_TAG.length)
      parts ??= []
      if (start > cursor) {
        parts.push(current.slice(cursor, start))
      }
      if (end === -1) {
        cursor = current.length
        break
      }
      cursor = end + CLOSE_STYLE_TAG.length
    }

    if (!parts) return current
    if (cursor < current.length) {
      parts.push(current.slice(cursor))
    }
    current = parts.join("")
  }
}
