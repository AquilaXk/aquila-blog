import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import {
  isOrphanLockExpired,
  reclaimLockDirAtomic,
} from "./with-test-lock.mjs"

const SCRIPT_PATH = path.resolve(import.meta.dirname, "with-test-lock.mjs")

test("reclaimLockDirAtomic atomically moves and deletes stale lock dir and tolerates ENOENT races", (t) => {
  const lockRoot = fs.mkdtempSync(path.join(os.tmpdir(), "test-lock-reclaim-"))
  t.after(() => fs.rmSync(lockRoot, { recursive: true, force: true }))
  const lockDir = path.join(lockRoot, "demo.lock")
  fs.mkdirSync(lockDir)
  fs.writeFileSync(path.join(lockDir, "owner.json"), "{broken", "utf8")

  assert.equal(reclaimLockDirAtomic(lockDir, lockRoot, "demo"), true)
  assert.equal(fs.existsSync(lockDir), false)
  assert.deepEqual(fs.readdirSync(lockRoot), [])
  // Second concurrent reclaimer sees ENOENT and returns false cleanly.
  assert.equal(reclaimLockDirAtomic(lockDir, lockRoot, "demo"), false)
})

test("with-test-lock recovers orphan lock directory with missing or corrupt owner.json after grace period", (t) => {
  const lockRoot = fs.mkdtempSync(path.join(os.tmpdir(), "test-lock-orphan-"))
  t.after(() => fs.rmSync(lockRoot, { recursive: true, force: true }))

  for (const mode of ["missing", "corrupt"]) {
    const lockDir = path.join(lockRoot, `orphan-${mode}.lock`)
    fs.mkdirSync(lockDir, { recursive: true })
    if (mode === "corrupt") {
      fs.writeFileSync(path.join(lockDir, "owner.json"), "not-valid-json", "utf8")
    }
    const pastSec = (Date.now() - 5_000) / 1000
    fs.utimesSync(lockDir, pastSec, pastSec)
    assert.equal(isOrphanLockExpired(lockDir, 1_000), true)

    const result = spawnSync(
      process.execPath,
      [
        SCRIPT_PATH,
        "--resource",
        `orphan-${mode}`,
        "--label",
        "verify",
        "--timeout-ms",
        "2000",
        "--poll-ms",
        "50",
        "--orphan-grace-ms",
        "1000",
        "--",
        process.execPath,
        "-e",
        "process.stdout.write('ok')",
      ],
      {
        encoding: "utf8",
        env: { ...process.env, TEST_LOCK_ROOT: lockRoot },
      }
    )

    assert.equal(result.status, 0, result.stderr)
    assert.equal(result.stdout, "ok")
    assert.match(result.stderr, /orphan lock detected/i)
    assert.equal(fs.existsSync(lockDir), false)
  }
})

test("with-test-lock recovers stale lock directory belonging to a dead PID", (t) => {
  const lockRoot = fs.mkdtempSync(path.join(os.tmpdir(), "test-lock-deadpid-"))
  t.after(() => fs.rmSync(lockRoot, { recursive: true, force: true }))

  const lockDir = path.join(lockRoot, "dead.lock")
  fs.mkdirSync(lockDir, { recursive: true })
  fs.writeFileSync(
    path.join(lockDir, "owner.json"),
    JSON.stringify({ pid: 999_999, label: "crashed", threadToken: "pid-999999" }),
    "utf8"
  )

  const result = spawnSync(
    process.execPath,
    [
      SCRIPT_PATH,
      "--resource",
      "dead",
      "--timeout-ms",
      "2000",
      "--poll-ms",
      "50",
      "--",
      process.execPath,
      "-e",
      "process.stdout.write('recovered')",
    ],
    {
      encoding: "utf8",
      env: { ...process.env, TEST_LOCK_ROOT: lockRoot },
    }
  )

  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stdout, "recovered")
  assert.match(result.stderr, /stale lock detected/i)
  assert.equal(fs.existsSync(lockDir), false)
})
