import { existsSync, statSync } from "node:fs"
import path from "node:path"
import ts from "typescript"

export const normalizePath = (value) => value.split(path.sep).join("/")

export const GENERATED_PATH_PATTERNS = [
  /(^|\/)__generated__\//,
  /(^|\/)generated\//,
  /(^|\/)dist\//,
  /(^|\/)build\//,
  /(^|\/)node_modules\//,
  /\.generated\./,
  /\.d\.ts$/,
  /\.test\.mjs$/,
  /\.stories\.(tsx?|jsx?|mjs)$/,
]

export const isSourceFile = (filePath) => /\.(ts|tsx|mts|cts|js|mjs)$/.test(filePath)

export const isProductionFile = (filePath) =>
  isSourceFile(filePath) &&
  !GENERATED_PATH_PATTERNS.some((pattern) => pattern.test(filePath))

export const MODULE_ID_SUFFIXES = [
  "",
  ".ts",
  ".tsx",
  ".js",
  ".jsx",
  ".mjs",
  ".cjs",
  ".json",
  "/index.ts",
  "/index.tsx",
  "/index.js",
  "/index.mjs",
]

const isRegularFile = (absolutePath) => {
  if (!existsSync(absolutePath)) return false
  try {
    return statSync(absolutePath).isFile()
  } catch {
    return false
  }
}

/** tsconfig.json의 baseUrl이 "."이라 비상대 지정자도 앱 안을 먼저 가리킨다. */
export const resolveModuleFile = (specifier, fromFile, rootDir) => {
  const candidate = specifier.startsWith(".")
    ? normalizePath(path.normalize(path.join(path.dirname(fromFile), specifier)))
    : normalizePath(path.normalize(specifier))

  if (candidate.startsWith("../")) return null

  for (const suffix of MODULE_ID_SUFFIXES) {
    const withSuffix = `${candidate}${suffix}`
    if (isRegularFile(path.join(rootDir, withSuffix))) {
      return normalizePath(withSuffix)
    }
  }
  return null
}

export const resolveModuleTarget = (specifier, fromFile, rootDir) => {
  if (specifier.startsWith(".")) {
    return {
      external: false,
      target: normalizePath(
        path.normalize(path.join(path.dirname(fromFile), specifier))
      ),
    }
  }

  const normalized = normalizePath(path.normalize(specifier))
  // 루트 밖으로 나가는 경로와 src/ 경로는 앱 경계 내부로 취급해 외부 패키지로 봐주지 않는다.
  const resolvedFile = resolveModuleFile(normalized, fromFile, rootDir)
  const external =
    !normalized.startsWith("../") &&
    !normalized.startsWith("src/") &&
    resolvedFile === null
  return { external, target: normalized }
}

export const isUnderModulePath = (target, allowed) =>
  target === allowed || target.startsWith(`${allowed}/`)

const isTypeOnlyDeclaration = (node) => {
  if (ts.isImportDeclaration(node)) {
    const clause = node.importClause
    if (!clause) return false
    if (clause.isTypeOnly) return true
    if (
      !clause.name &&
      clause.namedBindings &&
      ts.isNamedImports(clause.namedBindings)
    ) {
      return (
        clause.namedBindings.elements.length > 0 &&
        clause.namedBindings.elements.every((element) => element.isTypeOnly)
      )
    }
    return false
  }

  if (ts.isExportDeclaration(node)) {
    if (node.isTypeOnly) return true
    if (node.exportClause && ts.isNamedExports(node.exportClause)) {
      return (
        node.exportClause.elements.length > 0 &&
        node.exportClause.elements.every((element) => element.isTypeOnly)
      )
    }
    return false
  }

  return false
}

const getScriptKind = (relativePath) => {
  if (relativePath.endsWith(".tsx")) return ts.ScriptKind.TSX
  if (relativePath.endsWith(".jsx")) return ts.ScriptKind.JSX
  if (relativePath.endsWith(".js") || relativePath.endsWith(".mjs")) {
    return ts.ScriptKind.JS
  }
  return ts.ScriptKind.TS
}

