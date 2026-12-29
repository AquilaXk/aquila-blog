import type { Plugin } from "unified"
import {
  restoreProtectedInlineText,
  type ProtectedInlineSentinels,
  type ProtectedMarkdownState,
} from "./inlineMathGuardModel"

const restoreRawTokensInString = (value: string, state: ProtectedMarkdownState): string => {
  if (!value.includes(state.sentinels.prefix)) return value
  let restored = value
  for (const entry of state.tokens) {
    restored = restored.replaceAll(entry.token, entry.raw)
  }
  return restored
}

const RAW_RESTORE_MDAST_TYPES = new Set(["code", "inlineCode", "html", "math", "inlineMath"])
const ATTR_RESTORE_MDAST_TYPES = new Set(["image", "link", "definition"])
const ATTR_RESTORE_KEYS = ["alt", "title", "url"] as const

type MutableAstNode = {
  type?: unknown
  identifier?: unknown
  value?: unknown
  lang?: unknown
  meta?: unknown
  alt?: unknown
  title?: unknown
  url?: unknown
  data?: { hChildren?: unknown }
  children?: unknown
}

const restoreRawInHastSubtree = (nodes: unknown, state: ProtectedMarkdownState): void => {
  if (!Array.isArray(nodes)) return
  for (const child of nodes) {
    if (!child || typeof child !== "object") continue
    const record = child as MutableAstNode
    if (typeof record.value === "string") {
      record.value = restoreRawTokensInString(record.value, state)
    }
    restoreRawInHastSubtree(record.children, state)
  }
}

const restoreUnescapedAttributesOnNode = (
  node: MutableAstNode,
  sentinels: ProtectedInlineSentinels
): void => {
  for (const key of ATTR_RESTORE_KEYS) {
    const current = node[key]
    if (typeof current === "string") {
      node[key] = restoreProtectedInlineText(current, sentinels)
    }
  }
}

const collectDefinedIdentifiers = (node: unknown, definedIds: Set<string>): void => {
  if (!node || typeof node !== "object") return
  const current = node as MutableAstNode
  if (current.type === "definition") {
    const id = typeof current.identifier === "string" ? current.identifier.toUpperCase() : ""
    if (id) definedIds.add(id)
  }
  if (!Array.isArray(current.children)) return
  for (const child of current.children) {
    collectDefinedIdentifiers(child, definedIds)
  }
}

const restoreRawMdastNode = (
  node: MutableAstNode,
  nodeType: string,
  state: ProtectedMarkdownState
): void => {
  if (typeof node.value === "string") {
    node.value = restoreRawTokensInString(node.value, state)
  }
  if (nodeType === "code") {
    if (typeof node.lang === "string") {
      node.lang = restoreProtectedInlineText(node.lang, state.sentinels)
    }
    if (typeof node.meta === "string") {
      node.meta = restoreProtectedInlineText(node.meta, state.sentinels)
    }
  }
  restoreRawInHastSubtree(node.data?.hChildren, state)
}

const shouldRestoreNodeAttributes = (
  node: MutableAstNode,
  nodeType: string,
  definedIds: ReadonlySet<string>
): boolean => {
  if (ATTR_RESTORE_MDAST_TYPES.has(nodeType)) return true
  if (nodeType !== "imageReference") return false
  const id = typeof node.identifier === "string" ? node.identifier.toUpperCase() : ""
  return Boolean(id) && definedIds.has(id)
}

const walkMdastRestoreProtectedTokens = (
  node: unknown,
  state: ProtectedMarkdownState,
  definedIds: ReadonlySet<string>
): void => {
  if (!node || typeof node !== "object") return
  const current = node as MutableAstNode
  const nodeType = typeof current.type === "string" ? current.type : ""
  if (RAW_RESTORE_MDAST_TYPES.has(nodeType)) {
    restoreRawMdastNode(current, nodeType, state)
  } else if (shouldRestoreNodeAttributes(current, nodeType, definedIds)) {
    restoreUnescapedAttributesOnNode(current, state.sentinels)
  }
  if (!Array.isArray(current.children)) return
  for (const child of current.children) {
    walkMdastRestoreProtectedTokens(child, state, definedIds)
  }
}

export const remarkRestoreProtectedInlineTokens: Plugin<[ProtectedMarkdownState]> =
  (state: ProtectedMarkdownState) =>
  (tree: unknown): void => {
    if (state.tokens.length === 0) return
    const definedIds = new Set<string>()
    collectDefinedIdentifiers(tree, definedIds)
    walkMdastRestoreProtectedTokens(tree, state, definedIds)
  }

export const remarkRestoreProtectedInlineTokensFromVFile: Plugin<[]> =
  () =>
  (tree: unknown, file: { data?: Record<string, unknown> }): void => {
    const state = file.data?.protectedState as ProtectedMarkdownState | undefined
    if (!state || state.tokens.length === 0) return
    const definedIds = new Set<string>()
    collectDefinedIdentifiers(tree, definedIds)
    walkMdastRestoreProtectedTokens(tree, state, definedIds)
  }
