import fs from "node:fs"
import path from "node:path"
import { fileURLToPath } from "node:url"
import zlib from "node:zlib"

const invocationCwd = process.cwd()
const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const frontRoot = path.resolve(scriptDir, "..")

const resolvePath = (baseDir, value) =>
  path.isAbsolute(value) ? value : path.join(baseDir, value)

const detectProjectRoot = () => {
  const candidates = [invocationCwd, frontRoot]
  for (const candidate of candidates) {
    const candidateManifestPath = path.join(candidate, ".next", "build-manifest.json")
    if (fs.existsSync(candidateManifestPath)) {
      return candidate
    }
  }
  return frontRoot
}

const parseRouteList = (rawValue) =>
  String(rawValue || "")
    .split(",")
    .map((route) => route.trim())
    .filter(Boolean)

const parsePositiveKbCap = (envName, defaultKb) => {
  const raw = process.env[envName]
  const parsed = raw === undefined || raw.trim() === "" ? defaultKb : Number(raw)
  if (!Number.isFinite(parsed) || parsed <= 0) {
    console.error(`[bundle-size] invalid ${envName}: ${raw}`)
    process.exit(1)
  }
  return Math.ceil(parsed * 1024)
}

const projectRoot = detectProjectRoot()
const nextDir = path.join(projectRoot, ".next")
const manifestPath = path.join(nextDir, "build-manifest.json")
const baselinePath = resolvePath(
  projectRoot,
  process.env.BUNDLE_BASELINE_PATH || "scripts/bundle-budget-baseline.json"
)
const reportDir = resolvePath(projectRoot, process.env.BUNDLE_REPORT_DIR || "test-results/bundle-size")
const enforcementMode = (process.env.BUNDLE_BUDGET_ENFORCEMENT || "strict").toLowerCase()
const marginPercent = Number(process.env.BUNDLE_BUDGET_MARGIN_PERCENT || "5")

const DEFAULT_BASELINE_ROUTES = ["/", "/posts/[id]", "/about", "/series"]
const DEFAULT_MONITORED_ROUTES = ["/tags", "/projects", "/easysubway", "/download"]

const baselineRouteList = parseRouteList(
  process.env.BUNDLE_ROUTES || DEFAULT_BASELINE_ROUTES.join(",")
)
const baselineRouteSet = new Set(baselineRouteList)
const monitoredRouteList = parseRouteList(
  process.env.BUNDLE_MONITORED_ROUTES ?? DEFAULT_MONITORED_ROUTES.join(",")
).filter((route) => !baselineRouteSet.has(route))
const routes = [...baselineRouteList, ...monitoredRouteList]

const metrics = ["raw", "gzip", "brotli"]

// 임의·조정 가능 값: 베이스라인 JSON 미등록 추가 감시 라우트의 비정상 번들 비대화를 잡기 위한 절대 상한.
const MONITORED_ABSOLUTE_CAP_BYTES = {
  raw: parsePositiveKbCap("BUNDLE_MONITORED_MAX_RAW_KB", 800),
  gzip: parsePositiveKbCap("BUNDLE_MONITORED_MAX_GZIP_KB", 260),
  brotli: parsePositiveKbCap("BUNDLE_MONITORED_MAX_BROTLI_KB", 225),
}

const writeBaselineMode = process.argv.includes("--write-baseline")

if (!Number.isFinite(marginPercent) || marginPercent < 0) {
  console.error(`[bundle-size] invalid margin percent: ${process.env.BUNDLE_BUDGET_MARGIN_PERCENT}`)
  process.exit(1)
}

if (!fs.existsSync(manifestPath)) {
  console.error(
    `[bundle-size] build-manifest.json not found. Run \`yarn build\` first. checked root=${projectRoot}`
  )
  process.exit(1)
}

const manifest = JSON.parse(fs.readFileSync(manifestPath, "utf8"))
const fileStatCache = new Map()

const statChunkFile = (chunkPath) => {
  const cached = fileStatCache.get(chunkPath)
  if (cached) return cached

  const absolutePath = path.join(nextDir, chunkPath)
  if (!fs.existsSync(absolutePath)) return null

  const buffer = fs.readFileSync(absolutePath)
  const stat = {
    raw: buffer.length,
    gzip: zlib.gzipSync(buffer, { level: 9 }).length,
    brotli: zlib.brotliCompressSync(buffer, {
      params: { [zlib.constants.BROTLI_PARAM_QUALITY]: 11 },
    }).length,
  }
  fileStatCache.set(chunkPath, stat)
  return stat
}

const getRouteChunkFiles = (route) => {
  const appFiles = manifest.pages?.["/_app"] ?? []
  const routeFiles = manifest.pages?.[route] ?? []
  return [...new Set([...appFiles, ...routeFiles].filter((file) => file.endsWith(".js")))]
}

