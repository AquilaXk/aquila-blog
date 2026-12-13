#!/usr/bin/env node
import fs from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

// Arbitrary/tunable safety bound: prevents unbounded memory allocation on malformed scanner JSON.
const MAX_REPORT_BYTES = 32 * 1024 * 1024
// Arbitrary/tunable chunk size for bounded descriptor reads.
const READ_CHUNK_BYTES = 64 * 1024

const SEVERITY_ORDER = Object.freeze(["CRITICAL", "HIGH", "MEDIUM", "LOW", "UNKNOWN"])

const SEVERITY_RANK = Object.freeze({
  CRITICAL: 0,
  HIGH: 1,
  MEDIUM: 2,
  LOW: 3,
  UNKNOWN: 4,
})

import { compareCodeUnits } from "../../packages/shared-utils/src/index.mjs"

const isPlainRecord = (value) => value !== null && typeof value === "object" && !Array.isArray(value)

const normalizeSingleLine = (value) => (typeof value === "string" ? value.trim().replace(/\s+/g, " ") : "")

const nonEmptySingleLine = (value, fallback) => {
  const normalized = normalizeSingleLine(value)
  return normalized || fallback
}

const normalizeSeverity = (value) => {
  const upper = typeof value === "string" ? value.trim().toUpperCase() : ""
  return Object.hasOwn(SEVERITY_RANK, upper) ? upper : "UNKNOWN"
}

const extractVulnerability = (vuln, target) => {
  if (!isPlainRecord(vuln)) {
    throw new Error(`Trivy report vulnerability entry in ${target} must be an object`)
  }
  return {
    target,
    id: nonEmptySingleLine(vuln.VulnerabilityID, "UNKNOWN-ID"),
    severity: normalizeSeverity(vuln.Severity),
    pkgName: nonEmptySingleLine(vuln.PkgName, "unknown-pkg"),
    installedVersion: normalizeSingleLine(vuln.InstalledVersion),
    fixedVersion: normalizeSingleLine(vuln.FixedVersion),
    title: normalizeSingleLine(vuln.Title),
  }
}

const compareVulnerabilities = (a, b) =>
  SEVERITY_RANK[a.severity] - SEVERITY_RANK[b.severity] ||
  compareCodeUnits(a.pkgName, b.pkgName) ||
  compareCodeUnits(a.id, b.id) ||
  compareCodeUnits(a.target, b.target) ||
  compareCodeUnits(a.installedVersion, b.installedVersion) ||
  compareCodeUnits(a.fixedVersion, b.fixedVersion)

export function summarizeTrivyReport(report) {
  if (!isPlainRecord(report)) {
    throw new Error("Trivy report root must be a JSON object")
  }
  if (report.Results !== undefined && report.Results !== null && !Array.isArray(report.Results)) {
    throw new Error("Trivy report Results must be an array")
  }

  const results = report.Results ?? []
  let scannedPackages = 0
  const vulnerabilities = []

  for (const result of results) {
    if (!isPlainRecord(result)) {
      throw new Error("Trivy report Results entry must be an object")
    }
    const target = nonEmptySingleLine(result.Target, "unknown")

    if (result.Packages !== undefined && result.Packages !== null && !Array.isArray(result.Packages)) {
      throw new Error(`Trivy report Packages in ${target} must be an array`)
    }
    scannedPackages += (result.Packages ?? []).length

    if (
      result.Vulnerabilities !== undefined &&
      result.Vulnerabilities !== null &&
      !Array.isArray(result.Vulnerabilities)
    ) {
      throw new Error(`Trivy report Vulnerabilities in ${target} must be an array`)
    }
    for (const vuln of result.Vulnerabilities ?? []) {
      vulnerabilities.push(extractVulnerability(vuln, target))
    }
  }

  vulnerabilities.sort(compareVulnerabilities)
  return { scannedPackages, vulnerabilities }
}

