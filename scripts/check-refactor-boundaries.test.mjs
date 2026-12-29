import assert from "node:assert/strict"
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs"
import { tmpdir } from "node:os"
import path from "node:path"
import test from "node:test"
import {
  checkCircularDependencies,
  checkOwnershipRule,
  checkSrcLayerDag,
  findCircularDependencies,
  isProductionFile,
} from "./refactor-boundary-graph.mjs"
import { runRefactorBoundaryChecks } from "./check-refactor-boundaries.mjs"

const createTempProject = (t, files) => {
  const rootDir = mkdtempSync(path.join(tmpdir(), "refactor-boundaries-"))
  t.after(() => rmSync(rootDir, { recursive: true, force: true }))

  for (const [relativePath, content] of Object.entries(files)) {
    const absolutePath = path.join(rootDir, relativePath)
    mkdirSync(path.dirname(absolutePath), { recursive: true })
    writeFileSync(absolutePath, content)
  }

  const readFile = (relativePath) =>
    readFileSync(path.join(rootDir, relativePath), "utf8")

  return { rootDir, readFile, fileList: Object.keys(files) }
}

test("checkSrcLayerDag blocks reverse-layer imports across the src/ DAG matrix", (t) => {
  const { rootDir, readFile, fileList } = createTempProject(t, {
    "src/types/model.ts": 'import { helper } from "src/libs/util"\nexport const x = helper()\n',
    "src/constants/links.ts": 'import { Button } from "src/components/Button"\nexport const y = Button\n',
    "src/styles/theme.ts": 'import { helper } from "src/libs/util"\nexport const z = helper()\n',
    "src/libs/util.ts": 'import { useData } from "src/hooks/useData"\nexport const helper = () => useData()\n',
    "src/design-system/Card.tsx": 'import { Button } from "src/components/Button"\nexport const Card = () => Button\n',
    "src/hooks/useData.ts": 'import { Button } from "src/components/Button"\nexport const useData = () => Button\n',
    "src/components/Button.tsx": 'import { RootLayout } from "src/layouts/RootLayout"\nexport const Button = RootLayout\n',
    "src/layouts/RootLayout.tsx": 'import { Feed } from "src/routes/Feed"\nexport const RootLayout = Feed\n',
    "src/routes/Feed.tsx": 'import HomePage from "src/pages/index"\nexport const Feed = HomePage\n',
    "src/pages/index.tsx": "export default function HomePage() { return null }\n",
  })

  const violations = checkSrcLayerDag(fileList, { rootDir, readFile })

  assert.equal(violations.length, 9)
  assert.ok(violations.some((v) => v.includes("types -> libs")))
  assert.ok(violations.some((v) => v.includes("constants -> components")))
  assert.ok(violations.some((v) => v.includes("styles -> libs")))
  assert.ok(violations.some((v) => v.includes("libs -> hooks")))
  assert.ok(violations.some((v) => v.includes("design-system -> components")))
  assert.ok(violations.some((v) => v.includes("hooks -> components")))
  assert.ok(violations.some((v) => v.includes("components -> layouts")))
  assert.ok(violations.some((v) => v.includes("layouts -> routes")))
  assert.ok(violations.some((v) => v.includes("routes -> pages")))
})

test("checkSrcLayerDag allows legitimate downward dependencies and relative imports", (t) => {
  const { rootDir, readFile, fileList } = createTempProject(t, {
    "src/types/post.ts": "export type Post = { id: string }\n",
    "src/constants/query.ts": 'import { norm } from "../libs/norm"\nexport const k = norm("a")\n',
    "src/styles/tokens.ts": 'import type { Post } from "../types/post"\nexport type StyledPost = Post\n',
    "src/libs/norm.ts": 'import type { Post } from "../types/post"\nexport const norm = (s: string): Post => ({ id: s })\n',
    "src/design-system/Box.tsx": 'import { norm } from "../libs/norm"\nexport const Box = () => norm("x")\n',
    "src/hooks/usePost.ts": 'import { k } from "../constants/query"\nexport const usePost = () => k\n',
    "src/components/Badge.tsx": 'import { Box } from "../design-system/Box"\nexport const Badge = Box\n',
    "src/layouts/Shell.tsx": 'import { Badge } from "../components/Badge"\nimport { usePost } from "../hooks/usePost"\nexport const Shell = () => [Badge, usePost()]\n',
    "src/routes/Home.tsx": 'import { Badge } from "../components/Badge"\nexport const Home = Badge\n',
    "src/pages/index.tsx": 'import { Shell } from "../layouts/Shell"\nimport { Home } from "../routes/Home"\nexport default [Shell, Home]\n',
  })

  assert.deepEqual(checkSrcLayerDag(fileList, { rootDir, readFile }), [])
})

