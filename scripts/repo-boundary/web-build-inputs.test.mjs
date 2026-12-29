import assert from "node:assert/strict"
import { execFileSync, spawnSync } from "node:child_process"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { load as loadYaml } from "js-yaml"

const frontRoot = path.resolve(import.meta.dirname, "../..")
const bundleSizeSource = fs.readFileSync(path.join(frontRoot, "scripts/check-bundle-size.mjs"), "utf8")
const staticArtifactsSource = fs.readFileSync(path.join(frontRoot, "scripts/notion/build-static-artifacts.mjs"), "utf8")
const boundarySource = fs.readFileSync(path.join(frontRoot, "scripts/repo-boundary/check-web-boundary.mjs"), "utf8")
const storybookConfigSource = fs.readFileSync(path.join(frontRoot, ".storybook/main.ts"), "utf8")

const git = (cwd, args) => execFileSync("git", args, { cwd, encoding: "utf8" })

const createBoundaryFixture = () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "web-boundary-"))
  fs.mkdirSync(path.join(root, ".githooks"), { recursive: true })
  fs.mkdirSync(path.join(root, "scripts/repo-boundary"), { recursive: true })
  fs.mkdirSync(path.join(root, "src"), { recursive: true })
  fs.writeFileSync(path.join(root, ".githooks/pre-commit"), "unset $(git rev-parse --local-env-vars)\n")
  fs.copyFileSync(path.join(frontRoot, "scripts/repo-boundary/check-web-boundary.mjs"), path.join(root, "scripts/repo-boundary/check-web-boundary.mjs"))
  git(root, ["init", "--initial-branch=main"])
  return root
}

test("Web build inputs stay inside the standalone repository root", () => {
  assert.equal(fs.existsSync(path.join(frontRoot, "scripts/bundle-budget-baseline.json")), true)
  assert.doesNotMatch(bundleSizeSource, /\.\.[/\\](legal|back|deploy|infra|perf)/)
  assert.doesNotMatch(staticArtifactsSource, /\.\.[/\\](legal|back|deploy|infra|perf)/)
})

