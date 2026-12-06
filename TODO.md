# TODO

## 운영 정리
- [ ] [운영] 삭제 승인된 아카이브 원격 저장소 `AquilaXk/aquila-blog-web`을 `gh auth refresh -h github.com -s delete_repo && gh repo delete AquilaXk/aquila-blog-web --yes`로 삭제한다.

## Notion 동기화·블록 변환·이미지 파이프라인
- [ ] [클린룸] `scripts/notion/sync-posts.mjs`에서 `synced_block` 참조 블록(`synced_from.block_id`) 하위 트리를 원본 블록 ID로 조회하고 순환 참조를 차단한다 (`souvikinator/notion-to-md` MIT `src/notion-to-md.ts`, `otoyo/astro-notion-blog` MIT `src/lib/notion/client.ts`).
- [ ] [클린룸] `scripts/notion/notion-blocks-to-markdown.mjs`에 `heading_4`, `is_toggleable` 헤딩, `file`·`pdf`·`audio`·`link_preview`·`link_to_page`, `mention`(내부 글/날짜) 변환과 표 `has_column_header`·`has_row_header` 판별을 추가하고 Notion 업로드 `file`/`video`/`pdf`/`audio`의 1시간 만료 서명 URL 로컬 미러링 정책을 정리한다 (`souvikinator/notion-to-md` MIT `src/notion-to-md.ts`, `otoyo/astro-notion-blog` MIT `src/lib/notion/client.ts`).
- [ ] [클린룸] `scripts/notion/sync-posts.mjs`에 `notionPageId`·`last_edited_time` 증분 동기화 캐시(`.github/workflows/deploy-pages.yml` `actions/cache` 연계), 예약 발행(`PublishedAt <= now`) 필터, `@notionhq/client` 기본 재시도 상향과 `downloadImageToStaticDir` 429/5xx 지터 백오프, 순차 조회의 제한된 병렬화(3 req/s 동시성 상한)를 적용한다 (`NotionX/react-notion-x` MIT `packages/notion-client/src/retry.ts`, `otoyo/astro-notion-blog` MIT `src/lib/notion/client.ts`, `sindresorhus/p-limit` MIT).
- [ ] [클린룸] `scripts/notion/sync-posts.mjs` 이미지 다운로드 시 기존 `sharp`로 EXIF 메타데이터를 제거하고 WebP 리사이즈(기존 커밋 `public/post-images/9a3c7215-*.png` 1.98MB 일괄 최적화 포함)와 미참조 고아 이미지 자동 정리를 추가한다 (`otoyo/astro-notion-blog` MIT `src/lib/notion/client.ts`, `lovell/sharp` Apache-2.0).
- [ ] [클린룸] `scripts/notion/sync-posts.mjs`의 `estimateReadingStats`를 한국어·CJK 글자 수와 영문 단어 수 혼합 공식으로 통일해 `src/libs/markdown/markdownDocumentInsights.ts`와 읽기 시간 계산 불일치를 없앤다 (`ngryman/reading-time` MIT, `NotionX/react-notion-x` MIT `packages/notion-utils/src/estimate-page-read-time.ts`).
- [ ] [클린룸] `scripts/notion/sync-posts.mjs`에서 `:::bookmark` 블록 동기화 시 기존 `assertSafeExternalUrl` SSRF 방어와 응답 바이트·압축 해제 `maxOutputLength` 상한을 거쳐 빌드 타임 OG 메타를 언펄하고 기존 `<!-- aq-bookmark {...} -->` 주석(`src/libs/markdown/renderingCardMetadataModel.ts`)으로 캐시한다 (`otoyo/astro-notion-blog` MIT `src/components/notion-blocks/Bookmark.astro`, `microlinkhq/metascraper` MIT).