const collectRouteStats = (route, { optional = false } = {}) => {
  const hasRouteEntry = Object.prototype.hasOwnProperty.call(manifest.pages ?? {}, route)
  if (!hasRouteEntry && optional) {
    return null
  }

  const chunkFiles = getRouteChunkFiles(route)
  if (chunkFiles.length === 0) {
    throw new Error(`no JS chunks found for route ${route}`)
  }

  const chunks = {}
  const totals = { raw: 0, gzip: 0, brotli: 0 }

  for (const file of chunkFiles) {
    const stat = statChunkFile(file)
    if (!stat) continue
    chunks[file] = stat
    for (const metric of metrics) {
      totals[metric] += stat[metric]
    }
  }

  return {
    chunkCount: Object.keys(chunks).length,
    chunks,
    totals,
  }
}

const collectCurrentStats = () => {
  const routeStats = {}
  for (const route of baselineRouteList) {
    routeStats[route] = collectRouteStats(route, { optional: false })
  }
  for (const route of monitoredRouteList) {
    const stats = collectRouteStats(route, { optional: true })
    if (stats) {
      routeStats[route] = stats
    } else {
      console.warn(`[bundle-size] monitored route ${route} not present in build-manifest.json; skipping`)
    }
  }
  return routeStats
}

const toKb = (value) => value / 1024

const ensureReportDirectory = () => {
  fs.mkdirSync(reportDir, { recursive: true })
}

const formatNullableKb = (value) => (value === null ? "-" : value.toFixed(1))

const writeReportFiles = (report) => {
  ensureReportDirectory()
  const jsonPath = path.join(reportDir, "bundle-size-report.json")
  const markdownPath = path.join(reportDir, "bundle-size-report.md")
  fs.writeFileSync(jsonPath, JSON.stringify(report, null, 2))

  const lines = []
  lines.push("# Bundle Budget Report")
  lines.push("")
  lines.push(`- mode: ${report.meta.enforcementMode}`)
  lines.push(`- marginPercent: ${report.meta.marginPercent}`)
  lines.push(`- baselinePath: ${report.meta.baselinePath}`)
  lines.push(`- generatedAt: ${report.meta.generatedAt}`)
  lines.push("")
  lines.push("| Route | Metric | Current (KB) | Baseline (KB) | Budget (KB) | Delta (KB) | Status |")
  lines.push("| --- | --- | ---: | ---: | ---: | ---: | --- |")

  for (const item of report.routes) {
    for (const metricResult of item.metrics) {
      const budgetLabel =
        item.mode === "monitored"
          ? `${metricResult.budgetKb.toFixed(1)} (cap)`
          : metricResult.budgetKb.toFixed(1)
      lines.push(
        `| ${item.route} | ${metricResult.metric} | ${metricResult.currentKb.toFixed(1)} | ${formatNullableKb(metricResult.baselineKb)} | ${budgetLabel} | ${formatNullableKb(metricResult.deltaKb)} | ${metricResult.status} |`
      )
    }
  }

  lines.push("")
  lines.push("## Top Chunk Increases")
  lines.push("")

  for (const metric of metrics) {
    lines.push(`### ${metric}`)
    const top = report.topChunkIncreases[metric]
    if (!top || top.length === 0) {
      lines.push("- none")
      lines.push("")
      continue
    }
    for (const entry of top) {
      lines.push(
        `- ${entry.route} | ${entry.chunk} | +${toKb(entry.deltaBytes).toFixed(1)}KB (current ${toKb(entry.currentBytes).toFixed(1)}KB)`
      )
    }
    lines.push("")
  }

  fs.writeFileSync(markdownPath, lines.join("\n"))
  console.log(`[bundle-size] report written: ${jsonPath}`)
  console.log(`[bundle-size] report written: ${markdownPath}`)
}

const buildTopChunkIncreases = (currentRoutes, baselineRoutes) => {
  const result = { raw: [], gzip: [], brotli: [] }

  for (const route of Object.keys(currentRoutes)) {
    const baselineChunks = baselineRoutes[route]?.chunks
    if (!baselineChunks) continue
    const currentChunks = currentRoutes[route]?.chunks ?? {}
    const chunkNames = new Set([...Object.keys(currentChunks), ...Object.keys(baselineChunks)])

    for (const chunk of chunkNames) {
      const current = currentChunks[chunk] ?? { raw: 0, gzip: 0, brotli: 0 }
      const baseline = baselineChunks[chunk] ?? { raw: 0, gzip: 0, brotli: 0 }

      for (const metric of metrics) {
        const delta = current[metric] - baseline[metric]
        if (delta <= 0) continue
        result[metric].push({
          route,
          chunk,
          deltaBytes: delta,
          currentBytes: current[metric],
        })
      }
    }
  }

  for (const metric of metrics) {
    result[metric].sort((a, b) => b.deltaBytes - a.deltaBytes)
    result[metric] = result[metric].slice(0, 15)
  }

  return result
}

const currentRoutes = collectCurrentStats()

