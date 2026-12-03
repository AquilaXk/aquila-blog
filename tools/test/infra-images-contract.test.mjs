import assert from "node:assert/strict"
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import { spawnSync } from "node:child_process"
import test from "node:test"

const repoRoot = path.resolve(import.meta.dirname, "../..")
const imagesDir = path.join(repoRoot, "deploy/images")
const workflowPath = path.join(repoRoot, ".github/workflows/infra-images.yml")
const gosuWrapperPath = path.join(imagesDir, "postgres-pgroonga/gosu-setpriv.sh")
const createExtraDbsPath = path.join(imagesDir, "postgres-pgroonga/00-create-extra-databases.sh")

function parseWorkflow(filePath) {
  const result = spawnSync(
    "ruby",
    ["-e", 'require "yaml"; require "json"; doc = YAML.load_file(ARGV[0]); doc["on"] = doc.delete(true) if doc.key?(true); puts JSON.generate(doc)', filePath],
    { encoding: "utf8" },
  )
  assert.ifError(result.error)
  assert.equal(result.status, 0, result.stderr)
  return JSON.parse(result.stdout)
}

test("infrastructure Dockerfiles pin every external FROM image by sha256 digest", () => {
  for (const name of ["postgres-pgroonga", "minio", "minio-mc"]) {
    const dockerfile = readFileSync(path.join(imagesDir, name, "Dockerfile"), "utf8")
    const fromRefs = [...dockerfile.matchAll(/^FROM\s+([^\s]+)(?:\s+AS\s+\S+)?$/gim)].map((m) => m[1])
    assert.ok(fromRefs.length >= 1, `${name} must declare at least one FROM`)
    for (const ref of fromRefs) {
      assert.match(ref, /@sha256:[a-f0-9]{64}$/, `${name} FROM must be pinned by sha256 digest: ${ref}`)
      assert.doesNotMatch(ref, /:latest(?:@|$)/, `${name} FROM must not reference :latest`)
    }
  }
})

test("postgres-pgroonga Dockerfile preserves PG 18 trixie parity, verifies apt sources, and replaces stale Go gosu", () => {
  const dockerfile = readFileSync(path.join(imagesDir, "postgres-pgroonga/Dockerfile"), "utf8")
  assert.match(dockerfile, /^FROM postgres:18@sha256:[a-f0-9]{64}$/m)
  assert.match(dockerfile, /^SHELL \["\/bin\/bash", "-o", "pipefail", "-c"\]$/m)
  assert.match(dockerfile, /GROONGA_APT_SOURCE_SHA256=[a-f0-9]{64}/)
  assert.match(dockerfile, /ARROW_APT_SOURCE_SHA256=[a-f0-9]{64}/)
  assert.equal([...dockerfile.matchAll(/curl -fsSL --retry \d+ --retry-all-errors --retry-max-time \d+/g)].length, 2)
  assert.match(dockerfile, /sha256sum --check -/)
  assert.match(dockerfile, /apt-get upgrade -y --no-install-recommends/)
  assert.match(dockerfile, /rm -f \/usr\/local\/bin\/gosu/)
  assert.match(dockerfile, /COPY --chmod=0755 gosu-setpriv\.sh \/usr\/local\/bin\/gosu/)
  assert.match(dockerfile, /COPY --chmod=0755 00-create-extra-databases\.sh \/docker-entrypoint-initdb\.d\/00-create-extra-databases\.sh/)
  assert.match(dockerfile, /^HEALTHCHECK --interval=30s --timeout=5s --retries=3 \\\n\s+CMD pg_isready -h 127\.0\.0\.1 -p 5432 /m)
  assert.match(dockerfile, /shared_preload_libraries=pg_stat_statements,auto_explain/)
})

