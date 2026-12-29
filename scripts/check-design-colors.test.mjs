import test from "node:test"
import assert from "node:assert/strict"
import { spawnSync } from "node:child_process"
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import { dirname, join } from "node:path"
import { fileURLToPath } from "node:url"
import {
  TARGET_PATHS,
  collectDiffResult,
  collectDiffText,
  collectFullScanViolations,
  committedDiffRange,
  findDirectColorViolations,
  findDirectColorViolationsInSource,
  isColorSourceFile,
  shouldUseFullScan,
} from "./check-design-colors.mjs"

const scriptPath = join(dirname(fileURLToPath(import.meta.url)), "check-design-colors.mjs")

test("findDirectColorViolations reports added hex colors", () => {
  const diff = [
    "diff --git a/src/routes/Feed/Card.tsx b/src/routes/Feed/Card.tsx",
    "+++ b/src/routes/Feed/Card.tsx",
    "@@ -1,0 +10,2 @@",
    "+  color: #ffffff;",
    "+  background: theme.colors.gray1;",
  ].join("\n")

  assert.deepEqual(findDirectColorViolations(diff), [
    {
      file: "src/routes/Feed/Card.tsx",
      line: 10,
      source: "color: #ffffff;",
    },
  ])
})

test("findDirectColorViolations reports added rgb colors", () => {
  const diff = [
    "diff --git a/src/routes/Settings/Page.tsx b/src/routes/Settings/Page.tsx",
    "+++ b/src/routes/Settings/Page.tsx",
    "@@ -20,0 +21,1 @@",
    "+  box-shadow: 0 8px 20px rgba(15, 23, 42, 0.12);",
  ].join("\n")

  assert.equal(findDirectColorViolations(diff).length, 1)
})

test("findDirectColorViolations reports multi-line functional colors", () => {
  const diff = [
    "diff --git a/src/routes/Feed/Card.tsx b/src/routes/Feed/Card.tsx",
    "+++ b/src/routes/Feed/Card.tsx",
    "@@ -20,0 +21,4 @@",
    "+  box-shadow: 0 8px 20px rgba(",
    "+    15,",
    "+    23,",
    "+    42,",
  ].join("\n")

  assert.deepEqual(findDirectColorViolations(diff), [
    {
      file: "src/routes/Feed/Card.tsx",
      line: 21,
      source: "box-shadow: 0 8px 20px rgba(",
    },
  ])
})

test("findDirectColorViolations ignores removed lines and theme tokens", () => {
  const diff = [
    "diff --git a/src/routes/Feed/Card.tsx b/src/routes/Feed/Card.tsx",
    "--- a/src/routes/Feed/Card.tsx",
    "+++ b/src/routes/Feed/Card.tsx",
    "@@ -4,1 +4,1 @@",
    "-  color: #ffffff;",
    "+  color: ${({ theme }) => theme.colors.gray12};",
  ].join("\n")

  assert.deepEqual(findDirectColorViolations(diff), [])
})

test("findDirectColorViolations ignores URL fragment references", () => {
  const diff = [
    "diff --git a/src/layouts/RootLayout/Header.tsx b/src/layouts/RootLayout/Header.tsx",
    "+++ b/src/layouts/RootLayout/Header.tsx",
    "@@ -1,0 +1,6 @@",
    '+  <a href="#feed">Feed</a>',
    '+  <a href={"#feed"}>Feed</a>',
    "+  <a href={'#feed'}>Feed</a>",
    '+  mask: url(#fade);',
    '+  mask: url("#fade");',
    '+  color: "#ffffff";',
  ].join("\n")

  assert.deepEqual(findDirectColorViolations(diff), [
    {
      file: "src/layouts/RootLayout/Header.tsx",
      line: 6,
      source: 'color: "#ffffff";',
    },
  ])
})

test("findDirectColorViolations allows color literals in the palette source module", () => {
  const diff = [
    "diff --git a/src/design-system/marketingPalette.ts b/src/design-system/marketingPalette.ts",
    "+++ b/src/design-system/marketingPalette.ts",
    "@@ -1,0 +1,2 @@",
    '+  700: "#5C6BC0",',
    '+  900: "#3B4890",',
  ].join("\n")

  assert.deepEqual(findDirectColorViolations(diff), [])
})

