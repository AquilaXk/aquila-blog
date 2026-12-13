/**
 * Linear-time Mermaid syntax tokenizer and safe DOM line renderer.
 * Loaded lazily inside the interactive modal viewer to highlight the Code tab
 * without adding any bytes to initial article bundles or using `innerHTML`.
 */

export type MermaidTokenKind =
  | "plain"
  | "keyword"
  | "directive"
  | "comment"
  | "string"
  | "arrow"
  | "bracket"
  | "number"
  | "property"

export type MermaidSyntaxToken = {
  kind: MermaidTokenKind
  text: string
}

// 임의·조정 가능 값: 비신뢰 대형 소스 입력에 대한 클라이언트 하이라이팅 O(N) 예산 상한
export const MAX_MERMAID_HIGHLIGHT_CHARS = 100_000
export const MAX_MERMAID_HIGHLIGHT_LINES = 2_000

const MERMAID_KEYWORDS = new Set([
  "flowchart",
  "graph",
  "sequencediagram",
  "classdiagram",
  "classdiagram-v2",
  "statediagram",
  "statediagram-v2",
  "erdiagram",
  "gantt",
  "pie",
  "mindmap",
  "timeline",
  "gitgraph",
  "journey",
  "quadrantchart",
  "requirementdiagram",
  "c4context",
  "c4container",
  "c4component",
  "c4dynamic",
  "c4deployment",
  "xychart-beta",
  "sankey-beta",
  "block-beta",
  "packet-beta",
  "architecture-beta",
  "kanban",
  "td",
  "tb",
  "bt",
  "rl",
  "lr",
  "subgraph",
  "end",
  "participant",
  "actor",
  "autonumber",
  "loop",
  "alt",
  "else",
  "opt",
  "par",
  "and",
  "critical",
  "option",
  "break",
  "rect",
  "note",
  "over",
  "activate",
  "deactivate",
  "classdef",
  "class",
  "style",
  "linkstyle",
  "click",
  "direction",
  "state",
  "section",
  "title",
  "dateformat",
  "axisformat",
  "excludes",
  "includes",
  "commit",
  "branch",
  "checkout",
  "merge",
  "cherry-pick",
  "acctitle",
  "accdescr",
  "box",
  "create",
  "destroy",
  "as",
  "of",
  "left",
  "right",
])

const ARROW_TOKENS = [
  "||--o{",
  "}o--||",
  "||--|{",
  "}|--||",
  "||--||",
  "|o--o|",
  "}o..||",
  "||..o{",
  "}|..||",
  "||..|{",
  "<-->",
  "<==>",
  "-.->",
  "<-.-",
  "-->>",
  "<<--",
  "<|--",
  "--|>",
  "..|>",
  "<|..",
  "o--o",
  "x--x",
  "-->",
  "<--",
  "---",
  "-.-",
  "==>",
  "<==",
  "===",
  "~~~",
  "->>",
  "<<-",
  "--x",
  "--)",
  "--o",
  "o--",
  "*--",
  "--*",
  "..>",
  "<..",
  "->",
  "<-",
  "-x",
  "-)",
  "--",
] as const

const isAsciiAlpha = (code: number): boolean =>
  (code >= 65 && code <= 90) || (code >= 97 && code <= 122)

const isAsciiDigit = (code: number): boolean => code >= 48 && code <= 57

const isHexDigit = (code: number): boolean =>
  isAsciiDigit(code) || (code >= 65 && code <= 70) || (code >= 97 && code <= 102)

const isIdentifierPart = (code: number): boolean =>
  isAsciiAlpha(code) || isAsciiDigit(code) || code === 95

const isBracketChar = (code: number): boolean =>
  code === 91 || code === 93 || code === 40 || code === 41 || code === 123 || code === 125

const pushToken = (tokens: MermaidSyntaxToken[], kind: MermaidTokenKind, text: string) => {
  if (!text) return
  const prev = tokens[tokens.length - 1]
  if (prev && prev.kind === kind) {
    prev.text += text
    return
  }
  tokens.push({ kind, text })
}

