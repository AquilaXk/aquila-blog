import { expect, test, type Page } from "@playwright/test"

const expectStoryLink = async (page: Page, storyId: string, href: string) => {
  const pageErrors: Error[] = []
  page.on("pageerror", (error) => pageErrors.push(error))

  await page.goto(`/iframe.html?id=${storyId}&viewMode=story`)
  await expect(page.locator(`a[href="${href}"]`).first()).toBeVisible()
  expect(pageErrors).toEqual([])
}

const expectStoryLinkRouteWithoutNavigation = async (page: Page, storyId: string, href: string) => {
  const storyUrl = `/iframe.html?id=${storyId}&viewMode=story`
  await page.goto(storyUrl)
  await page.locator(`a[href="${href}"]`).first().click()

  await expect.poll(() =>
    page.evaluate(() =>
      (window as typeof window & { __AQUILA_STORYBOOK_ROUTER_PATH__?: string })
        .__AQUILA_STORYBOOK_ROUTER_PATH__
    )
  ).toBe(href)
  expect(page.url()).toBe(new URL(storyUrl, page.url()).toString())
}

test("PostCard Regular renders its canonical post and tag links", async ({ page }) => {
  await expectStoryLink(page, "feed-postcard--regular", "/posts/kotlin-hexagonal-503")
  await expectStoryLink(page, "feed-postcard--regular", "/?tag=Kotlin")
})

test("PostCard Regular records link routes without leaving the story iframe", async ({ page }) => {
  await expectStoryLinkRouteWithoutNavigation(
    page,
    "feed-postcard--regular",
    "/posts/kotlin-hexagonal-503"
  )
  await expectStoryLinkRouteWithoutNavigation(page, "feed-postcard--regular", "/?tag=Kotlin")
})
