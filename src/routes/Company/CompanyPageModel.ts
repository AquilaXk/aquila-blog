import { CONFIG } from "site.config"

export const COMPANY_SURFACE = CONFIG.surfaces.company
export const PRODUCT_SURFACE = CONFIG.surfaces.product
export const PRODUCT_SCREENSHOT = PRODUCT_SURFACE.screenshot.src
export const PRODUCT_SCREENSHOT_ALT = PRODUCT_SURFACE.screenshot.alt

/** 블로그 정본 origin. 메타·외부 참조용 절대 URL이다. */
export const BLOG_URL = CONFIG.link
/** 단일 도메인(www.aquilaxk.site) 내부 블로그 홈 경로. */
export const BLOG_HOME_URL = "/"
export const CONTACT_MAILTO = `mailto:${COMPANY_SURFACE.contactEmail}`

/**
 * 제품 표면은 단일 도메인(www.aquilaxk.site) 내부 경로(`/easysubway`)로 이동한다.
 */
export const PRODUCT_URL = PRODUCT_SURFACE.route
export const CONSORS_OFFICE_URL = "/download"
export const CONSORS_OFFICE_SITE_URL = "https://aquilaxk.github.io/ConsorsOffice/"
export const CONSORS_OFFICE_REPO_URL = "https://github.com/AquilaXk/ConsorsOffice"
export const FILEFAIRY_URL = "https://convert.aquilaxk.site"
export const FILEFAIRY_SITE_URL = "https://aquilaxk.github.io/filefairy/"
export const FILEFAIRY_REPO_URL = "https://github.com/AquilaXk/filefairy"

export type CompanyNoticeLink = {
  badge: string
  label: string
  href: string
}

export type CompanyFeatureCardId =
  | "accessibility"
  | "local-engine"
  | "sandbox-convert"
  | "resilience"
  | "operations"
  | "quality"

export type CompanyFeatureCard = {
  id: CompanyFeatureCardId
  tag: string
  title: string
  body: string
}

export type CompanyStat = {
  id: string
  value: string
  label: string
}

export type CompanyNewsItem = {
  id: string
  index: string
  title: string
  summary: string
  date: string
  href: string
  thumbnail: string
}

export type CompanySubProject = {
  id: "hwp2x" | "docx4" | "xlsx6" | "pptx5" | "pgx2"
  name: string
  formats: string
  summary: string
  href: string
}

export const CONSORS_OFFICE_DOCUMENT_ENGINES: readonly CompanySubProject[] = [
  {
    id: "hwp2x",
    name: "hwp2x",
    formats: "HWP · HWPX · HML · PDF",
    summary: "순수 Rust · WebAssembly 한글 문서 파서·렌더러·검증기",
    href: "https://github.com/AquilaXk/hwp2x",
  },
  {
    id: "docx4",
    name: "docx4",
    formats: "DOCX · DOC",
    summary: "무의존성 ECMA-376 WordprocessingML · CFBF 바이너리 엔진",
    href: "https://github.com/AquilaXk/docx4",
  },
  {
    id: "xlsx6",
    name: "xlsx6",
    formats: "XLSX · XLS · ODS",
    summary: "508함수 수식 평가기와 TrueType 렌더러를 갖춘 시트 엔진",
    href: "https://github.com/AquilaXk/xlsx6",
  },
  {
    id: "pptx5",
    name: "pptx5",
    formats: "PPTX",
    summary: "4×4 MSAA 벡터·래스터 렌더러와 SMIL 애니메이션 엔진",
    href: "https://github.com/AquilaXk/pptx5",
  },
  {
    id: "pgx2",
    name: "pgx2",
    formats: "Pages (.pages)",
    summary: "비파괴 왕복 편집과 PDF 1.7 내보내기를 지원하는 IWA 엔진",
    href: "https://github.com/AquilaXk/pgx2",
  },
] as const

export const COMPANY_NOTICE: CompanyNoticeLink = {
  badge: "최신",
  label: "ConsorsOffice & FileFairy · Pure-Rust 문서 엔진 5종 공개",
  href: "#work",
}

/**
 * 프로덕트 쇼케이스 내 데스크탑·웹 제품 비주얼.
 *
 * 각 제품의 실제 실행 화면을 캡처한 정적 WebP 자산이다.
 */
export const CONSORS_OFFICE_CAPTURE = "/company/consorsoffice-home.webp"
export const CONSORS_OFFICE_CAPTURE_ALT =
  "ConsorsOffice 스프레드시트 편집 화면. 분기별 판매량 표와 합계 수식, 막대 차트와 상단 리본 도구 막대가 보인다."
