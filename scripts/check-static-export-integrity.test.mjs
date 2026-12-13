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

test("decodes HTML attributes in a single pass, strips spaced/unclosed script and style bodies, and skips non-local URI schemes", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "export-integrity-hardening-"))
  try {
    fs.writeFileSync(path.join(tmp, "app.js"), "console.log('ok')\n")
    fs.writeFileSync(
      path.join(tmp, "index.html"),
      [
        "<!doctype html><html><head>",
        '<style>.x::after{content:"<a href=\\"/ghost-in-style\\"></a>"}</style data-s="1">',
        '<script src="/app.js">const fake = \'<a href="/ghost-in-script"></a><div id="fake-id"></div>\'</script data-end="1">',
        '<script data-expr="a>b" src="/missing-after-gt.js">const gt = 1</script/x>',
        '<script src="/missing-spaced.js">const x = 1</script\t>',
        "</head><body>",
        '<h2 id="a&amp;lt;b">Entity</h2>',
        '<a href="#a&amp;lt;b">ValidEncodedEntity</a>',
        '<a href="#a&lt;b">DoubleUnescapedMismatch</a>',
        '<a href="/broken-after-script">BrokenAfterScript</a>',
        '<a href="javascript:void(0)">JS</a>',
        '<a href="data:text/plain,hello">Data</a>',
        '<a href="vbscript:msgbox(1)">VBS</a>',
        '<a href="mailto:test@example.com">Mail</a>',
        '<a href="tel:+821012345678">Tel</a>',
        '<a href="//cdn.example.com/lib.js">ProtoRel</a>',
        '<a href="#fake-id">MissingScriptId</a>',
        "</body></html>",
      ].join("")
    )

    const result = evaluateStaticExportIntegrity({ outDir: tmp })
    assert.equal(result.ok, false)
    assert.deepEqual(result.brokenLinks, ["index.html -> /broken-after-script"])
    assert.deepEqual(result.brokenAnchors, [
      'index.html -> #a<b (missing id="#a<b")',
      'index.html -> #fake-id (missing id="#fake-id")',
    ])
    assert.deepEqual(result.brokenAssets, [
      "index.html -> <script> /missing-after-gt.js",
      "index.html -> <script> /missing-spaced.js",
    ])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})

test("rejects false-positive anchor IDs from data-*-id, meta name, code text, and HTML comments while accepting real id and <a name>", () => {
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), "export-integrity-ids-"))
  try {
    fs.writeFileSync(
      path.join(tmp, "index.html"),
      [
        '<!doctype html><html><head><meta name="description" content="desc"></head><body>',
        '<button data-heading-id="ghost-heading" data-item-id="ghost-item">#</button>',
        '<code>id="ghost-code"</code>',
        '<!-- <div id="ghost-comment"></div> -->',
        '<h2 id="real-heading">Real</h2>',
        '<a name="legacy-anchor"></a>',
        '<a href="#real-heading">ValidId</a>',
        '<a href="#legacy-anchor">ValidAName</a>',
        '<a href="#ghost-heading">BadDataHeadingId</a>',
        '<a href="#ghost-item">BadDataItemId</a>',
        '<a href="#description">BadMetaName</a>',
        '<a href="#ghost-code">BadCodeText</a>',
        '<a href="#ghost-comment">BadCommentId</a>',
        "</body></html>",
      ].join("")
    )

    const result = evaluateStaticExportIntegrity({ outDir: tmp })
    assert.equal(result.ok, false)
    assert.deepEqual(result.brokenAnchors, [
      'index.html -> #ghost-heading (missing id="#ghost-heading")',
      'index.html -> #ghost-item (missing id="#ghost-item")',
      'index.html -> #description (missing id="#description")',
      'index.html -> #ghost-code (missing id="#ghost-code")',
      'index.html -> #ghost-comment (missing id="#ghost-comment")',
    ])
  } finally {
    fs.rmSync(tmp, { recursive: true, force: true })
  }
})
