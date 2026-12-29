import { existsSync, readFileSync, readdirSync } from "node:fs"
import path from "node:path"
import { fileURLToPath, pathToFileURL } from "node:url"
import {
  checkCircularDependencies,
  checkOwnershipRule,
  checkSrcLayerDag,
  collectModuleReferences,
  isProductionFile,
  isUnderModulePath,
  normalizePath,
  resolveModuleTarget,
} from "./refactor-boundary-graph.mjs"

const scriptDir = path.dirname(fileURLToPath(import.meta.url))
const defaultFrontRoot = path.resolve(scriptDir, "..")

// 임의·조정 가능 값: 단일 모듈 책임 비대화를 막기 위한 줄 수 상한.
export const PRODUCTION_HARD_LIMIT = 600
const E2E_ROOT_SPEC_HARD_LIMIT = 2_500
const E2E_ROOT_SPEC_ADVISORY_LIMIT = 800

const e2eRootAllowlist = {}
const productionRoots = ["src", "packages", "scripts"]

const countLines = (source) => source.split(/\r?\n/).length

const createReader = (rootDir) => {
  const cache = new Map()
  return (relativePath) => {
    const normalized = normalizePath(relativePath)
    if (cache.has(normalized)) return cache.get(normalized)
    const absolutePath = path.join(rootDir, normalized)
    if (!existsSync(absolutePath)) {
      throw new Error(`Missing required boundary file: ${normalized}`)
    }
    const content = readFileSync(absolutePath, "utf8")
    cache.set(normalized, content)
    return content
  }
}

const walkDir = (rootDir, relativeDir) => {
  const absoluteDir = path.join(rootDir, relativeDir)
  if (!existsSync(absoluteDir)) return []
  const files = []

  for (const entry of readdirSync(absoluteDir, { withFileTypes: true })) {
    const relativePath = normalizePath(path.join(relativeDir, entry.name))
    if (entry.isDirectory()) {
      if (
        entry.name === "node_modules" ||
        entry.name === "dist" ||
        entry.name === ".next"
      ) {
        continue
      }
      files.push(...walkDir(rootDir, relativePath))
      continue
    }

    if (entry.isFile()) {
      files.push(relativePath)
    }
  }

  return files
}

const validateAllowlistEntry = (allowlistName, relativePath, entry) => {
  const missingFields = ["issue", "reason", "expires"].filter(
    (field) => !entry?.[field]
  )
  if (missingFields.length > 0) {
    return `${allowlistName} allowlist entry ${relativePath} is missing: ${missingFields.join(
      ", "
    )}`
  }
  return null
}

/**
 * 마케팅 표면(프로젝트·제품 쇼케이스)은 블로그 앱 안에 있지만 언제든 별도 저장소로 추출할 수 있어야 한다.
 * 이 AST 경계 검사가 레이어 DAG·순환 참조·마케팅 격리의 단일 정본(SSOT)이다. 문자열 패턴 매칭은
 * 상대 경로·동적 `import()`·`require()`·재수출을 놓치므로 TypeScript AST에서 모듈 지정자를 뽑아
 * 루트 기준 경로로 정규화한 뒤 allowlist와 대조한다.
 */
const MARKETING_MODULE_INTERNAL_ALLOWLIST = [
  "site.config",
  "src/components/branding",
  "src/design-system",
  "src/styles",
]

/** 새 저장소도 그대로 갖게 되는 런타임 패키지만 허용한다. 그 밖의 외부 의존은 추출 비용이므로 결정 대상이다. */
const MARKETING_MODULE_EXTERNAL_ALLOWLIST = [
  "@emotion/react",
  "@emotion/styled",
  "react",
  "react-dom",
]

const MARKETING_MODULES = [
  {
    dir: "src/routes/Company",
    entrypoint: "src/pages/projects/index.tsx",
    extraEntrypoints: ["src/pages/company/index.tsx", "src/pages/download/index.tsx"],
  },
  {
    dir: "src/routes/EasySubway",
    entrypoint: "src/pages/easysubway/index.tsx",
    extraEntrypoints: [],
  },
]

const MARKETING_MODULE_HINT =
  "Marketing surface modules may only depend on their own module, src/design-system, src/styles, src/components/branding, site.config, and the react/emotion runtime packages so the surface stays extractable into its own repository."

