import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import {
  formatTrivySummary,
  readAndSummarizeTrivyReport,
  summarizeTrivyReport,
} from "./summarize-trivy-report.mjs"

const scriptPath = path.resolve(import.meta.dirname, "summarize-trivy-report.mjs")

test("summarizeTrivyReport aggregates packages across Results and handles null/missing Vulnerabilities", () => {
  const summary = summarizeTrivyReport({
    SchemaVersion: 2,
    Results: [
      {
        Target: "yarn.lock",
        Type: "yarn",
        Packages: [{ Name: "next" }, { Name: "react" }],
        Vulnerabilities: null,
      },
      {
        Target: "packages/shared-utils/package.json",
        Type: "npm",
        Packages: [{ Name: "react-dom" }],
      },
    ],
  })

  assert.equal(summary.scannedPackages, 3)
  assert.deepEqual(summary.vulnerabilities, [])
  assert.equal(
    formatTrivySummary(summary),
    "Trivy scanned 3 packages: 0 vulnerabilities found.\n",
  )
})

test("summarizeTrivyReport sorts vulnerabilities deterministically including version tie-breakers and sanitizes multiline titles", () => {
  const summary = summarizeTrivyReport({
    Results: [
      {
        Target: "yarn.lock",
        Packages: [{ Name: "alpha" }, { Name: "beta" }, { Name: "semver" }],
        Vulnerabilities: [
          {
            VulnerabilityID: "CVE-2026-2000",
            Severity: "HIGH",
            PkgName: "beta",
            InstalledVersion: "1.2.3",
            FixedVersion: "1.2.4",
            Title: "High beta\nflaw   details",
          },
          {
            VulnerabilityID: "CVE-2026-1000",
            Severity: "CRITICAL",
            PkgName: "alpha",
            InstalledVersion: "0.9.0",
            Title: "Critical alpha flaw",
          },
          {
            VulnerabilityID: "CVE-2026-3000",
            Severity: "MEDIUM",
            PkgName: "semver",
            InstalledVersion: "6.3.0",
            FixedVersion: "6.3.1",
            Title: "ReDoS",
          },
          {
            VulnerabilityID: "CVE-2026-3000",
            Severity: "MEDIUM",
            PkgName: "semver",
            InstalledVersion: "5.7.1",
            FixedVersion: "5.7.2",
            Title: "ReDoS",
          },
        ],
      },
    ],
  })

  assert.equal(summary.scannedPackages, 3)
  assert.deepEqual(
    summary.vulnerabilities.map((v) => `${v.severity}:${v.pkgName}@${v.installedVersion}:${v.id}`),
    [
      "CRITICAL:alpha@0.9.0:CVE-2026-1000",
      "HIGH:beta@1.2.3:CVE-2026-2000",
      "MEDIUM:semver@5.7.1:CVE-2026-3000",
      "MEDIUM:semver@6.3.0:CVE-2026-3000",
    ],
  )
  assert.equal(
    formatTrivySummary(summary),
    [
      "Trivy scanned 3 packages: 4 vulnerabilities found (CRITICAL: 1, HIGH: 1, MEDIUM: 2).",
      "- [CRITICAL] CVE-2026-1000 alpha@0.9.0 (no fix) in yarn.lock - Critical alpha flaw",
      "- [HIGH] CVE-2026-2000 beta@1.2.3 (fixed: 1.2.4) in yarn.lock - High beta flaw details",
      "- [MEDIUM] CVE-2026-3000 semver@5.7.1 (fixed: 5.7.2) in yarn.lock - ReDoS",
      "- [MEDIUM] CVE-2026-3000 semver@6.3.0 (fixed: 6.3.1) in yarn.lock - ReDoS",
      "",
    ].join("\n"),
  )
})

test("summarizeTrivyReport fails closed on malformed Results, Packages, or Vulnerabilities shapes", () => {
  assert.throws(() => summarizeTrivyReport(null), /JSON object/)
  assert.throws(() => summarizeTrivyReport([]), /JSON object/)
  assert.throws(() => summarizeTrivyReport({ Results: {} }), /Results must be an array/)
  assert.throws(() => summarizeTrivyReport({ Results: [null] }), /Results entry must be an object/)
  assert.throws(
    () => summarizeTrivyReport({ Results: [{ Target: "yarn.lock", Packages: "bad" }] }),
    /Packages in yarn\.lock must be an array/,
  )
  assert.throws(
    () =>
      summarizeTrivyReport({
        Results: [{ Target: "yarn.lock", Packages: [{ Name: "next" }], Vulnerabilities: { unexpected: true } }],
      }),
    /Vulnerabilities in yarn\.lock must be an array/,
  )
  assert.throws(
    () =>
      summarizeTrivyReport({
        Results: [{ Target: "yarn.lock", Packages: [{ Name: "next" }], Vulnerabilities: [null] }],
      }),
    /vulnerability entry in yarn\.lock must be an object/,
  )
})

test("readAndSummarizeTrivyReport and CLI fail closed on missing, directory, FIFO, empty, invalid JSON, or zero packages", (t) => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), "trivy-summary-"))
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }))

  assert.throws(() => readAndSummarizeTrivyReport(""), /path is required/)
  assert.throws(() => readAndSummarizeTrivyReport(path.join(dir, "missing.json")), /not readable/)
  assert.throws(() => readAndSummarizeTrivyReport(dir), /not a regular file/)

  const fifoPath = path.join(dir, "blocked.fifo")
  if (spawnSync("mkfifo", [fifoPath]).status === 0) {
    assert.throws(() => readAndSummarizeTrivyReport(fifoPath), /not a regular file/)
  }

  const emptyPath = path.join(dir, "empty.json")
  fs.writeFileSync(emptyPath, "")
  assert.throws(() => readAndSummarizeTrivyReport(emptyPath), /is empty/)

  const invalidJsonPath = path.join(dir, "invalid.json")
  fs.writeFileSync(invalidJsonPath, "{not-json")
  assert.throws(() => readAndSummarizeTrivyReport(invalidJsonPath), /invalid JSON/)

  const zeroPkgPath = path.join(dir, "zero-pkgs.json")
  fs.writeFileSync(zeroPkgPath, JSON.stringify({ Results: [{ Target: "yarn.lock", Packages: [] }] }))
  const zeroResult = spawnSync(process.execPath, [scriptPath, zeroPkgPath], { encoding: "utf8" })
  assert.equal(zeroResult.status, 1)
  assert.match(zeroResult.stderr, /Trivy parsed no packages from yarn\.lock/)

  const okPath = path.join(dir, "ok.json")
  fs.writeFileSync(
    okPath,
    JSON.stringify({
      Results: [
        {
          Target: "yarn.lock",
          Packages: [{ Name: "next" }],
          Vulnerabilities: [
            {
              VulnerabilityID: "GHSA-test-1234",
              Severity: "HIGH",
              PkgName: "next",
              InstalledVersion: "15.0.0",
              FixedVersion: "15.5.29",
              Title: "Test advisory",
            },
          ],
        },
      ],
    }),
  )
  const okResult = spawnSync(process.execPath, [scriptPath, okPath], { encoding: "utf8" })
  assert.equal(okResult.status, 0)
  assert.match(okResult.stdout, /Trivy scanned 1 packages: 1 vulnerability found \(HIGH: 1\)\./)
  assert.match(okResult.stdout, /\[HIGH\] GHSA-test-1234 next@15\.0\.0 \(fixed: 15\.5\.29\) in yarn\.lock/)
})