if (writeBaselineMode) {
  const baselinePayload = {
    version: 1,
    generatedAt: new Date().toISOString(),
    routes: currentRoutes,
  }
  fs.writeFileSync(baselinePath, JSON.stringify(baselinePayload, null, 2))
  console.log(`[bundle-size] baseline updated: ${baselinePath}`)
  process.exit(0)
}

if (!fs.existsSync(baselinePath)) {
  console.error(`[bundle-size] baseline file not found: ${baselinePath}`)
  console.error("[bundle-size] run `yarn check:bundle-size:baseline` after a trusted build to initialize it.")
  process.exit(1)
}

const baseline = JSON.parse(fs.readFileSync(baselinePath, "utf8"))
const baselineRoutes = baseline.routes ?? {}
const routeResults = []
let hasOverBudget = false

for (const route of routes) {
  const current = currentRoutes[route]
  if (!current) continue

  const base = baselineRoutes[route]
  const isRequiredBaselineRoute = baselineRouteSet.has(route)

  if (!base || !base.totals) {
    if (isRequiredBaselineRoute) {
      console.error(`[bundle-size] baseline for route ${route} is missing. Update baseline first.`)
      process.exit(1)
    }

    const metricResults = metrics.map((metric) => {
      const currentBytes = current.totals[metric]
      const capBytes = MONITORED_ABSOLUTE_CAP_BYTES[metric]
      const overCap = currentBytes > capBytes
      if (overCap) hasOverBudget = true
      return {
        metric,
        currentBytes,
        baselineBytes: null,
        budgetBytes: capBytes,
        deltaBytes: null,
        currentKb: toKb(currentBytes),
        baselineKb: null,
        budgetKb: toKb(capBytes),
        deltaKb: null,
        status: overCap ? "OVER_CAP" : "INFO",
      }
    })

    routeResults.push({
      route,
      mode: "monitored",
      chunkCount: current.chunkCount,
      metrics: metricResults,
    })
    continue
  }

  const metricResults = metrics.map((metric) => {
    const currentBytes = current.totals[metric]
    const baselineBytes = base.totals[metric]
    const budgetBytes = Math.ceil(baselineBytes * (1 + marginPercent / 100))
    const deltaBytes = currentBytes - baselineBytes
    const overBudget = currentBytes > budgetBytes
    if (overBudget) hasOverBudget = true
    return {
      metric,
      currentBytes,
      baselineBytes,
      budgetBytes,
      deltaBytes,
      currentKb: toKb(currentBytes),
      baselineKb: toKb(baselineBytes),
      budgetKb: toKb(budgetBytes),
      deltaKb: toKb(deltaBytes),
      status: overBudget ? "OVER" : "OK",
    }
  })

  routeResults.push({
    route,
    mode: "baseline",
    chunkCount: current.chunkCount,
    metrics: metricResults,
  })
}

const report = {
  meta: {
    generatedAt: new Date().toISOString(),
    enforcementMode,
    marginPercent,
    baselinePath: path.relative(projectRoot, baselinePath),
    routes: routeResults.map((item) => item.route),
    baselineRoutes: baselineRouteList,
    monitoredRoutes: monitoredRouteList,
    monitoredCapKb: {
      raw: toKb(MONITORED_ABSOLUTE_CAP_BYTES.raw),
      gzip: toKb(MONITORED_ABSOLUTE_CAP_BYTES.gzip),
      brotli: toKb(MONITORED_ABSOLUTE_CAP_BYTES.brotli),
    },
  },
  routes: routeResults,
  topChunkIncreases: buildTopChunkIncreases(currentRoutes, baselineRoutes),
}

writeReportFiles(report)

for (const routeResult of routeResults) {
  for (const metricResult of routeResult.metrics) {
    if (routeResult.mode === "monitored") {
      const message = `[bundle-size] ${routeResult.route} ${metricResult.metric} (monitored): current=${metricResult.currentKb.toFixed(1)}KB cap=${metricResult.budgetKb.toFixed(1)}KB`
      if (metricResult.status === "OVER_CAP") {
        if (enforcementMode === "warn") {
          console.log(`::warning::${message}`)
        } else {
          console.error(`::error::${message}`)
        }
      } else {
        console.log(`${message} status=INFO`)
      }
      continue
    }

    const message = `[bundle-size] ${routeResult.route} ${metricResult.metric}: current=${metricResult.currentKb.toFixed(1)}KB baseline=${metricResult.baselineKb.toFixed(1)}KB budget=${metricResult.budgetKb.toFixed(1)}KB delta=${metricResult.deltaKb.toFixed(1)}KB`
    if (metricResult.status === "OVER") {
      if (enforcementMode === "warn") {
        console.log(`::warning::${message}`)
      } else {
        console.error(`::error::${message}`)
      }
    } else {
      console.log(`${message} status=OK`)
    }
  }
}

if (hasOverBudget && enforcementMode !== "warn") {
  console.error("[bundle-size] budget exceeded.")
  process.exit(1)
}

if (hasOverBudget && enforcementMode === "warn") {
  console.log("[bundle-size] budget exceeded, but warn mode keeps the pipeline green.")
}