test("gosu-setpriv wrapper resolves user, group, :group, numeric specs, HOME fallback, and rejects option injection", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "aquila-gosu-wrapper-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const mockBin = path.join(dir, "bin")
  const captureFile = path.join(dir, "captured")
  spawnSync("mkdir", ["-p", mockBin])

  writeFileSync(
    path.join(mockBin, "id"),
    `#!/bin/sh
case "$1:$2:$3" in
  -u::) echo 0 ;;
  -g::) echo 0 ;;
  -u:--:postgres) echo 999 ;;
  -g:--:postgres) echo 999 ;;
  *) echo "unexpected id args: $*" >&2; exit 1 ;;
esac
`,
  )
  writeFileSync(
    path.join(mockBin, "getent"),
    `#!/bin/sh
case "$1:$2:$3" in
  passwd:--:0) echo "root:x:0:0:root:/root:/bin/bash" ;;
  passwd:--:999) echo "postgres:x:999:999::/var/lib/postgresql:/bin/bash" ;;
  group:--:postgres) echo "postgres:x:999:" ;;
  group:--:staff) echo "staff:x:500:" ;;
  *) exit 2 ;;
esac
`,
  )
  writeFileSync(
    path.join(mockBin, "setpriv"),
    `#!/bin/sh
printf 'HOME=%s ARGS=%s\n' "\${HOME:-}" "$*" > "${captureFile}"
`,
  )
  for (const name of ["id", "getent", "setpriv"]) chmodSync(path.join(mockBin, name), 0o755)

  const run = (args) =>
    spawnSync("sh", [gosuWrapperPath, ...args], {
      encoding: "utf8",
      env: { PATH: `${mockBin}:/usr/bin:/bin`, HOME: "/root" },
    })

  const userOnly = run(["postgres", "postgres", "-V"])
  assert.equal(userOnly.status, 0, userOnly.stderr)
  assert.equal(
    readFileSync(captureFile, "utf8").trim(),
    "HOME=/var/lib/postgresql ARGS=--reuid=999 --regid=999 --init-groups -- postgres -V",
  )

  const userGroup = run(["postgres:staff", "echo", "ok"])
  assert.equal(userGroup.status, 0, userGroup.stderr)
  assert.equal(
    readFileSync(captureFile, "utf8").trim(),
    "HOME=/var/lib/postgresql ARGS=--reuid=999 --regid=500 --clear-groups -- echo ok",
  )

  const numericPair = run(["999:500", "true"])
  assert.equal(numericPair.status, 0, numericPair.stderr)
  assert.equal(
    readFileSync(captureFile, "utf8").trim(),
    "HOME=/var/lib/postgresql ARGS=--reuid=999 --regid=500 --clear-groups -- true",
  )

  const unmappedNumericUser = run(["1000", "true"])
  assert.equal(unmappedNumericUser.status, 0, unmappedNumericUser.stderr)
  assert.equal(
    readFileSync(captureFile, "utf8").trim(),
    "HOME=/ ARGS=--reuid=1000 --regid=0 --clear-groups -- true",
  )

  const unmappedNumericPair = run(["1000:1000", "true"])
  assert.equal(unmappedNumericPair.status, 0, unmappedNumericPair.stderr)
  assert.equal(
    readFileSync(captureFile, "utf8").trim(),
    "HOME=/ ARGS=--reuid=1000 --regid=1000 --clear-groups -- true",
  )

  const groupOnly = run([":staff", "true"])
  assert.equal(groupOnly.status, 0, groupOnly.stderr)
  assert.equal(
    readFileSync(captureFile, "utf8").trim(),
    "HOME=/root ARGS=--reuid=0 --regid=500 --clear-groups -- true",
  )

  const tooFewArgs = run(["postgres"])
  assert.equal(tooFewArgs.status, 2)

  for (const emptySpec of ["", ":"]) {
    const rejected = run([emptySpec, "true"])
    assert.equal(rejected.status, 2, `must reject empty user spec: ${JSON.stringify(emptySpec)}`)
  }

  for (const badSpec of ["postgres:missing_group", "-u", "postgres:-g"]) {
    const rejected = run([badSpec, "true"])
    assert.notEqual(rejected.status, 0, `must fail closed on invalid spec: ${badSpec}`)
  }
})