export function formatTrivySummary(summary) {
  const vulnCount = summary.vulnerabilities.length
  const vulnWord = vulnCount === 1 ? "vulnerability" : "vulnerabilities"
  const severityCounts = new Map()
  for (const vuln of summary.vulnerabilities) {
    severityCounts.set(vuln.severity, (severityCounts.get(vuln.severity) ?? 0) + 1)
  }
  const breakdown = SEVERITY_ORDER.filter((sev) => severityCounts.has(sev))
    .map((sev) => `${sev}: ${severityCounts.get(sev)}`)
    .join(", ")
  const breakdownSuffix = breakdown ? ` (${breakdown})` : ""

  const lines = [
    `Trivy scanned ${summary.scannedPackages} packages: ${vulnCount} ${vulnWord} found${breakdownSuffix}.`,
  ]

  for (const vuln of summary.vulnerabilities) {
    const pkgLabel = vuln.installedVersion ? `${vuln.pkgName}@${vuln.installedVersion}` : vuln.pkgName
    const fixLabel = vuln.fixedVersion ? `fixed: ${vuln.fixedVersion}` : "no fix"
    const titleSuffix = vuln.title ? ` - ${vuln.title}` : ""
    lines.push(`- [${vuln.severity}] ${vuln.id} ${pkgLabel} (${fixLabel}) in ${vuln.target}${titleSuffix}`)
  }

  return `${lines.join("\n")}\n`
}

const readBoundedRegularFileUtf8 = (reportPath) => {
  const openFlags = fs.constants.O_RDONLY | (fs.constants.O_NONBLOCK || 0)
  let fd
  try {
    fd = fs.openSync(reportPath, openFlags)
  } catch (error) {
    throw new Error(`Trivy report file not readable (${reportPath}): ${error.message}`)
  }

  try {
    const stat = fs.fstatSync(fd)
    if (!stat.isFile()) {
      throw new Error(`Trivy report path is not a regular file: ${reportPath}`)
    }
    if (stat.size <= 0) {
      throw new Error(`Trivy report file is empty: ${reportPath}`)
    }
    if (stat.size > MAX_REPORT_BYTES) {
      throw new Error(`Trivy report exceeds ${MAX_REPORT_BYTES} byte cap (${stat.size} bytes)`)
    }

    const chunks = []
    let totalBytes = 0
    const buffer = Buffer.allocUnsafe(Math.min(READ_CHUNK_BYTES, stat.size + 1))

    while (true) {
      const bytesRead = fs.readSync(fd, buffer, 0, buffer.length, null)
      if (bytesRead === 0) break
      totalBytes += bytesRead
      if (totalBytes > MAX_REPORT_BYTES) {
        throw new Error(`Trivy report exceeds ${MAX_REPORT_BYTES} byte cap (${totalBytes} bytes)`)
      }
      chunks.push(Buffer.from(buffer.subarray(0, bytesRead)))
    }

    if (totalBytes <= 0) {
      throw new Error(`Trivy report file is empty: ${reportPath}`)
    }
    return Buffer.concat(chunks, totalBytes).toString("utf8")
  } finally {
    fs.closeSync(fd)
  }
}

export function readAndSummarizeTrivyReport(reportPath) {
  if (typeof reportPath !== "string" || !reportPath.trim()) {
    throw new Error("Trivy report path is required")
  }

  const raw = readBoundedRegularFileUtf8(reportPath)

  let parsed
  try {
    parsed = JSON.parse(raw)
  } catch (error) {
    throw new Error(`Trivy report contains invalid JSON: ${error.message}`)
  }

  const summary = summarizeTrivyReport(parsed)
  if (!Number.isInteger(summary.scannedPackages) || summary.scannedPackages < 1) {
    throw new Error("Trivy parsed no packages from yarn.lock")
  }
  return summary
}

const isMainModule =
  typeof process.argv[1] === "string" &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href

if (isMainModule) {
  const reportPath = process.argv[2]
  try {
    const summary = readAndSummarizeTrivyReport(reportPath)
    process.stdout.write(formatTrivySummary(summary))
  } catch (error) {
    process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
    process.exit(1)
  }
}