const MARKETING_ENTRYPOINT_HINT =
  "Marketing page entrypoints own the seam between blog infrastructure and one marketing module, and pass plain props down. Styling and design tokens stay inside the module."

const MARKETING_REVERSE_HINT =
  "Only the marketing entrypoints src/pages/projects, src/pages/company, src/pages/download, and src/pages/easysubway may import the marketing surface modules. Blog code must not depend on them so the surface stays extractable into its own repository."

export const ownershipRules = [
  {
    file: "src/routes/Detail/PostDetail/index.tsx",
    required: [
      "./PostDetail.styles",
      "./PostDetailRelatedSection",
      "./PostDetailTocModel",
      "./PostDetailRailModel",
      "./PostDetailActionSections",
      "./usePostDetailEngagementActions",
      "./usePostDetailRelatedPosts",
    ],
    forbidden: [/\bstyled\./],
    hint: "PostDetail must keep rail, toc, actions, related posts, and styles delegated.",
  },
  {
    file: "src/routes/Feed/FeedExplorer.tsx",
    required: ["./FeedExplorer.styles", "./FeedExplorerRestoreModel"],
    forbidden: [/\bstyled\./],
    hint: "FeedExplorer must keep restore/cache model and styles delegated.",
  },
  {
    file: "src/layouts/RootLayout/Header/NavBar.tsx",
    required: ["src/libs/navigation/feedFocus"],
    forbidden: [
      /\bNotificationBell\b/,
      /\bAuthEntryModal\b/,
      /\buseAuthSession\b/,
      /\btoLoginPath\b/,
    ],
    hint: "The public navigation must stay independent from authentication and notifications.",
  },
  {
    file: "src/routes/Company/CompanyPageView.tsx",
    required: [
      "src/routes/Company/CompanyPageModel",
      "src/routes/Company/CompanyPage.styles",
      "src/routes/Company/CompanySection.styles",
    ],
    hint: MARKETING_MODULE_HINT,
  },
  {
    file: "src/routes/Company/CompanyPageModel.ts",
    required: ["site.config"],
    forbidden: [/\bstyled\./],
    hint: MARKETING_MODULE_HINT,
  },
  {
    file: "src/routes/EasySubway/EasySubwayPageView.tsx",
    required: [
      "src/routes/EasySubway/EasySubwayPageModel",
      "src/routes/EasySubway/EasySubwayPage.styles",
    ],
    hint: MARKETING_MODULE_HINT,
  },
  {
    file: "src/routes/EasySubway/EasySubwayPageModel.ts",
    required: ["site.config"],
    forbidden: [/\bstyled\./],
    hint: MARKETING_MODULE_HINT,
  },
  {
    file: "src/pages/projects/index.tsx",
    required: [
      "src/routes/Company/CompanyPageView",
      "src/routes/Company/CompanyPageModel",
      "src/libs/publicSurfaceUrl",
    ],
    forbidden: [/\bstyled\./],
    hint: MARKETING_ENTRYPOINT_HINT,
  },
  {
    file: "src/pages/download/index.tsx",
    required: [
      "src/routes/Company/CompanyDownloadPageView",
      "src/routes/Company/CompanyDownloadModel",
      "src/libs/publicSurfaceUrl",
    ],
    forbidden: [/\bstyled\./],
    hint: MARKETING_ENTRYPOINT_HINT,
  },
  {
    file: "src/pages/easysubway/index.tsx",
    required: [
      "src/routes/EasySubway/EasySubwayPageView",
      "src/routes/EasySubway/EasySubwayPageModel",
      "src/libs/publicSurfaceUrl",
    ],
    forbidden: [/\bstyled\./],
    hint: MARKETING_ENTRYPOINT_HINT,
  },
]