test("00-create-extra-databases.sh creates valid extra databases idempotently and rejects unsafe identifiers fail-closed", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "aquila-extra-dbs-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const mockBin = path.join(dir, "bin")
  const logFile = path.join(dir, "psql.log")
  spawnSync("mkdir", ["-p", mockBin])

  writeFileSync(
    path.join(mockBin, "psql"),
    `#!/usr/bin/env bash
set -euo pipefail
sql=""
while [ "$#" -gt 0 ]; do
  if [ "$1" = "-c" ] || [ "$1" = "-tAc" ]; then
    shift
    sql="$1"
    break
  fi
  shift
done
printf '%s\n' "$sql" >> "${logFile}"
case "$sql" in
  *"datname = 'existing_db'"*) echo "1" ;;
  *"SELECT 1 FROM pg_database"*) echo "" ;;
  *) ;;
esac
`,
  )
  chmodSync(path.join(mockBin, "psql"), 0o755)

  const run = (databases, extraEnv = {}) => {
    writeFileSync(logFile, "")
    const result = spawnSync("bash", [createExtraDbsPath], {
      encoding: "utf8",
      env: {
        PATH: `${mockBin}:/usr/bin:/bin`,
        POSTGRES_USER: "postgres",
        POSTGRES_DB: "default_db",
        POSTGRES_DATABASES: databases,
        ...extraEnv,
      },
    })
    return { ...result, queries: readFileSync(logFile, "utf8").trim().split("\n").filter(Boolean) }
  }

  const empty = run("")
  assert.equal(empty.status, 0, empty.stderr)
  assert.deepEqual(empty.queries, [])

  const defaultsOnly = run("postgres, default_db,  ")
  assert.equal(defaultsOnly.status, 0, defaultsOnly.stderr)
  assert.deepEqual(defaultsOnly.queries, [])

  const mixed = run("postgres, default_db, existing_db, blog_prod,  ")
  assert.equal(mixed.status, 0, mixed.stderr)
  assert.deepEqual(mixed.queries, [
    "SELECT 1 FROM pg_database WHERE datname = 'existing_db';",
    "SELECT 1 FROM pg_database WHERE datname = 'blog_prod';",
    'CREATE DATABASE "blog_prod";',
  ])

  for (const unsafe of [
    "bad;DROP TABLE post",
    "bad-name",
    "1leading_digit",
    "a".repeat(64),
    "quote'db",
    "blog_prod\nbad;DROP TABLE post",
    "blog_prod\nsecond_db",
    "blog_prod\rsecond_db",
    "blog_prod, bad;DROP TABLE post",
  ]) {
    const rejected = run(unsafe)
    assert.notEqual(rejected.status, 0, `must reject unsafe identifier: ${JSON.stringify(unsafe)}`)
    assert.deepEqual(rejected.queries, [], `must reject before running psql: ${JSON.stringify(unsafe)}`)
  }
})