## 빌드 타임 렌더링·번들 경량화·정적 검색
- [ ] [도입/클린룸] `src/pages/posts/[id].tsx` `getStaticProps`에서 마크다운·KaTeX·`shiki` 코드 하이라이팅을 사전 렌더링하고 `src/libs/markdown/rendering.ts`의 `content` 우선 분기와 `MarkdownRenderer.tsx`·`useTrustedHtmlCodeBlocksEffect.ts`의 정적 `react-markdown`·`prismRuntime.ts`(17개 문법) 임포트를 경량 정적 HTML 렌더러로 분리한다 (`shikijs/shiki` MIT, `rehype-pretty/rehype-pretty-code` MIT, `shuding/nextra` MIT `packages/nextra/src/server/rehype-plugins/rehype.ts`).
- [ ] [도입/클린룸] 11개 글 기준 197.5KB(글당 본문 최대 32KB 포함)인 `public/search-index.json` 단일 전량 다운로드와 `src/libs/staticContent/staticSearchEngine.ts`의 선형 `includes` 스캔을 정적 청크 역색인(Pagefind 또는 MiniSearch)과 한글 초성·자모 검색으로 개선한다 (`Pagefind/pagefind` MIT, `lucaong/minisearch` MIT, `toss/es-hangul` MIT `src/core/getChoseong/getChoseong.ts`).
- [ ] [도입/클린룸] `src/libs/markdown/hooks/useMermaidEffect.ts`의 클라이언트 Mermaid 파싱 번들을 제거하도록 정적 다이어그램을 빌드 타임 SVG로 사전 렌더링하고 기존 `src/libs/markdown/mermaidPanZoom.ts`·`mermaidRuntimeOverlay.ts` 팬·줌 오버레이만 클라이언트에서 연결한다 (`remcohaszing/rehype-mermaid` MIT).

## SEO·OG 이미지·피드·LLM 배포
- [ ] [도입/클린룸] 썸네일 없는 글과 `/`, `/about`, `/series`에서 `1200x630` 메타에 `256x256` `/brand-mascot.d43c0dc3.png`로 폴백되는 `src/libs/og/ogUrl.ts`를 대체해 빌드 타임 정적 `1200x630` OG PNG(`public/og/<slug>.png` 및 사이트 카드)를 생성한다 (MPL-2.0 제외, `kane50613/takumi` MIT/Apache-2.0 또는 기존 `sharp` Apache-2.0 SVG 합성, `satnaing/astro-paper` MIT `src/pages/posts/[...slug]/index.png.ts` 구조 참조).
- [ ] [클린룸] 크롤링 가능한 정적 태그 아카이브 라우트(`/tags`, `/tags/[tag]`)와 태그별 RSS(`/tags/[tag]/rss.xml`) 및 사이트맵 항목을 추가한다 (`timlrx/tailwind-nextjs-starter-blog` MIT `app/tags/[tag]/page.tsx`·`scripts/rss.mjs`, `satnaing/astro-paper` MIT `src/pages/tags/[tag]/[...page].astro`).
- [ ] [클린룸] `scripts/notion/build-static-artifacts.mjs`의 `rss.xml`·`feed.json`에 `<content:encoded>`·`content_html` 본문과 썸네일 `<enclosure>`·XSLT 스타일시트를 추가하고 `llms-full.txt` 및 글별 원문 `.md`(`out/posts/<slug>.md`)를 함께 생성한다 (`jackyzha0/quartz` MIT `v5:quartz/plugins/builtins/contentIndex.ts`, `fuma-nama/fumadocs` MIT `packages/core/src/source/llms.ts`).

## 독자 UX·콘텐츠 그래프·정적 품질 게이트
- [ ] [클린룸] `src/libs/markdown/internalWikilinkResolver.ts`의 단방향 `[[위키링크]]`를 확장해 빌드 타임 역링크(Backlinks) 섹션과 내부 링크 호버 프리뷰 팝오버를 구현한다 (`jackyzha0/quartz` MIT `v4:quartz/components/Backlinks.tsx`·`quartz/components/scripts/popover.inline.ts`).
- [ ] [도입] GitHub Pages 정적 환경용 무서버 댓글·반응 위젯(`giscus`, GitHub Discussions 기반, 지연 로딩)을 `src/routes/Detail/PostDetail/` 하단에 선택 연결한다 (`giscus/giscus` MIT, `timlrx/tailwind-nextjs-starter-blog` MIT `components/Comments.tsx`).
- [ ] [도입/클린룸] `.github/workflows/ci.yml`·`deploy-pages.yml`에 `out/` 산출물의 깨진 내부 링크·앵커·이미지 경로·고아 에셋 자동 검증 게이트를 추가한다 (`lycheeverse/lychee` Apache-2.0 또는 `JustinBeckwith/linkinator` MIT).
