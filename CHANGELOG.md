# Changelog

All notable changes to `AquilaLog (aquila-blog)` are documented in this file.

## [0.4.0] - 2026-12-08

### Highlights

UI/UX와 기능을 100% 동일하게 유지하면서 서드파티 패키지 10종과 포팅 코드·레거시 폴백 렌더러를 자체 클린룸 모듈로 대체하고 `THIRD_PARTY_NOTICES.md`를 실제 의존 자산 기준으로 정비한 마이너 릴리즈다. 클라이언트 주요 페이지 gzip 번들을 6.6~7.9KB 줄였고(`/` -6.6KB, `/posts/[id]` -7.9KB, `/about` -7.7KB, `/series` -6.6KB), 정적 HTML 인라인 LQIP 용량도 대폭 축소했다.

### Refactoring & Cleanroom Replacements

- **서드파티 패키지 10종 제거**: `@radix-ui/colors`, `mdast-util-gfm`, `mdast-util-math`, `mdast-util-to-markdown`, `prismjs`, `react-markdown`, `minisearch`, `@tanstack/react-query`, `@notionhq/client`, `yaml`을 제거했다(런타임 의존성 31 → 21개).
- **자체 클린룸 모듈 교체**:
  - `src/styles/colors.ts`: 라이트 전용 5개 색상 스케일(`blue9: "#0091ff"` 포함) 직접 선언.
  - `src/components/branding/MagicAndroidChrome.tsx`: 독자 `viewBox="0 0 400 816"`과 기본 도형 교체.
  - `src/libs/markdown/renderingFootnoteModel.ts`: 원문 오프셋 슬라이싱·CommonMark 4컬럼 탭 스톱·조상 인용문 접두어 제거·교차 세그먼트 일반 링크 정의 해소로 각주 직렬화 대체.
  - `scripts/notion/image-lqip.mjs`: `ThumbHash` 포팅 코드를 제거하고 `sharp` 기반 16×12 WebP data URI LQIP와 바이트·픽셀 상한 Fail-Closed 검증으로 교체.
  - `src/libs/markdown/codeBlockChromeHelpers.ts`: 코드 블록 순수 헬퍼를 분리하고 빌드 타임 Shiki 도입 뒤 호출자가 사라진 레거시 `MarkdownRenderer`·`prismRuntime` 폴백 모듈 일체를 제거.
  - `src/libs/staticContent/staticInvertedIndex.ts`: 정렬 토큰 이진 탐색 prefix 조회와 BM25 스코어링 자체 역색인(`public/search-chunks/inverted-index.json`)으로 대체.
  - `src/libs/react-query/store.ts` · `index.ts`: React Context + `useSyncExternalStore` 경량 정적 쿼리 스토어로 대체.
  - `scripts/notion/notion-rest-client.mjs` · `scripts/notion/frontmatter.mjs`: Node 내장 `fetch` 기반 Notion REST 클라이언트와 JSON Frontmatter(`content/posts/*.md` 11편 포함)로 전환.
- **고지·문서 정합성 정비**: `THIRD_PARTY_NOTICES.md`를 24개 섹션에서 실제 사용 서드파티 3개 섹션(`Lucide Icons`, `Shiki/remark-rehype/rehype-stringify`, `sharp/giscus`)으로 정리하고 유령 기재(`kakaotalk.svg`, `PostCard.tsx`, `default-profile.svg`) 제거 및 누락 파일(`staticMarkdownSegments.server.ts`, `mermaidOverlayControls.ts`, `PostDetailDesktopRails.tsx`, `EasySubwayRouteSpecTable.tsx`, `image-lqip.mjs`)을 보완했다. `Lucide Icons` SVG와 ISC 공지는 유지한다. `README.md`와 `index.d.ts`도 현재 구조에 맞게 갱신했다.

### Fixes & Hardening

- **정적 쿼리 스토어 동시성·복원 보강**: `useInfiniteQuery` 재조회 시 로드된 다중 페이지 순차 유지, `invalidateQueries`의 `exact: false` 구조적 접두어 매칭 및 키당 단일 리페처 중복 제거, 키별 시퀀스·`AbortController` 조율 및 중단 시 `isFetching` 복구, `HydrationBoundary` 커밋 후 알림, `keyHash` 변경 시 `initialData` 함수 재평가와 `refetch` 참조 안정화를 적용했다.
- **비신뢰 입력·네트워크 Fail-Closed 보강**: 역색인 JSON의 빈 문자열·중복 `terms`·범위 밖 `docIdx`를 거부하고, Notion REST 클라이언트의 페이지네이션 상한(500) 도달 시 예외 발생·`Retry-After`의 `maxRetryDelayMs` 상한 반영·재시도별 새 `FormData` 생성을 적용했다. Frontmatter 파서는 UTF-8 BOM 제거, `.trim()` 전 256KB 바이트 상한, 닫힘 `---` 뒤 줄바꿈·EOF 엄격 매칭을 강제한다.
- **배포 워크플로 아티팩트 검증 갱신**: `.github/workflows/deploy-pages.yml`의 검색 청크 확인 경로를 `out/search-chunks/inverted-index.json`으로 갱신했다.