test("infra-images workflow is strictly manual dispatch, scans both arches before push, keeps release tags aligned, and attests published digests", () => {
  const workflow = parseWorkflow(workflowPath)
  const source = readFileSync(workflowPath, "utf8")

  assert.deepEqual(Object.keys(workflow.on), ["workflow_dispatch"])
  assert.equal(workflow.on.workflow_dispatch.inputs.push.default, false)
  assert.deepEqual(workflow.permissions, {})

  const steps = workflow.jobs["build-and-scan"].steps
  for (const step of steps) {
    if (!step.uses) continue
    assert.match(step.uses, /@[a-f0-9]{40}$/, `action must be pinned by full commit SHA: ${step.uses}`)
  }

  const qemuStep = steps.find((step) => step.name === "Set up QEMU")
  assert.ok(qemuStep)
  assert.equal(qemuStep.if, "steps.select.outputs.enabled == 'true'")

  const guardStep = steps.find((step) => step.name === "Guard GHCR publish branch boundary")
  const loginStep = steps.find((step) => step.name === "Log in to GitHub Container Registry")
  const amd64Build = steps.find((step) => step.name === "Build linux/amd64 image for scan")
  const arm64Build = steps.find((step) => step.name === "Build linux/arm64 image for scan")
  const scanStep = steps.find((step) => step.name === "Scan linux/amd64 and linux/arm64 images")
  const pushStep = steps.find((step) => step.name === "Build and push multi-arch image")
  const validateDigestStep = steps.find((step) => step.name === "Validate pushed digest and write summary")
  const postPushReport = steps.find((step) => step.name === "Generate SPDX SBOM and vulnerability report for published digest")
  const attestProvenance = steps.find((step) => step.name === "Attest image provenance")
  const attestSbom = steps.find((step) => step.name === "Attest image SPDX SBOM")
  const attestVuln = steps.find((step) => step.name === "Attest image vulnerability scan")
  assert.ok(
    guardStep &&
      loginStep &&
      amd64Build &&
      arm64Build &&
      scanStep &&
      pushStep &&
      validateDigestStep &&
      postPushReport &&
      attestProvenance &&
      attestSbom &&
      attestVuln,
  )
  assert.equal(amd64Build.with.platforms, "linux/amd64")
  assert.equal(arm64Build.with.platforms, "linux/arm64")
  for (const [buildStep, arch] of [
    [amd64Build, "amd64"],
    [arm64Build, "arm64"],
  ]) {
    assert.equal(buildStep.with.outputs, `type=docker,dest=\${{ runner.temp }}/infra-${arch}.tar`)
    assert.equal(buildStep.with.push, false)
    assert.equal(buildStep.with.provenance, false)
    assert.equal(buildStep.with.sbom, false)
  }
  const usesDockerExporter = (stepWith) => {
    if (!stepWith) return false
    if (stepWith.load === true) return true
    const rawOutputs = Array.isArray(stepWith.outputs)
      ? stepWith.outputs
      : typeof stepWith.outputs === "string"
        ? stepWith.outputs.split(/\r?\n/)
        : []
    return rawOutputs.some((entry) => /(^|,)\s*type\s*=\s*docker(\s*,|\s*$)/.test(String(entry)))
  }
  for (const [jobName, job] of Object.entries(workflow.jobs)) {
    for (const step of job.steps ?? []) {
      if (usesDockerExporter(step.with)) {
        assert.equal(step.with.provenance, false, `${jobName}/${step.name} must disable provenance for docker exporter`)
        assert.equal(step.with.sbom, false, `${jobName}/${step.name} must disable sbom for docker exporter`)
        assert.notEqual(step.with.push, true, `${jobName}/${step.name} must not push when using docker exporter`)
        assert.equal(
          String(step.with.platforms ?? "").includes(","),
          false,
          `${jobName}/${step.name} must target a single platform for docker exporter`,
        )
      }
    }
  }
  for (const publishStep of [guardStep, loginStep, pushStep, validateDigestStep, postPushReport, attestProvenance, attestSbom, attestVuln]) {
    assert.equal(
      publishStep.if,
      "steps.select.outputs.enabled == 'true' && inputs.push == true",
      `${publishStep.name} must require explicit push=true`,
    )
  }
  assert.ok(steps.indexOf(guardStep) < steps.indexOf(loginStep))
  assert.ok(steps.indexOf(guardStep) < steps.indexOf(pushStep))
  assert.ok(steps.indexOf(scanStep) < steps.indexOf(pushStep))
  assert.ok(steps.indexOf(pushStep) < steps.indexOf(postPushReport))
  assert.equal(postPushReport.env.IMAGE_REF, "${{ matrix.image }}@${{ steps.push.outputs.digest }}")
  assert.equal(attestSbom.with["predicate-type"], "https://spdx.dev/Document/v2.3")
  assert.equal(attestSbom.with["predicate-path"], "${{ runner.temp }}/infra-image.spdx.json")
  assert.equal(attestVuln.with["predicate-type"], "https://cosign.sigstore.dev/attestation/vuln/v1")
  assert.equal(attestVuln.with["predicate-path"], "${{ runner.temp }}/infra-image-vulnerability.json")

  const matrixEntries = new Map(workflow.jobs["build-and-scan"].strategy.matrix.include.map((entry) => [entry.key, entry]))
  const pgDockerfile = readFileSync(path.join(imagesDir, "postgres-pgroonga/Dockerfile"), "utf8")
  const pgroongaVersion = pgDockerfile.match(/^ARG PGROONGA_VERSION=([0-9]+\.[0-9]+\.[0-9]+)-\d+$/m)?.[1]
  assert.ok(pgroongaVersion, "postgres-pgroonga Dockerfile must pin ARG PGROONGA_VERSION")
  assert.equal(matrixEntries.get("postgres-pgroonga").release_tag, `18-pgroonga-${pgroongaVersion}`)

  for (const [key, upstreamRepo] of [
    ["minio", "pgsty/silo"],
    ["minio-mc", "pgsty/mc"],
  ]) {
    const dockerfile = readFileSync(path.join(imagesDir, key, "Dockerfile"), "utf8")
    const releaseTag = matrixEntries.get(key).release_tag
    assert.match(dockerfile, new RegExp(`^FROM ${upstreamRepo}:${releaseTag.replaceAll(".", "\\.")}@sha256:[a-f0-9]{64}$`, "m"))
    assert.match(dockerfile, new RegExp(`org\\.opencontainers\\.image\\.version="${releaseTag.replaceAll(".", "\\.")}"`))
  }

  assert.match(source, /TRIVY_VERSION:\s*"0\.77\.0"/)
  assert.match(source, /TRIVY_SHA256:\s*"c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6"/)
  assert.match(source, /--ignore-unfixed[\s\S]*--exit-code 1/)
  assert.doesNotMatch(source, /:latest\b/)
  assert.match(source, /GITHUB_REF.*refs\/heads\/main/)
})

