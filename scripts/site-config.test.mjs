import assert from "node:assert/strict"
import { createRequire } from "node:module"
import test from "node:test"

const require = createRequire(import.meta.url)
const { validateSiteConfig } = require("../site.config.js")

test("validateSiteConfig allows empty env vars (offline builds) and canonical values with zero warnings", () => {
  const warnings = []
  validateSiteConfig({}, (msg) => warnings.push(msg))
  assert.deepEqual(warnings, [])

  validateSiteConfig(
    {
      NEXT_PUBLIC_SITE_URL: "https://www.aquilaxk.site",
      NOTION_DATABASE_ID: "42ededd9-d0ff-8124-b408-c3dc5700cbd4",
      NOTION_DATA_SOURCE_ID: "42ededd9d0ff8190aa02000bf4eaab45",
      NEXT_PUBLIC_GISCUS_REPO: "AquilaXk/aquila-blog",
      NEXT_PUBLIC_GISCUS_REPO_ID: "R_123",
      NEXT_PUBLIC_GISCUS_CATEGORY: "Comments",
      NEXT_PUBLIC_GISCUS_CATEGORY_ID: "DIC_456",
    },
    (msg) => warnings.push(msg)
  )
  assert.deepEqual(warnings, [])
})

test("validateSiteConfig rejects malformed or non-http(s) NEXT_PUBLIC_SITE_URL", () => {
  assert.throws(
    () => validateSiteConfig({ NEXT_PUBLIC_SITE_URL: "javascript:alert(1)" }),
    /Unsupported NEXT_PUBLIC_SITE_URL scheme/i
  )
  assert.throws(
    () => validateSiteConfig({ NEXT_PUBLIC_SITE_URL: "not a url" }),
    /Invalid NEXT_PUBLIC_SITE_URL/i
  )
})

test("validateSiteConfig warns on malformed Notion UUIDs and partial Giscus config", () => {
  const warnings = []
  validateSiteConfig(
    {
      NOTION_DATABASE_ID: "bad-id",
      NEXT_PUBLIC_GISCUS_REPO: "AquilaXk/aquila-blog",
      NEXT_PUBLIC_GISCUS_REPO_ID: "R_123",
    },
    (msg) => warnings.push(msg)
  )
  assert.equal(warnings.length, 2)
  assert.match(warnings[0], /NOTION_DATABASE_ID/)
  assert.match(warnings[1], /Partial Giscus configuration/i)
  assert.match(warnings[1], /NEXT_PUBLIC_GISCUS_CATEGORY/)
})
