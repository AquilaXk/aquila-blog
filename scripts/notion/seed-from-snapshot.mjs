#!/usr/bin/env node
/**
 * Seeds Notion database pages from local `content/posts/*.md` files.
 * Idempotent: skips any post whose Slug or LegacyId already exists in the DB.
 *
 * Usage:
 *   NOTION_TOKEN=secret_xxx node scripts/notion/seed-from-snapshot.mjs [--dry-run]
 */
import fs from "node:fs"
import { createRequire } from "node:module"
import path from "node:path"
import { fileURLToPath } from "node:url"
import { isCodeFenceClosing, parseCodeFenceOpening } from "../../packages/shared-utils/src/index.mjs"
import { splitFrontmatter } from "./frontmatter.mjs"
import {
  CALLOUT_KIND_TO_NOTION,
  NOTION_EXPLICIT_QUOTE_MARKER,
  collectCalloutDirectiveBody,
  parseCalloutDirectiveOpening,
  parseCalloutHeaderLine,
  stripOuterBoldDelimiters,
} from "./callout-syntax.mjs"
import { iteratePaginatedAPI } from "./notion-rest-client.mjs"
import {
  DEFAULT_NOTION_DATA_SOURCE_ID,
  DEFAULT_NOTION_DATABASE_ID,
  createNotionClient,
  isSafeStaticPostImagePath,
  resolveNotionDataSourceId,
} from "./sync-posts.mjs"
import { MAX_IMAGE_FILE_BYTES, readBoundedRegularFileBuffer } from "./image-lqip.mjs"

const require = createRequire(import.meta.url)
const { CONFIG } = require("../../site.config.js")

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url))
const REPO_ROOT = path.resolve(SCRIPT_DIR, "../..")
const CONTENT_POSTS_DIR = path.join(REPO_ROOT, "content", "posts")
const PUBLIC_IMAGES_DIR = path.join(REPO_ROOT, "public", "post-images")
const DEFAULT_SITE_URL = String(CONFIG.link || "https://www.aquilaxk.site").replace(/\/+$/, "")

// 근거·제약 고정 값: Notion API 리치텍스트(2,000자), 블록 append(100개), 기존 행 조회 상한 안전 마진이다.
const MAX_RICH_TEXT_LEN = 1_900
const MAX_BLOCKS_PER_APPEND = 95
const MAX_EXISTING_SCAN = 2_000

const EXT_TO_MIME = {
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".png": "image/png",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
}

const NOTION_CODE_LANGUAGES = new Set([
  "abap", "arduino", "bash", "basic", "c", "clojure", "coffeescript", "c++", "c#", "css",
  "dart", "diff", "docker", "elixir", "elm", "erlang", "flow", "fortran", "f#", "gherkin",
  "glsl", "go", "graphql", "groovy", "haskell", "html", "java", "javascript", "json", "julia",
  "kotlin", "latex", "less", "lisp", "livescript", "lua", "makefile", "markdown", "markup",
  "matlab", "mermaid", "nix", "objective-c", "ocaml", "pascal", "perl", "php", "plain text",
  "powershell", "prolog", "protobuf", "python", "r", "reason", "ruby", "rust", "sass", "scala",
  "scheme", "scss", "shell", "sql", "swift", "typescript", "vb.net", "verilog", "vhdl",
  "visual basic", "webassembly", "xml", "yaml",
])

const CODE_LANG_ALIAS_MAP = {
  text: "plain text",
  txt: "plain text",
  plaintext: "plain text",
  js: "javascript",
  jsx: "javascript",
  mjs: "javascript",
  cjs: "javascript",
  ts: "typescript",
  tsx: "typescript",
  sh: "bash",
  zsh: "bash",
  yml: "yaml",
  cpp: "c++",
  csharp: "c#",
  cs: "c#",
  fsharp: "f#",
  dockerfile: "docker",
  kt: "kotlin",
  py: "python",
  rb: "ruby",
  rs: "rust",
  md: "markdown",
}

export const normalizeNotionCodeLanguage = (rawLang) => {
  const lower = String(rawLang || "").trim().toLowerCase()
  if (!lower) return "plain text"
  const mapped = Object.hasOwn(CODE_LANG_ALIAS_MAP, lower) ? CODE_LANG_ALIAS_MAP[lower] : lower
  return NOTION_CODE_LANGUAGES.has(mapped) ? mapped : "plain text"
}