test("Web boundary scanning checks and reads the same file descriptor", () => {
  assert.match(boundarySource, /openSync\(absolute/)
  assert.match(boundarySource, /fstatSync\(descriptor\)/)
  assert.match(boundarySource, /readFileSync\(descriptor\)/)
  assert.doesNotMatch(boundarySource, /statSync\(absolute\)/)
})

test("Web boundary scanner checks symlink text without blocking on a raced FIFO", (t) => {
  const symlinkRoot = createBoundaryFixture()
  t.after(() => fs.rmSync(symlinkRoot, { force: true, recursive: true }))
  fs.symlinkSync(["..", "back", "secret"].join("/"), path.join(symlinkRoot, "src/external-link"))
  git(symlinkRoot, ["add", ".githooks", "scripts", "src/external-link"])
  const symlinkResult = spawnSync(process.execPath, ["scripts/repo-boundary/check-web-boundary.mjs"], {
    cwd: symlinkRoot,
    encoding: "utf8",
  })
  assert.equal(symlinkResult.status, 1)
  assert.match(symlinkResult.stderr, /\[web-boundary\] violation: src\/external-link/)

  const raceRoot = createBoundaryFixture()
  t.after(() => fs.rmSync(raceRoot, { force: true, recursive: true }))
  fs.writeFileSync(path.join(raceRoot, "src/race.txt"), "safe\n")
  const blockedPipe = path.join(raceRoot, "blocked-pipe")
  assert.equal(spawnSync("mkfifo", [blockedPipe]).status, 0)
  const racePreload = path.join(raceRoot, "race-preload.cjs")
  fs.writeFileSync(racePreload, `
const fs = require("node:fs")
const { syncBuiltinESMExports } = require("node:module")
const originalOpenSync = fs.openSync
fs.openSync = (target, ...args) => {
  if (String(target).endsWith("/src/race.txt")) fs.renameSync(${JSON.stringify(blockedPipe)}, target)
  return originalOpenSync(target, ...args)
}
syncBuiltinESMExports()
`)
  git(raceRoot, ["add", ".githooks", "scripts", "src/race.txt"])
  const raceResult = spawnSync(
    process.execPath,
    ["--require", racePreload, "scripts/repo-boundary/check-web-boundary.mjs"],
    { cwd: raceRoot, encoding: "utf8", timeout: 1_000 },
  )
  assert.equal(raceResult.status, 0, raceResult.error?.message || raceResult.stderr)
})

test("Web CI fetches history before build-time diff guards run", () => {
  const workflows = [
    [".github/workflows/ci.yml", ["lint-build-unit", "playwright-smoke"]],
    [".github/workflows/deploy-pages.yml", ["build"]],
    [".github/workflows/security.yml", ["codeql-javascript-typescript"]],
  ]

  for (const [file, jobNames] of workflows) {
    const workflow = loadYaml(fs.readFileSync(path.join(frontRoot, file), "utf8"))
    for (const jobName of jobNames) {
      const checkout = workflow.jobs[jobName].steps.find((step) => step.uses?.startsWith("actions/checkout@"))
      assert.equal(checkout.with["fetch-depth"], 0, `${file}:${jobName}`)
    }
  }
})

test("Web Security verifies scanner release assets before execution", () => {
  const workflow = loadYaml(fs.readFileSync(path.join(frontRoot, ".github/workflows/security.yml"), "utf8"))
  const steps = workflow.jobs["lockfile-audit"].steps
  const exceptionStep = steps.find((step) => step.name === "Validate Web vulnerability exceptions")
  const osvInstall = steps.find((step) => step.name === "Install OSV Scanner")
  const trivyInstall = steps.find((step) => step.name === "Install Trivy")
  const trivyScan = steps.find((step) => step.name === "Scan yarn.lock with Trivy")

  assert.ok(exceptionStep)
  assert.match(exceptionStep.run, /node scripts\/security\/check-web-vulnerability-exceptions\.mjs/)
  assert.match(exceptionStep.run, /node --test scripts\/security\/check-web-vulnerability-exceptions\.test\.mjs/)
  assert.match(exceptionStep.run, /node --test scripts\/security\/summarize-trivy-report\.test\.mjs/)
  assert.equal(osvInstall.env.OSV_SCANNER_VERSION, "v2.7.1")
  assert.equal(osvInstall.env.OSV_SCANNER_SHA256, "fb7dab19a8bd9bbe5c3189f09d4b7ee1820c9553a23bac202648a56efd2f6ee8")
  assert.match(osvInstall.run, /curl --proto '=https' --tlsv1\.2 -fsSL/)
  assert.match(osvInstall.run, /"\$\{OSV_SCANNER_SHA256\}" \/tmp\/osv-scanner \| sha256sum --check -/)
  assert.ok(osvInstall.run.indexOf("sha256sum --check") < osvInstall.run.indexOf("chmod +x"))
  assert.equal(trivyInstall.env.TRIVY_VERSION, "0.77.0")
  assert.equal(trivyInstall.env.TRIVY_SHA256, "c9504e6ff8184b91e8e7266c84ad8538f76347f1e5488e07cb083855883cd9a6")
  assert.match(trivyInstall.run, /curl --proto '=https' --tlsv1\.2 -fsSL/)
  assert.match(trivyInstall.run, /"\$\{TRIVY_SHA256\}" \/tmp\/trivy\.tgz \| sha256sum --check -/)
  assert.ok(trivyInstall.run.indexOf("sha256sum --check") < trivyInstall.run.indexOf("tar -xzf"))
  assert.ok(trivyScan)
  assert.match(trivyScan.run, /node scripts\/security\/summarize-trivy-report\.mjs "\$\{RUNNER_TEMP\}\/trivy-web-lockfile\.json"/)
  assert.match(trivyScan.run, /exit "\$\{trivy_status\}"/)
})

test("CodeQL config excludes generated build outputs and skips yarn build before analyze", () => {
  const configPath = path.join(frontRoot, ".github/codeql/codeql-config.yml")
  assert.equal(fs.existsSync(configPath), true, ".github/codeql/codeql-config.yml must exist")

  const codeqlConfig = loadYaml(fs.readFileSync(configPath, "utf8"))
  assert.ok(Array.isArray(codeqlConfig["paths-ignore"]))
  assert.ok(codeqlConfig["paths-ignore"].includes("out/**"))
  assert.ok(codeqlConfig["paths-ignore"].includes(".next/**"))

  const workflow = loadYaml(fs.readFileSync(path.join(frontRoot, ".github/workflows/security.yml"), "utf8"))
  const steps = workflow.jobs["codeql-javascript-typescript"].steps
  const initStep = steps.find((step) => step.uses?.startsWith("github/codeql-action/init@"))
  assert.ok(initStep)
  assert.equal(initStep.with["config-file"], "./.github/codeql/codeql-config.yml")
  assert.equal(
    steps.some((step) => typeof step.run === "string" && /\byarn\s+build\b/.test(step.run)),
    false,
    "JS/TS CodeQL must not generate minified out/ bundles before analyze",
  )
})

const SONAR_AUTOMATIC_ANALYSIS_KEYS = new Set([
  "sonar.sources",
  "sonar.tests",
  "sonar.exclusions",
  "sonar.inclusions",
  "sonar.test.exclusions",
  "sonar.test.inclusions",
  "sonar.sourceEncoding",
  "sonar.cpd.exclusions",
  "sonar.python.version",
  "sonar.cfamily.reportingCppStandardOverride",
])

const hasLineContinuation = (rawSegment) => {
  let backslashes = 0
  for (let i = rawSegment.length - 1; i >= 0 && rawSegment[i] === "\\"; i -= 1) {
    backslashes += 1
  }
  return backslashes % 2 === 1
}

const parseSonarProperties = (raw, fileLabel = "sonar properties") => {
  const properties = new Map()
  let pendingKey = null
  let pendingValue = ""
  const lines = raw.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const rawLine = lines[index]
    const lineNo = index + 1
    if (pendingKey === null) {
      const trimmedStart = rawLine.trimStart()
      if (!trimmedStart || trimmedStart.startsWith("#") || trimmedStart.startsWith("!")) continue
      const sep = trimmedStart.indexOf("=")
      if (sep < 1) {
        throw new Error(`${fileLabel}:${lineNo}: malformed property line (${trimmedStart})`)
      }
      const key = trimmedStart.slice(0, sep).trim()
      if (properties.has(key)) {
        throw new Error(`${fileLabel}:${lineNo}: duplicate property key (${key})`)
      }
      const rawValue = trimmedStart.slice(sep + 1).trimStart()
      if (/\\[ \t]+$/.test(rawValue)) {
        throw new Error(`${fileLabel}:${lineNo}: trailing whitespace after line continuation`)
      }
      if (hasLineContinuation(rawValue)) {
        pendingKey = key
        pendingValue = rawValue.slice(0, -1).trimEnd()
      } else {
        properties.set(key, rawValue.trimEnd())
      }
      continue
    }
    const continued = rawLine.trimStart()
    if (/\\[ \t]+$/.test(continued)) {
      throw new Error(`${fileLabel}:${lineNo}: trailing whitespace after line continuation`)
    }
    if (hasLineContinuation(continued)) {
      pendingValue += continued.slice(0, -1).trimEnd()
    } else {
      pendingValue += continued.trimEnd()
      properties.set(pendingKey, pendingValue)
      pendingKey = null
      pendingValue = ""
    }
  }
  if (pendingKey !== null) {
    properties.set(pendingKey, pendingValue)
  }
  return properties
}

