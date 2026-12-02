import assert from "node:assert/strict"
import { readFileSync } from "node:fs"
import path from "node:path"
import test from "node:test"

const repoRoot = path.resolve(import.meta.dirname, "../..")
const backendDockerfilePath = path.join(repoRoot, "back/Dockerfile")
const uncheckedJdkDownloadHost = ["download", "java", "net"].join(".")

// Dockerfile keywords are case-insensitive. A case-sensitive split would treat a lowercase final
// `from` as ordinary text and hand back an earlier stage, so a runtime stage missing USER or the
// healthcheck client could still pass on the previous stage's lines.
const runtimeStageOf = (dockerfile) => dockerfile.split(/^FROM\s+/im).at(-1)

test("backend Dockerfile pins every external build stage image by digest", () => {
  const dockerfile = readFileSync(backendDockerfilePath, "utf8")
  const unpinnedFroms = [...dockerfile.matchAll(/^FROM\s+([^\s]+)(?:\s+AS\s+\S+)?$/gim)]
    .map((match) => match[1])
    .filter((image) => !image.includes("@sha256:"))

  assert.deepEqual(unpinnedFroms, [])
})

test("backend Dockerfile does not pipe unchecked network downloads into build tools", () => {
  const dockerfile = readFileSync(backendDockerfilePath, "utf8")

  assert.doesNotMatch(dockerfile, /curl\b[\s\S]*\|\s*tar\b/)
  assert.equal(dockerfile.includes(uncheckedJdkDownloadHost), false)
})

test("backend runtime image contains the compose healthcheck client", () => {
  const dockerfile = readFileSync(backendDockerfilePath, "utf8")
  const runtimeStage = runtimeStageOf(dockerfile)

  assert.match(runtimeStage, /apt-get install -y --no-install-recommends wget\b/)
})

test("backend runtime image removes the inherited Pebble binary", () => {
  const dockerfile = readFileSync(backendDockerfilePath, "utf8")
  const runtimeStage = runtimeStageOf(dockerfile)
  const strictRemoval = runtimeStage.match(/^\s*&& rm \/usr\/bin\/pebble \\$/m)
  const nonRootUserIndex = runtimeStage.search(/^USER app$/m)

  assert.notEqual(strictRemoval, null)
  assert.notEqual(nonRootUserIndex, -1)
  assert.ok(strictRemoval.index < nonRootUserIndex)
})

test("runtime stage extraction is not fooled by a lowercase final FROM", () => {
  const dockerfile = [
    "FROM base@sha256:aaa AS builder",
    "RUN apk add --no-cache wget",
    "USER app",
    "from base@sha256:bbb",
    'CMD ["node", "server.js"]',
  ].join("\n")

  const runtimeStage = runtimeStageOf(dockerfile)

  assert.doesNotMatch(runtimeStage, /apk add --no-cache wget\b/)
  assert.deepEqual([...runtimeStage.matchAll(/^USER\s+(\S+)/gim)], [])
})

test("backend runtime stage uses pinned JRE instead of full JDK", () => {
  const dockerfile = readFileSync(backendDockerfilePath, "utf8")
  const runtimeStage = runtimeStageOf(dockerfile)

  assert.match(runtimeStage, /^eclipse-temurin:25-jre@sha256:[a-f0-9]{64}/m)
})

test("production compose drops all Linux capabilities and sets no-new-privileges on every service", () => {
  const compose = readFileSync(path.join(repoRoot, "deploy/homeserver/docker-compose.prod.yml"), "utf8")
  const servicesSection = compose.slice(compose.indexOf("\nservices:\n") + 1, compose.indexOf("\nvolumes:\n"))
  const blocks = servicesSection.split(/\n(?=  [a-z0-9_]+:\n)/).filter((block) => /^  [a-z0-9_]+:/m.test(block))
  assert.ok(blocks.length >= 20)
  for (const block of blocks) {
    const name = block.match(/^  ([a-z0-9_]+):/m)?.[1]
    assert.match(block, /security_opt:\s*\*no-new-privileges/, `${name} missing security_opt: *no-new-privileges`)
    assert.match(block, /cap_drop:\s*\*cap-drop-all/, `${name} missing cap_drop: *cap-drop-all`)
  }
})

test("uptime_kuma grants the minimal chown/setpriv capabilities required under cap_drop ALL", () => {
  const compose = readFileSync(path.join(repoRoot, "deploy/homeserver/docker-compose.prod.yml"), "utf8")
  const servicesSection = compose.slice(compose.indexOf("\nservices:\n") + 1, compose.indexOf("\nvolumes:\n"))
  const blocks = servicesSection.split(/\n(?=  [a-z0-9_]+:\n)/).filter((block) => /^  [a-z0-9_]+:/m.test(block))
  const uptimeKumaBlock = blocks.find((block) => /^  uptime_kuma:/m.test(block))
  assert.ok(uptimeKumaBlock, "uptime_kuma service block must exist")
  assert.match(uptimeKumaBlock, /security_opt:\s*\*no-new-privileges/)
  assert.match(uptimeKumaBlock, /cap_drop:\s*\*cap-drop-all/)
  for (const cap of ["CHOWN", "DAC_OVERRIDE", "FOWNER", "SETGID", "SETUID"]) {
    assert.match(uptimeKumaBlock, new RegExp(`^\\s*-\\s*${cap}$`, "m"), `uptime_kuma missing cap_add ${cap}`)
  }
})

test("backend Dockerfile builds without PG/Redis bootstrap, sets pipefail, and ends multi-source COPY with slash", () => {
  const dockerfile = readFileSync(backendDockerfilePath, "utf8")

  assert.doesNotMatch(dockerfile, /jangka512\/pgj|redis-server|initdb|pg_ctl|BUILD_DB_PASSWORD/)
  assert.match(dockerfile, /^SHELL \["\/bin\/bash", "-o", "pipefail", "-c"\]$/m)
  const copyLines = dockerfile
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter((line) => /^COPY\s+/i.test(line))
  assert.ok(copyLines.length > 0)
  for (const line of copyLines) {
    const tokens = line.split(/\s+/).slice(1).filter((token) => !token.startsWith("--"))
    if (tokens.length > 2) {
      assert.ok(tokens.at(-1).endsWith("/"), `multi-source COPY must end with '/': ${line}`)
    }
  }
})
