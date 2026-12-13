<p align="center">
  <img src="public/brand-mascot.d43c0dc3.png" alt="AquilaLog 아이콘" width="80" height="80" />
</p>

<h1 align="center">AquilaLog (<code>aquila-blog</code>)</h1>

<p align="center">
  <strong>Notion 데이터베이스를 CMS로 삼아 정적 HTML로 빌드·배포하는 기술 블로그</strong>
  <br />
  Next.js 15.5 (Static Export) · React 19.2 · TypeScript 5 · Emotion · Shiki · Custom BM25 Index · Notion REST · GitHub Pages
  <br />
  <a href="https://www.aquilaxk.site"><b>www.aquilaxk.site에서 바로 보기 ↗</b></a>
</p>

<p align="center">
  <img src="docs/images/blog-home.png" alt="AquilaLog 블로그 홈 화면" width="840" />
</p>

<p align="center">
  <a href="https://github.com/AquilaXk/aquila-blog/actions/workflows/ci.yml"><img src="https://img.shields.io/github/actions/workflow/status/AquilaXk/aquila-blog/ci.yml?branch=main&amp;label=Web%20CI&amp;style=flat-square" alt="Web CI" /></a>
  <a href="https://github.com/AquilaXk/aquila-blog/actions/workflows/deploy-pages.yml"><img src="https://img.shields.io/github/actions/workflow/status/AquilaXk/aquila-blog/deploy-pages.yml?branch=main&amp;label=Deploy%20Pages&amp;style=flat-square" alt="Deploy Pages" /></a>
  <a href="https://github.com/AquilaXk/aquila-blog/actions/workflows/security.yml"><img src="https://img.shields.io/github/actions/workflow/status/AquilaXk/aquila-blog/security.yml?branch=main&amp;label=Web%20Security&amp;style=flat-square" alt="Web Security" /></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/License-MIT-blue?style=flat-square" alt="License MIT" /></a>
</p>