const splitCommaList = (value) =>
  String(value || "")
    .split(",")
    .map((item) => item.trim())
    .filter(Boolean)

test("SonarCloud Automatic Analysis config stays present and synchronized with sonar-project.properties", () => {
  const autoConfigPath = path.join(frontRoot, ".sonarcloud.properties")
  const projectConfigPath = path.join(frontRoot, "sonar-project.properties")

  assert.equal(fs.existsSync(autoConfigPath), true, ".sonarcloud.properties must exist for Automatic Analysis")
  assert.equal(fs.existsSync(projectConfigPath), true, "sonar-project.properties must exist")

  assert.throws(
    () => parseSonarProperties("sonar.exclusions=\\ \n  **/out/**\n", "test"),
    /trailing whitespace after line continuation/,
  )
  assert.throws(
    () => parseSonarProperties("sonar.sources=src\nsonar.sources=packages\n", "test"),
    /duplicate property key/,
  )

  const autoProps = parseSonarProperties(fs.readFileSync(autoConfigPath, "utf8"), ".sonarcloud.properties")
  const projectProps = parseSonarProperties(fs.readFileSync(projectConfigPath, "utf8"), "sonar-project.properties")

  for (const key of autoProps.keys()) {
    assert.ok(
      SONAR_AUTOMATIC_ANALYSIS_KEYS.has(key),
      `Unsupported Automatic Analysis property in .sonarcloud.properties: ${key}`,
    )
  }

  assert.equal(autoProps.get("sonar.sourceEncoding"), "UTF-8")
  const sources = splitCommaList(autoProps.get("sonar.sources"))
  const tests = splitCommaList(autoProps.get("sonar.tests"))
  assert.deepEqual(sources, ["src", "packages"])
  assert.deepEqual(tests, ["e2e", "tests/unit"])

  for (const dir of [...sources, ...tests]) {
    assert.doesNotMatch(dir, /[*?]/, `Wildcards are not allowed in sonar.sources/sonar.tests: ${dir}`)
    assert.equal(fs.existsSync(path.join(frontRoot, dir)), true, `Configured Sonar directory must exist: ${dir}`)
  }

  const autoExclusions = splitCommaList(autoProps.get("sonar.exclusions"))
  assert.ok(autoExclusions.includes("**/public/**"), "generated public/ artifacts must be excluded")
  assert.ok(autoExclusions.includes("**/.next/**"))
  assert.ok(autoExclusions.includes("**/out/**"))

  for (const key of ["sonar.sourceEncoding", "sonar.sources", "sonar.tests", "sonar.exclusions", "sonar.cpd.exclusions"]) {
    assert.deepEqual(
      splitCommaList(autoProps.get(key)),
      splitCommaList(projectProps.get(key)),
      `Sonar property ${key} must stay synchronized between .sonarcloud.properties and sonar-project.properties`,
    )
  }
})

