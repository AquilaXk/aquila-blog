import { execFileSync } from "node:child_process"
import { existsSync, readdirSync, readFileSync } from "node:fs"
import path from "node:path"
import { pathToFileURL } from "node:url"

const DEFAULT_BASE_REFS = ["origin/main", "main"]
export const TARGET_PATHS = [
  "src/styles",
  "src/design-system",
  "src/routes",
  "src/components",
  "src/libs/markdown",
  "src/layouts/RootLayout",
  "src/pages",
  "packages",
]
export const DIRECT_COLOR_EXTENSION_PATTERN = /\.(ts|tsx|mts|cts|js|mjs|css)$/
const IGNORED_SCAN_DIRS = new Set(["node_modules", "dist", "build", ".next", "__generated__"])

/**
 * 색 리터럴을 정의해도 되는 유일한 파일들. 게이트의 목적은 "hex 금지"가 아니라 "색 정의 지점을
 * 한 곳으로 모으기"이므로, 정본 팔레트를 옮겨 적는 토큰 모듈은 여기서 예외로 둔다. 표면 코드는
 * 그 모듈이 내보낸 토큰만 참조하고, 새 예외를 추가할 때는 정본 출처를 파일 주석에 남긴다.
 *
 * 경로는 이 앱 기준으로 적는다. git이 diff 헤더에 쓰는 경로와 비교할 때 하위 경로 prefix가
 * 붙을 수 있으므로 suffix 비교를 함께 유지한다.
 */
const COLOR_SOURCE_ALLOWLIST = [
  // Marketing landing page gradient and brand palette
  "src/design-system/marketingPalette.ts",
  // Canonical design tokens (shadows, scrims, table chrome, semantic surface tokens)
  "src/design-system/tokens.ts",
  // Root light-only color scale definitions
  "src/styles/colors.ts",
  // Root public design tokens mapped from colors.ts and variables.ts
  "src/styles/theme.ts",
  // Canonical UI shadow and layout tokens
  "src/styles/variables.ts",
  // Supported user markdown {{color:...}} named color map
  "src/libs/markdown/inlineColor.ts",
  // Dark-surface fenced code block and syntax-highlighting token theme
  "src/libs/markdown/components/MarkdownRendererRootCode.module.css",
  // Mermaid SVG diagram library theme configurations
  "src/libs/markdown/mermaidRuntimeConfig.ts",
  "packages/shared-utils/src/mermaidShared.mjs",
]

export const isColorSourceFile = (file) =>
  COLOR_SOURCE_ALLOWLIST.some((allowed) => file === allowed || file.endsWith(`/${allowed}`))