test("postgres-pgroonga published digest is aligned across Testcontainers, compose, restore drill, and env example", () => {
  const ktHelper = readFileSync(
    path.join(repoRoot, "back/src/test/kotlin/com/back/infrastructure/PostgresTestcontainersImage.kt"),
    "utf8",
  )
  const digestParts = ktHelper.match(
    /"(ghcr\.io\/aquilaxk\/postgres-pgroonga:18-pgroonga-4\.1\.0@)"\s*\+\s*"(sha256:[a-f0-9]{64})"/,
  )
  assert.ok(digestParts, "PostgresTestcontainersImage.kt must pin ghcr.io/aquilaxk/postgres-pgroonga by sha256 digest")
  const pinnedRef = `${digestParts[1]}${digestParts[2]}`

  for (const relPath of [
    "back/testInfra/docker-compose.yml",
    "back/devInfra/docker-compose.yml",
    "deploy/homeserver/.env.prod.example",
    "tools/test/verify-external-backup-restore-drill.sh",
  ]) {
    const content = readFileSync(path.join(repoRoot, relPath), "utf8")
    assert.ok(content.includes(pinnedRef), `${relPath} must reference published ${pinnedRef}`)
    assert.doesNotMatch(content, /jangka512\/pgj/, `${relPath} must not reference retired jangka512/pgj`)
  }

  const securityGateDoc = readFileSync(path.join(repoRoot, "docs/ops/security-scan-merge-gate.md"), "utf8")
  assert.ok(
    securityGateDoc.includes(pinnedRef.replace("ghcr.io/aquilaxk/postgres-pgroonga:", "")),
    "security-scan-merge-gate.md must record the same published postgres-pgroonga tag and digest",
  )

  const infraTestDir = path.join(repoRoot, "back/src/test/kotlin/com/back/infrastructure")
  const tcFiles = readdirSync(infraTestDir).filter((name) => name.endsWith("TestcontainersIntegrationTest.kt"))
  assert.ok(tcFiles.length >= 11, "expected all Testcontainers integration test files")
  for (const fileName of tcFiles) {
    const content = readFileSync(path.join(infraTestDir, fileName), "utf8")
    assert.match(content, /PostgresTestcontainersImage\.dockerImageName\(\)/, `${fileName} must use PostgresTestcontainersImage`)
    assert.doesNotMatch(content, /jangka512\/pgj/, `${fileName} must not reference retired jangka512/pgj`)
  }
})