export const collectModuleReferences = (relativePath, source) => {
  const sourceFile = ts.createSourceFile(
    relativePath,
    source,
    ts.ScriptTarget.Latest,
    true,
    getScriptKind(relativePath)
  )
  const references = []

  const extractReference = (node) => {
    if (ts.isImportDeclaration(node) && node.moduleSpecifier) {
      return {
        node: node.moduleSpecifier,
        kind: "import",
        isTypeOnly: isTypeOnlyDeclaration(node),
      }
    }
    if (ts.isExportDeclaration(node) && node.moduleSpecifier) {
      return {
        node: node.moduleSpecifier,
        kind: "export",
        isTypeOnly: isTypeOnlyDeclaration(node),
      }
    }
    if (
      ts.isImportEqualsDeclaration(node) &&
      ts.isExternalModuleReference(node.moduleReference)
    ) {
      return {
        node: node.moduleReference.expression,
        kind: "import-equals",
        isTypeOnly: node.isTypeOnly,
      }
    }
    if (!ts.isCallExpression(node) || node.arguments.length === 0) {
      return undefined
    }
    if (node.expression.kind === ts.SyntaxKind.ImportKeyword) {
      return {
        node: node.arguments[0],
        kind: "dynamic-import",
        isTypeOnly: false,
      }
    }
    if (ts.isIdentifier(node.expression) && node.expression.text === "require") {
      return {
        node: node.arguments[0],
        kind: "require",
        isTypeOnly: false,
      }
    }
    return undefined
  }

  const visit = (node) => {
    const found = extractReference(node)
    if (found) {
      references.push({
        line:
          sourceFile.getLineAndCharacterOfPosition(
            found.node.getStart(sourceFile)
          ).line + 1,
        specifier: ts.isStringLiteralLike(found.node) ? found.node.text : null,
        text: found.node.getText(sourceFile),
        kind: found.kind,
        isTypeOnly: found.isTypeOnly,
      })
    }
    ts.forEachChild(node, visit)
  }

  ts.forEachChild(sourceFile, visit)
  return references
}

/**
 * `src/` 단방향 레이어 DAG 금지 행렬.
 * - 하위 레이어(`types`, `constants`, `styles`)는 상위 UI·라우트·페이지 레이어에 의존할 수 없다.
 * - `constants/queryKey.ts`의 순수 쿼리 정규화(`src/libs/query/normalize`)와
 *   `types`/`constants`의 컴파일 타임 전용 `import type` 2건(`adminProfile.ts`, `profileCardLinks.ts`)만
 *   현행 코드베이스의 합법적 경로로 허용하고 나머지 역방향 의존을 모두 차단한다.
 */
const UI_AND_APP_LAYERS = [
  "styles",
  "design-system",
  "hooks",
  "components",
  "layouts",
  "routes",
  "pages",
]

export const SRC_LAYER_FORBIDDEN_RUNTIME = {
  types: new Set(["constants", "libs", ...UI_AND_APP_LAYERS]),
  constants: new Set(UI_AND_APP_LAYERS),
  styles: new Set([
    "constants",
    "libs",
    "design-system",
    "hooks",
    "components",
    "layouts",
    "routes",
    "pages",
  ]),
  libs: new Set(["hooks", "components", "layouts", "routes", "pages"]),
  "design-system": new Set(["hooks", "components", "layouts", "routes", "pages"]),
  hooks: new Set(["components", "layouts", "routes", "pages"]),
  components: new Set(["layouts", "routes", "pages"]),
  layouts: new Set(["routes", "pages"]),
  routes: new Set(["layouts", "pages"]),
}

export const SRC_LAYER_FORBIDDEN_TYPE_ONLY = {
  types: new Set(UI_AND_APP_LAYERS),
  constants: new Set([
    "styles",
    "design-system",
    "hooks",
    "layouts",
    "routes",
    "pages",
  ]),
  styles: SRC_LAYER_FORBIDDEN_RUNTIME.styles,
  libs: SRC_LAYER_FORBIDDEN_RUNTIME.libs,
  "design-system": SRC_LAYER_FORBIDDEN_RUNTIME["design-system"],
  hooks: SRC_LAYER_FORBIDDEN_RUNTIME.hooks,
  components: SRC_LAYER_FORBIDDEN_RUNTIME.components,
  layouts: SRC_LAYER_FORBIDDEN_RUNTIME.layouts,
  routes: SRC_LAYER_FORBIDDEN_RUNTIME.routes,
}

export const getSrcLayer = (relativePath) => {
  const normalized = normalizePath(relativePath)
  if (!normalized.startsWith("src/")) return null
  const segments = normalized.split("/")
  return segments.length >= 3 ? segments[1] : null
}

export const checkSrcLayerDag = (srcFiles, { rootDir, readFile }) => {
  const violations = []

  for (const relativePath of srcFiles) {
    const sourceLayer = getSrcLayer(relativePath)
    if (!sourceLayer) continue

    const runtimeForbidden = SRC_LAYER_FORBIDDEN_RUNTIME[sourceLayer]
    const typeOnlyForbidden = SRC_LAYER_FORBIDDEN_TYPE_ONLY[sourceLayer]
    if (!runtimeForbidden && !typeOnlyForbidden) continue

    const references = collectModuleReferences(relativePath, readFile(relativePath))
    for (const reference of references) {
      if (reference.specifier === null) continue
      const { external, target } = resolveModuleTarget(
        reference.specifier,
        relativePath,
        rootDir
      )
      if (external) continue

      const targetLayer = getSrcLayer(target)
      if (!targetLayer || targetLayer === sourceLayer) continue

      const forbiddenSet = reference.isTypeOnly
        ? typeOnlyForbidden
        : runtimeForbidden
      if (!forbiddenSet?.has(targetLayer)) continue

      const edgeKind = reference.isTypeOnly ? "type-only import" : "import"
      violations.push(
        `${relativePath}:${reference.line} violates src layer DAG (${sourceLayer} -> ${targetLayer} ${edgeKind} of ${JSON.stringify(
          reference.specifier
        )}, resolves to ${target}).`
      )
    }
  }

  return violations
}

