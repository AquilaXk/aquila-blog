#!/usr/bin/env node
/**
 * Builds (if stale) and serves the static Next.js export (`out/`) over HTTP
 * with GitHub Pages clean-URL semantics for Playwright E2E smoke tests.
 */
import fs from "node:fs"
import http from "node:http"
import path from "node:path"
import { spawnSync } from "node:child_process"
import { fileURLToPath } from "node:url"

const projectRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..")
const outDir = path.join(projectRoot, "out")
const indexHtmlPath = path.join(outDir, "index.html")
const baseUrl = process.env.PLAYWRIGHT_BASE_URL || "http://127.0.0.1:3100"
const resolvedPort = (() => {
  try {
    const url = new URL(baseUrl)
    return Number(url.port || (url.protocol === "https:" ? 443 : 80))
  } catch {
    return 3100
  }
})()

const MIME_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "application/javascript; charset=utf-8",
  ".mjs": "application/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".webp": "image/webp",
  ".gif": "image/gif",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
}

const watchedEntries = [
  "src",
  "packages",
  "content",
  "public",
  "package.json",
  "next.config.js",
  "site.config.js",
]

const getLatestMtimeMs = (targetPath) => {
  if (!fs.existsSync(targetPath)) return 0
  const stat = fs.statSync(targetPath)
  if (!stat.isDirectory()) return stat.mtimeMs
  let latest = stat.mtimeMs
  for (const entry of fs.readdirSync(targetPath, { withFileTypes: true })) {
    if (entry.name === ".next" || entry.name === "out" || entry.name === "node_modules") continue
    latest = Math.max(latest, getLatestMtimeMs(path.join(targetPath, entry.name)))
  }
  return latest
}

const needsBuild = () => {
  if (process.env.PLAYWRIGHT_SKIP_BUILD === "true" && fs.existsSync(indexHtmlPath)) return false
  if (!fs.existsSync(indexHtmlPath)) return true
  const outMtime = fs.statSync(indexHtmlPath).mtimeMs
  const srcMtime = watchedEntries.reduce(
    (maxMtime, entry) => Math.max(maxMtime, getLatestMtimeMs(path.join(projectRoot, entry))),
    0
  )
  return srcMtime > outMtime
}

if (needsBuild()) {
  const buildResult = spawnSync("yarn", ["build"], {
    cwd: projectRoot,
    stdio: "inherit",
    env: process.env,
  })
  if (buildResult.status !== 0) {
    process.exit(buildResult.status ?? 1)
  }
}

const resolveStaticFile = (rawPathname) => {
  let decoded
  try {
    decoded = decodeURIComponent(rawPathname)
  } catch {
    return null
  }
  const normalized = path.posix.normalize(decoded).replace(/^\/+/, "")
  if (normalized.startsWith("..") || normalized.includes("\0")) return null

  const candidates = []
  if (!normalized) {
    candidates.push(path.join(outDir, "index.html"))
  } else {
    candidates.push(path.join(outDir, normalized))
    candidates.push(path.join(outDir, `${normalized}.html`))
    candidates.push(path.join(outDir, normalized, "index.html"))
  }

  for (const candidate of candidates) {
    const resolved = path.resolve(candidate)
    if (!resolved.startsWith(`${outDir}${path.sep}`) && resolved !== outDir) continue
    if (fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      return resolved
    }
  }
  return null
}

const server = http.createServer((req, res) => {
  const url = new URL(req.url || "/", `http://127.0.0.1:${resolvedPort}`)
  const filePath = resolveStaticFile(url.pathname)
  if (!filePath) {
    const notFoundPage = path.join(outDir, "404.html")
    if (fs.existsSync(notFoundPage)) {
      res.writeHead(404, { "Content-Type": "text/html; charset=utf-8" })
      res.end(fs.readFileSync(notFoundPage))
      return
    }
    res.writeHead(404, { "Content-Type": "text/plain; charset=utf-8" })
    res.end("Not Found")
    return
  }

  const ext = path.extname(filePath).toLowerCase()
  const contentType = MIME_TYPES[ext] || "application/octet-stream"
  res.writeHead(200, { "Content-Type": contentType })
  fs.createReadStream(filePath).pipe(res)
})

server.listen(resolvedPort, "127.0.0.1", () => {
  console.log(`[playwright-static-server] serving ${outDir} at http://127.0.0.1:${resolvedPort}`)
})

const shutdown = () => {
  server.close(() => process.exit(0))
}
process.on("SIGINT", shutdown)
process.on("SIGTERM", shutdown)