## [0.3.0] - 2026-12-07

### Highlights

Notion 전용 `프로필` 페이지(`42fdedd9-d0ff-81f6-9e8a-cf154eecb3b1`) 자동 동기화 파이프라인을 추가해 게시글과 프로필·소개(`/about`)를 모두 Notion 단일 소스에서 배포하도록 확장했다. 전체 소스코드 점검·CI 게이트 보강·`README.md` 정합성 정비까지 포함한 마이너 릴리즈다.

### Features

- **Notion 전용 `프로필` 페이지 자동 동기화**: `scripts/notion/sync-profile.mjs`, `profile-blocks-parser.mjs`, `profile-link-policy.mjs`를 추가해 `site.config.js`(`CONFIG.notion.profilePageId`)와 `deploy-pages.yml`(`NOTION_PROFILE_PAGE_ID`)을 통해 기본 정보·프로필 이미지·소개 본문·이력·프로젝트·서비스/연락처 링크를 `content/profile.json`으로 동기화한다.
- **프로필 아바타 최적화·안전 경계·증분 캐시**: 프로필 이미지를 최대 800px WebP로 리사이즈하고 EXIF를 제거하며 SSRF·경로 순회·심볼릭 링크·손상 파일에 Fail-Closed로 동작한다. `.cache/notion-sync/profile-cache.json` 증분 캐시와 게시글 프런트매터 `authorName`/`authorProfileImgUrl` 자동 동기화, 고아 이미지 정리 보호를 함께 적용했다.

### Fixes & Hardening

- **CI·배포 워크플로 보강**: `.github/workflows/ci.yml`에 `scripts/notion/sync-profile.test.mjs` 실행 단계를 추가했으며 `deploy-pages.yml` 산출물 확인에 `about.html`, `series.html`, `feed.json`, `llms.txt`를 포함했다.
- **프로필 파서·정적 빌드 정합성 보강**: `profile-blocks-parser.mjs`에서 `소개 직무` 미지정 시 `직무` 변경이 `aboutRole`에 반영되도록 고치고(기존 별도 커스텀 `aboutRole`은 보존) `소개 섹션` 내부 `subPendingDivider`가 첫 `heading_3` 이전 및 본문 블록 뒤에서 초기화되도록 수정했다. `build-static-artifacts.mjs`는 `sitemap.xml`의 `/about` `lastmod`에 최신 `profile.modifiedAt`을 반영하고 RSS `<enclosure>`·`feed.json` `image`의 경로 순회·비안전 URL을 Fail-Closed로 차단하며 피드 HTML의 위키링크·틸드 코드 펜스·`h5`~`h6` 변환을 보강했다. `prerender-mermaid.mjs`는 비-Mermaid 코드 펜스 안의 중첩 `mermaid` 예시를 무시하고 파일 끝 미닫힘 `mermaid` 펜스도 CommonMark 기준으로 추출한다.
- **피드·소개·내비게이션 버그 수정 및 로더 최적화**: `FeedExplorer.tsx`(597줄)에서 무한 스크롤 옵저버를 `useFeedLoadMoreObserver.ts`로 분리하면서 조건부 마운트·재마운트 시 `IntersectionObserver`가 재부착되지 않던 결함을 고치고 미사용 `adminProfile` prop을 정리해 600줄 상한 여유를 확보했다. `/about`의 `mailto:`/`tel:` 연락처 링크에 불필요한 `target="_blank"`가 붙던 문제와 프로젝트 카드 `key` 불안정성을 수정하고 `/tags`·`/tags/[tag]` 진입 시 상단 `태그` 탭 활성 상태를 반영했다. `contentLoader.server.ts`의 `resolveStaticPostDetailBundle` 중복 디스크 스캔을 제거했다.
- **문서 정합성 갱신**: `README.md`, `Makefile`, `THIRD_PARTY_NOTICES.md`를 현재 정적 렌더링(Shiki·KaTeX·Mermaid SVG)·`minisearch` 분할 초성 검색·`/tags`·`check:export-integrity`·Notion 프로필 동기화 구조에 맞게 갱신했다.

