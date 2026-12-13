# Changelog

All notable changes to `AquilaLog (aquila-blog)` are documented in this file.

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

[1.1.0]: https://github.com/AquilaXk/aquila-blog/releases/tag/v1.1.0
