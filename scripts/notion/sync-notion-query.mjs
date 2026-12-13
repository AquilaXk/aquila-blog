/**
 * Notion database query and recursive block tree fetching helpers for Notion sync.
 */
import { iteratePaginatedAPI, NotionRestError } from "./notion-rest-client.mjs"
import { normalizeNotionId } from "./sync-cache-and-props.mjs"

// 근거·제약 고정 값: 비신뢰/비정상 Notion 응답 상한이다.
const MAX_NOTION_PAGES = 500
const MAX_BLOCKS_PER_PAGE = 2_000
const MAX_BLOCK_DEPTH = 8

const isNotionValidationError = (error) => {
  if (error instanceof NotionRestError && error.code === "validation_error") {
    return true
  }
  return error?.code === "validation_error" || String(error?.message || "").includes("validation_error")
}

export const queryPublishedPages = async (notion, dataSourceId) => {
  const pages = []
  let startCursor = undefined
  let statusFilterKey = "select"

  while (pages.length < MAX_NOTION_PAGES) {
    const buildQueryArgs = (filterKey) => ({
      data_source_id: dataSourceId,
      result_type: "page",
      filter: {
        property: "Status",
        [filterKey]: { equals: "Published" },
      },
      page_size: 100,
      ...(startCursor ? { start_cursor: startCursor } : {}),
    })

    let response
    try {
      response = await notion.dataSources.query(buildQueryArgs(statusFilterKey))
    } catch (error) {
      if (statusFilterKey === "select" && isNotionValidationError(error)) {
        statusFilterKey = "status"
        response = await notion.dataSources.query(buildQueryArgs(statusFilterKey))
      } else {
        throw error
      }
    }

    for (const page of response.results || []) {
      if (page?.object && page.object !== "page") continue
      pages.push(page)
      if (pages.length >= MAX_NOTION_PAGES) break
    }

    if (!response.has_more || !response.next_cursor) break
    startCursor = response.next_cursor
  }

  return pages
}

/**
 * Fetches Notion block children recursively, resolving `synced_block` references
 * (`synced_from.block_id`) against the source block ID while blocking circular references.
 */
export const fetchBlockTree = async (
  notion,
  blockId,
  budget = { count: 0 },
  depth = 0,
  visited = new Set([normalizeNotionId(blockId)]),
  limiter = null
) => {
  if (depth > MAX_BLOCK_DEPTH || budget.count >= MAX_BLOCKS_PER_PAGE) return []
  const blocks = []

  const listChildren = async (args) =>
    limiter ? limiter.run(() => notion.blocks.children.list(args)) : notion.blocks.children.list(args)

  for await (const block of iteratePaginatedAPI(listChildren, {
    block_id: blockId,
    page_size: 100,
  })) {
    if (budget.count >= MAX_BLOCKS_PER_PAGE) break
    budget.count += 1

    let childTargetId = null
    if (block.type === "synced_block") {
      const syncedFromId = normalizeNotionId(block.synced_block?.synced_from?.block_id)
      if (syncedFromId) {
        childTargetId = syncedFromId
      } else if (block.has_children) {
        childTargetId = normalizeNotionId(block.id)
      }
    } else if (
      Boolean(block.has_children) &&
      block.type !== "child_page" &&
      block.type !== "child_database"
    ) {
      childTargetId = normalizeNotionId(block.id)
    }

    let children = []
    if (childTargetId) {
      const currentBlockId = normalizeNotionId(block.id)
      const isCycle = visited.has(childTargetId)
      if (!isCycle) {
        const nextVisited = new Set(visited)
        if (currentBlockId) nextVisited.add(currentBlockId)
        nextVisited.add(childTargetId)
        children = await fetchBlockTree(
          notion,
          childTargetId,
          budget,
          depth + 1,
          nextVisited,
          limiter
        )
      }
    }

    blocks.push({ ...block, children })
  }

  return blocks
}