test("Storybook script keeps the bundle gate strict and publicDir isolated", () => {
  const packageJson = JSON.parse(fs.readFileSync(path.join(frontRoot, "package.json"), "utf8"))
  const smokeScript = packageJson.scripts["test:storybook:smoke"]

  assert.ok(smokeScript.startsWith("STORYBOOK_GATE_ENFORCEMENT=strict yarn storybook:gate &&"))
  assert.match(
    smokeScript,
    /^STORYBOOK_GATE_ENFORCEMENT=strict yarn storybook:gate && playwright test --config=playwright\.storybook\.config\.ts$/
  )
  assert.match(storybookConfigSource, /staticDirs:\s*\["\.\.\/public"\]/)
  assert.match(storybookConfigSource, /publicDir:\s*false/)
})

test("Web CI runs repository boundary and vulnerability contract tests via yarn test:scripts and reuses build artifact", () => {
  const ciRaw = fs.readFileSync(path.join(frontRoot, ".github/workflows/ci.yml"), "utf8")
  const ciWorkflow = loadYaml(ciRaw)
  const packageJson = JSON.parse(fs.readFileSync(path.join(frontRoot, "package.json"), "utf8"))
  const testScripts = packageJson.scripts["test:scripts"]

  assert.match(ciRaw, /\byarn test:scripts\b/)
  assert.match(testScripts, /scripts\/repo-boundary\/check-web-root\.test\.mjs/)
  assert.match(testScripts, /scripts\/repo-boundary\/web-build-inputs\.test\.mjs/)
  assert.match(testScripts, /node scripts\/security\/check-web-vulnerability-exceptions\.mjs/)
  assert.match(testScripts, /scripts\/security\/check-web-vulnerability-exceptions\.test\.mjs/)
  assert.match(testScripts, /scripts\/security\/summarize-trivy-report\.test\.mjs/)

  assert.equal(ciWorkflow.jobs["playwright-smoke"].needs, "lint-build-unit")
  const smokeRunStep = ciWorkflow.jobs["playwright-smoke"].steps.find(
    (step) => typeof step.run === "string" && step.run.includes("yarn test:e2e:smoke")
  )
  assert.equal(smokeRunStep?.env?.PLAYWRIGHT_SKIP_BUILD, "true")
})

