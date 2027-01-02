# Changelog

All notable changes to `AquilaLog (aquila-blog)` are documented in this file.

## [1.3.0] - 2027-01-03

### Highlights

FileFairy의 Alabaster-Lavender + Violet-Iris 디자인 패밀리룩과 색감을 `AquilaLog` 전 표면(블로그·본문 리더·Mermaid·마케팅·다운로드·OG/RSS)에 통합한 릴리즈다.

### Design System & Chrome

- **라이트 전용 패밀리룩 팔레트 통합**: `#FAF9FE` 캔버스, `#FFFFFF` 서피스, `#F4F2FB` 선큰, `#E7E3F4` 헤어라인, `#6A6386` 컨트롤 보더, `#18132A`/`#3D3756`/`#625C7C` 잉크, `#6644D6`/`#5433C2`/`#5937C7`/`#F3EFFF`/`#D6C9FC` 바이올렛-아이리스 액센트와 4단계 반경(`2.4px`/`12px`/`16px`/`20px`), 보라 확산 그림자(`elev-1`/`elev-2`)를 정본 토큰과 CSS 변수로 통일했다.
- **크롬 · 웹폰트 · 아티팩트 동기화**: `64px` 프로스트 스티키 헤더(`blur(24px)`), 풀블리드 `#F4F2FB` 푸터, FOUC 부트스트랩 및 `<meta name="theme-color">`, `AquilaSans-latin.woff2`(Pretendard Variable 기반 SIL OFL 1.1 라틴 서브셋, JS 번들 0B 증가) 정적 preload, OG PNG·RSS XSL 팔레트를 일괄 갱신했다.

### Blog Surfaces, Reader & Marketing

- **블로그 · 리더 · Mermaid**: 피드, 태그 아카이브, 연재 시리즈, 소개, 에러, 포스트 상세와 TOC 레일, `#13121A` 바이올렛-옵시디언 코드 블록, WCAG 2.2 AA 인라인 색상을 패밀리룩에 맞췄다. Mermaid 테마를 `filefairy-light-v1`로 갱신해 35건 프리렌더 캐시를 재생성했고, 본문 `word-break: keep-all`/`text-wrap: pretty` 상속으로 생기던 Mermaid `<foreignObject>` 한글 라벨 줄바꿈 겹침과 `/series` 빈 상태 버튼 스타일 누락을 수정했다.
- **마케팅 · 독립 표면**: `marketingPalette.ts`와 `/projects`, `/company`, `/download`, `/easysubway`의 AST 격리를 유지하면서 동일 패밀리룩과 색감을 적용했다.

## [1.2.0] - 2026-12-29

### Highlights

정적 블로그 번들·HTML 페이로드 경량화, Fail-Closed 보안·CI·Notion 동기화 파이프라인 보강, AST 기반 레이어 DAG·순환 참조 가드 도입, WCAG 2.2 AA 접근성과 독자 UI/UX 개선을 반영한 릴리즈다.

### Performance & Low-Level Optimization

- **정적 마크다운 CSS 분리 및 SVG 경량화**: `MarkdownRendererRoot`의 Emotion CSS(54.7 KB)를 라우트 스코프 `.module.css`로 분리해 `/posts/[id]` First Load JS를 절감하고, 반복 인라인 아이콘 `<symbol>`/`<use>` 스프라이트화 및 Mermaid 공통 `<style>` 호이스팅(단독 SVG/PNG 내보내기 시 스타일 재주입 포함)으로 정적 산출물(`out/`)과 포스트 HTML 크기를 줄였다.
- **검색·빌드 핫패스 최적화**: `packages/shared-utils`의 `hangul.mjs` 청크 디코딩·ASCII/NFC 빠른 경로·무할당 초성 판정, `staticSearchEngine.ts` `bodyCache` 재사용, `search-index.json`+`inverted-index.json` 병렬 프리페치, `unified().freeze()` 재사용, `sync-assets.mjs` 단일 `sharp` 파이프라인을 적용했다.

### UI/UX & Accessibility

- **접근성(WCAG 2.2 AA) · 탐색 IA**: `--aq-focus-ring`·`accentLink` 대비 상향, 입력 컨트롤 테두리 대비 강화, 헤더 `태그` 링크 `/tags` 정본화, 데스크톱 `<nav>`·사이드바 랜드마크 보강, 모바일 코드 블록 `touch-action: pan-x pan-y` 및 44px 터치 타겟을 적용했다.
- **읽기·검색·발견성 개선**: 헤더 `검색 ⌘K` 필 승격, 빠른 검색 초성 하이라이트·최근 검색·인기 태그 칩·오프라인 안내, 포스트 브레드크럼·TOC 상단 승격·시리즈 내 이전/다음 이동·`원문 .md`·`JSON Feed`·`llms.txt` 노출, 이미지 라이트박스 `figcaption` 전달 및 LQIP 로드 완료 배경 해제, `/company` 경량 정적 리다이렉트 축소와 프로젝트·다운로드 페이지 영문 안내 배너·브레드크럼을 추가했다.