export const CONSORS_OFFICE_CAPTURE_SIZE = { width: 1280, height: 800 } as const

export const FILEFAIRY_CAPTURE = "/company/filefairy-home.webp"
export const FILEFAIRY_CAPTURE_ALT =
  "FileFairy 웹 파일 변환 화면. PNG, DOCX, MP4, WAV, SVG 5개 파일 변환 완료 상태와 미리보기·다운로드 버튼이 보인다."
export const FILEFAIRY_CAPTURE_SIZE = { width: 1600, height: 911 } as const

export const BLOG_CAPTURE = "/company/blog-home.webp"
export const BLOG_CAPTURE_ALT =
  "AquilaLog 기술 블로그 홈 화면. 상단 내비게이션과 좌측 주제별 태그 목차, 검색창과 최근 기술 글 목록이 보인다."
export const BLOG_CAPTURE_SIZE = { width: 1600, height: 1000 } as const

/**
 * 공개할 수 있는 제품 실기기 검수본은 이 한 장이다. 같은 랜딩 자산의 다른 컷은 개발용 광고
 * 자리표시가 찍혀 있어 공개 페이지에 쓸 수 없다. 회사 표면에서는 쇼케이스 내 폰 목업으로
 * 한 번만 쓴다 - 같은 이미지를 여러 섹션에 반복하지 않는다.
 */
export const PRODUCT_SCREENSHOT_SIZE = {
  width: PRODUCT_SURFACE.screenshot.width,
  height: PRODUCT_SURFACE.screenshot.height,
} as const

export type CompanyShowcaseFrame =
  | { kind: "android" }
  | { kind: "window"; chromeLabel: string }

export type CompanyShowcaseLink = {
  label: string
  href: string
  external?: boolean
}

export type CompanyProductShowcase = {
  id: "consorsoffice" | "filefairy" | "easysubway" | "aquilalog"
  badge: string
  title: string
  summary: string
  description: string
  specs: readonly string[]
  subProjects?: {
    heading: string
    items: readonly CompanySubProject[]
  }
  stageTone: "cool" | "dark" | "warm"
  frame: CompanyShowcaseFrame
  image: {
    src: string
    alt: string
    width: number
    height: number
  }
  action: CompanyShowcaseLink
  secondaryAction?: CompanyShowcaseLink
}

