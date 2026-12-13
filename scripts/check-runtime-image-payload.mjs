#!/usr/bin/env node
/**
 * GitHub Pages static export payload budget guard.
 * Measures `out/` total file size and verifies required static export files exist.
 */
import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const frontRoot = path.resolve(scriptDir, "..")

// 근거·제약 고정 값: GitHub Pages 정적 배포 산출물(out/)의 상한 예산(100MB SI)이다.
export const STATIC_EXPORT_PAYLOAD_LIMIT_BYTES = 100_000_000
export const STATIC_EXPORT_SOURCES = ["out"]
export const REQUIRED_STATIC_EXPORT_FILES = [
  "index.html",
  "404.html",
  "CNAME",
  ".nojekyll",
  "sitemap.xml",
  "robots.txt",
  "rss.xml",
  "feed.json",
  "search-index.json",
]

/**
 * @param {string} absoluteDir
 * @returns {{ bytes: number, fileCount: number }}
 */
export const measureTree = (absoluteDir) => {
  let bytes = 0
  let fileCount = 0
  const stack = [absoluteDir]

  while (stack.length > 0) {
    const current = /** @type {string} */ (stack.pop())
    for (const entry of fs.readdirSync(current, { withFileTypes: true })) {
      const entryPath = path.join(current, entry.name)
      if (entry.isDirectory()) {
        stack.push(entryPath)
        continue
      }
      if (!entry.isFile()) continue
      bytes += fs.statSync(entryPath).size
      fileCount += 1
    }
  }

  return { bytes, fileCount }
}

/**
 * @param {{ projectRoot: string, limitBytes?: number }} options
 */
export const evaluateStaticExportPayload = ({
  projectRoot,
  limitBytes = STATIC_EXPORT_PAYLOAD_LIMIT_BYTES,
}) => {
  const outDir = path.join(projectRoot, "out")
  if (!fs.existsSync(outDir)) {
    throw new Error("static export directory not found: out (run `yarn build` first)")
  }

  const missingFiles = REQUIRED_STATIC_EXPORT_FILES.filter(
    (rel) => !fs.existsSync(path.join(outDir, rel))
  )
  const measured = measureTree(outDir)

  return {
    outDir,
    totalBytes: measured.bytes,
    fileCount: measured.fileCount,
    limitBytes,
    remainingBytes: limitBytes - measured.bytes,
    overBudget: measured.bytes > limitBytes,
    missingFiles,
  }
}

const toMb = (bytes) => (bytes / 1_000_000).toFixed(2)

const main = () => {
  const result = evaluateStaticExportPayload({
    projectRoot: frontRoot,
    limitBytes: STATIC_EXPORT_PAYLOAD_LIMIT_BYTES,
  })

  if (result.missingFiles.length > 0) {
    console.error(
      `[static-payload] missing required export files in out/: ${result.missingFiles.join(", ")}`
    )
    process.exit(1)
  }

  const summary =
    `[static-payload] out=${toMb(result.totalBytes)}MB (${result.fileCount} files) ` +
    `budget=${toMb(result.limitBytes)}MB remaining=${toMb(result.remainingBytes)}MB`

  if (result.overBudget) {
    console.error(`::error::${summary}`)
    process.exit(1)
  }

  console.log(`${summary} status=OK`)
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main()
}
