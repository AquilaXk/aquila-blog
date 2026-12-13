import { stripOuterBoldDelimiters } from "@shared/utils"

export const calloutRegistry = {
  tip: {
    blockquoteToken: "TIP",
    aliases: ["HINT"],
    marker: "T",
    legacyEmoji: ["💡", "✨"],
  },
  info: {
    blockquoteToken: "INFO",
    aliases: ["NOTE"],
    marker: "i",
    legacyEmoji: ["ℹ️", "ℹ"],
  },
  warning: {
    blockquoteToken: "WARNING",
    aliases: ["ATTENTION", "MISSING"],
    marker: "!",
    legacyEmoji: ["⚠️", "⚠", "❗"],
  },
  danger: {
    blockquoteToken: "DANGER",
    aliases: ["CAUTION", "ERROR", "BUG", "FAILURE", "FAIL"],
    marker: "!",
    legacyEmoji: ["🚨", "⛔"],
  },
  outline: {
    blockquoteToken: "OUTLINE",
    aliases: [],
    marker: "≡",
    legacyEmoji: ["📋", "📝", "📌", "🗒️", "🗒"],
  },
  example: {
    blockquoteToken: "EXAMPLE",
    aliases: [],
    marker: "✓",
    legacyEmoji: ["✅", "✔️", "✔", "☑️", "☑"],
  },
  summary: {
    blockquoteToken: "SUMMARY",
    aliases: ["ABSTRACT", "TLDR"],
    marker: "§",
    legacyEmoji: ["📚", "🧾"],
  },
  important: {
    blockquoteToken: "IMPORTANT",
    aliases: [],
    marker: "!",
    legacyEmoji: [],
  },
  success: {
    blockquoteToken: "SUCCESS",
    aliases: ["CHECK", "DONE"],
    marker: "✓",
    legacyEmoji: [],
  },
  question: {
    blockquoteToken: "QUESTION",
    aliases: ["HELP", "FAQ", "TODO"],
    marker: "?",
    legacyEmoji: [],
  },
  quote: {
    blockquoteToken: "QUOTE",
    aliases: ["CITE"],
    marker: "”",
    legacyEmoji: [],
  },
} as const

export type CalloutKind = keyof typeof calloutRegistry

export const calloutKinds = Object.keys(calloutRegistry) as CalloutKind[]
export const defaultCalloutKind = "tip" as const
export const defaultCalloutBlockquoteToken = calloutRegistry[defaultCalloutKind].blockquoteToken

export const getCallout = (kind: CalloutKind) => calloutRegistry[kind]

type ResolvedCallout = { kind: CalloutKind; callout: (typeof calloutRegistry)[CalloutKind] }
type ResolvedLegacyEmojiCallout = ResolvedCallout & { emoji: string }

const calloutByBlockquoteToken = new Map<string, ResolvedCallout>(
  calloutKinds.flatMap((kind) => {
    const callout = getCallout(kind)
    return [callout.blockquoteToken, ...callout.aliases].map(
      (token): [string, ResolvedCallout] => [token, { kind, callout }]
    )
  })
)

const LEGACY_EMOJI_ENTRIES: ReadonlyArray<readonly [string, ResolvedLegacyEmojiCallout]> = calloutKinds
  .flatMap((kind) => {
    const callout = getCallout(kind)
    return callout.legacyEmoji.map(
      (emoji): readonly [string, ResolvedLegacyEmojiCallout] => [emoji, { kind, callout, emoji }]
    )
  })
  .sort((a, b) => b[0].length - a[0].length)

export const resolveCalloutBlockquote = (token: string) => calloutByBlockquoteToken.get(token.toUpperCase())

export const resolveCalloutLegacyEmoji = (line: string) => {
  if (!line || (line.codePointAt(0) ?? 0) < 0x80) return undefined
  for (const [emoji, entry] of LEGACY_EMOJI_ENTRIES) {
    if (line === emoji || line.startsWith(`${emoji} `)) return entry
  }
  return undefined
}

