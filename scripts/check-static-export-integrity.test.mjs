import assert from "node:assert/strict"
import fs from "node:fs"
import os from "node:os"
import path from "node:path"
import test from "node:test"
import { evaluateStaticExportIntegrity } from "./check-static-export-integrity.mjs"

test("passes when all internal links, anchors, images, og:image, and assets resolve cleanly", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "export-integrity-ok-"))
  try {
    fs.mkdirSync(path.join(tmp, "posts"), { recursive: true })
    fs.mkdirSync(path.join(tmp, "post-images"), { recursive: true })
    fs.mkdirSync(path.join(tmp, "og"), { recursive: true })

    fs.writeFileSync(path.join(tmp, "post-images", "hero.webp"), "fake")
    fs.writeFileSync(path.join(tmp, "og", "site-default.png"), "fake")
    fs.writeFileSync(
      path.join(tmp, "index.html"),
      `<!doctype html><html><head><meta property="og:image" content="https://www.aquilaxk.site/og/site-default.png" /></head><body><a href="/posts/hello#intro">Hello</a><img src="/post-images/hero.webp" /></body></html>`
    )
    fs.writeFileSync(
      path.join(tmp, "posts", "hello.html"),
      `<!doctype html><html><body><h2 id="intro">Intro</h2><a href="#intro">Self</a></body></html>`
    )

    const result = evaluateStaticExportIntegrity({ outDir: tmp })
    assert.equal(result.ok, true)
    assert.equal(result.htmlCount, 2)
    assert.deepEqual(result.brokenLinks, [])
    assert.deepEqual(result.brokenAnchors, [])
    assert.deepEqual(result.brokenAssets, [])
    assert.deepEqual(result.orphanAssets, [])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("detects broken internal links, missing anchors, broken image paths, and orphan assets", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "export-integrity-fail-"))
  try {
    fs.mkdirSync(path.join(tmp, "post-images"), { recursive: true })
    fs.mkdirSync(path.join(tmp, "og"), { recursive: true })
    fs.writeFileSync(path.join(tmp, "post-images", "unused-orphan.webp"), "orphan")
    fs.writeFileSync(
      path.join(tmp, "index.html"),
      `<!doctype html><html><head><meta property="og:image" content="https://www.aquilaxk.site/og/missing.png" /></head><body><a href="/does-not-exist">Dead</a><a href="#missing-anchor">BadAnchor</a><img src="/post-images/missing.png" /></body></html>`
    )

    const result = evaluateStaticExportIntegrity({ outDir: tmp })
    assert.equal(result.ok, false)
    assert.equal(result.brokenLinks.length, 1)
    assert.equal(result.brokenAnchors.length, 1)
    assert.equal(result.brokenAssets.length, 2)
    assert.deepEqual(result.orphanAssets, ["/post-images/unused-orphan.webp"])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("detects reversed og:image meta attributes, post-media orphans, and ignores data-href", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "export-integrity-attrs-"))
  try {
    fs.mkdirSync(path.join(tmp, "post-media"), { recursive: true })
    fs.writeFileSync(path.join(tmp, "post-media", "stale.pdf"), "pdf")
    fs.writeFileSync(
      path.join(tmp, "index.html"),
      `<!doctype html><html><head><meta content="https://www.aquilaxk.site/og/missing-rev.png" property="og:image" /></head><body><a href="/" data-href="/not-a-real-route">Home</a></body></html>`
    )

    const result = evaluateStaticExportIntegrity({ outDir: tmp })
    assert.equal(result.ok, false)
    assert.deepEqual(result.brokenLinks, [])
    assert.equal(result.brokenAssets.length, 1)
    assert.match(result.brokenAssets[0], /missing-rev\.png/)
    assert.deepEqual(result.orphanAssets, ["/post-media/stale.pdf"])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