test("GitHub Actions workflows enforce least-privilege deploy permissions, concurrency, cache isolation, and .nvmrc", () => {
  const deployRaw = fs.readFileSync(path.join(frontRoot, ".github/workflows/deploy-pages.yml"), "utf8")
  const deployWorkflow = loadYaml(deployRaw)
  const ciWorkflow = loadYaml(fs.readFileSync(path.join(frontRoot, ".github/workflows/ci.yml"), "utf8"))
  const securityWorkflow = loadYaml(fs.readFileSync(path.join(frontRoot, ".github/workflows/security.yml"), "utf8"))

  // deploy-pages.yml: top-level contents:read only; pages/id-token scoped to deploy job
  assert.deepEqual(deployWorkflow.permissions, { contents: "read" })
  assert.deepEqual(deployWorkflow.jobs.deploy.permissions, {
    pages: "write",
    "id-token": "write",
  })
  assert.doesNotMatch(deployRaw, /github\.run_id/)
  assert.match(deployRaw, /yarn test:scripts/)
  assert.match(deployRaw, /yarn lint/)
  assert.match(deployRaw, /yarn type-check/)
  assert.match(deployRaw, /yarn verify:postbuild/)
  assert.match(deployRaw, /test -f out\/company\.html/)

  // Cache separation: .cache/notion-sync and public/post-images are gated on NOTION_TOKEN availability
  const notionMetaCache = deployWorkflow.jobs.build.steps.find(
    (step) => step.uses?.startsWith("actions/cache@") && String(step.with?.path || "").includes(".cache/notion-sync")
  )
  const notionAssetsCache = deployWorkflow.jobs.build.steps.find(
    (step) => step.uses?.startsWith("actions/cache@") && String(step.with?.path || "").includes("public/post-images")
  )
  assert.ok(notionMetaCache)
  assert.ok(notionAssetsCache)
  assert.notEqual(notionMetaCache, notionAssetsCache)
  assert.match(String(notionMetaCache.if || ""), /notion-env\.outputs\.enabled == 'true'/)
  assert.match(String(notionAssetsCache.if || ""), /notion-env\.outputs\.enabled == 'true'/)

  // security.yml has concurrency
  assert.ok(securityWorkflow.concurrency?.group)

  // All 3 workflows pin Node via .nvmrc instead of hardcoded "20"
  for (const [name, wf] of [
    ["ci.yml", ciWorkflow],
    ["deploy-pages.yml", deployWorkflow],
    ["security.yml", securityWorkflow],
  ]) {
    for (const [jobName, job] of Object.entries(wf.jobs)) {
      const setupNodeSteps = (job.steps || []).filter((step) =>
        step.uses?.startsWith("actions/setup-node@")
      )
      for (const step of setupNodeSteps) {
        assert.equal(step.with?.["node-version-file"], ".nvmrc", `${name}:${jobName}`)
        assert.equal(step.with?.["node-version"], undefined, `${name}:${jobName}`)
      }
    }
  }
})

test("Web pre-commit boundary scanning reads the staged index", (t) => {
  const source = fs.readFileSync(path.join(frontRoot, ".githooks/pre-commit"), "utf8")
  assert.match(source, /commit_index_file="\$\{GIT_INDEX_FILE-\}"/)
  assert.ok(source.indexOf("export GIT_INDEX_FILE") > source.indexOf("unset $(git rev-parse --local-env-vars)"))

  for (const separator of ["/", "\\"]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "web-boundary-staged-"))
    t.after(() => fs.rmSync(root, { force: true, recursive: true }))
    git(root, ["init", "--initial-branch=main"])
    git(root, ["config", "user.email", "test@example.com"])
    git(root, ["config", "user.name", "Test"])
    fs.mkdirSync(path.join(root, ".githooks"), { recursive: true })
    fs.mkdirSync(path.join(root, "scripts/repo-boundary"), { recursive: true })
    fs.mkdirSync(path.join(root, "src"), { recursive: true })
    fs.copyFileSync(path.join(frontRoot, ".githooks/pre-commit"), path.join(root, ".githooks/pre-commit"))
    fs.copyFileSync(path.join(frontRoot, "scripts/repo-boundary/check-web-boundary.mjs"), path.join(root, "scripts/repo-boundary/check-web-boundary.mjs"))
    fs.writeFileSync(path.join(root, "src/page.ts"), "export {}\n")
    git(root, ["add", "."])
    git(root, ["commit", "-m", "initial"])

    const alternateIndex = path.join(root, "alternate.index")
    const alternateIndexEnv = { ...process.env, GIT_INDEX_FILE: alternateIndex }
    execFileSync("git", ["read-tree", "HEAD"], { cwd: root, env: alternateIndexEnv })
    fs.writeFileSync(path.join(root, "src/page.ts"), `import "${["..", "back", "secret"].join(separator)}"\n`)
    execFileSync("git", ["add", "src/page.ts"], { cwd: root, env: alternateIndexEnv })
    fs.writeFileSync(path.join(root, "src/page.ts"), "export {}\n")

    const result = spawnSync("bash", [".githooks/pre-commit"], { cwd: root, encoding: "utf8", env: alternateIndexEnv })
    assert.equal(result.status, 1, `separator=${separator}`)
    assert.match(result.stderr, /src\/page\.ts/)
  }
})

