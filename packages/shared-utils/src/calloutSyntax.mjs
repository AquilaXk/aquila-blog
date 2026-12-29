import { stepCodeFenceState } from "./codeFence.mjs"

export const NOTION_EXPLICIT_QUOTE_MARKER = "<!-- aq-quote -->"

export const CALLOUT_TOKEN_TO_KIND = {
  TIP: "tip",
  HINT: "tip",
  SUCCESS: "success",
  CHECK: "success",
  DONE: "success",
  INFO: "info",
  NOTE: "info",
  QUESTION: "question",
  HELP: "question",
  FAQ: "question",
  TODO: "question",
  WARNING: "warning",
  ATTENTION: "warning",
  MISSING: "warning",
  CAUTION: "danger",
  DANGER: "danger",
  ERROR: "danger",
  BUG: "danger",
  FAILURE: "danger",
  FAIL: "danger",
  OUTLINE: "outline",
  QUOTE: "quote",
  CITE: "quote",
  EXAMPLE: "example",
  SUMMARY: "summary",
  IMPORTANT: "important",
  ABSTRACT: "summary",
  TLDR: "summary",
}

export const CALLOUT_EMOJI_TO_KIND = {
  "💡": "tip",
  "✨": "tip",
  "ℹ️": "info",
  "ℹ": "info",
  "⚠️": "warning",
  "⚠": "warning",
  "❗": "warning",
  "🚨": "danger",
  "⛔": "danger",
  "📋": "outline",
  "📝": "outline",
  "📌": "outline",
  "🗒️": "outline",
  "🗒": "outline",
  "✅": "example",
  "✔️": "example",
  "✔": "example",
  "☑️": "example",
  "☑": "example",
  "📚": "summary",
  "🧾": "summary",
}

export const CALLOUT_KIND_TO_NOTION = {
  tip: { emoji: "💡", color: "green_background" },
  info: { emoji: "ℹ️", color: "blue_background" },
  warning: { emoji: "⚠️", color: "yellow_background" },
  danger: { emoji: "🚨", color: "red_background" },
  outline: { emoji: "📌", color: "gray_background" },
  example: { emoji: "✅", color: "purple_background" },
  summary: { emoji: "📚", color: "gray_background" },
  important: { emoji: "❗", color: "purple_background" },
  success: { emoji: "✅", color: "green_background" },
  question: { emoji: "❓", color: "blue_background" },
  quote: { emoji: "💬", color: "gray_background" },
}

export const CALLOUT_KIND_TO_LABEL_KO = {
  summary: "핵심 요약",
  info: "배경 메모",
  tip: "실전 팁",
  warning: "주의 포인트",
  danger: "위험 경고",
  example: "예시 시나리오",
  outline: "읽기 가이드",
  important: "중요",
  success: "성공 · 확인",
  question: "질문 · 참고",
  quote: "인용",
}

const SORTED_EMOJI_ENTRIES = /*#__PURE__*/ (() =>
  Object.entries(CALLOUT_EMOJI_TO_KIND).sort((a, b) => b[0].length - a[0].length))()

const WRAPPED_TOKEN_ONLY_RE = /^(\*\*|__)\s*(\[![A-Za-z0-9_-]+\][+-]?)\s*\1(?:\s+(.*))?$/
const WRAPPED_WHOLE_LINE_RE = /^(\*\*|__)\s*(\[![A-Za-z0-9_-]+\][+-]?(?:\s+.*?)?)\s*\1$/

export const stripOuterBoldDelimiters = (value) => {
  const trimmed = String(value || "").trim()
  if (trimmed.length < 5) return trimmed
  const marker = trimmed.startsWith("**") ? "**" : trimmed.startsWith("__") ? "__" : ""
  if (!marker || !trimmed.endsWith(marker)) return trimmed
  const inner = trimmed.slice(2, -2)
  if (!inner.trim() || inner.includes(marker)) return trimmed
  return inner.trim()
}