test("pgroonga_precheck.sh waits for db_1 readiness, materializes env once, and fails closed on unsafe db name or invalid attempts", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "aquila-pgroonga-precheck-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const mockBin = path.join(dir, "bin")
  const deployDir = path.join(dir, "deploy")
  const counterFile = path.join(dir, "ready-count")
  const materializeCountFile = path.join(dir, "materialize-count")
  const dockerCallLog = path.join(dir, "docker-calls.log")
  const pwnMarker = path.join(dir, "pwned")
  mkdirSync(mockBin, { recursive: true })
  mkdirSync(deployDir, { recursive: true })

  const precheckCopy = path.join(deployDir, "pgroonga_precheck.sh")
  writeFileSync(precheckCopy, readFileSync(path.join(repoRoot, "deploy/homeserver/pgroonga_precheck.sh"), "utf8"))
  chmodSync(precheckCopy, 0o755)
  writeFileSync(
    path.join(deployDir, "materialize_service_env.sh"),
    `#!/usr/bin/env bash
set -euo pipefail
count="$(cat "${materializeCountFile}" 2>/dev/null || echo 0)"
echo "$((count + 1))" > "${materializeCountFile}"
`,
  )
  chmodSync(path.join(deployDir, "materialize_service_env.sh"), 0o755)
  writeFileSync(path.join(deployDir, "docker-compose.prod.yml"), "services: {}\n")
  const envProdPath = path.join(deployDir, ".env.prod")
  writeFileSync(envProdPath, "CUSTOM_PROD_DBNAME=blog_prod\n")

  writeFileSync(
    path.join(mockBin, "docker"),
    `#!/usr/bin/env bash
set -euo pipefail
args="$*"
printf '%s\n' "$args" >> "${dockerCallLog}"
if [[ "$args" == *"up -d db_1"* ]]; then
  exit 0
fi
if [[ "$args" == *"pg_isready"* ]]; then
  count="$(cat "${counterFile}")"
  if (( count > 0 )); then
    echo "$((count - 1))" > "${counterFile}"
    exit 1
  fi
  exit 0
fi
if [[ "$args" == *"CREATE EXTENSION IF NOT EXISTS pgroonga"* ]]; then
  exit 0
fi
if [[ "$args" == *"pg_extension"* || "$args" == *"&@~"* ]]; then
  echo "t"
  exit 0
fi
exit 0
`,
  )
  chmodSync(path.join(mockBin, "docker"), 0o755)

  const stagedImage = "ghcr.io/aquilaxk/aquila-blog-back@sha256:" + "a".repeat(64)
  const runPrecheck = (failCount, attempts) => {
    writeFileSync(counterFile, String(failCount))
    writeFileSync(materializeCountFile, "0")
    writeFileSync(dockerCallLog, "")
    return spawnSync("bash", [precheckCopy], {
      encoding: "utf8",
      env: {
        PATH: `${mockBin}:/usr/bin:/bin`,
        STAGED_BACK_IMAGE: stagedImage,
        AQUILA_PGROONGA_PRECHECK_DB_READY_ATTEMPTS: String(attempts),
      },
    })
  }

  // Succeeds after 2 transient startup failures during container recreate, materializing env only once.
  const recovered = runPrecheck(2, 5)
  assert.equal(recovered.status, 0, recovered.stderr)
  assert.equal(readFileSync(counterFile, "utf8").trim(), "0")
  assert.equal(readFileSync(materializeCountFile, "utf8").trim(), "1")
  assert.match(recovered.stdout, /pgroonga precheck passed/)

  // Fails closed when readiness attempts are exhausted.
  const exhausted = runPrecheck(5, 2)
  assert.notEqual(exhausted.status, 0)
  assert.match(exhausted.stderr, /code=db_not_ready/)

  // Fails closed on invalid or over-budget readiness attempt counts.
  for (const invalid of ["0", "-1", "abc", "301", "1000000"]) {
    const rejected = runPrecheck(0, invalid)
    assert.notEqual(rejected.status, 0, `must reject invalid attempts: ${invalid}`)
    assert.match(rejected.stderr, /code=invalid_db_ready_attempts/)
    assert.equal(readFileSync(dockerCallLog, "utf8").trim(), "")
  }

  // Fails closed on unsafe DB name before calling docker or invoking shell interpolation.
  writeFileSync(envProdPath, `CUSTOM_PROD_DBNAME=blog_prod';touch ${pwnMarker};echo '\n`)
  const injected = runPrecheck(0, 1)
  assert.notEqual(injected.status, 0)
  assert.match(injected.stderr, /code=invalid_target_db_name/)
  assert.equal(existsSync(pwnMarker), false)
  assert.equal(readFileSync(dockerCallLog, "utf8").trim(), "")
})

