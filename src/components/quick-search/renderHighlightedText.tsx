import React from "react"
import { splitHighlightSegments } from "./quickSearchHighlight"

export const renderHighlightedText = (
  text: string,
  queryOrTokens: string | readonly string[] | undefined,
  keyPrefix = "hl"
): React.ReactNode => {
  if (!text || !queryOrTokens) return text
  if (typeof queryOrTokens === "string") {
    if (!queryOrTokens.trim()) return text
  } else if (queryOrTokens.length === 0) {
    return text
  }

  const segments = splitHighlightSegments(text, queryOrTokens)
  if (segments.length === 1 && !segments[0]!.highlighted) return text

  return segments.map((segment, index) =>
    segment.highlighted ? (
      <mark key={`${keyPrefix}-m-${index}`}>{segment.text}</mark>
    ) : (
      <React.Fragment key={`${keyPrefix}-t-${index}`}>{segment.text}</React.Fragment>
    )
  )
}