test("Tarjan SCC detects multi-node cycles and self-loops while allowing acyclic graphs and type-only back-edges", (t) => {
  const graphCycles = findCircularDependencies(
    new Map([
      ["a.ts", ["b.ts"]],
      ["b.ts", ["c.ts"]],
      ["c.ts", ["a.ts"]],
      ["self.ts", ["self.ts"]],
      ["d.ts", ["e.ts", "f.ts"]],
      ["e.ts", ["g.ts"]],
      ["f.ts", ["g.ts"]],
      ["g.ts", []],
    ])
  )

  assert.equal(graphCycles.length, 2)
  assert.deepEqual(graphCycles[0], ["a.ts", "b.ts", "c.ts"])
  assert.deepEqual(graphCycles[1], ["self.ts"])

  const { rootDir, readFile, fileList } = createTempProject(t, {
    "src/libs/alpha.ts": 'import { beta } from "./beta"\nexport const alpha = () => beta()\n',
    "src/libs/beta.ts": 'import { alpha } from "./alpha"\nexport const beta = () => alpha()\n',
    "scripts/notion/one.mjs": 'import { two } from "./two.mjs"\nexport const one = () => two()\n',
    "scripts/notion/two.mjs": 'import { one } from "./one.mjs"\nexport const two = () => one()\n',
    "src/libs/typeA.ts": 'import { typeB } from "./typeB"\nexport type A = { ok: true }\nexport const runA = () => typeB()\n',
    "src/libs/typeB.ts": 'import type { A } from "./typeA"\nexport const typeB = (): A => ({ ok: true })\n',
  })

  const violations = checkCircularDependencies(fileList, { rootDir, readFile })
  assert.equal(violations.length, 2)
  assert.ok(violations.some((v) => v.includes("src/libs/alpha.ts -> src/libs/beta.ts -> src/libs/alpha.ts")))
  assert.ok(violations.some((v) => v.includes("scripts/notion/one.mjs -> scripts/notion/two.mjs -> scripts/notion/one.mjs")))
  assert.equal(
    violations.some((v) => v.includes("typeA.ts") || v.includes("typeB.ts")),
    false
  )
})

test("checkOwnershipRule validates AST import/export specifiers and rejects fake imports in comments or strings", (t) => {
  const { rootDir } = createTempProject(t, {
    "src/routes/Feed/FeedExplorer.styles.ts": "export const Card = 1\n",
    "src/routes/Feed/FeedExplorerRestoreModel.ts": "export const restore = () => true\n",
  })

  const rule = {
    file: "src/routes/Feed/FeedExplorer.tsx",
    required: ["./FeedExplorer.styles", "./FeedExplorerRestoreModel"],
    forbidden: [/\bstyled\./],
    hint: "Keep delegated modules imported.",
  }

  const fakeCommentAndStringSource = [
    '// import { Card } from "./FeedExplorer.styles"',
    '/* export * from "./FeedExplorerRestoreModel" */',
    'const fake = \'from "./FeedExplorer.styles"\'',
    "export const FeedExplorer = () => fake",
  ].join("\n")

  const fakeFailures = checkOwnershipRule(rule, fakeCommentAndStringSource, { rootDir })
  assert.equal(fakeFailures.length, 2)
  assert.match(fakeFailures[0], /missing required AST module import "\.\/FeedExplorer\.styles"/)
  assert.match(fakeFailures[1], /missing required AST module import "\.\/FeedExplorerRestoreModel"/)

  const validAstSource = [
    'import { Card } from "./FeedExplorer.styles"',
    'export { restore } from "./FeedExplorerRestoreModel"',
    "export const FeedExplorer = () => Card",
  ].join("\n")

  assert.deepEqual(checkOwnershipRule(rule, validAstSource, { rootDir }), [])
})

test("isProductionFile excludes Storybook .stories.tsx files and test/declaration files", () => {
  assert.equal(isProductionFile("src/routes/Feed/PostList/PostCard.stories.tsx"), false)
  assert.equal(isProductionFile("src/routes/Feed/SearchInput.stories.tsx"), false)
  assert.equal(isProductionFile("src/components/Button.stories.ts"), false)
  assert.equal(isProductionFile("src/routes/Feed/PostList/PostCard.tsx"), true)
  assert.equal(isProductionFile("scripts/check-refactor-boundaries.mjs"), true)
  assert.equal(isProductionFile("scripts/check-refactor-boundaries.test.mjs"), false)
  assert.equal(isProductionFile("src/types/global.d.ts"), false)
})

test("live repository passes all refactor boundary, DAG, SCC, and ownership checks", () => {
  const result = runRefactorBoundaryChecks()
  assert.deepEqual(result.failures, [])
  assert.equal(result.summary.sccCycles, 0)
  assert.ok(result.summary.srcDagFiles > 0)
  assert.ok(result.summary.sccNodes >= result.summary.srcDagFiles)
})