export const COMPANY_PRODUCT_SHOWCASES: CompanyProductShowcase[] = [
  {
    id: "consorsoffice",
    badge: "오프라인 올인원 오피스",
    title: "ConsorsOffice",
    summary: "문서·시트·슬라이드·PDF·한글을 한 앱에서 여는 데스크탑 오피스",
    description:
      "자체 Pure-Rust 문서 엔진 5종과 Tauri v2 셸 위에서 DOCX·XLSX·PPTX·PDF·HWP·HWPX·Pages 편집과 BASE·BOARD를 외부 전송 없이 로컬에서 실행합니다.",
    specs: ["Rust · Tauri v2", "528종 시트 함수", "HWP · HWPX · Pages 편집"],
    subProjects: {
      heading: "내장 Pure-Rust · WebAssembly 문서 엔진 5종",
      items: CONSORS_OFFICE_DOCUMENT_ENGINES,
    },
    stageTone: "dark",
    frame: { kind: "window", chromeLabel: "macOS · Windows · Linux" },
    image: {
      src: CONSORS_OFFICE_CAPTURE,
      alt: CONSORS_OFFICE_CAPTURE_ALT,
      width: CONSORS_OFFICE_CAPTURE_SIZE.width,
      height: CONSORS_OFFICE_CAPTURE_SIZE.height,
    },
    action: {
      label: "ConsorsOffice 다운로드",
      href: CONSORS_OFFICE_URL,
    },
    secondaryAction: {
      label: "프로젝트 사이트",
      href: CONSORS_OFFICE_SITE_URL,
      external: true,
    },
  },
  {
    id: "filefairy",
    badge: "파일 변환 웹 · HTTP API · MCP",
    title: "FileFairy",
    summary: "13개 분류 333개 포맷을 지원하는 샌드박스 파일 변환 플랫폼",
    description:
      "문서·한글·이미지·영상·오디오·CAD 등 3,152개 변환 조합과 36개 언어 OCR·PDF/A 검증을 웹, OpenAPI 3.1 API, SDK와 MCP로 제공하며 처리 후 파일을 자동 삭제합니다.",
    specs: ["13개 분류 · 333포맷", "3,152개 변환 조합", "OCR 36언어 · PDF/A · MCP"],
    stageTone: "warm",
    frame: { kind: "window", chromeLabel: "convert.aquilaxk.site" },
    image: {
      src: FILEFAIRY_CAPTURE,
      alt: FILEFAIRY_CAPTURE_ALT,
      width: FILEFAIRY_CAPTURE_SIZE.width,
      height: FILEFAIRY_CAPTURE_SIZE.height,
    },
    action: {
      label: "FileFairy 바로가기",
      href: FILEFAIRY_URL,
      external: true,
    },
    secondaryAction: {
      label: "프로젝트 사이트",
      href: FILEFAIRY_SITE_URL,
      external: true,
    },
  },
  {
    id: "easysubway",
    badge: "무장애 대중교통 길찾기 앱",
    title: "EasySubway",
    summary: "교통약자의 이동 문턱을 낮추는 지하철 경로 안내",
    description:
      "수도권 20개 노선과 부산·대구·대전·광주 도시철도에서 휠체어·유모차 이용자와 어르신이 계단 없이 이동할 수 있도록 엘리베이터 중심 경로와 승차 위치를 안내합니다.",
    specs: ["5대 권역 · 20+ 노선", "단차 0cm 직결 경로", "오프라인 노선도"],
    stageTone: "cool",
    frame: { kind: "android" },
    image: {
      src: PRODUCT_SCREENSHOT,
      alt: PRODUCT_SCREENSHOT_ALT,
      width: PRODUCT_SCREENSHOT_SIZE.width,
      height: PRODUCT_SCREENSHOT_SIZE.height,
    },
    action: {
      label: "EasySubway 살펴보기",
      href: PRODUCT_URL,
    },
  },
  {
    id: "aquilalog",
    badge: "엔지니어링 & 테크 블로그",
    title: "AquilaLog",
    summary: "시스템 설계와 문제 해결 과정을 기록하는 정적 기술 블로그",
    description:
      "Notion 데이터베이스를 빌드 타임에 동기화해 Next.js 정적 사이트로 내보내며, 자체 분할 BM25 초성 검색과 사전 렌더링 Mermaid·Shiki 문서를 GitHub Pages로 서빙합니다.",
    specs: ["Notion CMS · SSG", "분할 BM25 · 초성 검색", "GitHub Pages 자동 배포"],
    stageTone: "cool",
    frame: { kind: "window", chromeLabel: "www.aquilaxk.site" },
    image: {
      src: BLOG_CAPTURE,
      alt: BLOG_CAPTURE_ALT,
      width: BLOG_CAPTURE_SIZE.width,
      height: BLOG_CAPTURE_SIZE.height,
    },
    action: {
      label: "AquilaLog 기술 블로그 읽기",
      href: BLOG_HOME_URL,
    },
  },
]

export const COMPANY_FEATURE_CARDS: CompanyFeatureCard[] = [
  {
    id: "local-engine",
    tag: "PURE-RUST ENGINES",
    title: "문서와 한글 파일을 기기 안에서 편집합니다",
    body: "직접 구현한 Pure-Rust 문서 엔진 5종(hwp2x·docx4·xlsx6·pptx5·pgx2)과 Tauri v2 셸이 외부 전송 없이 로컬에서 문서를 처리합니다.",
  },
  {
    id: "sandbox-convert",
    tag: "SANDBOX PIPELINE",
    title: "격리된 샌드박스에서 333개 포맷을 변환합니다",
    body: "작업마다 네트워크가 차단된 리눅스 네임스페이스·Landlock 샌드박스에서 3,152개 조합을 변환하고 처리 후 원본과 결과물을 자동 삭제합니다.",
  },
  {
    id: "accessibility",
    tag: "ACCESSIBILITY",
    title: "계단 없는 지하철 경로를 먼저 계산합니다",
    body: "엘리베이터 직결 동선과 완만한 환승 경로를 기본값으로 탐색해 휠체어와 유모차 이동을 돕습니다.",
  },
  {
    id: "resilience",
    tag: "FAIL-CLOSED",
    title: "모든 입력 경로에 바이트와 차원 상한을 둡니다",
    body: "위조된 매직바이트, 압축 폭탄, 과도한 이미지 해상도를 디코딩 전에 차단해 장애 전파를 막습니다.",
  },
  {
    id: "operations",
    tag: "OPERATIONS",
    title: "정적 배포와 컨테이너 파이프라인을 직접 소유합니다",
    body: "Notion CMS 정적 내보내기(GitHub Pages)부터 자체 Docker·컨테이너 호스팅과 헬스체크 관제까지 배포 경로를 투명하게 유지합니다.",
  },
  {
    id: "quality",
    tag: "QUALITY GATE",
    title: "검증된 빌드만 프로덕션에 배포합니다",
    body: "웹 접근성, 번들 예산, OpenAPI 계약, 보안 규칙과 정적 내보내기 무결성을 자동 게이트로 통과한 산출물만 배포합니다.",
  },
]