/**
 * git은 pathspec을 front에서 주더라도 diff 헤더 경로를 저장소 루트 기준으로 쓴다. 예외를 앱 기준
 * 경로와 문자열 일치로만 보면 워킹트리 diff에서는 통과하고 커밋된 diff에서는 실패한다.
 */
test("findDirectColorViolations allows the palette module under a repository-root diff path", () => {
  const diff = [
    "diff --git a/front/src/design-system/marketingPalette.ts b/front/src/design-system/marketingPalette.ts",
    "+++ b/front/src/design-system/marketingPalette.ts",
    "@@ -1,0 +1,1 @@",
    '+  400: "#B4BCFB",',
  ].join("\n")

  assert.deepEqual(findDirectColorViolations(diff), [])
})

test("isColorSourceFile does not exempt look-alike paths outside the allowlist", () => {
  assert.equal(isColorSourceFile("src/design-system/marketingPalette.ts"), true)
  assert.equal(isColorSourceFile("front/src/design-system/marketingPalette.ts"), true)
  assert.equal(isColorSourceFile("front/src/design-system/otherMarketingPalette.ts"), false)
  assert.equal(isColorSourceFile("front/src/routes/Company/marketingPalette.ts"), false)
})

test("findDirectColorViolations still guards surfaces that consume the palette", () => {
  const diff = [
    "diff --git a/src/routes/Company/CompanyPage.styles.ts b/src/routes/Company/CompanyPage.styles.ts",
    "+++ b/src/routes/Company/CompanyPage.styles.ts",
    "@@ -1,0 +1,1 @@",
    "+  background: #5C6BC0;",
  ].join("\n")

  assert.equal(findDirectColorViolations(diff).length, 1)
})

test("committedDiffRange avoids requiring a shallow checkout merge base", () => {
  assert.equal(committedDiffRange("origin/main"), "origin/main..HEAD")
})

test("collectDiffText skips non-git build directories", () => {
  const originalCwd = process.cwd()
  const buildDir = mkdtempSync(join(tmpdir(), "design-colors-no-git-"))

  try {
    process.chdir(buildDir)
    assert.equal(collectDiffText(), "")
  } finally {
    process.chdir(originalCwd)
  }
})

test("TARGET_PATHS includes src/styles, src/routes, src/components, src/pages and packages", () => {
  assert.ok(TARGET_PATHS.includes("src/styles"))
  assert.ok(TARGET_PATHS.includes("src/routes"))
  assert.ok(TARGET_PATHS.includes("src/components"))
  assert.ok(TARGET_PATHS.includes("src/pages"))
  assert.ok(TARGET_PATHS.includes("packages"))
})