## [0.2.0] - 2026-12-07

### Highlights

빌드 타임 정적 렌더링(Shiki·KaTeX·Mermaid SVG)·분할 역색인 초성 검색·정적 `1200x630` OG PNG·태그 아카이브(`/tags`)·내보내기 무결성 게이트를 도입하고 공개 에디토리얼·본문·쇼케이스 전 표면의 타이포그래피 위계를 단일 표준 스케일로 통일한 마이너 릴리즈다.

### Features

- **Notion 동기화·미디어 파이프라인 고도화**: `synced_block` 원본 블록 재귀 조회(순환 차단), `heading_4`·토글 헤딩·`file`/`pdf`/`audio`/`link_preview`/`link_to_page`·`mention`·표 행/열 헤더 변환, Notion 업로드 미디어 1시간 만료 서명 URL 로컬 미러링(`public/post-media/`), SHA-256 검증 증분 캐시(`actions/cache@v6.1.0` 연계), 예약 발행(`PublishedAt <= now`) 필터, 3 req/s 레이트 리미터·지터 백오프, `sharp` EXIF 제거·WebP 최적화·고아 자산 정리, 한/영 혼합 읽기 시간 통일, 빌드 타임 `:::bookmark` OG 언펄을 추가했다.
- **빌드 타임 렌더링·분할 검색·Mermaid SVG**: `getStaticProps`에서 마크다운·KaTeX·`shiki` 코드 하이라이팅·각주·위키링크를 사전 렌더링하고 경량 `StaticPostHtmlRenderer`로 분리했다. `minisearch` 분할 청크 역색인(`public/search-chunks/`)과 한글 초성·자모 검색, 정적 Mermaid SVG 사전 렌더링(35개) + 기존 팬·줌 오버레이 연결을 적용했다.
- **SEO·정적 OG·피드·LLM 배포**: 빌드 타임 정적 `1200x630` OG PNG(`public/og/site-default.png`, CI `fonts-noto-cjk` 설치 포함), 크롤링 가능한 정적 태그 아카이브(`/tags`, `/tags/[tag]`) 및 태그별 RSS 39건, `rss.xml`·`feed.json` 본문·`<enclosure>`·`rss.xsl`, `llms-full.txt`·글별 원문 `.md`를 생성한다.
- **독자 UX·콘텐츠 그래프·무결성 게이트**: `[[위키링크]]` 빌드 타임 역링크(`PostDetailBacklinksSection`)와 호버 프리뷰 팝오버, GitHub Discussions 기반 지연 로딩 `giscus` 댓글 위젯(`PostDetailCommentsSection`), 정적 `out/` 깨진 링크·앵커·이미지·고아 에셋 검증 게이트(`yarn check:export-integrity`)를 추가했다.
- **전 표면 타이포그래피 위계 표준화**: 공개 에디토리얼(`/`, `/posts/[id]`, `/tags`, `/series`, `/about` 등)과 마크다운 본문(`h1`~`h6`, 각주 `h2`, 표 헤더), 제품 쇼케이스(`/projects`, `/company`, `/download`, `/easysubway`)의 폰트 크기·굵기·위계를 표준 Tailwind 스케일로 통일하고 죽은 타이포 토큰(`postTitleFontSize`, `designTokens`)을 정리했다.

### Fixes & Hardening

- 정적 마크다운 렌더러의 각주 링크·`#앵커`·`mailto:`·중첩/역순 인라인 구문·표 `<br />` 처리 및 피드 HTML `javascript:` 차단·인라인 코드 `*` 보존을 보강했다.
- 직접 `/?q=...` 진입 시 초기 하이드레이션 쿼리 소실, 중첩 `router.replace` FIFO 경합, 구 조합용 자모 URL(`%E1%84%89%E1%84%91`) 정규화, 검색 스니펫 HTML 주석·표 구분선 노출 및 코드 제네릭/URL 손상을 수정했다.
- `/tags`·`/tags/[tag]` 헤딩 굵기 누락(`400`)·키커 역전, `PinnedPosts`·`RelatedSection`·각주 `h2` 위계 역전, 모바일 표 헤더 특이도 충돌, 피드 상태 UI 헤딩 건너뜀(`h1 -> h3`)을 수정했다.

## [0.1.0] - 2026-12-07

### Highlights