/**
 * Tarjan 강연결 요소(SCC) 알고리즘으로 순환 의존성(길이 >= 2 SCC 또는 자기 참조)을 탐지한다.
 */
export const findCircularDependencies = (adjacency) => {
  let nextIndex = 0
  const indices = new Map()
  const lowlink = new Map()
  const onStack = new Set()
  const stack = []
  const cycles = []

  const strongConnect = (node) => {
    indices.set(node, nextIndex)
    lowlink.set(node, nextIndex)
    nextIndex += 1
    stack.push(node)
    onStack.add(node)

    for (const neighbor of adjacency.get(node) ?? []) {
      if (!adjacency.has(neighbor)) continue
      if (!indices.has(neighbor)) {
        strongConnect(neighbor)
        lowlink.set(node, Math.min(lowlink.get(node), lowlink.get(neighbor)))
      } else if (onStack.has(neighbor)) {
        lowlink.set(node, Math.min(lowlink.get(node), indices.get(neighbor)))
      }
    }

    if (lowlink.get(node) === indices.get(node)) {
      const component = []
      while (stack.length > 0) {
        const member = stack.pop()
        onStack.delete(member)
        component.push(member)
        if (member === node) break
      }

      if (component.length > 1) {
        component.reverse()
        cycles.push(component)
      } else if ((adjacency.get(node) ?? []).includes(node)) {
        cycles.push([node])
      }
    }
  }

  for (const node of [...adjacency.keys()].sort()) {
    if (!indices.has(node)) strongConnect(node)
  }

  return cycles
}

/**
 * 런타임 모듈 의존 그래프에서 Tarjan SCC 순환 참조를 검사한다.
 * 컴파일 타임에 완전히 제거되는 `import type` / `export type` 간선은 런타임 초기화 순환을
 * 만들지 않으므로 제외한다.
 */
export const checkCircularDependencies = (files, { rootDir, readFile }) => {
  const fileSet = new Set(files.map(normalizePath))
  const adjacency = new Map()

  for (const relativePath of fileSet) {
    const neighbors = new Set()
    for (const reference of collectModuleReferences(
      relativePath,
      readFile(relativePath)
    )) {
      if (reference.specifier === null || reference.isTypeOnly) continue
      const resolved = resolveModuleFile(reference.specifier, relativePath, rootDir)
      if (resolved && fileSet.has(resolved)) {
        neighbors.add(resolved)
      }
    }
    adjacency.set(relativePath, [...neighbors].sort())
  }

  const cycles = findCircularDependencies(adjacency)
  return cycles.map((cycle) => {
    const chain = [...cycle, cycle[0]].join(" -> ")
    return `Circular runtime dependency detected (SCC size=${cycle.length}): ${chain}`
  })
}

const stripKnownExtension = (value) =>
  value.replace(/\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/, "").replace(/\/index$/, "")

/**
 * AST import/export/dynamic-import 모듈 지정자로 소유권 경계 규칙을 검증한다.
 * 문자열 `source.includes(...)`와 달리 주석·문자열 리터럴 오탐을 허용하지 않는다.
 */
export const checkOwnershipRule = (rule, source, { rootDir }) => {
  const failures = []
  const references = collectModuleReferences(rule.file, source)
  const literalReferences = references.filter(
    (reference) =>
      reference.specifier !== null &&
      (reference.kind === "import" ||
        reference.kind === "export" ||
        reference.kind === "dynamic-import" ||
        reference.kind === "import-equals" ||
        reference.kind === "require")
  )

  const resolvedTargets = new Set(
    literalReferences.map((reference) =>
      stripKnownExtension(
        resolveModuleTarget(reference.specifier, rule.file, rootDir).target
      )
    )
  )
  const rawSpecifiers = new Set(literalReferences.map((reference) => reference.specifier))

  for (const expectedSpecifier of rule.required) {
    const expectedTarget = stripKnownExtension(
      resolveModuleTarget(expectedSpecifier, rule.file, rootDir).target
    )
    if (!rawSpecifiers.has(expectedSpecifier) && !resolvedTargets.has(expectedTarget)) {
      failures.push(
        `${rule.file} is missing required AST module import ${JSON.stringify(
          expectedSpecifier
        )}. ${rule.hint}`
      )
    }
  }

  for (const pattern of rule.forbidden ?? []) {
    if (pattern.test(source)) {
      failures.push(
        `${rule.file} contains forbidden ownership pattern ${pattern}. ${rule.hint}`
      )
    }
  }

  return failures
}