test("restore_external_backup_drill.sh rejects mutable DB_IMAGE and latest-tagged MINIO_IMAGE fail-closed", (t) => {
  const dir = mkdtempSync(path.join(tmpdir(), "aquila-restore-digest-"))
  t.after(() => rmSync(dir, { recursive: true, force: true }))
  const deployDir = path.join(dir, "deploy")
  const backupsDir = path.join(dir, "backups")
  const privacyScript = path.join(dir, "privacy.sh")
  const keyFile = path.join(dir, "backup.key")
  mkdirSync(deployDir, { recursive: true })
  mkdirSync(backupsDir, { recursive: true })
  writeFileSync(privacyScript, "#!/usr/bin/env bash\necho status=pass\n", { mode: 0o755 })
  writeFileSync(keyFile, "k\n", { mode: 0o600 })

  const drillScript = path.join(repoRoot, "deploy/homeserver/restore_external_backup_drill.sh")
  const validSha = "a".repeat(64)
  const cases = [
    {
      name: "mutable DB_IMAGE tag without digest",
      dbImage: "ghcr.io/aquilaxk/postgres-pgroonga:18-pgroonga-4.1.0",
      minioImage: `ghcr.io/aquilaxk/minio@sha256:${validSha}`,
      expectedError: /DB_IMAGE must use an immutable sha256 digest/,
    },
    {
      name: "latest@digest DB_IMAGE",
      dbImage: `ghcr.io/aquilaxk/postgres-pgroonga:latest@sha256:${validSha}`,
      minioImage: `ghcr.io/aquilaxk/minio@sha256:${validSha}`,
      expectedError: /DB_IMAGE must not use latest tag/,
    },
    {
      name: "latest@digest MINIO_IMAGE",
      dbImage: `ghcr.io/aquilaxk/postgres-pgroonga@sha256:${validSha}`,
      minioImage: `ghcr.io/aquilaxk/minio:latest@sha256:${validSha}`,
      expectedError: /MINIO_IMAGE must not use latest tag/,
    },
  ]

  for (const tc of cases) {
    writeFileSync(
      path.join(deployDir, ".env.prod"),
      [
        `AQUILA_EXTERNAL_STORAGE_ROOT=${dir}/storage`,
        `AQUILA_BACKUP_ROOT=${backupsDir}`,
        `AQUILA_BACKUP_ENCRYPTION_KEY_FILE=${keyFile}`,
        `AQUILA_RESTORE_PRIVACY_GATE_SCRIPT=${privacyScript}`,
        `DB_IMAGE=${tc.dbImage}`,
        `MINIO_IMAGE=${tc.minioImage}`,
      ].join("\n") + "\n",
    )
    const result = spawnSync("bash", [drillScript], {
      encoding: "utf8",
      env: {
        ...process.env,
        AQUILA_RESTORE_DRILL_DEPLOY_DIR: deployDir,
        AQUILA_RESTORE_DRILL_BACKUP_SET_ID: "20260101-010203",
      },
    })
    assert.notEqual(result.status, 0, `${tc.name} must fail closed`)
    assert.match(result.stderr, tc.expectedError, `${tc.name} stderr mismatch: ${result.stderr}`)
  }
})

