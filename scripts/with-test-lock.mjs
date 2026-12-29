import crypto from "node:crypto"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import { spawn } from "node:child_process"
import { fileURLToPath } from "node:url"

const SCRIPT_PATH = fileURLToPath(import.meta.url)
const scriptDir = path.dirname(SCRIPT_PATH)
const frontRoot = path.resolve(scriptDir, "..")
const repoRoot = frontRoot

// 임의·조정 가능 값: owner.json이 누락·손상된 고아 락 디렉터리를 회수하기 전 유예 시간(ms).
export const DEFAULT_ORPHAN_GRACE_MS = 30_000

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms))

export const sanitizeSegment = (value) =>
  value
    .trim()
    .replace(/[^A-Za-z0-9._-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "") || "unknown"

export const readOwnerInfo = (ownerPath) => {
  try {
    const parsed = JSON.parse(fs.readFileSync(ownerPath, "utf8"))
    return parsed && typeof parsed === "object" ? parsed : null
  } catch {
    return null
  }
}

const ensurePrivateDir = (dirPath) => {
  fs.mkdirSync(dirPath, { recursive: true, mode: 0o700 })
  try {
    fs.chmodSync(dirPath, 0o700)
  } catch {
    // ignore chmod failures on unsupported platforms/filesystems
  }
}

const writeOwnerInfoSecurely = (targetPath, value) => {
  const exclusiveFlags =
    fs.constants.O_WRONLY |
    fs.constants.O_CREAT |
    fs.constants.O_EXCL |
    (typeof fs.constants.O_NOFOLLOW === "number" ? fs.constants.O_NOFOLLOW : 0)

  let fd
  try {
    fd = fs.openSync(targetPath, exclusiveFlags, 0o600)
    fs.writeFileSync(fd, JSON.stringify(value, null, 2), "utf8")
    fs.fsyncSync(fd)
  } finally {
    if (typeof fd === "number") {
      fs.closeSync(fd)
    }
  }
}

export const isPidAlive = (pid) => {
  if (!Number.isInteger(pid) || pid <= 0) return false
  try {
    process.kill(pid, 0)
    return true
  } catch (error) {
    return error?.code === "EPERM"
  }
}

/**
 * Checks whether a lock directory without a valid `owner.json` has outlived `orphanGraceMs`.
 */
export const isOrphanLockExpired = (lockDir, orphanGraceMs = DEFAULT_ORPHAN_GRACE_MS, nowMs = Date.now()) => {
  try {
    const stat = fs.statSync(lockDir)
    return nowMs - stat.mtimeMs >= orphanGraceMs
  } catch {
    return false
  }
}

/**
 * Atomically moves `lockDir` to a unique sibling path before deleting it, preventing
 * concurrent reclaimers from deleting a freshly acquired lock directory (rename-before-rm).
 */
export const reclaimLockDirAtomic = (lockDir, lockRoot, safeResource) => {
  const reclaimPath = path.join(
    lockRoot,
    `.reclaim-${safeResource}-${process.pid}-${crypto.randomBytes(6).toString("hex")}`
  )
  try {
    fs.renameSync(lockDir, reclaimPath)
  } catch (error) {
    if (error?.code === "ENOENT") return false
    throw error
  }
  try {
    fs.rmSync(reclaimPath, { recursive: true, force: true })
  } catch {
    // Best-effort cleanup after atomic rename already released the lock path.
  }
  return true
}

const usage = () => {
  console.error(
    [
      "usage: node scripts/with-test-lock.mjs --resource <name> [--label <name>] [--timeout-ms <ms>] [--poll-ms <ms>] [--orphan-grace-ms <ms>] -- <command> [args...]",
      "example: node scripts/with-test-lock.mjs --resource front-verify --label build -- next build",
    ].join("\n")
  )
  process.exit(1)
}

const runCli = async () => {
  const argv = process.argv.slice(2)
  let resource = ""
  let label = ""
  let timeoutMs = Number(process.env.TEST_LOCK_TIMEOUT_MS || "900000")
  let pollMs = Number(process.env.TEST_LOCK_POLL_MS || "1000")
  let orphanGraceMs = Number(process.env.TEST_LOCK_ORPHAN_GRACE_MS || String(DEFAULT_ORPHAN_GRACE_MS))
  let commandIndex = -1

  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index]
    if (token === "--") {
      commandIndex = index + 1
      break
    }

    if (token === "--resource") {
      resource = argv[index + 1] || ""
      index += 1
      continue
    }

    if (token === "--label") {
      label = argv[index + 1] || ""
      index += 1
      continue
    }

    if (token === "--timeout-ms") {
      timeoutMs = Number(argv[index + 1] || "")
      index += 1
      continue
    }

    if (token === "--poll-ms") {
      pollMs = Number(argv[index + 1] || "")
      index += 1
      continue
    }

    if (token === "--orphan-grace-ms") {
      orphanGraceMs = Number(argv[index + 1] || "")
      index += 1
      continue
    }

    usage()
  }

  if (!resource || commandIndex < 0 || commandIndex >= argv.length) {
    usage()
  }

  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0) {
    console.error(`[test-lock] invalid timeout: ${timeoutMs}`)
    process.exit(1)
  }

  if (!Number.isFinite(pollMs) || pollMs <= 0) {
    console.error(`[test-lock] invalid poll interval: ${pollMs}`)
    process.exit(1)
  }

  if (!Number.isFinite(orphanGraceMs) || orphanGraceMs < 0) {
    console.error(`[test-lock] invalid orphan grace period: ${orphanGraceMs}`)
    process.exit(1)
  }

  const command = argv.slice(commandIndex)
  const safeResource = sanitizeSegment(resource)
  const threadToken = sanitizeSegment(process.env.AQUILA_TEST_THREAD_ID || `pid-${process.pid}`)
  const runLabel = label || command[0]
  const lockRoot =
    (process.env.TEST_LOCK_ROOT || "").trim() ||
    path.join(os.tmpdir(), "aquila-blog-test-locks", sanitizeSegment(repoRoot))
  const lockDir = path.join(lockRoot, `${safeResource}.lock`)
  const ownerPath = path.join(lockDir, "owner.json")
  const inheritedLock = (process.env.AQUILA_SHARED_TEST_LOCK_RESOURCE || "").trim()
  const reentrant = inheritedLock === safeResource

  const ownerInfo = {
    resource: safeResource,
    label: runLabel,
    threadToken,
    pid: process.pid,
    hostname: os.hostname(),
    acquiredAt: new Date().toISOString(),
    command,
  }

  let lockAcquired = false
  let child = null

  const releaseLock = () => {
    if (!lockAcquired || reentrant) return
    lockAcquired = false
    try {
      const currentOwner = readOwnerInfo(ownerPath)
      if (currentOwner && (currentOwner.pid !== process.pid || currentOwner.threadToken !== threadToken)) {
        return
      }
      reclaimLockDirAtomic(lockDir, lockRoot, safeResource)
    } catch (error) {
      console.warn(
        `[test-lock] failed to release ${safeResource}: ${error instanceof Error ? error.message : String(error)}`
      )
    }
  }

  const runCommand = () =>
    new Promise((resolve, reject) => {
      child = spawn(command[0], command.slice(1), {
        cwd: frontRoot,
        stdio: "inherit",
        env: {
          ...process.env,
          AQUILA_SHARED_TEST_LOCK_RESOURCE: safeResource,
        },
      })

      child.on("error", reject)
      child.on("exit", (code, signal) => resolve({ code, signal }))
    })

  const signals = ["SIGINT", "SIGTERM", "SIGHUP"]
  for (const signal of signals) {
    process.on(signal, () => {
      if (child) {
        child.kill(signal)
        return
      }
      releaseLock()
      process.exit(1)
    })
  }

  const acquireLock = async () => {
    if (reentrant) return

    ensurePrivateDir(lockRoot)
    const waitStartedAt = Date.now()
    let lastOwnerSignature = ""

    while (true) {
      try {
        fs.mkdirSync(lockDir, { mode: 0o700 })
        try {
          fs.chmodSync(lockDir, 0o700)
        } catch {
          // ignore chmod failures on unsupported platforms/filesystems
        }
        try {
          writeOwnerInfoSecurely(ownerPath, ownerInfo)
        } catch (error) {
          reclaimLockDirAtomic(lockDir, lockRoot, safeResource)
          throw error
        }
        lockAcquired = true
        console.error(`[test-lock] acquired ${safeResource} (${runLabel})`)
        return
      } catch (error) {
        if (error?.code !== "EEXIST") throw error

        const currentOwner = readOwnerInfo(ownerPath)
        if (currentOwner && !isPidAlive(currentOwner.pid)) {
          console.error(
            `[test-lock] stale lock detected for ${safeResource}; reclaiming owner pid=${currentOwner.pid} label=${currentOwner.label || "unknown"}`
          )
          reclaimLockDirAtomic(lockDir, lockRoot, safeResource)
          continue
        }

        if (!currentOwner && isOrphanLockExpired(lockDir, orphanGraceMs)) {
          console.error(
            `[test-lock] orphan lock detected for ${safeResource} (missing/corrupt owner.json > ${orphanGraceMs}ms); reclaiming`
          )
          reclaimLockDirAtomic(lockDir, lockRoot, safeResource)
          continue
        }

        const signature = currentOwner
          ? `${currentOwner.pid}:${currentOwner.threadToken || "unknown"}:${currentOwner.label || "unknown"}`
          : "orphan"

        if (signature !== lastOwnerSignature) {
          const ownerSummary = currentOwner
            ? `owner=${currentOwner.label || "unknown"} thread=${currentOwner.threadToken || "unknown"} pid=${currentOwner.pid || "unknown"}`
            : "owner=unknown"
          console.error(`[test-lock] waiting for ${safeResource}; ${ownerSummary}`)
          lastOwnerSignature = signature
        }

        if (Date.now() - waitStartedAt >= timeoutMs) {
          console.error(`[test-lock] timeout waiting for ${safeResource} after ${timeoutMs}ms`)
          process.exit(1)
        }

        await sleep(pollMs)
      }
    }
  }

  try {
    await acquireLock()
    const { code, signal } = await runCommand()
    releaseLock()

    if (signal) {
      process.kill(process.pid, signal)
    }

    process.exit(code ?? 1)
  } catch (error) {
    releaseLock()
    console.error(`[test-lock] ${error instanceof Error ? error.message : String(error)}`)
    process.exit(1)
  }
}

if (process.argv[1] && path.resolve(process.argv[1]) === SCRIPT_PATH) {
  void runCli()
}