const unwrapStyledCalloutHeader = (line) => {
  const tokenOnly = WRAPPED_TOKEN_ONLY_RE.exec(line)
  if (tokenOnly) {
    const rest = stripOuterBoldDelimiters(tokenOnly[3] || "")
    return rest ? `${tokenOnly[2]} ${rest}` : tokenOnly[2]
  }
  const wholeLine = WRAPPED_WHOLE_LINE_RE.exec(line)
  if (wholeLine) {
    const marker = wholeLine[1] || ""
    const inner = (wholeLine[2] || "").trim()
    if (!marker || !inner.includes(marker)) {
      return inner
    }
  }
  return line
}

export const parseRawCalloutTokenHeader = (raw) => {
  const trimmed = String(raw || "").trim()
  if (!trimmed) return null

  const candidate = trimmed.startsWith("[!") ? trimmed : unwrapStyledCalloutHeader(trimmed)
  const tokenMatch = /^\[!([A-Za-z0-9_-]+)\]([+-])?(?:\s+(.*))?$/.exec(candidate)
  if (!tokenMatch) return null

  const fold = tokenMatch[2] || ""
  return {
    token: tokenMatch[1],
    title: stripOuterBoldDelimiters(tokenMatch[3] || ""),
    foldable: fold === "+" || fold === "-",
    defaultCollapsed: fold === "-",
  }
}

export const parseExplicitCalloutTokenHeader = (raw) => {
  const parsed = parseRawCalloutTokenHeader(raw)
  if (!parsed) return null

  const token = parsed.token.toUpperCase()
  if (!Object.hasOwn(CALLOUT_TOKEN_TO_KIND, token)) return null
  return {
    kind: CALLOUT_TOKEN_TO_KIND[token],
    title: parsed.title,
    foldable: parsed.foldable,
    defaultCollapsed: parsed.defaultCollapsed,
    source: "token",
  }
}

export const matchLegacyCalloutEmoji = (line) => {
  if (!line || (line.codePointAt(0) ?? 0) < 0x80) return null
  for (const [emoji, kind] of SORTED_EMOJI_ENTRIES) {
    if (line === emoji || line.startsWith(`${emoji} `)) {
      return { emoji, kind }
    }
  }
  return null
}

export const parseCalloutHeaderLine = (raw, { allowLegacyEmoji = false } = {}) => {
  const explicit = parseExplicitCalloutTokenHeader(raw)
  if (explicit) return explicit
  if (!allowLegacyEmoji) return null

  const trimmed = String(raw || "").trim()
  if (!trimmed) return null

  const unbracketed = trimmed.replace(/^\[([^\s\]]+)\](?=\s|$)/, "$1")
  const matched = matchLegacyCalloutEmoji(unbracketed)
  if (matched) {
    return {
      kind: matched.kind,
      title: unbracketed.slice(matched.emoji.length).trim(),
      foldable: false,
      defaultCollapsed: false,
      source: "legacy-emoji",
    }
  }

  return null
}