const chunkText = (value, maxLen = MAX_RICH_TEXT_LEN, annotations = null) => {
  const str = String(value ?? "")
  if (!str) return []
  const chunks = []
  for (let i = 0; i < str.length; i += maxLen) {
    chunks.push({
      type: "text",
      text: { content: str.slice(i, i + maxLen) },
      ...(annotations ? { annotations } : {}),
    })
  }
  return chunks
}

const buildNotionCalloutBlock = (kind, title, bodyText) => {
  const visual = CALLOUT_KIND_TO_NOTION[kind] || CALLOUT_KIND_TO_NOTION.info
  const cleanTitle = stripOuterBoldDelimiters(title)
  const cleanBody = String(bodyText || "").trim()
  const richText =
    cleanTitle && cleanBody
      ? [
          ...chunkText(cleanTitle, MAX_RICH_TEXT_LEN, { bold: true }),
          ...chunkText(`\n${cleanBody}`, MAX_RICH_TEXT_LEN),
        ]
      : chunkText(cleanTitle || cleanBody, MAX_RICH_TEXT_LEN)
  return {
    object: "block",
    type: "callout",
    callout: {
      rich_text: richText,
      icon: { type: "emoji", emoji: visual.emoji },
      color: visual.color,
    },
  }
}

const isHeadingLine = (trimmed) => /^#{1,6}\s+.+$/.test(trimmed)
const isFenceLine = (trimmed) => parseCodeFenceOpening(trimmed) !== null
const isDirectiveLine = (trimmed) => /^:{3,}/.test(trimmed)
const isDividerLine = (trimmed) => trimmed === "---" || trimmed === "***"
const isQuoteLine = (trimmed) => trimmed.startsWith(">")
const isBulletLine = (trimmed) => /^[-*+]\s+.+$/.test(trimmed)
const isOrderedLine = (trimmed) => /^\d+\.\s+.+$/.test(trimmed)

const isBlockStarterLine = (trimmed) =>
  !trimmed ||
  isFenceLine(trimmed) ||
  isDirectiveLine(trimmed) ||
  isDividerLine(trimmed) ||
  isHeadingLine(trimmed) ||
  isQuoteLine(trimmed) ||
  isBulletLine(trimmed) ||
  isOrderedLine(trimmed)

