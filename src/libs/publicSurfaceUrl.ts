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
 * 전용 호스트로 들어온 요청은 Caddy가 루트를 그 표면 라우트로 rewrite한 것이므로 공개 URL은
 * 호스트 루트다. 블로그 호스트나 로컬(dev/e2e)로 들어온 요청은 라우트 경로 자신이 공개 URL이다.
 * 그 밖의 값은 전용 호스트 정본으로 떨어진다 — 알 수 없는 호스트를 canonical로 승격시키지 않는다.
 */
export const resolvePublicSurfaceUrl = (surface: PublicSurface, requestHost: string | undefined) => {
  const { url, route } = CONFIG.surfaces[surface]
  const parsed = parseKnownHost(requestHost)

  if (matchesCanonicalHost(parsed, url)) return url
  if (matchesCanonicalHost(parsed, CONFIG.link)) return `${CONFIG.link}${route}`
  if (parsed && LOCAL_HOST_PATTERN.test(parsed.hostWithPort)) return `http://${parsed.hostWithPort}${route}`
  return url
}

/** 이 표면의 전용 호스트로 들어온 요청인지. 블로그 전용 라우트(sitemap·feed 등)의 Fail-Closed 분기에 쓴다. */
export const isPublicSurfaceHost = (surface: PublicSurface, requestHost: string | undefined) => {
  const parsed = parseKnownHost(requestHost)
  if (!parsed) return false
  const targetHost = hostOf(CONFIG.surfaces[surface].url)
  return targetHost.includes(":") ? parsed.hostWithPort === targetHost : parsed.hostname === targetHost
}

/**
 * 독립 표면 라우트(전용 호스트의 루트로 서빙되는 랜딩)인지.
 *
 * 블로그 전용 chrome과 메타(RootLayout의 `<main>` 껍데기, `_document`의 RSS alternate)를 이 라우트
 * 에서만 끄기 위한 판정이다. 라우트 목록은 표면 정본 표에서 파생한다 - 경로를 여기에 다시 적으면
 * 표면이 하나 늘 때 한쪽만 갱신된다.
 */
const STANDALONE_SURFACE_ROUTES: ReadonlySet<string> = new Set(
  Object.values(CONFIG.surfaces).map((surface) => surface.route)
)

const COMPANY_SUBPAGE_ROUTES: ReadonlySet<string> = new Set(["/download"])

export const resolveCompanySubpageUrl = (subpagePath: "/download", requestHost: string | undefined) => {
  const companyUrl = CONFIG.surfaces.company.url
  const parsed = parseKnownHost(requestHost)

  if (matchesCanonicalHost(parsed, companyUrl)) return `${companyUrl}${subpagePath}`
  if (matchesCanonicalHost(parsed, CONFIG.link)) return `${CONFIG.link}${subpagePath}`
  if (parsed && LOCAL_HOST_PATTERN.test(parsed.hostWithPort)) return `http://${parsed.hostWithPort}${subpagePath}`
  return `${companyUrl}${subpagePath}`
}

export const isStandaloneSurfacePathname = (pathname: string) =>
  STANDALONE_SURFACE_ROUTES.has(pathname) || COMPANY_SUBPAGE_ROUTES.has(pathname)