const matchArrowAt = (line: string, pos: number): string => {
  for (let i = 0; i < ARROW_TOKENS.length; i += 1) {
    const candidate = ARROW_TOKENS[i]!
    if (line.startsWith(candidate, pos)) return candidate
  }
  return ""
}

const tokenizeFrontmatterLine = (line: string): MermaidSyntaxToken[] => {
  const colonIdx = line.indexOf(":")
  if (colonIdx <= 0) return [{ kind: "directive", text: line }]
  const tokens: MermaidSyntaxToken[] = []
  pushToken(tokens, "property", line.slice(0, colonIdx + 1))
  if (colonIdx + 1 < line.length) {
    pushToken(tokens, "string", line.slice(colonIdx + 1))
  }
  return tokens
}

const tokenizeCodeLine = (line: string): MermaidSyntaxToken[] => {
  const len = line.length
  if (len === 0) return []

  const tokens: MermaidSyntaxToken[] = []
  let pos = 0

  while (pos < len) {
    const ch = line.charCodeAt(pos)

    // Comment or %%{init:...}%% directive
    if (ch === 37 && pos + 1 < len && line.charCodeAt(pos + 1) === 37) {
      if (pos + 2 < len && line.charCodeAt(pos + 2) === 123) {
        const closeIdx = line.indexOf("}%%", pos + 3)
        if (closeIdx !== -1) {
          pushToken(tokens, "directive", line.slice(pos, closeIdx + 3))
          pos = closeIdx + 3
          continue
        }
        pushToken(tokens, "directive", line.slice(pos))
        break
      }
      pushToken(tokens, "comment", line.slice(pos))
      break
    }

    // Quoted strings ("...", '...', `...`)
    if (ch === 34 || ch === 39 || ch === 96) {
      const start = pos
      pos += 1
      while (pos < len) {
        const cur = line.charCodeAt(pos)
        if (cur === 92 && pos + 1 < len) {
          pos += 2
          continue
        }
        if (cur === ch) {
          pos += 1
          break
        }
        pos += 1
      }
      pushToken(tokens, "string", line.slice(start, pos))
      continue
    }

    // Mermaid connectors / arrows / ER cardinality operators
    const arrow = matchArrowAt(line, pos)
    if (arrow) {
      pushToken(tokens, "arrow", arrow)
      pos += arrow.length
      // Optional inline pipe edge label right after an arrow: -->|label|
      if (pos < len && line.charCodeAt(pos) === 124) {
        const endPipe = line.indexOf("|", pos + 1)
        if (endPipe !== -1) {
          pushToken(tokens, "string", line.slice(pos, endPipe + 1))
          pos = endPipe + 1
        }
      }
      continue
    }

    // Hex color token (e.g. inside style / classDef)
    if (ch === 35) {
      let end = pos + 1
      while (end < len && isHexDigit(line.charCodeAt(end))) end += 1
      const hexLen = end - (pos + 1)
      if (hexLen === 3 || hexLen === 4 || hexLen === 6 || hexLen === 8) {
        pushToken(tokens, "number", line.slice(pos, end))
        pos = end
        continue
      }
    }

    // Numeric literal (digits with optional decimal or percent/px suffix)
    if (isAsciiDigit(ch) && (pos === 0 || !isIdentifierPart(line.charCodeAt(pos - 1)))) {
      let end = pos + 1
      while (end < len && (isAsciiDigit(line.charCodeAt(end)) || line.charCodeAt(end) === 46)) {
        end += 1
      }
      if (end < len && line.charCodeAt(end) === 37) end += 1
      else if (line.startsWith("px", end)) end += 2
      pushToken(tokens, "number", line.slice(pos, end))
      pos = end
      continue
    }

    // Keywords or style properties (word followed by ':')
    if (isAsciiAlpha(ch)) {
      let end = pos + 1
      while (end < len) {
        const nextCode = line.charCodeAt(end)
        if (isIdentifierPart(nextCode)) {
          end += 1
          continue
        }
        if (
          nextCode === 45 &&
          end + 1 < len &&
          isIdentifierPart(line.charCodeAt(end + 1)) &&
          !matchArrowAt(line, end)
        ) {
          end += 1
          continue
        }
        break
      }
      const word = line.slice(pos, end)
      const lower = word.toLowerCase()
      if (end < len && line.charCodeAt(end) === 58 && !MERMAID_KEYWORDS.has(lower)) {
        pushToken(tokens, "property", word)
        pushToken(tokens, "plain", ":")
        pos = end + 1
        continue
      }
      if (MERMAID_KEYWORDS.has(lower)) {
        pushToken(tokens, "keyword", word)
      } else {
        pushToken(tokens, "plain", word)
      }
      pos = end
      continue
    }

    // Node shape brackets
    if (isBracketChar(ch)) {
      pushToken(tokens, "bracket", line[pos]!)
      pos += 1
      continue
    }

    pushToken(tokens, "plain", line[pos]!)
    pos += 1
  }

  return tokens
}

