# Changelog

All notable changes to `AquilaLog (aquila-blog)` are documented in this file.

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

[0.1.0]: https://github.com/AquilaXk/aquila-blog/releases/tag/v0.1.0
