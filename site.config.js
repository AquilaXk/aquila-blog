// 사이트 정본 URL. NEXT_PUBLIC_SITE_URL 기본값이자 isProd 판정 기준이다.
const PRODUCTION_SITE_URL = "https://www.aquilaxk.site"
const INJECTED_SITE_URL = (process.env.NEXT_PUBLIC_SITE_URL || "").replace(/\/+$/, "")
const SITE_URL = INJECTED_SITE_URL || PRODUCTION_SITE_URL
const CANONICAL_NOTION_DATABASE_ID = "42ededd9-d0ff-8124-b408-c3dc5700cbd4"
const CANONICAL_NOTION_DATA_SOURCE_ID = "42ededd9-d0ff-8190-aa02-000bf4eaab45"
const ENV_NOTION_DATABASE_ID = (process.env.NOTION_DATABASE_ID || "").trim()
const ENV_NOTION_DATA_SOURCE_ID = (process.env.NOTION_DATA_SOURCE_ID || "").trim()
const NOTION_DATABASE_ID = ENV_NOTION_DATABASE_ID || CANONICAL_NOTION_DATABASE_ID
const isCanonicalNotionDatabase =
  !ENV_NOTION_DATABASE_ID ||
  ENV_NOTION_DATABASE_ID.toLowerCase().replace(/-/g, "") ===
    CANONICAL_NOTION_DATABASE_ID.toLowerCase().replace(/-/g, "")
const NOTION_DATA_SOURCE_ID =
  ENV_NOTION_DATA_SOURCE_ID || (isCanonicalNotionDatabase ? CANONICAL_NOTION_DATA_SOURCE_ID : "")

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

  // CONFIG configration (required)
  link: SITE_URL,
  since: 2026, // If leave this empty, current year will be used.
  lang: "ko-KR", // ['en-US', 'zh-CN', 'zh-HK', 'zh-TW', 'ja-JP', 'es-ES', 'ko-KR']

  notion: {
    databaseId: NOTION_DATABASE_ID,
    dataSourceId: NOTION_DATA_SOURCE_ID,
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
  // 운영 사이트 URL이 빌드에 명시적으로 주입된 경우에만 production으로 본다. 홈서버 이미지가
  // 유일한 운영 빌드 경로이고, NEXT_PUBLIC_*는 빌드 시점에 번들로 인라인되므로 이 값은 이미지
  // 빌드 인자로 넘어온 것이어야 한다. 호스팅 provider 환경변수를 두 번째 판정 소스로 두면
  // 운영이 아닌 빌드에서 GA와 web-vitals가 조용히 켜진다.
  isProd: INJECTED_SITE_URL === PRODUCTION_SITE_URL,
}

module.exports = { CONFIG }