export const parseCalloutDirectiveOpening = (rawLine) => {
  const trimmed = String(rawLine || "").trim()
  const fenceMatch = /^(:{3,})([A-Za-z][A-Za-z0-9_-]*)(?:\s+(.*))?$/.exec(trimmed)
  if (!fenceMatch) return null
  const fenceLength = fenceMatch[1].length
  const rawName = fenceMatch[2].toLowerCase()
  let rest = (fenceMatch[3] || "").trim()

  let quotedTitle = ""
  const titleAttrMatch = /(?:^|\s)title=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')(?=\s|$)/i.exec(rest)
  if (titleAttrMatch) {
    const rawTitle = titleAttrMatch[1] ?? titleAttrMatch[2] ?? ""
    quotedTitle = rawTitle.replace(/\\(["'\\])/g, "$1").trim()
    rest = `${rest.slice(0, titleAttrMatch.index)} ${rest.slice(titleAttrMatch.index + titleAttrMatch[0].length)}`.trim()
  }

  if (rawName === "callout") {
    const firstSpace = rest.search(/\s/)
    const firstToken = (firstSpace < 0 ? rest : rest.slice(0, firstSpace)).toUpperCase()
    if (firstToken && Object.hasOwn(CALLOUT_TOKEN_TO_KIND, firstToken)) {
      const restTitle = firstSpace < 0 ? "" : rest.slice(firstSpace).trim()
      return {
        fenceLength,
        kind: CALLOUT_TOKEN_TO_KIND[firstToken],
        title: quotedTitle || restTitle,
      }
    }
    return {
      fenceLength,
      kind: "info",
      title: quotedTitle || rest,
    }
  }

  const upperName = rawName.toUpperCase()
  if (Object.hasOwn(CALLOUT_TOKEN_TO_KIND, upperName)) {
    return {
      fenceLength,
      kind: CALLOUT_TOKEN_TO_KIND[upperName],
      title: quotedTitle || rest,
    }
  }

  return null
}

export const extractPromotedCalloutTitle = (bodyLines) => {
  const firstIdx = bodyLines.findIndex((row) => row.trim().length > 0)
  if (firstIdx < 0) return { title: "", bodyLines: [...bodyLines] }
  const rawLine = bodyLines[firstIdx]
  if (/^(?: {4}|\t)/.test(rawLine)) return { title: "", bodyLines: [...bodyLines] }

  const trimmed = rawLine.trim()
  let promoted = ""
  const headingMatch = /^#{1,6}[ \t]+(.+)$/.exec(trimmed)
  if (headingMatch) {
    promoted = headingMatch[1].trim()
  } else {
    const candidate = trimmed
    if (
      (candidate.startsWith("**") && candidate.endsWith("**")) ||
      (candidate.startsWith("__") && candidate.endsWith("__"))
    ) {
      const stripped = stripOuterBoldDelimiters(candidate)
      if (stripped !== candidate) promoted = stripped
    }
  }
  if (!promoted) return { title: "", bodyLines: [...bodyLines] }
  return {
    title: promoted,
    bodyLines: bodyLines.filter((_, idx) => idx !== firstIdx),
  }
}

export const collectCalloutDirectiveBody = (lines, startIndex, openFenceLength) => {
  const fenceStack = [Math.max(3, openFenceLength)]
  let activeCodeFence = null

  for (let cursor = startIndex; cursor < lines.length; cursor += 1) {
    const trimmed = lines[cursor].trim()
    const nextCodeFence = stepCodeFenceState(trimmed, activeCodeFence)
    if (activeCodeFence !== null || nextCodeFence !== null) {
      activeCodeFence = nextCodeFence
      continue
    }

    const closeColon = /^(:{3,})\s*$/.exec(trimmed)
    if (closeColon) {
      const closeLen = closeColon[1].length
      while (fenceStack.length > 0 && closeLen > fenceStack[fenceStack.length - 1]) {
        fenceStack.pop()
        if (fenceStack.length === 0) {
          return { closedIndex: cursor, bodyLines: lines.slice(startIndex, cursor) }
        }
      }
      if (fenceStack.length > 0 && closeLen >= fenceStack[fenceStack.length - 1]) {
        fenceStack.pop()
        if (fenceStack.length === 0) {
          return { closedIndex: cursor, bodyLines: lines.slice(startIndex, cursor) }
        }
      }
      continue
    }

    const nestedOpen = /^(:{3,})[A-Za-z][A-Za-z0-9_-]*(?:\s|$)/.exec(trimmed)
    if (nestedOpen) {
      const topFence = fenceStack[fenceStack.length - 1] ?? 3
      if (nestedOpen[1].length <= topFence) {
        fenceStack.push(nestedOpen[1].length)
      }
    }
  }

  return { closedIndex: -1, bodyLines: [] }
}