test("collectFullScanViolations guards Error/quick-search/styles while allowlisting theme.ts and variables.ts", () => {
  const sandbox = mkdtempSync(join(tmpdir(), "design-colors-expanded-"))
  try {
    mkdirSync(join(sandbox, "src/routes/Error"), { recursive: true })
    mkdirSync(join(sandbox, "src/components/quick-search"), { recursive: true })
    mkdirSync(join(sandbox, "src/styles"), { recursive: true })

    writeFileSync(join(sandbox, "src/routes/Error/index.tsx"), 'export const err = "#112233"\n')
    writeFileSync(
      join(sandbox, "src/components/quick-search/QuickSearchPalette.styles.ts"),
      'export const qs = "rgba(1, 2, 3, 0.5)"\n'
    )
    writeFileSync(join(sandbox, "src/styles/other.ts"), 'export const other = "#abcdef"\n')
    writeFileSync(join(sandbox, "src/styles/theme.ts"), 'export const t = "#f7f7f5"\n')
    writeFileSync(join(sandbox, "src/styles/variables.ts"), 'export const v = "rgba(0,0,0,0.1)"\n')

    const violations = collectFullScanViolations(sandbox, TARGET_PATHS)
    assert.deepEqual(violations, [
      { file: "src/styles/other.ts", line: 1, source: 'export const other = "#abcdef"' },
      { file: "src/routes/Error/index.tsx", line: 1, source: 'export const err = "#112233"' },
      {
        file: "src/components/quick-search/QuickSearchPalette.styles.ts",
        line: 1,
        source: 'export const qs = "rgba(1, 2, 3, 0.5)"',
      },
    ])
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test("shouldUseFullScan detects HEAD === baseRef silent pass condition, committed diff failure, and explicit full mode", () => {
  assert.equal(
    shouldUseFullScan({ diffText: "", headSha: "abc123", baseSha: "abc123", scanMode: "" }),
    true
  )
  assert.equal(
    shouldUseFullScan({ diffText: "diff...", headSha: "abc123", baseSha: "def456", scanMode: "" }),
    false
  )
  assert.equal(
    shouldUseFullScan({
      diffText: "",
      headSha: "abc123",
      baseSha: "def456",
      scanMode: "",
      committedDiffFailed: true,
    }),
    true
  )
  assert.equal(
    shouldUseFullScan({ diffText: "diff...", headSha: "abc123", baseSha: "def456", scanMode: "full" }),
    true
  )
})

test("collectFullScanViolations scans src/pages and packages and ignores dist/.d.ts", () => {
  const sandbox = mkdtempSync(join(tmpdir(), "design-colors-full-scan-"))
  try {
    mkdirSync(join(sandbox, "src/pages"), { recursive: true })
    mkdirSync(join(sandbox, "packages/shared-ui-tokens/src"), { recursive: true })
    mkdirSync(join(sandbox, "packages/shared-ui-tokens/dist"), { recursive: true })
    mkdirSync(join(sandbox, "src/design-system"), { recursive: true })

    writeFileSync(join(sandbox, "src/pages/sample.tsx"), 'export const x = "#ff00aa"\n')
    writeFileSync(
      join(sandbox, "packages/shared-ui-tokens/src/index.js"),
      'export const bad = "rgb(1, 2, 3)"\n'
    )
    writeFileSync(
      join(sandbox, "packages/shared-ui-tokens/dist/index.js"),
      'export const built = "#123456"\n'
    )
    writeFileSync(
      join(sandbox, "src/design-system/marketingPalette.ts"),
      'export const palette = { accent: "#123456" }\n'
    )

    const violations = collectFullScanViolations(sandbox, TARGET_PATHS)
    assert.deepEqual(violations, [
      { file: "src/pages/sample.tsx", line: 1, source: 'export const x = "#ff00aa"' },
      {
        file: "packages/shared-ui-tokens/src/index.js",
        line: 1,
        source: 'export const bad = "rgb(1, 2, 3)"',
      },
    ])
    assert.deepEqual(
      findDirectColorViolationsInSource("src/pages/ok.tsx", 'const href = "#heading"'),
      []
    )
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})

test("collectDiffResult and shouldUseFullScan fall back to full scan outside a git worktree", () => {
  const originalCwd = process.cwd()
  const nonGitDir = mkdtempSync(join(tmpdir(), "design-colors-outside-git-"))

  try {
    process.chdir(nonGitDir)
    const result = collectDiffResult()
    assert.equal(result.diffText, "")
    assert.equal(result.outsideGitWorkTree, true)
    assert.equal(
      shouldUseFullScan({
        diffText: result.diffText,
        headSha: "",
        baseSha: "",
        scanMode: "",
        committedDiffFailed: result.committedDiffFailed,
        outsideGitWorkTree: result.outsideGitWorkTree,
      }),
      true
    )
  } finally {
    process.chdir(originalCwd)
    rmSync(nonGitDir, { recursive: true, force: true })
  }
})

test("CLI fails closed with full scan outside a git worktree when color violations exist", () => {
  const sandbox = mkdtempSync(join(tmpdir(), "design-colors-cli-non-git-"))
  try {
    mkdirSync(join(sandbox, "src/routes/Feed"), { recursive: true })
    writeFileSync(
      join(sandbox, "src/routes/Feed/Card.tsx"),
      'export const cardColor = "#ff00aa"\n'
    )

    const failed = spawnSync(process.execPath, [scriptPath], {
      cwd: sandbox,
      encoding: "utf8",
    })
    assert.equal(failed.status, 1)
    assert.match(failed.stderr, /falling back to full scan/)
    assert.match(failed.stderr, /src\/routes\/Feed\/Card\.tsx:1/)

    writeFileSync(
      join(sandbox, "src/routes/Feed/Card.tsx"),
      "export const cardColor = 'var(--aq-surface)'\n"
    )

    const passed = spawnSync(process.execPath, [scriptPath], {
      cwd: sandbox,
      encoding: "utf8",
    })
    assert.equal(passed.status, 0, passed.stderr)
    assert.match(passed.stdout, /ok \(full scan\)/)
  } finally {
    rmSync(sandbox, { recursive: true, force: true })
  }
})