### Architecture, Security, CI & DX

- **보안·CI·Notion 동기화**: SSG 프리렌더 Mermaid SVG Fail-Closed 재검증(`sanitizeMermaidSvg.server.ts`), 외부 다운로드 DNS IP 핀닝(`network-safety.mjs`), `deploy-pages.yml` 최소 권한(`deploy` 잡 한정)·배포 전 검증 게이트·캐시 분리, `ci.yml` `out/` 아티팩트 재사용, Notion 동기화 2단계 원자 커밋 및 캐시 무효화를 적용했다.
- **아키텍처·가드·DX**: 역색인 토크나이저(호환 자모 + `U+FE0F` 정화)·프로필 링크 정책·콜아웃 파서·`KO_COLLATOR`를 `@shared/utils`로 단일화하고 레이어 역참조·순환 참조 3건·죽은 코드·`HydrationBoundary` 렌더 변이·세션 복원 FSM을 정리했다. `check-refactor-boundaries.mjs`에 전 `src/` AST 레이어 DAG와 Tarjan SCC 순환 검사를 도입하고, 병렬 단위 테스트·고아 락 회수·`.env.local` 로드·`site.config.js` 검증·동적 E2E 스모크를 정비했다.

## [1.1.0] - 2026-12-14

### Highlights

Notion 데이터베이스와 전용 `프로필` 페이지를 단일 CMS 소스로 삼아 Next.js 15.5 정적 내보내기(SSG)와 GitHub Pages로 배포하는 `AquilaLog` 초기 공개 릴리즈다.

- 정본 도메인: [https://www.aquilaxk.site](https://www.aquilaxk.site)

### Features

- **Notion CMS 동기화·미디어 파이프라인**: Node 내장 `fetch` 기반 Notion REST 클라이언트(`scripts/notion/notion-rest-client.mjs`)로 `Published` 게시글(예약 발행 필터 포함)과 전용 `프로필` 페이지를 `content/posts/*.md`, `content/profile.json`, `public/post-images/`, `public/post-media/`로 동기화한다. `synced_block` 재귀 전개, `sharp` 기반 WebP 최적화·EXIF 제거·16×12 WebP LQIP 생성, 빌드 타임 `:::bookmark` OG 언펄, SHA-256 증분 캐시와 SSRF·바이트·픽셀 상한 Fail-Closed 검증을 지원한다.
- **빌드 타임 정적 렌더링 및 독자 표면**: `getStaticProps`에서 Shiki 코드 하이라이팅, KaTeX 수식, 사전 렌더링 Mermaid SVG, 커스텀 디렉티브(`:::callout`, `:::toggle`, `:::bookmark`, `:::embed`, `:::file`), 각주, `[[위키링크]]` 역링크·호버 프리뷰를 정적 HTML로 생성한다.
- **인터랙티브 Mermaid 인라인 카드·뷰어 모달**: 인라인 카드 직접 줌·패닝·4방향 컴퍼스 패드와 클릭 모달 뷰어(`다이어그램 / 코드` 탭, 구문 강조, 인터랙티브 미니맵, 2x PNG 클립보드 복사, Standalone SVG·PNG 내보내기, 반응형·키보드 접근성)를 제공한다.
- **자체 분할 BM25 역색인 및 한글 초성 검색**: `public/search-chunks/inverted-index.json`과 한글 초성·자모 검색으로 즉시 검색을 지원한다.
- **SEO·피드·아카이브·품질 게이트**: 빌드 타임 정적 `1200x630` OG PNG, 정적 태그 아카이브(`/tags`, `/tags/[tag]`) 및 태그별 RSS, `unified` 기반 `rss.xml`·`feed.json`·`llms.txt`·글별 원문 `.md`, 정적 내보내기 무결성 검증(`yarn check:export-integrity`), 번들 예산·디자인 색상·리팩터 경계·보안 스캔 CI 게이트를 포함한다.

[1.3.0]: https://github.com/AquilaXk/aquila-blog/compare/v1.2.0...v1.3.0
[1.2.0]: https://github.com/AquilaXk/aquila-blog/compare/v1.1.0...v1.2.0
[1.1.0]: https://github.com/AquilaXk/aquila-blog/releases/tag/v1.1.0