export const markdownToNotionBlocks = (markdown) => {
  const lines = String(markdown || "").split(/\r?\n/)
  const blocks = []
  let i = 0

  while (i < lines.length) {
    const prevIndex = i
    const line = lines[i]
    const trimmed = line.trim()

    if (!trimmed) {
      i += 1
      continue
    }

    const openedFence = parseCodeFenceOpening(trimmed)
    if (openedFence) {
      const rawLang = openedFence.infoTrimmed.split(/\s+/)[0] || ""
      const codeLines = []
      i += 1
      while (i < lines.length && !isCodeFenceClosing(lines[i], openedFence)) {
        codeLines.push(lines[i])
        i += 1
      }
      if (i < lines.length) i += 1
      blocks.push({
        object: "block",
        type: "code",
        code: {
          rich_text: chunkText(codeLines.join("\n")),
          language: normalizeNotionCodeLanguage(rawLang),
        },
      })
      continue
    }

    if (isDividerLine(trimmed)) {
      blocks.push({ object: "block", type: "divider", divider: {} })
      i += 1
      continue
    }

    const headingMatch = trimmed.match(/^(#{1,6})\s+(.+)$/)
    if (headingMatch) {
      const level = Math.min(3, headingMatch[1].length)
      const type = `heading_${level}`
      blocks.push({
        object: "block",
        type,
        [type]: { rich_text: chunkText(headingMatch[2].trim()) },
      })
      i += 1
      continue
    }

    const calloutDirective = parseCalloutDirectiveOpening(trimmed)
    if (calloutDirective) {
      const { closedIndex, bodyLines } = collectCalloutDirectiveBody(
        lines,
        i + 1,
        calloutDirective.fenceLength
      )
      if (closedIndex >= 0) {
        blocks.push(
          buildNotionCalloutBlock(calloutDirective.kind, calloutDirective.title, bodyLines.join("\n"))
        )
        i = closedIndex + 1
        continue
      }
    }

    if (isQuoteLine(trimmed)) {
      const quoteLines = []
      while (i < lines.length && lines[i].trim().startsWith(">")) {
        quoteLines.push(lines[i].trim().replace(/^>\s?/, ""))
        i += 1
      }
      const firstNonBlankIdx = quoteLines.findIndex((row) => row.trim().length > 0)
      const isCodeIndented = firstNonBlankIdx >= 0 && /^(?: {4}|\t)/.test(quoteLines[firstNonBlankIdx])
      const hasBodyLine =
        firstNonBlankIdx >= 0 && quoteLines.slice(firstNonBlankIdx + 1).some((row) => row.trim().length > 0)
      const parsedCallout =
        firstNonBlankIdx >= 0 && !isCodeIndented
          ? parseCalloutHeaderLine(quoteLines[firstNonBlankIdx], { allowLegacyEmoji: hasBodyLine })
          : null
      if (parsedCallout && !parsedCallout.foldable) {
        const bodyText = quoteLines.slice(firstNonBlankIdx + 1).join("\n")
        blocks.push(buildNotionCalloutBlock(parsedCallout.kind, parsedCallout.title, bodyText))
      } else {
        const cleanedQuoteLines =
          firstNonBlankIdx >= 0 && quoteLines[firstNonBlankIdx].trim() === NOTION_EXPLICIT_QUOTE_MARKER
            ? quoteLines.filter((_, idx) => idx !== firstNonBlankIdx)
            : quoteLines
        blocks.push({
          object: "block",
          type: "quote",
          quote: { rich_text: chunkText(cleanedQuoteLines.join("\n")) },
        })
      }
      continue
    }

    const bulletMatch = trimmed.match(/^[-*+]\s+(.+)$/)
    if (bulletMatch) {
      blocks.push({
        object: "block",
        type: "bulleted_list_item",
        bulleted_list_item: { rich_text: chunkText(bulletMatch[1]) },
      })
      i += 1
      continue
    }

    const orderedMatch = trimmed.match(/^\d+\.\s+(.+)$/)
    if (orderedMatch) {
      blocks.push({
        object: "block",
        type: "numbered_list_item",
        numbered_list_item: { rich_text: chunkText(orderedMatch[1]) },
      })
      i += 1
      continue
    }

    const paraLines = []
    while (i < lines.length && !isBlockStarterLine(lines[i].trim())) {
      paraLines.push(lines[i])
      i += 1
    }
    if (i === prevIndex) {
      paraLines.push(lines[i])
      i += 1
    }
    const text = paraLines.join("\n").trim()
    if (text) {
      blocks.push({
        object: "block",
        type: "paragraph",
        paragraph: { rich_text: chunkText(text) },
      })
    }
  }

  return blocks
}

const DEFAULT_DB_SCHEMA = {
  TitleKey: "Title",
  Status: "select",
  Category: "select",
  Thumbnail: "files",
}

export const buildNotionPageProperties = (
  data,
  { schema = DEFAULT_DB_SCHEMA, siteUrl = DEFAULT_SITE_URL, uploadedThumbnail = null } = {}
) => {
  const slug = String(data.slug || "").trim()
  const legacyId = typeof data.legacyId === "number" ? data.legacyId : null
  const [rawThumbUrl, thumbHash] = String(data.thumbnail || "").split("#")
  const absoluteThumbUrl =
    rawThumbUrl && rawThumbUrl.startsWith("/") ? `${siteUrl}${rawThumbUrl}` : rawThumbUrl

  const titleKey = schema.TitleKey || "Title"
  const statusType = schema.Status || "select"
  const categoryType = schema.Category || "select"
  const thumbnailType = schema.Thumbnail || "files"

  const categories = Array.isArray(data.category)
    ? data.category.map((v) => String(v).trim()).filter(Boolean)
    : []

  const properties = {
    [titleKey]: { title: chunkText(data.title || slug) },
    Status:
      statusType === "status"
        ? { status: { name: "Published" } }
        : { select: { name: "Published" } },
    Listed: { checkbox: data.listed !== false },
    ...(legacyId !== null ? { LegacyId: { number: legacyId } } : {}),
    Slug: { rich_text: chunkText(slug) },
    ...(categories.length > 0
      ? categoryType === "multi_select"
        ? { Category: { multi_select: categories.map((name) => ({ name })) } }
        : { Category: { select: { name: categories[0] } } }
      : {}),
    ...(Array.isArray(data.tags) && data.tags.length > 0
      ? { Tags: { multi_select: data.tags.map((name) => ({ name: String(name) })) } }
      : {}),
    ...(data.summary ? { Summary: { rich_text: chunkText(data.summary) } } : {}),
    ...(data.seriesName ? { Series: { rich_text: chunkText(data.seriesName) } } : {}),
    ...(typeof data.seriesOrder === "number" ? { SeriesOrder: { number: data.seriesOrder } } : {}),
    ...(data.publishedAt ? { PublishedAt: { date: { start: data.publishedAt } } } : {}),
    ...(thumbHash ? { ThumbnailFocus: { rich_text: chunkText(`#${thumbHash}`) } } : {}),
    ...(data.canonicalUrl ? { CanonicalUrl: { url: data.canonicalUrl } } : {}),
  }

  if (uploadedThumbnail?.id && thumbnailType === "files") {
    properties.Thumbnail = {
      files: [
        {
          name: uploadedThumbnail.name || path.basename(rawThumbUrl) || "thumbnail",
          type: "file_upload",
          file_upload: { id: uploadedThumbnail.id },
        },
      ],
    }
  } else if (absoluteThumbUrl) {
    if (thumbnailType === "files") {
      properties.Thumbnail = {
        files: [
          {
            name: path.basename(rawThumbUrl) || "thumbnail",
            type: "external",
            external: { url: absoluteThumbUrl },
          },
        ],
      }
    } else if (thumbnailType === "url") {
      properties.Thumbnail = { url: absoluteThumbUrl }
    } else {
      properties.Thumbnail = { rich_text: chunkText(rawThumbUrl) }
    }
  }

  return properties
}

export const uploadLocalThumbnail = async (
  notion,
  rawThumbnail,
  { publicImagesDir = PUBLIC_IMAGES_DIR } = {}
) => {
  const [basePath] = String(rawThumbnail || "").split("#")
  if (!basePath || !basePath.startsWith("/post-images/")) return null
  if (!isSafeStaticPostImagePath(basePath, publicImagesDir)) {
    throw new Error(`Refused unsafe local thumbnail path: ${basePath}`)
  }

  const filename = basePath.slice("/post-images/".length)
  const localPath = path.join(publicImagesDir, filename)
  const read = readBoundedRegularFileBuffer(localPath, MAX_IMAGE_FILE_BYTES)
  if (read.status === "missing") return null
  if (read.status !== "ok") {
    throw new Error(`Local thumbnail is not a valid regular file within upload byte budget: ${filename}`)
  }

  const ext = path.extname(filename).toLowerCase()
  const contentType = EXT_TO_MIME[ext] || "application/octet-stream"
  const fileBuffer = read.buffer

  const created = await notion.fileUploads.create({
    mode: "single_part",
    filename,
    content_type: contentType,
  })
  const uploaded = await notion.fileUploads.send({
    file_upload_id: created.id,
    file: {
      filename,
      data: new Blob([fileBuffer], { type: contentType }),
    },
  })
  if (uploaded?.status && uploaded.status !== "uploaded") {
    throw new Error(`Notion file upload did not complete (status=${uploaded.status}) for ${filename}`)
  }
  return { id: uploaded?.id || created.id, name: filename }
}

const resolveTitlePropertyKey = (props) => {
  if (props?.Title?.type === "title") return "Title"
  for (const [key, value] of Object.entries(props || {})) {
    if (value?.type === "title") return key
  }
  return DEFAULT_DB_SCHEMA.TitleKey
}

const fetchDatabasePropertyTypes = async (notion, { dataSourceId, databaseId }) => {
  try {
    const ds = await notion.dataSources.retrieve({ data_source_id: dataSourceId })
    const props = ds?.properties || {}
    return {
      TitleKey: resolveTitlePropertyKey(props),
      Status: props.Status?.type || DEFAULT_DB_SCHEMA.Status,
      Category: props.Category?.type || DEFAULT_DB_SCHEMA.Category,
      Thumbnail: props.Thumbnail?.type || DEFAULT_DB_SCHEMA.Thumbnail,
    }
  } catch {
    try {
      const db = await notion.databases.retrieve({ database_id: databaseId })
      const props = db?.properties || {}
      return {
        TitleKey: resolveTitlePropertyKey(props),
        Status: props.Status?.type || DEFAULT_DB_SCHEMA.Status,
        Category: props.Category?.type || DEFAULT_DB_SCHEMA.Category,
        Thumbnail: props.Thumbnail?.type || DEFAULT_DB_SCHEMA.Thumbnail,
      }
    } catch {
      return DEFAULT_DB_SCHEMA
    }
  }
}

const fetchExistingSlugsAndIds = async (notion, dataSourceId) => {
  const slugs = new Set()
  const legacyIds = new Set()
  let scanned = 0
  for await (const item of iteratePaginatedAPI(notion.dataSources.query, {
    data_source_id: dataSourceId,
    page_size: 100,
  })) {
    scanned += 1
    const slug = (item.properties?.Slug?.rich_text || []).map((t) => t.plain_text).join("").trim()
    if (slug) slugs.add(slug)
    const legacyId = item.properties?.LegacyId?.number
    if (typeof legacyId === "number") legacyIds.add(legacyId)
    if (scanned >= MAX_EXISTING_SCAN) break
  }
  return { slugs, legacyIds }
}

export const seedNotionFromSnapshot = async ({
  dryRun = false,
  uploadThumbnails = true,
  token = process.env.NOTION_TOKEN?.trim() || "",
  databaseId = process.env.NOTION_DATABASE_ID?.trim() || DEFAULT_NOTION_DATABASE_ID,
  dataSourceId = process.env.NOTION_DATA_SOURCE_ID?.trim() || "",
  postsDir = CONTENT_POSTS_DIR,
  publicImagesDir = PUBLIC_IMAGES_DIR,
  siteUrl = DEFAULT_SITE_URL,
  fetchImpl = fetch,
  notionClient = null,
} = {}) => {
  if (!dryRun && !token && !notionClient) {
    throw new Error("[notion-seed] NOTION_TOKEN is required (or pass --dry-run)")
  }

  const files = fs
    .readdirSync(postsDir)
    .filter((f) => f.endsWith(".md"))
    .sort()

  const notion = dryRun ? null : notionClient || createNotionClient(token, { fetchImpl })
  const resolvedDataSourceId = dryRun
    ? String(dataSourceId || "").trim() || DEFAULT_NOTION_DATA_SOURCE_ID || databaseId
    : await resolveNotionDataSourceId(notion, { databaseId, dataSourceId })

  const schema = dryRun
    ? DEFAULT_DB_SCHEMA
    : await fetchDatabasePropertyTypes(notion, { dataSourceId: resolvedDataSourceId, databaseId })

  const existing = dryRun
    ? { slugs: new Set(), legacyIds: new Set() }
    : await fetchExistingSlugsAndIds(notion, resolvedDataSourceId)

  let created = 0
  let skipped = 0

  for (const file of files) {
    const raw = fs.readFileSync(path.join(postsDir, file), "utf8")
    const { data, body } = splitFrontmatter(raw)
    const slug = String(data.slug || "").trim()
    const legacyId = typeof data.legacyId === "number" ? data.legacyId : null

    if ((slug && existing.slugs.has(slug)) || (legacyId !== null && existing.legacyIds.has(legacyId))) {
      console.log(`[notion-seed] skip existing: ${file}`)
      skipped += 1
      continue
    }

    const blocks = markdownToNotionBlocks(body)
    let uploadedThumbnail = null
    if (!dryRun && uploadThumbnails && schema.Thumbnail === "files" && data.thumbnail) {
      try {
        uploadedThumbnail = await uploadLocalThumbnail(notion, data.thumbnail, { publicImagesDir })
      } catch (error) {
        console.warn(
          `[notion-seed] thumbnail upload skipped for ${file}, falling back to external URL:`,
          error?.message || error
        )
      }
    }

    const properties = buildNotionPageProperties(data, {
      schema,
      siteUrl,
      uploadedThumbnail,
    })

    if (dryRun) {
      console.log(`[notion-seed] [dry-run] would create: ${file} (${blocks.length} blocks)`)
      created += 1
      continue
    }

    const page = await notion.pages.create({
      parent: { data_source_id: resolvedDataSourceId },
      properties,
      children: blocks.slice(0, MAX_BLOCKS_PER_APPEND),
    })

    for (let offset = MAX_BLOCKS_PER_APPEND; offset < blocks.length; offset += MAX_BLOCKS_PER_APPEND) {
      await notion.blocks.children.append({
        block_id: page.id,
        children: blocks.slice(offset, offset + MAX_BLOCKS_PER_APPEND),
      })
    }

    console.log(`[notion-seed] created: ${file} -> ${page.id} (${blocks.length} blocks)`)
    created += 1
  }

  console.log(`[notion-seed] done: created=${created}, skipped=${skipped}`)
  return { created, skipped }
}

const main = async () => {
  const dryRun = process.argv.includes("--dry-run")
  const uploadThumbnails = !process.argv.includes("--external-thumbs")
  await seedNotionFromSnapshot({ dryRun, uploadThumbnails })
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((error) => {
    console.error("[notion-seed] failed:", error)
    process.exit(1)
  })
}
