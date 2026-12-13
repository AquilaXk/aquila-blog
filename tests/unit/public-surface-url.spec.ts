import { expect, test } from "@playwright/test"
import { CONFIG } from "../../site.config"
import {
  isFullBleedBlogPathname,
  isPublicSurfaceHost,
  isStandaloneSurfacePathname,
  resolveCompanySubpageUrl,
  resolvePublicSurfaceUrl,
} from "../../src/libs/publicSurfaceUrl"

const COMPANY_URL = CONFIG.surfaces.company.url
const PRODUCT_URL = CONFIG.surfaces.product.url
const siteHost = CONFIG.link.replace(/^https?:\/\//, "")

test.describe("공개 표면 canonical 해석 (www.aquilaxk.site 단일 도메인)", () => {
  test("정본 도메인(www.aquilaxk.site)에서 company는 /projects, product는 /easysubway를 정본으로 쓴다", () => {
    expect(CONFIG.link).toBe("https://www.aquilaxk.site")
    expect(COMPANY_URL).toBe("https://www.aquilaxk.site/projects")
    expect(PRODUCT_URL).toBe("https://www.aquilaxk.site/easysubway")

    expect(resolvePublicSurfaceUrl("company", siteHost)).toBe("https://www.aquilaxk.site/projects")
    expect(resolvePublicSurfaceUrl("product", siteHost)).toBe("https://www.aquilaxk.site/easysubway")
  })

  test("대문자·포트·FQDN 점·중복 헤더가 섞인 호스트도 같은 정본 표면으로 정규화된다", () => {
    expect(resolvePublicSurfaceUrl("company", siteHost.toUpperCase())).toBe(COMPANY_URL)
    expect(resolvePublicSurfaceUrl("company", `${siteHost}:443`)).toBe(COMPANY_URL)
    expect(resolvePublicSurfaceUrl("company", `${siteHost}.`)).toBe(COMPANY_URL)
    expect(resolvePublicSurfaceUrl("company", `${siteHost}.:443`)).toBe(COMPANY_URL)
    expect(resolvePublicSurfaceUrl("company", ` ${siteHost} , evil.example `)).toBe(COMPANY_URL)
    expect(resolvePublicSurfaceUrl("product", `${siteHost}:443`)).toBe(PRODUCT_URL)
    expect(resolvePublicSurfaceUrl("product", `${siteHost}.`)).toBe(PRODUCT_URL)
  })

  test("로컬 dev/e2e 호스트는 그대로 자기 origin + 내부 경로를 쓴다", () => {
    expect(resolvePublicSurfaceUrl("company", "127.0.0.1:3100")).toBe(
      "http://127.0.0.1:3100/projects"
    )
    expect(resolvePublicSurfaceUrl("product", "localhost:3000")).toBe(
      "http://localhost:3000/easysubway"
    )
  })

  test("모르는 호스트와 잘못된 포트는 canonical로 승격되지 않는다", () => {
    for (const forged of [
      "evil.example",
      `${siteHost}.evil.example`,
      `${siteHost}..`,
      `${siteHost}:0`,
      `${siteHost}:99999`,
      "www.aquilaxk.site\nX-Injected: 1",
      "",
      undefined,
    ]) {
      expect(resolvePublicSurfaceUrl("company", forged)).toBe(COMPANY_URL)
      expect(resolvePublicSurfaceUrl("product", forged)).toBe(PRODUCT_URL)
    }
  })

  test("단일 도메인 통합 이후 모든 표면은 블로그 호스트를 공유하므로 별도 전용 호스트가 아니다", () => {
    expect(isPublicSurfaceHost("company", siteHost)).toBe(false)
    expect(isPublicSurfaceHost("product", siteHost)).toBe(false)
    expect(isPublicSurfaceHost("company", "127.0.0.1:3100")).toBe(false)
    expect(isPublicSurfaceHost("product", "easysubway.aquilaxk.site")).toBe(false)
  })

  test("/projects·/company는 full-bleed 블로그 경로이고 /download·/easysubway는 독립 표면 경로다", () => {
    expect(isFullBleedBlogPathname("/projects")).toBe(true)
    expect(isFullBleedBlogPathname("/company")).toBe(true)
    expect(isFullBleedBlogPathname("/")).toBe(false)
    expect(isFullBleedBlogPathname("/easysubway")).toBe(false)

    expect(isStandaloneSurfacePathname("/projects")).toBe(false)
    expect(isStandaloneSurfacePathname("/company")).toBe(false)
    expect(isStandaloneSurfacePathname("/download")).toBe(true)
    expect(isStandaloneSurfacePathname("/easysubway")).toBe(true)
    expect(isStandaloneSurfacePathname("/posts/1")).toBe(false)

    expect(resolveCompanySubpageUrl("/download", siteHost)).toBe(
      "https://www.aquilaxk.site/download"
    )
    expect(resolveCompanySubpageUrl("/download", `${siteHost}:443`)).toBe(
      "https://www.aquilaxk.site/download"
    )
    expect(resolveCompanySubpageUrl("/download", "127.0.0.1:3100")).toBe(
      "http://127.0.0.1:3100/download"
    )
    expect(resolveCompanySubpageUrl("/download", "evil.example")).toBe(
      "https://www.aquilaxk.site/download"
    )
  })
})