export const tokenizeMermaidSource = (rawSource: string): MermaidSyntaxToken[][] => {
  const normalized = rawSource.replace(/\r\n?/g, "\n")
  const rawLines = normalized.split("\n")

  if (
    normalized.length > MAX_MERMAID_HIGHLIGHT_CHARS ||
    rawLines.length > MAX_MERMAID_HIGHLIGHT_LINES
  ) {
    return rawLines.map((line) => (line ? [{ kind: "plain", text: line }] : []))
  }

  const result: MermaidSyntaxToken[][] = []
  let inFrontmatter = false
  let seenNonBlank = false
  let inInitBlock = false

  for (let i = 0; i < rawLines.length; i += 1) {
    const line = rawLines[i] ?? ""
    const trimmed = line.trim()

    if (!trimmed) {
      result.push(line ? [{ kind: "plain", text: line }] : [])
      continue
    }

    if (!seenNonBlank && trimmed === "---") {
      seenNonBlank = true
      inFrontmatter = true
      result.push([{ kind: "directive", text: line }])
      continue
    }
    seenNonBlank = true

    if (inFrontmatter) {
      if (trimmed === "---") {
        inFrontmatter = false
        result.push([{ kind: "directive", text: line }])
      } else {
        result.push(tokenizeFrontmatterLine(line))
      }
      continue
    }

    if (inInitBlock) {
      result.push([{ kind: "directive", text: line }])
      if (trimmed.includes("}%%")) {
        inInitBlock = false
      }
      continue
    }

    if (trimmed.startsWith("%%{") && !trimmed.includes("}%%")) {
      inInitBlock = true
      result.push([{ kind: "directive", text: line }])
      continue
    }

    result.push(tokenizeCodeLine(line))
  }

  return result
}

export const renderHighlightedMermaidLines = (
  codeElement: HTMLElement,
  sourceText: string,
  doc: Document = document
): number => {
  const tokenizedLines = tokenizeMermaidSource(sourceText)
  for (let i = 0; i < tokenizedLines.length; i += 1) {
    const lineSpan = doc.createElement("span")
    lineSpan.className = "aq-mermaid-source-line"
    const lineTokens = tokenizedLines[i]!
    for (let t = 0; t < lineTokens.length; t += 1) {
      const token = lineTokens[t]!
      if (token.kind === "plain") {
        const plainSpan = doc.createElement("span")
        plainSpan.className = "aq-mmd-tok-plain"
        plainSpan.textContent = token.text
        lineSpan.appendChild(plainSpan)
      } else {
        const tokSpan = doc.createElement("span")
        tokSpan.className = `aq-mmd-tok-${token.kind}`
        tokSpan.textContent = token.text
        lineSpan.appendChild(tokSpan)
      }
    }
    codeElement.appendChild(lineSpan)
  }
  return tokenizedLines.length
}
