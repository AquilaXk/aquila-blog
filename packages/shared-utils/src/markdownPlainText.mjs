import {
  CALLOUT_TOKEN_TO_KIND,
  parseCalloutDirectiveOpening,
} from "./calloutSyntax.mjs"

export const markdownToPlainText = (markdown) => {
  const codeSlots = []
  const stashCode = (raw) => {
    const idx = codeSlots.length
    codeSlots.push(raw)
    return `\uE030CODE${idx}\uE031`
  }

  let text = String(markdown || "")
    .replace(/\r\n/g, "\n")
    .replace(/(?:`{3,}|~{3,})mermaid[^\n]*\n[\s\S]*?(?:`{3,}|~{3,})/gi, " ")
    .replace(/(`{3,}|~{3,})[^\n]*\n([\s\S]*?)\1/g, (_, _fence, inner) => stashCode(inner))
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/`([^`\n]+)`/g, (_, inner) => stashCode(inner))
    .replace(/<((?:https?:\/\/|mailto:)[^>\s]+)>/gi, "$1")
    .replace(/\{\{color:[^|}]+\|([^}]+)\}\}/g, "$1")
    .replace(/==([^=\n]+)==/g, "$1")
    .replace(/^[ \t]*:{3,}[a-zA-Z0-9_-]+[^\n]*/gm, (line) => {
      const callout = parseCalloutDirectiveOpening(line)
      if (callout) return callout.title ? ` ${callout.title} ` : " "
      const titleAttr = /(?:^|\s)title=(?:"((?:\\.|[^"\\])*)"|'((?:\\.|[^'\\])*)')(?=\s|$)/i.exec(line)
      if (titleAttr) {
        const rawTitle = (titleAttr[1] ?? titleAttr[2] ?? "").replace(/\\(["'\\])/g, "$1").trim()
        return rawTitle ? ` ${rawTitle} ` : " "
      }
      return " "
    })
    .replace(/:{3,}/g, " ")
    .replace(
      /^[ \t]*>[ \t]*(?:\*\*|__)?\[!([A-Za-z0-9_-]+)\][+-]?(?:\*\*|__)?(?=[ \t]|$)/gm,
      (full, token) => (Object.hasOwn(CALLOUT_TOKEN_TO_KIND, String(token).toUpperCase()) ? " " : full)
    )
    .replace(/\[\[([^\]|]+)\|([^\]]+)\]\]/g, "$2")
    .replace(/\[\[([^\]]+)\]\]/g, "$1")
    .replace(/!\[([^\]]*)\]\([^)]+\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]+\)/g, "$1")
    .replace(/^[ \t]*\|?(?:[ \t]*:?-{3,}:?[ \t]*\|)+[ \t]*:?-{3,}:?[ \t]*\|?[ \t]*$/gm, " ")
    .replace(/^[ \t]*(?:-{3,}|\*{3,}|_{3,})[ \t]*$/gm, " ")
    .replace(/<\/?[a-zA-Z][a-zA-Z0-9-]*(?:\s+[^<>]*)?\s*\/?>/g, " ")
    .replace(/[#>*_`~|]/g, " ")

  if (codeSlots.length > 0) {
    text = text.replace(/\uE030CODE(\d+)\uE031/g, (_, idx) => codeSlots[Number(idx)] ?? "")
  }

  return text.replace(/\s+/g, " ").trim()
}