const DIRECT_COLOR_PATTERN =
  /(?:^|[^A-Za-z0-9_-])(?:#[0-9A-Fa-f]{3,8}\b|rgba?\([^)]*\)|hsla?\([^)]*\))/
const FUNCTION_COLOR_START_PATTERN = /(?:^|[^A-Za-z0-9_-])(?:rgba?|hsla?)\(/
const FRAGMENT_REFERENCE_PATTERN =
  /(?:href\s*=\s*(?:["']#[A-Za-z][\w:-]*["']|\{\s*["']#[A-Za-z][\w:-]*["']\s*\})|url\(\s*["']?#[A-Za-z][\w:-]*["']?\s*\))/g

export const isDirectColorViolationLine = (sourceLine) => {
  const colorSourceLine = sourceLine.replace(FRAGMENT_REFERENCE_PATTERN, "")
  return (
    DIRECT_COLOR_PATTERN.test(colorSourceLine) ||
    FUNCTION_COLOR_START_PATTERN.test(colorSourceLine)
  )
}

// 임의·조정 가능 값: 대규모 리팩터링·저장소 통합 커밋의 git diff가 Node 기본 1MB 버퍼를 넘어 Fail-Open 되지 않게 넉넉히 확보한다.
const MAX_GIT_DIFF_BUFFER_BYTES = 64 * 1024 * 1024

const runGit = (args, options = {}) =>
  execFileSync("git", args, {
    encoding: "utf8",
    maxBuffer: MAX_GIT_DIFF_BUFFER_BYTES,
    stdio: ["ignore", "pipe", options.silent ? "ignore" : "pipe"],
    ...options,
  })

const resolveBaseRef = () => {
  const requestedBase = process.env.DESIGN_COLOR_BASE_REF?.trim()
  const candidates = requestedBase ? [requestedBase] : DEFAULT_BASE_REFS

  for (const candidate of candidates) {
    try {
      runGit(["rev-parse", "--verify", candidate], { silent: true })
      return candidate
    } catch {
      // Try the next local ref. CI and developer machines do not always have the same refs.
    }
  }

  throw new Error(`Unable to resolve design color base ref: ${candidates.join(", ")}`)
}

export const isInsideGitWorkTree = () => {
  try {
    return runGit(["rev-parse", "--is-inside-work-tree"], { silent: true }).trim() === "true"
  } catch {
    return false
  }
}

const diffArgs = (baseRef) => [
  "diff",
  "--unified=0",
  "--no-ext-diff",
  "--diff-filter=ACMRT",
  baseRef,
  "--",
  ...TARGET_PATHS,
]

const localDiffArgs = [
  "diff",
  "--unified=0",
  "--no-ext-diff",
  "--diff-filter=ACMRT",
  "--",
  ...TARGET_PATHS,
]

const parseAddedLineNumber = (line) => {
  const match = line.match(/^\@\@ -\d+(?:,\d+)? \+(\d+)(?:,\d+)? \@\@/)
  if (!match) return null
  return Number(match[1])
}

export const findDirectColorViolations = (diffText) => {
  const violations = []
  let currentFile = ""
  let addedLineNumber = 0

  for (const line of diffText.split(/\r?\n/)) {
    if (line.startsWith("+++ b/")) {
      currentFile = line.slice("+++ b/".length)
      continue
    }

    const hunkStart = parseAddedLineNumber(line)
    if (hunkStart !== null) {
      addedLineNumber = hunkStart
      continue
    }

    if (!line.startsWith("+") || line.startsWith("+++")) {
      continue
    }

    const sourceLine = line.slice(1)
    if (!isColorSourceFile(currentFile) && isDirectColorViolationLine(sourceLine)) {
      violations.push({
        file: currentFile,
        line: addedLineNumber,
        source: sourceLine.trim(),
      })
    }

    addedLineNumber += 1
  }

  return violations
}

const formatViolations = (violations) =>
  violations
    .map((violation) => `- ${violation.file}:${violation.line} ${violation.source}`)
    .join("\n")

export const committedDiffRange = (baseRef) => `${baseRef}..HEAD`

export const findDirectColorViolationsInSource = (filePath, sourceText) => {
  const normalizedPath = filePath.split(path.sep).join("/")
  if (isColorSourceFile(normalizedPath)) return []
  const violations = []
  const lines = sourceText.split(/\r?\n/)
  for (let index = 0; index < lines.length; index += 1) {
    const sourceLine = lines[index]
    if (isDirectColorViolationLine(sourceLine)) {
      violations.push({
        file: normalizedPath,
        line: index + 1,
        source: sourceLine.trim(),
      })
    }
  }
  return violations
}

const walkTargetFiles = (rootDir, relativeDir, out = []) => {
  const absoluteDir = path.join(rootDir, relativeDir)
  if (!existsSync(absoluteDir)) return out
  for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
    const relativePath = path.join(relativeDir, entry.name).split(path.sep).join("/")
    if (entry.isDirectory()) {
      if (IGNORED_SCAN_DIRS.has(entry.name)) continue
      walkTargetFiles(rootDir, relativePath, out)
      continue
    }
    if (
      entry.isFile() &&
      DIRECT_COLOR_EXTENSION_PATTERN.test(entry.name) &&
      !entry.name.endsWith(".d.ts")
    ) {
      out.push(relativePath)
    }
  }
  return out
}

export const collectFullScanViolations = (
  rootDir = process.cwd(),
  targetPaths = TARGET_PATHS
) => {
  const violations = []
  for (const targetRoot of targetPaths) {
    for (const relativePath of walkTargetFiles(rootDir, targetRoot)) {
      const sourceText = readFileSync(path.join(rootDir, relativePath), "utf8")
      violations.push(...findDirectColorViolationsInSource(relativePath, sourceText))
    }
  }
  return violations
}

export const shouldUseFullScan = ({
  diffText,
  headSha,
  baseSha,
  scanMode,
  committedDiffFailed = false,
  outsideGitWorkTree = false,
}) => {
  if (scanMode === "full" || committedDiffFailed || outsideGitWorkTree) return true
  if (diffText.trim().length > 0) return false
  return Boolean(headSha && baseSha && headSha === baseSha)
}

const resolveGitShaSafe = (rev) => {
  try {
    return runGit(["rev-parse", rev], { silent: true }).trim()
  } catch {
    return ""
  }
}

export const collectDiffResult = () => {
  if (!isInsideGitWorkTree()) {
    console.warn("[design-colors] warning: not inside a git worktree; falling back to full scan")
    return { diffText: "", committedDiffFailed: false, outsideGitWorkTree: true }
  }

  let committedDiff = ""
  let committedDiffFailed = false
  try {
    const baseRef = resolveBaseRef()
    committedDiff = runGit(diffArgs(committedDiffRange(baseRef)))
  } catch (error) {
    committedDiffFailed = true
    const reason = error instanceof Error ? error.message : String(error)
    console.warn(`[design-colors] warning: ${reason}; falling back to full scan`)
  }
  const stagedDiff = runGit(["diff", "--cached", ...localDiffArgs.slice(1)])
  const workingTreeDiff = runGit(localDiffArgs)
  return {
    diffText: [committedDiff, stagedDiff, workingTreeDiff].filter(Boolean).join("\n"),
    committedDiffFailed,
    outsideGitWorkTree: false,
  }
}

export const collectDiffText = () => collectDiffResult().diffText

export const main = () => {
  const scanMode = process.env.DESIGN_COLOR_SCAN_MODE?.trim().toLowerCase() || ""
  const { diffText, committedDiffFailed, outsideGitWorkTree } = collectDiffResult()
  let useFullScan = scanMode === "full" || committedDiffFailed || outsideGitWorkTree
  if (!useFullScan && diffText.trim().length === 0) {
    try {
      const baseRef = resolveBaseRef()
      useFullScan = shouldUseFullScan({
        diffText,
        headSha: resolveGitShaSafe("HEAD"),
        baseSha: resolveGitShaSafe(baseRef),
        scanMode,
        committedDiffFailed,
        outsideGitWorkTree,
      })
    } catch {
      useFullScan = true
    }
  }

  const violations = useFullScan
    ? collectFullScanViolations(process.cwd(), TARGET_PATHS)
    : findDirectColorViolations(diffText)

  if (violations.length === 0) {
    console.log(
      useFullScan
        ? "[design-colors] ok (full scan): no direct hex/rgb/hsl colors in guarded UI paths"
        : "[design-colors] ok: no new direct hex/rgb/hsl colors in guarded UI paths"
    )
    return
  }

  console.error(
    [
      "[design-colors] Direct color literals are not allowed in guarded UI paths.",
      "Use src/design-system semantic tokens or canonical token modules instead.",
      formatViolations(violations),
    ].join("\n")
  )
  process.exitCode = 1
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main()
}
