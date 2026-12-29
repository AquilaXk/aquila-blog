import {
  CALLOUT_EMOJI_TO_KIND,
  CALLOUT_TOKEN_TO_KIND,
  matchLegacyCalloutEmoji,
  parseCalloutHeaderLine,
  parseRawCalloutTokenHeader,
} from "@shared/utils"

const CALLOUT_RENDER_META = {
  tip: { blockquoteToken: "TIP", marker: "T" },
  info: { blockquoteToken: "INFO", marker: "i" },
  warning: { blockquoteToken: "WARNING", marker: "!" },
  danger: { blockquoteToken: "DANGER", marker: "!" },
  outline: { blockquoteToken: "OUTLINE", marker: "≡" },
  example: { blockquoteToken: "EXAMPLE", marker: "✓" },
  summary: { blockquoteToken: "SUMMARY", marker: "§" },
  important: { blockquoteToken: "IMPORTANT", marker: "!" },
  success: { blockquoteToken: "SUCCESS", marker: "✓" },
  question: { blockquoteToken: "QUESTION", marker: "?" },
  quote: { blockquoteToken: "QUOTE", marker: "”" },
} as const

export type CalloutKind = keyof typeof CALLOUT_RENDER_META

export type CalloutRegistryEntry = Readonly<{
  blockquoteToken: string
  aliases: readonly string[]
  marker: string
  legacyEmoji: readonly string[]
}>

export const calloutKinds = Object.keys(CALLOUT_RENDER_META) as CalloutKind[]

const buildCalloutRegistry = (): Readonly<Record<CalloutKind, CalloutRegistryEntry>> => {
  const aliasesByKind: Record<string, string[]> = {}
  const emojiByKind: Record<string, string[]> = {}
  for (const kind of calloutKinds) {
    aliasesByKind[kind] = []
    emojiByKind[kind] = []
  }
  for (const [token, kind] of Object.entries(CALLOUT_TOKEN_TO_KIND)) {
    const meta = CALLOUT_RENDER_META[kind as CalloutKind]
    if (meta && token !== meta.blockquoteToken) {
      aliasesByKind[kind]!.push(token)
    }
  }
  for (const [emoji, kind] of Object.entries(CALLOUT_EMOJI_TO_KIND)) {
    if (emojiByKind[kind]) {
      emojiByKind[kind]!.push(emoji)
    }
  }

  const registry = {} as Record<CalloutKind, CalloutRegistryEntry>
  for (const kind of calloutKinds) {
    const meta = CALLOUT_RENDER_META[kind]
    registry[kind] = Object.freeze({
      blockquoteToken: meta.blockquoteToken,
      aliases: Object.freeze(aliasesByKind[kind]!),
      marker: meta.marker,
      legacyEmoji: Object.freeze(emojiByKind[kind]!),
    })
  }
  return Object.freeze(registry)
}

export const calloutRegistry = buildCalloutRegistry()

export const defaultCalloutKind = "tip" as const
export const defaultCalloutBlockquoteToken = calloutRegistry[defaultCalloutKind].blockquoteToken

export const getCallout = (kind: CalloutKind): CalloutRegistryEntry => calloutRegistry[kind]

type ResolvedCallout = { kind: CalloutKind; callout: CalloutRegistryEntry }
type ResolvedLegacyEmojiCallout = ResolvedCallout & { emoji: string }

export const resolveCalloutBlockquote = (token: string): ResolvedCallout | undefined => {
  const upper = token.toUpperCase()
  if (!Object.hasOwn(CALLOUT_TOKEN_TO_KIND, upper)) return undefined
  const kind = CALLOUT_TOKEN_TO_KIND[upper] as CalloutKind
  return { kind, callout: calloutRegistry[kind] }
}

export const resolveCalloutLegacyEmoji = (
  line: string
): ResolvedLegacyEmojiCallout | undefined => {
  const matched = matchLegacyCalloutEmoji(line)
  if (!matched) return undefined
  const kind = matched.kind as CalloutKind
  return { kind, callout: calloutRegistry[kind], emoji: matched.emoji }
}

export type ParsedBlockquoteCalloutToken = {
  token: string
  title: string
  foldable: boolean
  defaultCollapsed: boolean
}

export const parseBlockquoteCalloutToken = (raw: string): ParsedBlockquoteCalloutToken | null =>
  parseRawCalloutTokenHeader(raw)

export const resolveCalloutHeaderLine = (
  raw: string,
  options?: { allowLegacyEmoji?: boolean }
) => {
  const parsed = parseCalloutHeaderLine(raw, options)
  if (!parsed) return null
  const kind = parsed.kind as CalloutKind
  return {
    kind,
    title: parsed.title,
    emoji: calloutRegistry[kind].marker,
    ...(parsed.foldable
      ? {
          foldable: true,
          defaultCollapsed: parsed.defaultCollapsed,
        }
      : {}),
  }
}
