import { defineConfig } from "@playwright/test"

export default defineConfig({
  testDir: "./tests/unit",
  outputDir: "test-results/unit",
  build: {
    external: ["**/packages/shared-utils/**"],
  },
  timeout: 10_000,
  expect: {
    timeout: 1_000,
  },
  fullyParallel: true,
  workers: process.env.CI ? 2 : undefined,
  reporter: process.env.CI
    ? [["github"], ["html", { outputFolder: "playwright-report-unit", open: "never" }]]
    : [["list"]],
})
