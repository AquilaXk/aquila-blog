import { expect, test } from "@playwright/test"
import { resolvePostDetailRenderState } from "../../src/routes/Detail/postDetailRenderState"

test("404 success(null) maps to not_found CustomError path", () => {
  expect(
    resolvePostDetailRenderState({
      isNotFound: true,
      hasPost: false,
    }),
  ).toBe("not_found")
})

test("missing post payload maps to not_found CustomError path", () => {
  expect(
    resolvePostDetailRenderState({
      isNotFound: false,
      hasPost: false,
    }),
  ).toBe("not_found")
})

test("notFound flag overrides stale post reference", () => {
  expect(
    resolvePostDetailRenderState({
      isNotFound: true,
      hasPost: true,
    }),
  ).toBe("not_found")
})

test("static post payload maps to ready state", () => {
  expect(
    resolvePostDetailRenderState({
      isNotFound: false,
      hasPost: true,
    }),
  ).toBe("ready")
})