`AquilaLog`를 홈서버 백엔드·분리 프론트엔드 구조에서 **Notion CMS + Next.js 15.5 정적 내보내기(SSG) + GitHub Pages** 단일 저장소로 재구축한 첫 공식 릴리즈다.

- 정본 도메인: [https://www.aquilaxk.site](https://www.aquilaxk.site)
- 홈서버 백엔드·인프라 이력 보관 브랜치: `chore/archive-homeserver-platform` (`95db52461`)

### Features

- **공식 `@notionhq/client` CMS 동기화 및 멱등 시드**: `site.config.js`의 `CONFIG.notion`을 기준으로 `Published` 글을 `content/posts/*.md`와 `public/post-images/*`로 동기화한다. `NOTION_TOKEN`이 없으면 커밋된 스냅샷으로 오프라인 빌드를 수행한다.
- **정적 아티팩트 및 GitHub Pages 자동 배포**: `main` 푸시, 6시간 주기 스케줄, 수동 실행 시 `search-index.json`, `sitemap.xml`, `robots.txt`, `rss.xml`, `feed.xml`, `feed.json`, `llms.txt`, `CNAME`, `.nojekyll`을 생성해 GitHub Pages에 배포한다.
- **단일 도메인 블로그·프로젝트 쇼케이스**: 홈 피드(`/`), 글 상세(`/posts/[id]`), 연재 시리즈(`/series`), 소개(`/about`), 상단 `프로젝트들`/`Projects` 탭 진입 쇼케이스(`/projects`, `/company`, `/download`, `/easysubway`)를 한 사이트에서 제공한다.
- **기존 URL 호환**: 정본 슬러그(`/posts/<slug>`)와 기존 숫자 ID(`/posts/<id>`, `/posts/<id>-<slug>`) 경로를 모두 정적 생성해 외부 링크 유입을 유지한다.
- **클라이언트 즉시 검색 및 마크다운 렌더러**: `search-index.json` 기반 제목·태그·요약·본문 스니펫 검색, KaTeX 수식, Mermaid 다이어그램, Prism 코드 하이라이팅, 커스텀 디렉티브(`:::callout`, `:::toggle`, `:::bookmark`, `:::embed`)와 빌드 타임 ThumbHash LQIP를 제공한다.

### Fixes & Hardening

- **SSRF·입력 예산 Fail-Closed 차단**: Notion 이미지 다운로드 시 사설 IPv4/IPv6·NAT64·DNS 리바인딩·리다이렉트를 차단하고 스트리밍 바이트 상한과 `sharp` 픽셀 상한을 선검증한다.
- **데이터소스 해석 및 디자인 컬러 게이트 보강**: `NOTION_DATABASE_ID` 변경 시 `databases.retrieve`로 데이터소스를 재해석하고 디자인 컬러 게이트가 대규모 diff에서도 전체 스캔으로 Fail-Closed 동작하도록 고쳤다.
- **모바일 내비게이션·라우트 정합성 보강**: 640px 상단 내비게이션 잘림, `/download` 푸터 해시 링크, EasySubway OG 이미지 정본, 모바일 스모크 내비게이션 안정화를 수정했다.
- **레거시 코드·문서·미사용 자산 정리**: 구 홈서버·관리자·SSR 라우트 전용 미사용 모듈과 데드 코드(`ogUrl`, `extractMeta`, `postImageMarkdownPolicy` 등), 구 운영·설계 문서와 미사용 스크린샷, 고아 테스트 헬퍼·성능 스냅샷·Grafana 런타임 가드 산출물, 중복 `.sonarcloud.properties`, 미사용 2.7MB 폰트(`public/fonts/`)를 제거했다.

### Breaking Changes

- 홈서버 동적 백엔드(`/api/*`, 관리자 스튜디오 `/admin/*`, 실시간 에디터)를 제거하고 Notion 데이터베이스 + GitHub Pages 정적 호스팅 모델로 전환했다. 기존 플랫폼 코드는 `chore/archive-homeserver-platform` 브랜치에서 확인할 수 있다.
- 별도 분리 저장소 `AquilaXk/aquila-blog-web`을 폐기하고 `AquilaXk/aquila-blog` 단일 저장소로 통합했다.

[0.4.0]: https://github.com/AquilaXk/aquila-blog/compare/v0.3.0...v0.4.0
[0.3.0]: https://github.com/AquilaXk/aquila-blog/compare/v0.2.0...v0.3.0
[0.2.0]: https://github.com/AquilaXk/aquila-blog/compare/v0.1.0...v0.2.0
[0.1.0]: https://github.com/AquilaXk/aquila-blog/releases/tag/v0.1.0