export const COMPANY_STATS: CompanyStat[] = [
  {
    id: "services",
    value: "4개 제품",
    label: "직접 개발·운영하는 공개 제품 (ConsorsOffice · FileFairy · EasySubway · AquilaLog)",
  },
  {
    id: "formats",
    value: "333개 포맷",
    label: "문서·한글·이미지·미디어·압축·CAD 등 13개 분류 3,152개 파일 변환 조합 지원",
  },
  {
    id: "office",
    value: "528종 함수",
    label: "Pure-Rust 문서 엔진 5종(hwp2x·docx4·xlsx6·pptx5·pgx2) 기반 오프라인 데스크탑 오피스",
  },
  {
    id: "coverage",
    value: "5대 권역",
    label: "수도권 20개 노선 및 부산·대구·대전·광주 도시철도 무장애 실측 데이터 연동",
  },
]

export const COMPANY_PRINCIPLES = [
  "검증한 범위만 공개합니다",
  "모르는 것은 모른다고 표시합니다",
  "접근성을 기본값으로 둡니다",
  "엔진과 배포 경로를 직접 소유합니다",
] as const

export const COMPANY_FOOTER_LINK_GROUPS = [
  {
    id: "product",
    title: "제품",
    links: [
      { label: "ConsorsOffice 다운로드", href: CONSORS_OFFICE_URL },
      { label: "FileFairy", href: FILEFAIRY_URL },
      { label: "EasySubway", href: PRODUCT_URL },
      { label: "AquilaLog 기술 블로그", href: BLOG_HOME_URL },
    ],
  },
  {
    id: "company",
    title: "탐색 & 문의",
    links: [
      { label: "운영 중인 제품", href: "#work" },
      { label: "핵심 역량", href: "#capabilities" },
      { label: "회사 소개", href: "#approach" },
      { label: "이메일 문의", href: CONTACT_MAILTO },
    ],
  },
] as const

export const toCompanyNewsSummary = (summary: string | undefined) => summary ?? ""

/**
 * 소식 썸네일 URL을 단일 도메인 정적 경로 기준으로 정규화한다.
 * 상대 경로(/post-images/...)는 같은 origin 경로로 유지하고, 프로토콜 상대 경로(//)나
 * http(s)/data/blob URL은 그대로 유지하며 알 수 없는 스킴은 거부한다.
 */
export const toCompanyNewsThumbnail = (thumbnail: string | undefined): string => {
  if (!thumbnail) return ""
  const trimmed = thumbnail.trim()
  if (!trimmed) return ""
  if (trimmed.startsWith("//")) return `https:${trimmed}`
  const colonIndex = trimmed.indexOf(":")
  if (colonIndex > 0) {
    const scheme = trimmed.slice(0, colonIndex).toLowerCase()
    if (scheme === "http" || scheme === "https" || scheme === "data" || scheme === "blob") {
      return trimmed
    }
    return ""
  }
  return trimmed.startsWith("/") ? trimmed : `/${trimmed}`
}

export const toCompanyNewsDate = (isoDate: string) => {
  const parsed = new Date(isoDate)
  if (Number.isNaN(parsed.getTime())) return ""
  const year = parsed.getUTCFullYear()
  const month = String(parsed.getUTCMonth() + 1).padStart(2, "0")
  const day = String(parsed.getUTCDate()).padStart(2, "0")
  return `${year}.${month}.${day}`
}

export const toCompanyNewsIndex = (position: number) => String(position + 1).padStart(2, "0")

/**
 * `/download` 같은 하위 표면 푸터에서 `#work` 같은 섹션 해시 링크를 프로젝트 루트 경로(`/projects#work`)로
 * 해석한다. 절대 URL·루트 경로·`mailto:` 링크는 그대로 유지한다.
 */
export const resolveCompanySubpageFooterHref = (href: string, companyUrl: string): string => {
  if (!href.startsWith("#")) return href
  const base = companyUrl.replace(/\/+$/, "")
  return base ? `${base}${href}` : href
}
