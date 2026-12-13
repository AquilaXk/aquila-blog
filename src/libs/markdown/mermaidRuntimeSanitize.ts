import { resolveOverlayTranslations } from "src/libs/markdown/mermaidOverlayControls"
import {
  MERMAID_FLOWCHART_HEADER_PATTERN,
  MERMAID_INIT_DIRECTIVE_PATTERN,
  MERMAID_RISKY_INIT_KEY_PATTERN,
  MERMAID_RISKY_STYLE_DIRECTIVE_PATTERN,
  formatMermaidErrorReason,
} from "src/libs/markdown/mermaidRuntimeConfig"

const MERMAID_VISUAL_OVERRIDE_KEY_PATTERN = /\b(?:themeVariables|themeCSS|theme|darkMode)\b/i
const MERMAID_INIT_ENTRY_KEY_PATTERN = /^(?:"([^"]+)"|'([^']+)'|([A-Za-z_$][\w$-]*))\s*:/
const MERMAID_LINE_NUMBER_PATTERN = /line\s+(\d+)/i

export const stripRiskyFlowchartDirectives = (source: string) =>
  source
    .split("\n")
    .filter((line) => !MERMAID_RISKY_STYLE_DIRECTIVE_PATTERN.test(line))
    .join("\n")

const stripLeadingMermaidInitDirective = (source: string) => {
  const directiveMatch = MERMAID_INIT_DIRECTIVE_PATTERN.exec(source)
  if (!directiveMatch) return source
  return source.slice(directiveMatch[0].length).trimStart()
}

type TopLevelSplitState = {
  entries: string[]
  current: string
  quote: "'" | '"' | null
  escaped: boolean
  depth: number
}

const stepQuotedEntryChar = (state: TopLevelSplitState, char: string) => {
  state.current += char
  if (state.escaped) {
    state.escaped = false
    return
  }
  if (char === "\\") {
    state.escaped = true
    return
  }
  if (char === state.quote) {
    state.quote = null
  }
}

const isOpeningBracket = (char: string) => char === "{" || char === "[" || char === "("
const isClosingBracket = (char: string) => char === "}" || char === "]" || char === ")"

const stepUnquotedEntryChar = (state: TopLevelSplitState, char: string) => {
  if (char === "'" || char === '"') {
    state.quote = char
    state.current += char
    return
  }
  if (isOpeningBracket(char)) {
    state.depth += 1
    state.current += char
    return
  }
  if (isClosingBracket(char)) {
    state.depth = Math.max(0, state.depth - 1)
    state.current += char
    return
  }
  if (char === "," && state.depth === 0) {
    const trimmed = state.current.trim()
    if (trimmed) state.entries.push(trimmed)
    state.current = ""
    return
  }
  state.current += char
}

const splitMermaidTopLevelEntries = (value: string) => {
  const state: TopLevelSplitState = {
    entries: [],
    current: "",
    quote: null,
    escaped: false,
    depth: 0,
  }
  for (const char of value) {
    if (state.quote) {
      stepQuotedEntryChar(state, char)
    } else {
      stepUnquotedEntryChar(state, char)
    }
  }
  const trimmed = state.current.trim()
  if (trimmed) state.entries.push(trimmed)
  return state.entries
}

const extractMermaidInitEntryKey = (entry: string) => {
  const match = MERMAID_INIT_ENTRY_KEY_PATTERN.exec(entry.trim())
  return match?.[1] || match?.[2] || match?.[3] || null
}

const collectSafeInitEntries = (entries: readonly string[]): string[] | null => {
  const safeEntries: string[] = []
  for (const entry of entries) {
    const key = extractMermaidInitEntryKey(entry)
    if (!key) return null
    if (!MERMAID_RISKY_INIT_KEY_PATTERN.test(key)) {
      safeEntries.push(entry.trim())
    }
  }
  return safeEntries
}

const stripRiskyFlowchartInitDirective = (source: string) => {
  const directiveMatch = MERMAID_INIT_DIRECTIVE_PATTERN.exec(source)
  if (!directiveMatch) return source

  const [directive, directiveKind, rawConfigLiteral] = directiveMatch
  const remainder = source.slice(directive.length)
  const trimmedConfig = rawConfigLiteral.trim()
  if (!MERMAID_VISUAL_OVERRIDE_KEY_PATTERN.test(trimmedConfig)) return source
  if (!trimmedConfig.startsWith("{") || !trimmedConfig.endsWith("}")) return remainder

  const entries = splitMermaidTopLevelEntries(trimmedConfig.slice(1, -1))
  const safeEntries = entries.length > 0 ? collectSafeInitEntries(entries) : null
  if (!safeEntries || safeEntries.length === 0) return remainder

  const sanitizedDirective = `%%{${directiveKind}: { ${safeEntries.join(", ")} }}%%`
  return remainder.trim() ? `${sanitizedDirective}\n${remainder.trimStart()}` : sanitizedDirective
}

