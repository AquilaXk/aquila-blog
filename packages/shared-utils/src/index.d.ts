export declare const toSafeInt: (value: unknown, fallback: number) => number
export declare const compareCodeUnits: (a: string, b: string) => number
export declare const KO_COLLATOR: Intl.Collator
export declare const toStableTimestamp: (value: string | null | undefined) => number

export declare const escapeHtmlText: (raw: unknown) => string
export declare const escapeHtmlAttr: (raw: unknown) => string
export declare const escapeXmlText: (raw: unknown) => string
export declare const escapeSvgText: (raw: unknown) => string

export declare const MAX_FRONTMATTER_BYTES: number
export declare const parseJsonFrontmatter: (raw: string) => {
  data: Record<string, unknown>
  body: string
  hasFrontmatter: boolean
}
export declare const splitFrontmatter: (raw: string) => {
  data: Record<string, unknown>
  body: string
}
export declare const serializeJsonFrontmatter: (
  frontmatter: Record<string, unknown>,
  body: string
) => string

export declare const normalizeHangulJamoToCompat: (input: string) => string
export declare const extractHangulChoseong: (input: string) => string
export declare const decomposeHangulJamo: (input: string) => string
export declare const isChoseongOnlyToken: (token: string) => boolean
export declare const hasHangulJamoToken: (token: string) => boolean
export declare const hasAnyHangul: (text: string) => boolean
export declare const matchesHangulAwareToken: (
  haystackLower: string,
  haystackChoseong: string,
  token: string,
  tokenIsChoseong: boolean,
  tokenHasJamo: boolean,
  tokenJamo: string,
  haystackJamo?: string
) => boolean
export declare const findHangulAwareMatchIndex: (
  bodyLower: string,
  bodyChoseong: string | null,
  token: string
) => number

export declare const ipv4ToNumber: (ip: string) => number | null
export declare const isPrivateIpv4Number: (numericIp: number) => boolean
export declare const isPrivateIpv4: (ip: string) => boolean
export declare const parseIpv6Words: (rawIp: string) => Uint16Array | null
export declare const isPrivateIpv6Words: (w: Uint16Array) => boolean
export declare const isPrivateIpv6: (ip: string) => boolean
export declare const isPublicExternalHostname: (rawHostname: string) => boolean
export declare const parseRetryAfterMs: (
  headerValue: string | null | undefined,
  maxDelayMs?: number
) => number | null

export declare const CJK_CHARS_PER_MINUTE: number
export declare const LATIN_WORDS_PER_MINUTE: number
export declare const isCjkCodePoint: (cp: number) => boolean
export declare const stripMarkdownForReadingStats: (markdown: string) => string
export declare const estimateReadingStats: (markdown: string) => {
  wordCount: number
  cjkCharCount: number
  latinWordCount: number
  readingMinutes: number
}

export type ActiveCodeFenceState = {
  marker: "`" | "~"
  markerCode: number
  length: number
}

export type ParsedCodeFenceOpening = ActiveCodeFenceState & {
  info: string
  infoTrimmed: string
}

export declare const hasUniformFenceMarker: (text: string, markerChar: string) => boolean
export declare const parseCodeFenceOpening: (line: string) => ParsedCodeFenceOpening | null
export declare const isCodeFenceClosing: (
  line: string,
  activeFence: { marker: "`" | "~"; markerCode?: number; length: number } | null
) => boolean
export declare const stepCodeFenceState: (
  line: string,
  activeFence: ActiveCodeFenceState | null
) => ActiveCodeFenceState | null

export declare const NOTION_EXPLICIT_QUOTE_MARKER: string
export declare const CALLOUT_TOKEN_TO_KIND: Readonly<Record<string, string>>
export declare const CALLOUT_EMOJI_TO_KIND: Readonly<Record<string, string>>
export declare const CALLOUT_KIND_TO_NOTION: Readonly<
  Record<string, { emoji: string; color: string }>
>
export declare const CALLOUT_KIND_TO_LABEL_KO: Readonly<Record<string, string>>
export declare const stripOuterBoldDelimiters: (value: string) => string
export declare const parseRawCalloutTokenHeader: (raw: string) => {
  token: string
  title: string
  foldable: boolean
  defaultCollapsed: boolean
} | null
export declare const parseExplicitCalloutTokenHeader: (raw: string) => {
  kind: string
  title: string
  foldable: boolean
  defaultCollapsed: boolean
  source: "token"
} | null
export declare const matchLegacyCalloutEmoji: (line: string) => {
  emoji: string
  kind: string
} | null
export declare const parseCalloutHeaderLine: (
  raw: string,
  options?: { allowLegacyEmoji?: boolean }
) => {
  kind: string
  title: string
  foldable: boolean
  defaultCollapsed: boolean
  source: "token" | "legacy-emoji"
} | null
export declare const parseCalloutDirectiveOpening: (rawLine: string) => {
  fenceLength: number
  kind: string
  title: string
} | null
export declare const extractPromotedCalloutTitle: (bodyLines: readonly string[]) => {
  title: string
  bodyLines: string[]
}
export declare const collectCalloutDirectiveBody: (
  lines: readonly string[],
  startIndex: number,
  openFenceLength: number
) => {
  closedIndex: number
  bodyLines: string[]
}

export declare const markdownToPlainText: (markdown: string) => string

export declare const MERMAID_PRERENDER_THEME_KEY: string
export declare const GITHUB_MERMAID_FONT_STACK: string
export declare const MERMAID_SOURCE_PATTERN: RegExp
export declare const GITHUB_MERMAID_DARK_THEME_VARIABLES: Readonly<Record<string, string | boolean>>
export declare const GITHUB_MERMAID_LIGHT_THEME_VARIABLES: Readonly<
  Record<string, string | boolean>
>
export declare const MERMAID_FORBIDDEN_TAGS: readonly string[]
export declare const MERMAID_HOISTED_STYLE_ATTR: string
export declare const MERMAID_SVG_STYLE_ID_ATTR: string
export declare const MERMAID_STYLE_CLASS_PREFIX: string
export declare const extractMermaidStyleId: (rawSvg: string) => string | null
export declare const hoistMermaidSvgStyle: (
  rawSvg: string,
  hashCss: (normalizedCss: string) => string
) => {
  svg: string
  styleId: string | null
  styleCss: string | null
}
export declare const injectMermaidStyleIntoSvg: (rawSvg: string, styleCss: string) => string

export declare const INVERTED_FIELDS: readonly string[]
export declare const tokenizeInvertedText: (raw: string) => string[]

export declare const PROFILE_LINK_ICON_NAMES: readonly string[]
export declare const BARE_URL_TEXT_RE: RegExp
export declare const isBlockedLinkProtocol: (raw: string) => boolean
export declare const isKnownProfileLinkIcon: (icon: unknown) => boolean
export declare const normalizeSafeProfileLinkHref: (
  section: "service" | "contact",
  rawHref: string
) => string | null
export declare const normalizeLinkIcon: (
  rawIcon: string | null | undefined,
  section: "service" | "contact",
  label?: string,
  href?: string | null
) => string