test("Web pre-commit runs from monorepo and extracted roots", (t) => {
  for (const webPrefix of ["front", ""]) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), "web-hook-root-"))
    t.after(() => fs.rmSync(root, { force: true, recursive: true }))
    git(root, ["init", "--initial-branch=main"])
    git(root, ["config", "user.email", "test@example.com"])
    git(root, ["config", "user.name", "Test"])
    const webPath = (...parts) => path.join(root, webPrefix, ...parts)

    for (const directory of [
      ".githooks",
      "scripts/repo-boundary",
      "src",
    ]) {
      fs.mkdirSync(webPath(directory), { recursive: true })
    }
    fs.copyFileSync(path.join(frontRoot, ".githooks/pre-commit"), webPath(".githooks/pre-commit"))
    fs.copyFileSync(
      path.join(frontRoot, "scripts/repo-boundary/check-web-boundary.mjs"),
      webPath("scripts/repo-boundary/check-web-boundary.mjs"),
    )
    fs.writeFileSync(webPath("src/page.ts"), "export const ok = true\n")
    git(root, ["add", "."])
    git(root, ["commit", "-m", "initial"])

    fs.writeFileSync(webPath("src/page.ts"), "export const ok = 1\n")
    git(root, ["add", path.join(webPrefix, "src/page.ts")])

    const result = spawnSync("bash", [path.join(webPrefix, ".githooks/pre-commit")], {
      cwd: root,
      encoding: "utf8",
    })
    assert.equal(result.status, 0, `${webPrefix || "extracted"}: ${result.stderr}`)
  }
})

test("Web commit-msg hook honors Git's comment character", (t) => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "web-commit-msg-"))
  t.after(() => fs.rmSync(root, { force: true, recursive: true }))
  git(root, ["init", "--initial-branch=main"])
  fs.mkdirSync(path.join(root, ".githooks"), { recursive: true })
  fs.copyFileSync(path.join(frontRoot, ".githooks/commit-msg"), path.join(root, ".githooks/commit-msg"))
  const message = path.join(root, "COMMIT_EDITMSG")

  for (const [commentChar, comment] of [[null, "# default comment"], [";", "; custom comment"]]) {
    if (commentChar) git(root, ["config", "core.commentChar", commentChar])
    fs.writeFileSync(message, `${comment}\nfix(hooks): Web 커밋 message 검증\n`)
    const result = spawnSync("bash", [".githooks/commit-msg", message], { cwd: root, encoding: "utf8" })
    assert.equal(result.status, 0, `${commentChar || "default"}: ${result.stderr}`)
  }

  git(root, ["config", "core.commentChar", "auto"])
  fs.writeFileSync(message, "# 실제 subject\nfix(hooks): Web 커밋 message 검증\n")
  const autoResult = spawnSync("bash", [".githooks/commit-msg", message], { cwd: root, encoding: "utf8" })
  assert.equal(autoResult.status, 1, "auto must not discard a real subject starting with #")
  assert.match(autoResult.stderr, /core\.commentString\/core\.commentChar=auto/)
})
