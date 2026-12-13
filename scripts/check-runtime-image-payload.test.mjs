import assert from "node:assert/strict"
import fs from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import {
  REQUIRED_STATIC_EXPORT_FILES,
  STATIC_EXPORT_PAYLOAD_LIMIT_BYTES,
  evaluateStaticExportPayload,
  measureTree,
} from "./check-runtime-image-payload.mjs"

const makeStaticFixture = (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), "static-payload-"))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  const outDir = path.join(root, "out")
  fs.mkdirSync(outDir, { recursive: true })
  for (const file of REQUIRED_STATIC_EXPORT_FILES) {
    fs.writeFileSync(path.join(outDir, file), "fixture\n")
  }
  return root
}

test("measureTree sums regular files and ignores symlinks", (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), "measure-tree-"))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  fs.writeFileSync(path.join(root, "a.txt"), "x".repeat(100))
  fs.mkdirSync(path.join(root, "nested"), { recursive: true })
  fs.writeFileSync(path.join(root, "nested/b.txt"), "y".repeat(23))
  fs.symlinkSync(path.join(root, "a.txt"), path.join(root, "link.txt"))

  assert.deepEqual(measureTree(root), { bytes: 123, fileCount: 2 })
})

test("evaluateStaticExportPayload passes when required files exist under budget", (t) => {
  const root = makeStaticFixture(t)
  const result = evaluateStaticExportPayload({ projectRoot: root, limitBytes: 10_000 })
  assert.equal(result.overBudget, false)
  assert.deepEqual(result.missingFiles, [])
  assert.equal(result.fileCount, REQUIRED_STATIC_EXPORT_FILES.length)
})

test("evaluateStaticExportPayload detects missing required files and over-budget payloads", (t) => {
  const root = makeStaticFixture(t)
  fs.unlinkSync(path.join(root, "out", "CNAME"))
  fs.writeFileSync(path.join(root, "out", "big.bin"), Buffer.alloc(2048))

  const result = evaluateStaticExportPayload({ projectRoot: root, limitBytes: 1000 })
  assert.equal(result.overBudget, true)
  assert.deepEqual(result.missingFiles, ["CNAME"])
})

test("evaluateStaticExportPayload throws when out/ is missing", (t) => {
  const root = fs.mkdtempSync(path.join(tmpdir(), "static-payload-empty-"))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  assert.throws(
    () => evaluateStaticExportPayload({ projectRoot: root, limitBytes: STATIC_EXPORT_PAYLOAD_LIMIT_BYTES }),
    /static export directory not found/
  )
})
