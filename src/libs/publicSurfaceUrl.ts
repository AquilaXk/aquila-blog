import { CONFIG } from "site.config"

/** 홈서버 단일 이미지가 전용 호스트로 함께 서빙하는 공개 표면. */
export type PublicSurface = keyof typeof CONFIG.surfaces

const HOST_HEADER_PATTERN =
  /^([a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)*)\.?(?::(\d{1,5}))?$/
const LOCAL_HOST_PATTERN = /^(?:localhost|127\.0\.0\.1)(?::\d{1,5})?$/

type ParsedKnownHost = {
  hostname: string
  port: string | undefined
  hostWithPort: string
}

const hostOf = (absoluteUrl: string) => absoluteUrl.replace(/^https?:\/\//, "").replace(/\/.*$/, "").toLowerCase()

const originOf = (absoluteUrl: string) => {
  const match = /^(https?:\/\/[^/]+)/i.exec(absoluteUrl)
  return match ? match[1] : CONFIG.link
}

const defaultPortOf = (absoluteUrl: string) => (absoluteUrl.startsWith("http://") ? "80" : "443")

/**
 * 요청 `Host`를 이 앱이 아는 표면 호스트 하나로 좁힌다. 모르는 값이면 null이다.
 *
 * Host 헤더는 신뢰 경계 밖에 있다. 공개 경로에서는 Cloudflare Tunnel이 실제 호스트를 넣고 Caddy가
 * 그대로 올려 주지만, compose 네트워크의 컨테이너는 front를 직접 부르면서 아무 값이나 넣을 수 있다.
 * 그 값을 canonical/OG에 그대로 흘리면 우리 페이지가 남의 호스트를 정본으로 광고한다.
 */
const parseKnownHost = (requestHost: string | undefined): ParsedKnownHost | null => {
  // 프록시가 헤더를 합치면 `a, b` 형태가 된다. 첫 값만 본다.
  const raw = (requestHost || "").split(",")[0].trim().toLowerCase()
  const match = HOST_HEADER_PATTERN.exec(raw)
  if (!match) return null

  const hostname = match[1]
  const port = match[2]
  if (port !== undefined) {
    const portNum = Number(port)
    if (!Number.isInteger(portNum) || portNum < 1 || portNum > 65535) return null
  }

  return {
    hostname,
    port,
    hostWithPort: port ? `${hostname}:${port}` : hostname,
  }
}

const matchesCanonicalHost = (parsed: ParsedKnownHost | null, absoluteUrl: string): boolean => {
  if (!parsed) return false
  const targetHost = hostOf(absoluteUrl)
  if (targetHost.includes(":")) {
    return parsed.hostWithPort === targetHost
  }
  return (
    parsed.hostname === targetHost &&
    (parsed.port === undefined || parsed.port === defaultPortOf(absoluteUrl))
  )
}

/**
 * 표면의 공개 URL을 요청 호스트 기준으로 고른다.
 *
 * 단일 정본 도메인(www.aquilaxk.site) 또는 전용 호스트로 들어온 요청은 표면 정본 URL을 쓴다.
 * 로컬(dev/e2e) 호스트는 자기 origin + 라우트 경로를 반환하고, 알 수 없는 호스트는 정본으로 떨어뜨린다.
 */
export const resolvePublicSurfaceUrl = (surface: PublicSurface, requestHost: string | undefined) => {
  const { url, route } = CONFIG.surfaces[surface]
  const parsed = parseKnownHost(requestHost)

  if (matchesCanonicalHost(parsed, url)) return url
  if (matchesCanonicalHost(parsed, CONFIG.link)) return `${CONFIG.link}${route}`
  if (parsed && LOCAL_HOST_PATTERN.test(parsed.hostWithPort)) return `http://${parsed.hostWithPort}${route}`
  return url
}

/**
 * 이 표면이 블로그와 분리된 전용 호스트를 가지며 요청이 그 호스트로 들어왔는지 판정한다.
 * 단일 도메인(www.aquilaxk.site)에서 함께 서빙되는 표면은 전용 호스트가 아니므로 false다.
 */
export const isPublicSurfaceHost = (surface: PublicSurface, requestHost: string | undefined) => {
  const parsed = parseKnownHost(requestHost)
  if (!parsed) return false
  const targetHost = hostOf(CONFIG.surfaces[surface].url)
  if (targetHost === hostOf(CONFIG.link)) return false
  return targetHost.includes(":") ? parsed.hostWithPort === targetHost : parsed.hostname === targetHost
}

/**
 * 독립 표면 라우트(블로그 상단 헤더 없이 자체 헤더와 `<main>`을 렌더링하는 제품/다운로드 랜딩)인지.
 * `/projects`와 `/company`는 블로그 상단 `Projects` 탭으로 진입하는 full-bleed 블로그 경로다.
 */
const STANDALONE_SURFACE_ROUTES: ReadonlySet<string> = new Set([
  CONFIG.surfaces.product.route,
])

const COMPANY_SUBPAGE_ROUTES: ReadonlySet<string> = new Set(["/download"])

const FULL_BLEED_BLOG_ROUTES: ReadonlySet<string> = new Set([
  CONFIG.surfaces.company.route,
  "/company",
])

export const resolveCompanySubpageUrl = (subpagePath: "/download", requestHost: string | undefined) => {
  const companyOrigin = originOf(CONFIG.surfaces.company.url)
  const parsed = parseKnownHost(requestHost)

  if (matchesCanonicalHost(parsed, companyOrigin)) return `${companyOrigin}${subpagePath}`
  if (matchesCanonicalHost(parsed, CONFIG.link)) return `${CONFIG.link}${subpagePath}`
  if (parsed && LOCAL_HOST_PATTERN.test(parsed.hostWithPort)) return `http://${parsed.hostWithPort}${subpagePath}`
  return `${companyOrigin}${subpagePath}`
}

export const isStandaloneSurfacePathname = (pathname: string) =>
  STANDALONE_SURFACE_ROUTES.has(pathname) || COMPANY_SUBPAGE_ROUTES.has(pathname)

export const isFullBleedBlogPathname = (pathname: string) =>
  FULL_BLEED_BLOG_ROUTES.has(pathname)