export type ParsedBlockquoteCalloutToken = {
  token: string
  title: string
  foldable: boolean
  defaultCollapsed: boolean
}

const isAsciiCalloutToken = (token: string): boolean => {
  if (token.length === 0) return false
  for (let index = 0; index < token.length; index += 1) {
    const code = token.codePointAt(index) ?? -1
    const isUpper = code >= 65 && code <= 90
    const isLower = code >= 97 && code <= 122
    const isDigit = code >= 48 && code <= 57
    const isDashOrUnderscore = code === 45 || code === 95
    if (!isUpper && !isLower && !isDigit && !isDashOrUnderscore) {
      return false
    }
  }
  return true
}

const WRAPPED_TOKEN_ONLY_RE = /^(\*\*|__)\s*(\[![^\]]+\][+-]?)\s*\1(?:\s+(.*))?$/
const WRAPPED_WHOLE_LINE_RE = /^(\*\*|__)\s*(\[![^\]]+\][+-]?(?:\s+.*?)?)\s*\1$/

const unwrapStyledCalloutHeaderLine = (line: string): string => {
  const tokenOnly = WRAPPED_TOKEN_ONLY_RE.exec(line)
  if (tokenOnly) {
    const marker = tokenOnly[2] ?? ""
    const rest = stripOuterBoldDelimiters(tokenOnly[3] ?? "")
    return rest ? `${marker} ${rest}` : marker
  }
  const wholeLine = WRAPPED_WHOLE_LINE_RE.exec(line)
  if (wholeLine) {
    const marker = wholeLine[1] ?? ""
    const inner = (wholeLine[2] ?? "").trim()
    if (!marker || !inner.includes(marker)) {
      return inner
    }
  }
  return line
}

export const parseBlockquoteCalloutToken = (raw: string): ParsedBlockquoteCalloutToken | null => {
  const trimmed = raw.trim()
  if (!trimmed) return null

  const line = trimmed.startsWith("[!") ? trimmed : unwrapStyledCalloutHeaderLine(trimmed)
  if (!line.startsWith("[!")) return null

  const match = /^\[!([^\]]+)\]([+-])?/.exec(line)
  if (!match) return null

  const token = match[1] || ""
  if (!isAsciiCalloutToken(token)) return null

  const afterToken = line.slice(match[0].length)
  if (afterToken.length > 0 && !/^\s/.test(afterToken)) return null

  const foldModifier = match[2]
  const foldable = foldModifier === "+" || foldModifier === "-"
  const defaultCollapsed = foldModifier === "-"

  return {
    token,
    title: stripOuterBoldDelimiters(afterToken),
    foldable,
    defaultCollapsed,
  }
}

export const resolveCalloutHeaderLine = (
  raw: string,
  options?: { allowLegacyEmoji?: boolean }
) => {
  const line = raw.trim()
  if (!line) return null

  const blockquoteToken = parseBlockquoteCalloutToken(line)
  if (blockquoteToken) {
    const blockquoteCallout = resolveCalloutBlockquote(blockquoteToken.token)
    if (!blockquoteCallout) return null
    return {
      kind: blockquoteCallout.kind,
      title: blockquoteToken.title,
      emoji: blockquoteCallout.callout.marker,
      ...(blockquoteToken.foldable
        ? {
            foldable: true,
            defaultCollapsed: blockquoteToken.defaultCollapsed,
          }
        : {}),
    }
  }

  if (options?.allowLegacyEmoji !== true) return null

  const unbracketed = line.replace(/^\[([^\s\]]+)\](?=\s|$)/, "$1")
  const legacyMatch = resolveCalloutLegacyEmoji(unbracketed)
  if (!legacyMatch) return null
  const inlineTitle = unbracketed.slice(legacyMatch.emoji.length).trim()
  return {
    kind: legacyMatch.kind,
    title: inlineTitle,
    emoji: legacyMatch.callout.marker,
  }
}

