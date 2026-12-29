// 사이트 정본 URL. NEXT_PUBLIC_SITE_URL 기본값이자 isProd 판정 기준이다.
const PRODUCTION_SITE_URL = "https://www.aquilaxk.site"
const NOTION_UUID_RE =
  /(?:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}|[0-9a-f]{32})/i

/**
 * Validates optional site/Notion/Giscus environment variables at boot/build time.
 * Fails closed on invalid `NEXT_PUBLIC_SITE_URL` schemes while keeping offline builds
 * with empty env vars intact and warning on malformed Notion UUIDs or partial Giscus config.
 *
 * @param {NodeJS.ProcessEnv} [env]
 * @param {(message: string) => void} [warn]
 */
const validateSiteConfig = (env = process.env, warn = console.warn) => {
  const warnings = []

  const rawSiteUrl = String(env.NEXT_PUBLIC_SITE_URL || "").trim()
  if (rawSiteUrl) {
    let parsed
    try {
      parsed = new URL(rawSiteUrl)
    } catch {
      throw new Error(`[site.config] Invalid NEXT_PUBLIC_SITE_URL: "${rawSiteUrl}"`)
    }
    if (parsed.protocol !== "https:" && parsed.protocol !== "http:") {
      throw new Error(
        `[site.config] Unsupported NEXT_PUBLIC_SITE_URL scheme "${parsed.protocol}" (expected http: or https:)`
      )
    }
  }

  for (const key of ["NOTION_DATABASE_ID", "NOTION_DATA_SOURCE_ID", "NOTION_PROFILE_PAGE_ID"]) {
    const rawId = String(env[key] || "").trim()
    if (rawId && !NOTION_UUID_RE.test(rawId)) {
      warnings.push(
        `[site.config] ${key}="${rawId}" does not match a Notion UUID format (32-hex or hyphenated UUID).`
      )
    }
  }

  const giscusKeys = [
    "NEXT_PUBLIC_GISCUS_REPO",
    "NEXT_PUBLIC_GISCUS_REPO_ID",
    "NEXT_PUBLIC_GISCUS_CATEGORY",
    "NEXT_PUBLIC_GISCUS_CATEGORY_ID",
  ]
  const configuredGiscus = giscusKeys.filter((key) => Boolean(String(env[key] || "").trim()))
  if (configuredGiscus.length > 0 && configuredGiscus.length < giscusKeys.length) {
    const missing = giscusKeys.filter((key) => !configuredGiscus.includes(key))
    warnings.push(
      `[site.config] Partial Giscus configuration detected (${configuredGiscus.length}/4 set); comments stay disabled until missing keys are provided: ${missing.join(", ")}`
    )
  }

  for (const message of warnings) {
    if (typeof warn === "function") warn(message)
  }
  return { warnings }
}

validateSiteConfig(process.env)

const INJECTED_SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "").trim().replace(/\/+$/, "")
const SITE_URL = INJECTED_SITE_URL || PRODUCTION_SITE_URL
const CANONICAL_NOTION_DATABASE_ID = "42ededd9-d0ff-8124-b408-c3dc5700cbd4"
const CANONICAL_NOTION_DATA_SOURCE_ID = "42ededd9-d0ff-8190-aa02-000bf4eaab45"
// Notion `기술 블로그` 아래 전용 `프로필` 페이지 ID. 비어 있으면 기존 content/profile.json을 보존한다.
const CANONICAL_NOTION_PROFILE_PAGE_ID = "42fdedd9-d0ff-81f6-9e8a-cf154eecb3b1"
const ENV_NOTION_DATABASE_ID = (process.env.NOTION_DATABASE_ID || "").trim()
const ENV_NOTION_DATA_SOURCE_ID = (process.env.NOTION_DATA_SOURCE_ID || "").trim()
const ENV_NOTION_PROFILE_PAGE_ID = (process.env.NOTION_PROFILE_PAGE_ID || "").trim()
const NOTION_DATABASE_ID = ENV_NOTION_DATABASE_ID || CANONICAL_NOTION_DATABASE_ID
const isCanonicalNotionDatabase =
  !ENV_NOTION_DATABASE_ID ||
  ENV_NOTION_DATABASE_ID.toLowerCase().replace(/-/g, "") ===
    CANONICAL_NOTION_DATABASE_ID.toLowerCase().replace(/-/g, "")
const NOTION_DATA_SOURCE_ID =
  ENV_NOTION_DATA_SOURCE_ID || (isCanonicalNotionDatabase ? CANONICAL_NOTION_DATA_SOURCE_ID : "")