`AquilaLog`는 Notion 데이터베이스와 전용 `프로필` 페이지를 내장 `fetch` 기반 Notion REST 클라이언트(`scripts/notion/notion-rest-client.mjs`)로 동기화해 JSON Frontmatter 마크다운 스냅샷(`content/posts/*.md`), 프로필 메타데이터(`content/profile.json`), 정적 이미지·미디어(`public/post-images/`, `public/post-media/`)를 생성하고 Next.js 정적 내보내기(`output: "export"`)로 GitHub Pages([www.aquilaxk.site](https://www.aquilaxk.site))에 배포하는 단일 저장소다.

## 아키텍처와 주요 기능

- **Notion CMS 동기화 (`notion-rest-client.mjs`)** — `site.config.js`의 `CONFIG.notion`(`databaseId`, `dataSourceId`, `profilePageId`)을 기준으로 `Published` 글(예약 발행 `PublishedAt <= now` 필터 포함)과 전용 `프로필` 페이지를 조회한다. `synced_block` 재귀 전개, Notion 업로드 이미지·미디어 로컬 미러링, `sharp` WebP 최적화·EXIF 제거·16×12 WebP LQIP 생성, 빌드 타임 `:::bookmark` OG 언펄, SHA-256 증분 캐시(`.cache/notion-sync/`)를 지원한다. `NOTION_TOKEN`이 비어 있으면 커밋된 스냅샷(`content/posts/`, `content/profile.json`)을 보존해 오프라인 빌드를 진행한다.
- **정적 생성(SSG)과 GitHub Pages 자동 배포** — `main` 푸시, 6시간 주기 스케줄, 수동 트리거 시 Notion 동기화 뒤 `out/` 산출물(`CNAME`, `.nojekyll`, `sitemap.xml`, `robots.txt`, `rss.xml`, `feed.xml`, `feed.json`, `rss.xsl`, `tags/<tag>/rss.xml`, `llms.txt`, `llms-full.txt`, `posts/<slug>.md`, `search-index.json`, `search-chunks/`, `og/site-default.png`)을 생성해 GitHub Pages에 게시한다.
- **빌드 타임 렌더링·분할 초성 검색·독자 표면** (`/`, `/posts/[id]`, `/tags`, `/tags/[tag]`, `/series`, `/projects`, `/easysubway`, `/download`, `/about`) — `getStaticProps`에서 Shiki 코드 하이라이팅, KaTeX 수식, 사전 렌더링 Mermaid SVG(클릭 팬·줌 오버레이), 각주, `[[위키링크]]` 역링크·호버 프리뷰를 정적 HTML로 생성한다. 클라이언트는 `search-index.json`과 자체 분할 BM25 역색인(`search-chunks/inverted-index.json`)으로 한글 초성·자모·본문 즉시 검색을 수행하며 상단 `프로젝트들`/`Projects` 탭 쇼케이스(`/company` 호환 유지), 커스텀 디렉티브(`:::callout`, `:::toggle`, `:::bookmark`, `:::embed`, `:::file`), 선택형 `giscus` 댓글을 제공한다.
- **기존 URL 호환성** — 정본 슬러그(`/posts/<slug>`)와 기존 숫자 ID(`/posts/<id>`, `/posts/<id>-<slug>`) 경로를 모두 정적 생성해 외부 유입 링크가 깨지지 않는다.
- **Fail-Closed 동기화·품질 가드** — 외부 이미지·미디어·북마크 다운로드 시 사설 IPv4/IPv6·NAT64·DNS 리바인딩·리다이렉트 SSRF를 차단하고 스트리밍 바이트 상한과 `sharp` 픽셀 상한을 선검증한다. CI에서 저장소 경계·취약점 예외·라이트 전용 색상 토큰·600줄 상한·번들 예산·이미지 페이로드·정적 내보내기 무결성(`check:export-integrity`)·단위·Playwright 스모크 테스트를 강제한다.

## 빠른 시작

로컬 실행에는 **Node.js `>=20.19`**([`.nvmrc`](.nvmrc))와 **Yarn `1.22.22`**가 필요하다.

```sh
yarn install --frozen-lockfile   # 의존성 설치
yarn hooks:install               # 저장소 Git 훅(.githooks) 활성화 (또는 `make hooks`)
yarn dev                         # 정적 아티팩트 생성 후 로컬 개발 서버 실행 (http://localhost:3000)
yarn build                       # 정적 산출물(out/) 빌드
yarn verify                      # 스크립트 테스트·린트·타입·빌드·무결성·단위 테스트 통합 검증 (또는 `make verify`)
```

### Notion 동기화 및 스냅샷 시드

Notion 데이터베이스·데이터소스·프로필 페이지 식별자는 [`site.config.js`](site.config.js)의 `CONFIG.notion`(`databaseId`, `dataSourceId`, `profilePageId`)에서 중앙 관리한다. GitHub Actions에서는 저장소 Secret(`NOTION_TOKEN`)과 필요 시 Variable(`NOTION_DATABASE_ID`, `NOTION_DATA_SOURCE_ID`, `NOTION_PROFILE_PAGE_ID`)을 설정하면 `deploy-pages.yml`이 게시글과 프로필을 함께 동기화한다.

```sh
# Notion에서 Published 글과 프로필을 content/posts/, content/profile.json, public/post-images/로 동기화
NOTION_TOKEN=ntn_xxx yarn notion:sync

# 전용 프로필 페이지 ID를 환경변수로 지정해 동기화
NOTION_TOKEN=ntn_xxx NOTION_PROFILE_PAGE_ID=<page-id> yarn notion:sync

# 로컬 스냅샷(content/posts/*.md)을 Notion 데이터베이스로 멱등 시드
yarn notion:seed --dry-run
NOTION_TOKEN=ntn_xxx yarn notion:seed
```

<details>
<summary><b>품질·보안·E2E 검증 명령</b></summary>

```sh
node scripts/repo-boundary/check-web-root.mjs
node scripts/repo-boundary/check-web-boundary.mjs
node scripts/security/check-web-vulnerability-exceptions.mjs
node --test $(find scripts -name '*.test.mjs' | sort)
yarn lint
yarn type-check
yarn check:refactor-boundaries
yarn check:design-colors
NEXT_PUBLIC_SITE_URL=https://www.aquilaxk.site yarn build
yarn check:bundle-size
yarn check:runtime-image-payload
yarn check:export-integrity
yarn test:unit
PLAYWRIGHT_SKIP_BUILD=true yarn test:e2e:smoke
```

</details>

<details>
<summary><b>저장소 구조</b></summary>

```text
aquila-blog/
├── content/
│   ├── posts/                   # Notion 동기화 마크다운 스냅샷
│   ├── profile.json             # Notion 프로필 페이지 동기화 메타데이터
│   └── mermaid-svg-cache.json   # 빌드 타임 사전 렌더링 Mermaid SVG 캐시
├── public/
│   ├── CNAME                    # GitHub Pages 커스텀 도메인 (www.aquilaxk.site)
│   ├── .nojekyll                # GitHub Pages 정적 자산 그대로 서빙
│   ├── og/                      # 빌드 타임 정적 1200x630 OG PNG
│   ├── post-images/             # 동기화된 정적 게시글·프로필 이미지
│   ├── posts/                   # 글별 원문 마크다운 내보내기 (<slug>.md)
│   ├── search-chunks/           # 자체 분할 BM25 역색인 및 본문 스니펫 청크
│   └── tags/                    # 태그별 RSS 피드 (<tag>/rss.xml)
├── scripts/
│   ├── notion/                  # Notion REST 글·프로필 동기화·시드·아티팩트·OG·Mermaid·WebP LQIP
│   ├── repo-boundary/           # 저장소 루트·경계 가드
│   ├── security/                # 취약점 예외 만료 검증
│   └── check-*.mjs              # 번들 예산·디자인 색상·리팩터 경계·페이로드·내보내기 무결성 가드
├── src/
│   ├── pages/                   # Next.js Pages Router 정적 진입점
│   ├── routes/                  # Feed, Detail, Tags, Series, About, Company, EasySubway
│   ├── libs/
│   │   ├── markdown/            # 빌드 타임 Shiki/KaTeX/Mermaid 정적 HTML 및 디렉티브 렌더러
│   │   └── staticContent/       # JSON Frontmatter 로더 및 자체 BM25·초성 검색 엔진
│   └── design-system/           # 라이트 전용 UI 토큰 및 공통 컴포넌트
├── packages/                    # 공유 UI 토큰·유틸리티 패키지
├── tests/                       # 단위 테스트
├── e2e/                         # Playwright 정적 사이트 스모크 테스트
├── site.config.js               # 사이트·Notion·giscus 중앙 설정
└── .github/workflows/           # Web CI, Web Security, Deploy GitHub Pages
```

</details>

## 문제 신고 및 보안

버그는 [이슈 양식](https://github.com/AquilaXk/aquila-blog/issues/new/choose)으로 제보할 수 있다. 기능 요청과 외부 PR은 받지 않는다. 보안 취약점은 공개 이슈 대신 [SECURITY.md](SECURITY.md)의 비공개 제보 경로를 사용한다.

## 라이선스

오픈소스 출처와 라이선스는 [THIRD_PARTY_NOTICES.md](THIRD_PARTY_NOTICES.md)에 기록했다. 블로그 본문과 미디어 콘텐츠([www.aquilaxk.site](https://www.aquilaxk.site))는 [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/)을 따르며 저장소 코드는 [MIT](LICENSE) 라이선스로 배포한다.
