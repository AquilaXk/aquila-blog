// 블로그 표면의 정본 URL. NEXT_PUBLIC_SITE_URL 기본값이자 isProd 판정 기준이다.
const PRODUCTION_SITE_URL = "https://blog.aquilaxk.site"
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

// 같은 홈서버 이미지가 서빙하는 다른 두 공개 표면의 정본 URL이다. 회사 표면이 사이트 canonical이고
// apex는 그쪽으로 308한다 (2026-08-02 오너 결정 · docs/ops/homeserver-front-domain-cutover.md).
//
// 이 값들은 NEXT_PUBLIC_* 로 주입되지 않는다. 주입 대상은 브라우저 번들에 인라인되는 한 개의
// 빌드 인자뿐이고, 한 이미지가 세 호스트를 동시에 서빙하는 이상 "빌드 시점의 한 값"으로는 요청
// 호스트를 알 수 없다. 그래서 표면별 정본은 여기 고정하고, 실제 canonical/OG는 요청 호스트를
// 이 표와 대조해 고른다 (src/libs/publicSurfaceUrl.ts).
const COMPANY_SITE_URL = "https://www.aquilaxk.site"
const PRODUCT_SITE_URL = "https://easysubway.aquilaxk.site"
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

  // 홈서버 단일 이미지가 함께 서빙하는 공개 표면들. `link`(블로그)와 나란한 정본 URL 표이며,
  // `route`는 Caddy가 그 호스트의 루트 요청을 rewrite하는 Next 라우트다.
  surfaces: {
    company: {
      name: "Aquila Software",
      url: COMPANY_SITE_URL,
      route: "/company",
      contactEmail: CONTACT_EMAIL,
    },
    product: {
      name: "EasySubway",
      url: PRODUCT_SITE_URL,
      route: "/easysubway",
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