test("blue_green_deploy.sh and rollback_last_deploy.sh wait for db_1 TCP and SELECT 1 readiness before DB SQL", () => {
  const blueGreen = readFileSync(path.join(repoRoot, "deploy/homeserver/blue_green_deploy.sh"), "utf8")
  const rollback = readFileSync(path.join(repoRoot, "deploy/homeserver/rollback_last_deploy.sh"), "utf8")

  for (const [name, script, sqlCall] of [
    ["blue_green_deploy.sh", blueGreen, "provision_db_runtime_role"],
    ["rollback_last_deploy.sh", rollback, "ensure_db_runtime_guards || true"],
  ]) {
    assert.match(script, /wait_for_db_ready\(\) \{/, `${name} must define wait_for_db_ready`)
    assert.match(
      script,
      /pg_isready -h 127\.0\.0\.1 -p 5432 -U postgres -d "\$1" >\/dev\/null 2>&1 && psql -U postgres -d "\$1" -v ON_ERROR_STOP=1 -tAc "SELECT 1;"/,
      `${name} wait_for_db_ready must check TCP pg_isready and target DB SELECT 1`,
    )
    const upIndex = script.indexOf('compose_up_with_retry "${services_to_boot[@]}"')
    const waitCallIndex = script.indexOf("\nwait_for_db_ready", upIndex)
    const sqlCallIndex = script.indexOf(`\n${sqlCall}`, upIndex)
    assert.ok(upIndex > 0 && waitCallIndex > upIndex && sqlCallIndex > waitCallIndex, `${name} must wait for db_1 after compose up and before ${sqlCall}`)
  }
})

test("minio and minio-mc published digests are aligned across contract, scripts, tests, and docs", () => {
  const contract = JSON.parse(readFileSync(path.join(repoRoot, "deploy/env/env.contract.json"), "utf8"))
  const mcKey = contract.targets["home-server-source"].keys.find((entry) => entry.name === "MINIO_MC_IMAGE")
  assert.ok(mcKey && Array.isArray(mcKey.allowedValues) && mcKey.allowedValues.length === 1)
  const pinnedMcRef = mcKey.allowedValues[0]
  assert.match(pinnedMcRef, /^ghcr\.io\/aquilaxk\/minio-mc:RELEASE\.2026-11-12T00-00-00Z@sha256:[a-f0-9]{64}$/)

  const envExample = readFileSync(path.join(repoRoot, "deploy/homeserver/.env.prod.example"), "utf8")
  const minioMatch = envExample.match(
    /^MINIO_IMAGE=(ghcr\.io\/aquilaxk\/minio:RELEASE\.2026-11-12T00-00-00Z@sha256:[a-f0-9]{64})$/m,
  )
  assert.ok(minioMatch, ".env.prod.example must pin published MINIO_IMAGE digest")
  const pinnedMinioRef = minioMatch[1]

  const retiredPattern =
    /b6bfe7239bfc83fb90d31612d9704d86039dd714f7904b3f1ad68f211e602372|cfc83108c3abb371f8fb84d99c1fdc88f8c237e022409b0081fb7c0a3be634dd/

  const mcConsumers = [
    "deploy/env/env.contract.json",
    "deploy/homeserver/minio_service_identity.sh",
    "deploy/homeserver/.env.prod.example",
    "tools/test/env-contract.test.mjs",
    "tools/test/minio-service-account-contract.test.mjs",
    "tools/test/minio-service-account-integration.test.sh",
    "docs/ops/security-scan-merge-gate.md",
  ]
  for (const relPath of mcConsumers) {
    const content = readFileSync(path.join(repoRoot, relPath), "utf8")
    const expectedMcText = relPath === "docs/ops/security-scan-merge-gate.md"
      ? pinnedMcRef.replace("ghcr.io/aquilaxk/minio-mc:", "")
      : pinnedMcRef
    assert.ok(content.includes(expectedMcText), `${relPath} must reference published ${expectedMcText}`)
    assert.doesNotMatch(content, retiredPattern, `${relPath} must not reference retired MinIO digests`)
  }

  const minioConsumers = [
    "deploy/homeserver/.env.prod.example",
    "tools/test/minio-service-account-contract.test.mjs",
    "tools/test/minio-service-account-integration.test.sh",
    "tools/test/verify-external-backup-restore-drill.sh",
    "docs/ops/security-scan-merge-gate.md",
  ]
  for (const relPath of minioConsumers) {
    const content = readFileSync(path.join(repoRoot, relPath), "utf8")
    const expectedMinioText = relPath === "docs/ops/security-scan-merge-gate.md"
      ? pinnedMinioRef.replace("ghcr.io/aquilaxk/minio:", "")
      : pinnedMinioRef
    assert.ok(content.includes(expectedMinioText), `${relPath} must reference published ${expectedMinioText}`)
    assert.doesNotMatch(content, retiredPattern, `${relPath} must not reference retired MinIO digests`)
  }
})