const isCanonicalNotionDataSource =
  !ENV_NOTION_DATA_SOURCE_ID ||
  ENV_NOTION_DATA_SOURCE_ID.toLowerCase().replace(/-/g, "") ===
    CANONICAL_NOTION_DATA_SOURCE_ID.toLowerCase().replace(/-/g, "")
const NOTION_PROFILE_PAGE_ID =
  ENV_NOTION_PROFILE_PAGE_ID ||
  (isCanonicalNotionDatabase && isCanonicalNotionDataSource
    ? CANONICAL_NOTION_PROFILE_PAGE_ID
    : "")

// GitHub Pages 단일 정본 도메인(www.aquilaxk.site) 아래 내부 경로로 프로젝트·제품 표면을 서빙한다.
const COMPANY_ROUTE = "/projects"
const PRODUCT_ROUTE = "/easysubway"
const COMPANY_SITE_URL = `${SITE_URL}${COMPANY_ROUTE}`
const PRODUCT_SITE_URL = `${SITE_URL}${PRODUCT_ROUTE}`
const CONTACT_EMAIL = "aquila@aquilaxk.site"

const CONFIG = {
  // profile setting (required)
  profile: {
    name: "aquilaXk",
    email: "aquilaxk10@gmail.com",
    github: "aquilaXk",
  },
  projects: [
    {
      name: `aquila-blog`,
      href: "https://github.com/AquilaXk/aquila-blog",
    },
  ],
  // blog setting (required)
  blog: {
    title: "AquilaLog",
    description: "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다",
    homeIntroDescription: "비밀스러운 지식들을 탐구하는데 목적을 두고 있습니다",
  },

  // 단일 정적 사이트(www.aquilaxk.site)가 내부 경로로 함께 서빙하는 프로젝트·제품 쇼케이스 표면.
  surfaces: {
    company: {
      name: "Aquila Software",
      url: COMPANY_SITE_URL,
      route: COMPANY_ROUTE,
      contactEmail: CONTACT_EMAIL,
    },
    product: {
      name: "EasySubway",
      url: PRODUCT_SITE_URL,
      route: PRODUCT_ROUTE,
      contactEmail: CONTACT_EMAIL,
      releaseStatus: "전국 정식 출시 준비 중",
      screenshot: {
        src: "/easysubway/station-detail.png",
        alt: "EasySubway 노선도 화면. 역을 선택해 출발·경유·도착을 고르는 상태.",
        width: 1080,
        height: 2340,
      },
    },
  },

  // CONFIG configuration (required)
  link: SITE_URL,
  since: 2026, // If leave this empty, current year will be used.
  lang: "ko-KR", // ['en-US', 'zh-CN', 'zh-HK', 'zh-TW', 'ja-JP', 'es-ES', 'ko-KR']

  notion: {
    databaseId: NOTION_DATABASE_ID,
    dataSourceId: NOTION_DATA_SOURCE_ID,
    profilePageId: NOTION_PROFILE_PAGE_ID,
  },

  // GitHub Discussions 기반 무서버 댓글 위젯(giscus, MIT). 4개 식별자가 모두 설정된 경우에만 지연 로딩한다.
  giscus: {
    repo: (process.env.NEXT_PUBLIC_GISCUS_REPO || "").trim(),
    repoId: (process.env.NEXT_PUBLIC_GISCUS_REPO_ID || "").trim(),
    category: (process.env.NEXT_PUBLIC_GISCUS_CATEGORY || "").trim(),
    categoryId: (process.env.NEXT_PUBLIC_GISCUS_CATEGORY_ID || "").trim(),
    mapping: "specific",
    reactionsEnabled: "1",
    emitMetadata: "0",
    inputPosition: "bottom",
    theme: "light",
  },

  googleSearchConsole: {
    enable: false,
    config: {
      siteVerification: process.env.NEXT_PUBLIC_GOOGLE_SITE_VERIFICATION || "",
    },
  },
  naverSearchAdvisor: {
    enable: false,
    config: {
      siteVerification: process.env.NEXT_PUBLIC_NAVER_SITE_VERIFICATION || "",
    },
  },
  // 운영 사이트 URL이 빌드에 명시적으로 주입된 경우에만 production으로 본다. GitHub Pages
  // 배포 워크플로(deploy-pages.yml)가 NEXT_PUBLIC_SITE_URL을 주입하는 유일한 운영 빌드 경로다.
  isProd: INJECTED_SITE_URL === PRODUCTION_SITE_URL,
}

module.exports = { CONFIG, validateSiteConfig }