export const runRefactorBoundaryChecks = (rootDir = defaultFrontRoot) => {
  const readSource = createReader(rootDir)
  const walk = (relativeDir) => walkDir(rootDir, relativeDir)
  const failures = []
  const warnings = []

  for (const relativePath of Object.keys(e2eRootAllowlist)) {
    const error = validateAllowlistEntry(
      "e2e-root",
      relativePath,
      e2eRootAllowlist[relativePath]
    )
    if (error) failures.push(error)
  }

  const productionFiles = productionRoots
    .filter((relativeDir) => existsSync(path.join(rootDir, relativeDir)))
    .flatMap(walk)
    .filter(isProductionFile)

  for (const relativePath of productionFiles) {
    const lines = countLines(readSource(relativePath))
    if (lines > PRODUCTION_HARD_LIMIT) {
      failures.push(
        [
          `${relativePath} has ${lines} lines; production files must stay`,
          `<= ${PRODUCTION_HARD_LIMIT}. Split orchestration/view/model`,
          "responsibility and link the owning issue.",
        ].join(" ")
      )
    }
  }

  const e2eRootSpecs = walk("e2e").filter((relativePath) =>
    /^e2e\/[^/]+\.spec\.ts$/.test(relativePath)
  )

  for (const relativePath of e2eRootSpecs) {
    const lines = countLines(readSource(relativePath))
    if (lines > E2E_ROOT_SPEC_HARD_LIMIT) {
      failures.push(
        [
          `${relativePath} has ${lines} lines; root E2E specs must stay`,
          `<= ${E2E_ROOT_SPEC_HARD_LIMIT} or move responsibility into split`,
          "specs/helpers.",
        ].join(" ")
      )
      continue
    }

    if (lines > E2E_ROOT_SPEC_ADVISORY_LIMIT && !e2eRootAllowlist[relativePath]) {
      warnings.push(
        [
          `${relativePath} has ${lines} lines; consider moving repeated`,
          "setup/assertions into helpers instead of compressing test code.",
        ].join(" ")
      )
    }
  }

  for (const relativePath of Object.keys(e2eRootAllowlist)) {
    if (!e2eRootSpecs.includes(relativePath)) {
      failures.push(`Stale E2E root allowlist entry: ${relativePath}`)
    }
  }

  for (const rule of ownershipRules) {
    failures.push(...checkOwnershipRule(rule, readSource(rule.file), { rootDir }))
  }

  const marketingBoundaryFiles = []

  const checkMarketingModuleFile = (relativePath, allowedInternal) => {
    marketingBoundaryFiles.push(relativePath)
    for (const reference of collectModuleReferences(
      relativePath,
      readSource(relativePath)
    )) {
      if (reference.specifier === null) {
        failures.push(
          `${relativePath}:${reference.line} loads a module by computed specifier ${reference.text}; the marketing boundary can only be checked on literal paths. ${MARKETING_MODULE_HINT}`
        )
        continue
      }

      const { external, target } = resolveModuleTarget(
        reference.specifier,
        relativePath,
        rootDir
      )
      const allowlist = external
        ? MARKETING_MODULE_EXTERNAL_ALLOWLIST
        : allowedInternal
      if (allowlist.some((allowed) => isUnderModulePath(target, allowed))) continue

      failures.push(
        `${relativePath}:${reference.line} imports ${JSON.stringify(
          reference.specifier
        )}${
          external ? " (external package)" : ` (resolves to ${target})`
        }, which is not on the marketing module allowlist. ${MARKETING_MODULE_HINT}`
      )
    }
  }

  const checkMarketingEntrypointFile = (relativePath, moduleDir) => {
    marketingBoundaryFiles.push(relativePath)
    for (const reference of collectModuleReferences(
      relativePath,
      readSource(relativePath)
    )) {
      if (reference.specifier === null) {
        failures.push(
          `${relativePath}:${reference.line} loads a module by computed specifier ${reference.text}; the marketing boundary can only be checked on literal paths. ${MARKETING_ENTRYPOINT_HINT}`
        )
        continue
      }

      const { external, target } = resolveModuleTarget(
        reference.specifier,
        relativePath,
        rootDir
      )
      if (external) continue

      const reachesOtherRoutes =
        isUnderModulePath(target, "src/routes") &&
        !isUnderModulePath(target, moduleDir)
      const reachesDesignSystem = isUnderModulePath(target, "src/design-system")
      if (!reachesOtherRoutes && !reachesDesignSystem) continue

      failures.push(
        `${relativePath}:${reference.line} imports ${JSON.stringify(
          reference.specifier
        )} (resolves to ${target}), which the marketing entrypoint may not own. ${MARKETING_ENTRYPOINT_HINT}`
      )
    }
  }

  for (const marketingModule of MARKETING_MODULES) {
    const allowedInternal = [
      marketingModule.dir,
      ...MARKETING_MODULE_INTERNAL_ALLOWLIST,
    ]
    for (const relativePath of walk(marketingModule.dir).filter(isProductionFile)) {
      checkMarketingModuleFile(relativePath, allowedInternal)
    }
    checkMarketingEntrypointFile(marketingModule.entrypoint, marketingModule.dir)
    for (const extraEntrypoint of marketingModule.extraEntrypoints) {
      checkMarketingEntrypointFile(extraEntrypoint, marketingModule.dir)
    }
  }

  // 역방향(블로그 -> 마케팅): AST 정규화 경로로 상대 경로·동적 import 우회까지 차단한다.
  const marketingModuleDirs = MARKETING_MODULES.map((item) => item.dir)
  const marketingModuleNames = marketingModuleDirs.map((dir) => dir.split("/").at(-1))
  const marketingEntrypoints = MARKETING_MODULES.flatMap((item) => [
    item.entrypoint,
    ...item.extraEntrypoints,
  ])

  for (const relativePath of productionFiles) {
    if (marketingEntrypoints.includes(relativePath)) continue
    if (marketingModuleDirs.some((dir) => isUnderModulePath(relativePath, dir))) {
      continue
    }

    const source = readSource(relativePath)
    if (!marketingModuleNames.some((name) => source.includes(name))) continue

    for (const reference of collectModuleReferences(relativePath, source)) {
      if (reference.specifier === null) continue
      const { external, target } = resolveModuleTarget(
        reference.specifier,
        relativePath,
        rootDir
      )
      if (external) continue
      if (!marketingModuleDirs.some((dir) => isUnderModulePath(target, dir))) {
        continue
      }

      failures.push(
        `${relativePath}:${reference.line} imports ${JSON.stringify(
          reference.specifier
        )} (resolves to ${target}). ${MARKETING_REVERSE_HINT}`
      )
    }
  }

  const srcProductionFiles = productionFiles.filter((file) =>
    file.startsWith("src/")
  )
  failures.push(
    ...checkSrcLayerDag(srcProductionFiles, { rootDir, readFile: readSource })
  )

  const notionScriptFiles = productionFiles.filter((file) =>
    file.startsWith("scripts/notion/")
  )
  const sccTargetFiles = [...srcProductionFiles, ...notionScriptFiles]
  const sccViolations = checkCircularDependencies(sccTargetFiles, {
    rootDir,
    readFile: readSource,
  })
  failures.push(...sccViolations)

  return {
    failures,
    warnings,
    summary: {
      productionFiles: productionFiles.length,
      e2eRootSpecs: e2eRootSpecs.length,
      allowlist: Object.keys(e2eRootAllowlist).length,
      ownershipRules: ownershipRules.length,
      marketingBoundaryFiles: marketingBoundaryFiles.length,
      srcDagFiles: srcProductionFiles.length,
      sccNodes: sccTargetFiles.length,
      sccCycles: sccViolations.length,
    },
  }
}

export const main = () => {
  const { failures, warnings, summary } = runRefactorBoundaryChecks(defaultFrontRoot)

  if (failures.length > 0) {
    console.error("[refactor-boundaries] failed")
    for (const failure of failures) {
      console.error(`- ${failure}`)
    }
    process.exit(1)
  }

  if (warnings.length > 0) {
    console.warn("[refactor-boundaries] warnings")
    for (const warning of warnings) {
      console.warn(`- ${warning}`)
    }
  }

  console.log(
    [
      "[refactor-boundaries] ok",
      `production=${summary.productionFiles} hard<=${PRODUCTION_HARD_LIMIT}`,
      `e2eRootSpecs=${summary.e2eRootSpecs} hard<=${E2E_ROOT_SPEC_HARD_LIMIT} advisory<=${E2E_ROOT_SPEC_ADVISORY_LIMIT} allowlist=${summary.allowlist}`,
      `ownershipRules=${summary.ownershipRules}`,
      `marketingBoundaryFiles=${summary.marketingBoundaryFiles}`,
      `srcDagFiles=${summary.srcDagFiles}`,
      `sccNodes=${summary.sccNodes} cycles=${summary.sccCycles}`,
    ].join(" | ")
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] || "").href) {
  main()
}