export const sanitizeRenderableMermaidSource = (source: string) => {
  const trimmed = source.trim()
  const flowchartCandidate = stripLeadingMermaidInitDirective(trimmed)
  if (!MERMAID_FLOWCHART_HEADER_PATTERN.test(flowchartCandidate)) return trimmed

  const withoutRiskyInitDirective = stripRiskyFlowchartInitDirective(trimmed)
  const sanitized = stripRiskyFlowchartDirectives(withoutRiskyInitDirective).trim()
  return sanitized || withoutRiskyInitDirective || trimmed
}

export const isMermaidRenderTimeoutError = (error: unknown) =>
  formatMermaidErrorReason(error, "").includes("MERMAID_RENDER_TIMEOUT")

const toMermaidErrorMessage = (
  error: unknown,
  overlayT: ReturnType<typeof resolveOverlayTranslations>
) => {
  const normalized = formatMermaidErrorReason(error, "")
    .replace(/\s+/g, " ")
    .trim()
  const lineMatch = MERMAID_LINE_NUMBER_PATTERN.exec(normalized)
  if (lineMatch) {
    return overlayT.mermaidErrorLine(lineMatch[1])
  }
  if (isMermaidRenderTimeoutError(error)) {
    return overlayT.mermaidErrorTimeout
  }
  if (normalized.toLowerCase().includes("parse error")) {
    return overlayT.mermaidErrorParse
  }
  return overlayT.mermaidErrorFallback
}

const clearElementChildrenSafely = (element: HTMLElement) => {
  if (typeof element.replaceChildren === "function") {
    element.replaceChildren()
    return
  }
  while (element.firstChild && typeof element.firstChild.remove === "function") {
    element.firstChild.remove()
  }
  const descriptor = Object.getOwnPropertyDescriptor(element, "textContent")
  if (!descriptor || descriptor.writable || typeof descriptor.set === "function") {
    element.textContent = ""
  }
}

const createErrorDomElement = (
  doc: Document,
  tagName: string,
  className?: string,
  text?: string
): HTMLElement => {
  const element = doc.createElement(tagName)
  if (className) element.className = className
  if (text !== undefined) element.textContent = text
  return element
}

const appendChildSafely = (parent: HTMLElement, child: HTMLElement) => {
  if (typeof parent.appendChild === "function") {
    parent.appendChild(child)
  }
}

const createErrorDetailsDom = (doc: Document, summaryText: string, codeText: string): HTMLElement => {
  const details = createErrorDomElement(doc, "details", "aq-mermaid-error-details")
  appendChildSafely(details, createErrorDomElement(doc, "summary", undefined, summaryText))
  appendChildSafely(details, createErrorDomElement(doc, "code", "aq-mermaid-error-code", codeText))
  return details
}

export const mountMermaidErrorStateDom = (
  block: HTMLElement,
  { source, error }: { source: string; error: unknown }
): void => {
  const doc = block.ownerDocument ?? document
  const overlayT = resolveOverlayTranslations(doc)
  const errorText = formatMermaidErrorReason(error, overlayT.mermaidErrorUnknown)
  const guidance = toMermaidErrorMessage(error, overlayT)
  const container = createErrorDomElement(doc, "div", "aq-mermaid-error-state")
  if (typeof container.setAttribute === "function") {
    container.setAttribute("role", "status")
    container.setAttribute("aria-live", "polite")
  }
  appendChildSafely(
    container,
    createErrorDomElement(doc, "div", "aq-mermaid-error-title", overlayT.mermaidErrorTitle)
  )
  appendChildSafely(
    container,
    createErrorDomElement(doc, "p", "aq-mermaid-error-description", guidance)
  )
  appendChildSafely(
    container,
    createErrorDomElement(doc, "p", "aq-mermaid-error-guidance", overlayT.mermaidErrorGuidance)
  )
  appendChildSafely(container, createErrorDetailsDom(doc, overlayT.mermaidErrorViewCode, source))
  appendChildSafely(container, createErrorDetailsDom(doc, overlayT.mermaidErrorViewDetails, errorText))
  clearElementChildrenSafely(block)
  appendChildSafely(block, container)
}

export const isNegativeRectWidthError = (error: unknown) => {
  const message = formatMermaidErrorReason(error, "")
  return message.includes("attribute width") && message.includes("negative value")
}

export const isMermaidSyntaxError = (error: unknown) => {
  const normalized = formatMermaidErrorReason(error, "")
    .replace(/\s+/g, " ")
    .trim()
    .toLowerCase()
  if (!normalized) return false

  return (
    normalized.includes("parse error") ||
    normalized.includes("syntax error") ||
    normalized.includes("lexical error") ||
    normalized.includes("expecting") ||
    normalized.includes("unknown diagram")
  )
}
