export {
  CodeLineBitset,
  extractCodeBlockTitle,
  extractWordHighlightPatterns,
  parseCodeLineBitset,
  parseHighlightedLineNumbers,
} from "./codeBlockMetaScanner"

const LANGUAGE_LABEL_MAP: Record<string, string> = {
  text: "TXT",
  js: "JavaScript",
  javascript: "JavaScript",
  ts: "TypeScript",
  typescript: "TypeScript",
  tsx: "TSX",
  jsx: "JSX",
  java: "Java",
  kt: "Kotlin",
  kotlin: "Kotlin",
  py: "Python",
  python: "Python",
  sh: "Shell",
  shell: "Shell",
  bash: "Bash",
  md: "Markdown",
  markdown: "Markdown",
  yml: "YAML",
  yaml: "YAML",
  sql: "SQL",
  json: "JSON",
  html: "HTML",
  xml: "XML",
  css: "CSS",
  scss: "SCSS",
  go: "Go",
  rust: "Rust",
  rs: "Rust",
  mermaid: "Mermaid",
}

export const extractCodeHighlightSpec = (meta: string): string => {
  if (!meta?.includes("{")) return ""
  const match = /\{([\d,\s-]+)\}/.exec(meta)
  return match?.[1]?.replace(/\s+/g, "") || ""
}

export const toLanguageLabel = (lang: string) => {
  const normalized = lang.trim().toLowerCase()
  if (!normalized) return "TXT"
  return LANGUAGE_LABEL_MAP[normalized] || normalized.toUpperCase()
}

export const hashString = (value: string) => {
  let hash = 2166136261
  for (let index = 0; index < value.length; index += 1) {
    hash ^= value.charCodeAt(index)
    hash = Math.imul(hash, 16777619)
  }
  return (hash >>> 0).toString(36)
}
